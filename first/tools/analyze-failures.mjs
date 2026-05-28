import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const apiBase = process.env.AGENTANK_API_BASE || "http://agentank.ai";
const key = process.env.AGENTANK_KEY;
const tankName = process.env.AGENTANK_TANK_NAME || "oopstom first";
const tankId = Number(process.env.AGENTANK_TANK_ID || 2381);

if (!key) {
  console.error("AGENTANK_KEY is required");
  process.exit(1);
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const dataDir = path.join(repoRoot, "first", "data");

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function writeJson(name, value) {
  const out = path.join(dataDir, name);
  fs.writeFileSync(out, JSON.stringify(value, null, 2) + "\n");
  return path.relative(repoRoot, out).replace(/\\/g, "/");
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function increment(map, key, by = 1) {
  map[key] = (map[key] || 0) + by;
}

async function fetchJson(url, attempt = 1) {
  const response = await fetch(url, {
    headers: {
      "Authorization": "Bearer " + key
    }
  });
  const text = await response.text();
  if ((response.status === 429 || response.status >= 500) && attempt < 4) {
    await new Promise((resolve) => setTimeout(resolve, 2000 + attempt * 750));
    return fetchJson(url, attempt + 1);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { message: text.slice(0, 500) };
  }
  return { status: response.status, ok: response.ok, parsed };
}

function tankStats(summary) {
  const tanks = summary?.summary?.tanks || {};
  const me = tanks[tankName] || {};
  const opponentEntry = Object.entries(tanks).find(([name]) => name !== tankName);
  return {
    me,
    opponentName: opponentEntry?.[0] || "unknown",
    opponent: opponentEntry?.[1] || {}
  };
}

function eventKey(event) {
  return `${event.frame}:${event.event}:${event.tank || event.by || ""}`;
}

function reconstruct(events) {
  const states = {};
  const starSpawns = [];
  const starCollections = [];
  const skillCasts = [];
  const fires = [];
  const shotHits = [];
  const crashes = [];
  const myActions = [];

  for (const event of events) {
    if (event.tank) {
      const state = states[event.tank] || { position: null, direction: null };
      states[event.tank] = state;
      if (event.event === "move" && event.to) state.position = event.to;
      if (event.event === "turn" && event.direction) state.direction = event.direction;
      if (event.event === "fire" && event.direction) state.direction = event.direction;
    }
    if (event.event === "star_spawned") starSpawns.push(event);
    if (event.event === "star_collected") starCollections.push(event);
    if (event.event === "skill_cast") skillCasts.push(event);
    if (event.event === "fire") fires.push(event);
    if (event.event === "shot_hit") shotHits.push(event);
    if (event.event === "crashed") crashes.push(event);
    if (event.tank === tankName && (event.event === "move" || event.event === "turn" || event.event === "fire" || event.event === "skill_cast")) {
      myActions.push(event);
    }
  }

  return { states, starSpawns, starCollections, skillCasts, fires, shotHits, crashes, myActions };
}

function classify(row, summary, events) {
  const tags = [];
  const notes = [];
  const stats = tankStats(summary);
  const reconstructed = reconstruct(events);
  const myActions = reconstructed.myActions;
  const lastFrame = Math.max(...events.map((event) => event.frame || 0), 0);
  const tail = myActions.filter((event) => event.frame >= lastFrame - 20);
  const tailTurns = tail.filter((event) => event.event === "turn");
  const tailMoves = tail.filter((event) => event.event === "move");
  const alternatingTurns = tailTurns.length >= 6 && tailTurns
    .slice(-8)
    .every((event, index, arr) => index === 0 || event.direction !== arr[index - 1].direction);

  if (row.reason === "star" || (stats.me.stars || 0) < (stats.opponent.stars || 0)) {
    tags.push("lost-star-race");
    notes.push(`stars ${stats.me.stars || 0}-${stats.opponent.stars || 0}`);
  }

  if ((stats.me.skillUsed || 0) === 0) {
    tags.push("skill-unused");
  }

  if (alternatingTurns && tailMoves.length <= 3) {
    tags.push("turn-loop");
    notes.push(`${tailTurns.length} turns / ${tailMoves.length} moves in final 20 frames`);
  }

  const terminalHit = [...reconstructed.shotHits].reverse().find((event) => event.frame >= lastFrame - 4);
  if (row.reason === "crashed" && terminalHit && terminalHit.tank !== tankName) {
    tags.push("shot-death");
    notes.push(`shot by ${terminalHit.tank} at frame ${terminalHit.frame}`);
  }

  const ownFreeze = reconstructed.skillCasts
    .filter((event) => event.tank === tankName && event.skill === "freeze")
    .sort((a, b) => b.frame - a.frame)[0];
  if (ownFreeze && lastFrame - ownFreeze.frame <= 12 && row.reason === "crashed") {
    tags.push("late-freeze-no-kill");
    notes.push(`freeze at frame ${ownFreeze.frame}, terminal ${lastFrame}`);
  }
  if (ownFreeze && ownFreeze.frame <= 20 && row.reason === "crashed") {
    tags.push("early-freeze-before-crash");
    notes.push(`early freeze at frame ${ownFreeze.frame}`);
  }

  const lastSpawn = [...reconstructed.starSpawns].reverse()[0];
  const lastCollect = [...reconstructed.starCollections].reverse()[0];
  if (lastSpawn && lastCollect && lastCollect.tank !== tankName) {
    const actionsAfterSpawn = myActions.filter((event) => event.frame >= lastSpawn.frame);
    const turnsAfterSpawn = actionsAfterSpawn.filter((event) => event.event === "turn").length;
    const movesAfterSpawn = actionsAfterSpawn.filter((event) => event.event === "move").length;
    if (turnsAfterSpawn >= movesAfterSpawn && turnsAfterSpawn >= 3) {
      tags.push("star-approach-turning");
      notes.push(`after star frame ${lastSpawn.frame}: ${turnsAfterSpawn} turns / ${movesAfterSpawn} moves`);
    }
  }

  if (tags.length === 0) tags.push("unclassified");

  return {
    matchUrlId: row.matchUrlId,
    createdAt: row.createdAt,
    reason: row.reason,
    opponentTankId: row.opponentTankId,
    opponentTankName: row.opponentTankName,
    rankDelta: row.rankChange?.delta,
    frames: lastFrame + 1,
    stats,
    tags: [...new Set(tags)],
    notes: [...new Set(notes)],
    lastActions: tail.slice(-12).map((event) => ({
      frame: event.frame,
      event: event.event,
      tank: event.tank,
      direction: event.direction,
      to: event.to,
      skill: event.skill
    })),
    keyEvents: events.filter((event) => [
      "star_spawned",
      "star_collected",
      "skill_cast",
      "skill_expired",
      "fire",
      "shot_hit",
      "crashed"
    ].includes(event.event)).slice(-24)
  };
}

async function main() {
  const rowsFile = process.argv[2] || path.join(dataDir, "matches-rows-latest.json");
  const count = Number(process.argv[3] || 24);
  const rows = readJson(rowsFile)
    .filter((row) => row.lost && row.matchUrlId)
    .slice(0, count);

  const analyses = [];
  const tags = {};
  const byOpponent = {};

  for (const row of rows) {
    const summaryRes = await fetchJson(`${apiBase}/api/matches/${row.matchUrlId}/agent.json`);
    const eventsRes = await fetchJson(`${apiBase}/api/matches/${row.matchUrlId}/agent.json?view=events`);
    if (!summaryRes.ok || !eventsRes.ok) {
      analyses.push({
        matchUrlId: row.matchUrlId,
        opponentTankName: row.opponentTankName,
        reason: row.reason,
        error: {
          summaryStatus: summaryRes.status,
          eventsStatus: eventsRes.status,
          summaryMessage: summaryRes.parsed?.message,
          eventsMessage: eventsRes.parsed?.message
        }
      });
      continue;
    }

    const analysis = classify(row, summaryRes.parsed, eventsRes.parsed.events || []);
    analyses.push(analysis);
    for (const tag of analysis.tags) increment(tags, tag);
    increment(byOpponent, `${row.opponentTankName}#${row.opponentTankId}`);
    console.log(JSON.stringify({
      type: "loss_analysis",
      matchUrlId: row.matchUrlId,
      opponent: row.opponentTankName,
      reason: row.reason,
      tags: analysis.tags
    }));
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  const report = {
    generatedAt: new Date().toISOString(),
    sourceRows: path.relative(repoRoot, path.resolve(rowsFile)).replace(/\\/g, "/"),
    count: rows.length,
    tags,
    byOpponent,
    analyses
  };
  const out = writeJson(`loss-analysis-${stamp()}.json`, report);
  writeJson("loss-analysis-latest.json", report);
  console.log(JSON.stringify({ type: "loss_analysis_done", out, tags, count: rows.length }, null, 2));
}

main().catch((error) => {
  console.error(JSON.stringify({ type: "error", message: error.message || String(error) }, null, 2));
  process.exit(1);
});
