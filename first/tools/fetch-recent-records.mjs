import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const apiBase = process.env.AGENTANK_API_BASE || "https://agentank.ai";
const key = process.env.AGENTANK_KEY;
const tankId = Number(process.env.AGENTANK_TANK_ID || 2381);
const tankName = process.env.AGENTANK_TANK_NAME || "oopstom first";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const dataDir = path.join(repoRoot, "first", "data");

if (!key) {
  console.error("AGENTANK_KEY is required");
  process.exit(1);
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function writeJson(name, value) {
  const out = path.join(dataDir, name);
  fs.writeFileSync(out, JSON.stringify(value, null, 2) + "\n");
  return path.relative(repoRoot, out).replace(/\\/g, "/");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url, attempt = 1) {
  const response = await fetch(url, {
    headers: { "Authorization": "Bearer " + key }
  });
  const text = await response.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { message: text.slice(0, 1000) };
  }
  if ((response.status === 429 || response.status >= 500) && attempt < 5) {
    await sleep(1200 * attempt);
    return fetchJson(url, attempt + 1);
  }
  return { ok: response.ok, status: response.status, parsed };
}

function increment(map, key, by = 1) {
  const normalized = key === undefined || key === null || key === "" ? "unknown" : String(key);
  map[normalized] = (map[normalized] || 0) + by;
}

function tankStats(summary) {
  const tanks = summary?.summary?.tanks || {};
  const me = tanks[tankName] || tanks[String(tankId)] || {};
  const opponentEntry = Object.entries(tanks).find(([name]) => name !== tankName && name !== String(tankId));
  return {
    me,
    opponentName: opponentEntry?.[0] || "unknown",
    opponent: opponentEntry?.[1] || {}
  };
}

function maxFrame(events) {
  return events.reduce((max, event) => Math.max(max, Number(event.frame) || 0), 0);
}

function classifyRecord(record) {
  const row = record.row;
  const events = record.events?.events || [];
  const stats = tankStats(record.summary);
  const finalFrame = maxFrame(events);
  const keyEvents = events.filter((event) => [
    "star_spawned",
    "star_collected",
    "skill_cast",
    "skill_expired",
    "fire",
    "shot_hit",
    "crashed"
  ].includes(event.event));
  const terminalHits = keyEvents.filter((event) => event.event === "shot_hit" && (Number(event.frame) || 0) >= finalFrame - 4);
  const mySkillCasts = keyEvents.filter((event) => event.event === "skill_cast" && event.tank === tankName);
  const oppSkillCasts = keyEvents.filter((event) => event.event === "skill_cast" && event.tank !== tankName);
  const myStars = Number(stats.me.stars || 0);
  const oppStars = Number(stats.opponent.stars || 0);
  const tags = [];

  if (row.lost) {
    const terminalOpponentHit = terminalHits.find((event) => event.tank && event.tank !== tankName);
    if (row.reason === "crashed" && terminalOpponentHit) tags.push("lost-by-shot");
    if (row.reason === "star" || myStars < oppStars) tags.push("lost-star-race");
    if (row.reason === "runTime") tags.push("lost-runtime");
    if (Number(stats.me.skillUsed || 0) === 0) tags.push("freeze-unused");
    if (mySkillCasts.some((event) => finalFrame - (Number(event.frame) || 0) <= 12) && row.reason === "crashed") {
      tags.push("late-freeze-no-save");
    }
    if (mySkillCasts.some((event) => (Number(event.frame) || 0) <= 20) && row.reason === "crashed") {
      tags.push("early-freeze-then-died");
    }
  } else if (row.won) {
    const terminalOwnHit = terminalHits.find((event) => event.tank === tankName);
    if (row.reason === "crashed" && terminalOwnHit) tags.push("won-by-shot");
    if (row.reason === "star" || myStars > oppStars) tags.push("won-star-race");
    if (row.reason === "runTime") tags.push("won-runtime");
    if (Number(stats.me.skillUsed || 0) > 0) tags.push("freeze-used");
  }

  if (!tags.length) tags.push(row.won ? "won-other" : "lost-other");

  return {
    matchUrlId: row.matchUrlId,
    createdAt: row.createdAt,
    won: row.won,
    lost: row.lost,
    reason: row.reason,
    opponentTankId: row.opponentTankId,
    opponentTankName: row.opponentTankName,
    rankDelta: row.rankChange?.delta,
    frames: finalFrame + 1,
    stats,
    tags,
    mySkillCasts: mySkillCasts.map((event) => ({ frame: event.frame, skill: event.skill })),
    opponentSkillCasts: oppSkillCasts.map((event) => ({ frame: event.frame, tank: event.tank, skill: event.skill })),
    finalKeyEvents: keyEvents.slice(-16)
  };
}

function summarize(analyses) {
  const summary = {
    total: analyses.length,
    wins: analyses.filter((item) => item.won).length,
    losses: analyses.filter((item) => item.lost).length,
    winRate: analyses.length ? analyses.filter((item) => item.won).length / analyses.length : 0,
    netRankDelta: analyses.reduce((sum, item) => sum + (typeof item.rankDelta === "number" ? item.rankDelta : 0), 0),
    byReason: {},
    winsByReason: {},
    lossesByReason: {},
    tags: {},
    winTags: {},
    lossTags: {},
    lossesByOpponent: {},
    winsByOpponent: {},
    skillUse: {
      winsWithFreeze: 0,
      winsWithoutFreeze: 0,
      lossesWithFreeze: 0,
      lossesWithoutFreeze: 0
    }
  };

  for (const item of analyses) {
    increment(summary.byReason, item.reason);
    if (item.won) increment(summary.winsByReason, item.reason);
    if (item.lost) increment(summary.lossesByReason, item.reason);
    for (const tag of item.tags) {
      increment(summary.tags, tag);
      if (item.won) increment(summary.winTags, tag);
      if (item.lost) increment(summary.lossTags, tag);
    }
    const opponentKey = `${item.opponentTankName}#${item.opponentTankId}`;
    if (item.won) increment(summary.winsByOpponent, opponentKey);
    if (item.lost) increment(summary.lossesByOpponent, opponentKey);
    const used = Number(item.stats.me.skillUsed || 0) > 0;
    if (item.won && used) summary.skillUse.winsWithFreeze++;
    if (item.won && !used) summary.skillUse.winsWithoutFreeze++;
    if (item.lost && used) summary.skillUse.lossesWithFreeze++;
    if (item.lost && !used) summary.skillUse.lossesWithoutFreeze++;
  }

  return summary;
}

async function main() {
  const rowsFile = process.argv[2] || path.join(dataDir, "matches-rows-latest.json");
  const count = Number(process.argv[3] || 100);
  const rows = readJson(rowsFile).filter((row) => row.matchUrlId).slice(0, count);
  const records = [];
  const analyses = [];
  const errors = [];

  for (const [index, row] of rows.entries()) {
    const summaryRes = await fetchJson(`${apiBase}/api/matches/${row.matchUrlId}/agent.json`);
    const eventsRes = await fetchJson(`${apiBase}/api/matches/${row.matchUrlId}/agent.json?view=events`);
    const record = {
      index: index + 1,
      row,
      summaryStatus: summaryRes.status,
      eventsStatus: eventsRes.status,
      summary: summaryRes.ok ? summaryRes.parsed : null,
      events: eventsRes.ok ? eventsRes.parsed : null
    };
    records.push(record);
    if (summaryRes.ok && eventsRes.ok) {
      analyses.push(classifyRecord(record));
    } else {
      errors.push({
        matchUrlId: row.matchUrlId,
        summaryStatus: summaryRes.status,
        eventsStatus: eventsRes.status,
        summaryMessage: summaryRes.parsed?.message,
        eventsMessage: eventsRes.parsed?.message
      });
    }
    console.log(JSON.stringify({
      type: "record",
      completed: records.length,
      total: rows.length,
      matchUrlId: row.matchUrlId,
      won: row.won,
      ok: summaryRes.ok && eventsRes.ok
    }));
    await sleep(200);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    sourceRows: path.relative(repoRoot, path.resolve(rowsFile)).replace(/\\/g, "/"),
    tankId,
    tankName,
    errors,
    summary: summarize(analyses),
    analyses
  };
  const now = stamp();
  const recordsPath = writeJson(`recent-100-full-records-${now}.json`, {
    generatedAt: report.generatedAt,
    sourceRows: report.sourceRows,
    tankId,
    tankName,
    records
  });
  const reportPath = writeJson(`recent-100-analysis-${now}.json`, report);
  writeJson("recent-100-full-records-latest.json", {
    generatedAt: report.generatedAt,
    sourceRows: report.sourceRows,
    tankId,
    tankName,
    records
  });
  writeJson("recent-100-analysis-latest.json", report);
  console.log(JSON.stringify({ type: "done", recordsPath, reportPath, errors: errors.length, summary: report.summary }, null, 2));
}

main().catch((error) => {
  console.error(JSON.stringify({ type: "error", message: error.message || String(error) }, null, 2));
  process.exit(1);
});
