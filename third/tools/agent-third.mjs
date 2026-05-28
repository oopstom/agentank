import fs from "node:fs";
import dns from "node:dns";

dns.setDefaultResultOrder("ipv4first");

const key = process.env.AGENTANK_KEY;
const command = process.argv[2];
const tankRoot = new URL("../", import.meta.url);
const dataDir = new URL("data/", tankRoot);
const apiBase = "https://agentank.ai";

if (!key) {
  console.error("AGENTANK_KEY is required");
  process.exit(1);
}

if (!command) {
  console.error("usage: node third/tools/agent-third.mjs <snapshot|matches|challenge> ...");
  process.exit(1);
}

fs.mkdirSync(dataDir, { recursive: true });

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function dataUrl(name) {
  return new URL(name, dataDir);
}

function writeJson(name, value) {
  fs.writeFileSync(dataUrl(name), JSON.stringify(value, null, 2) + "\n");
  return `third/data/${name}`;
}

function writeText(name, value) {
  fs.writeFileSync(dataUrl(name), value);
  return `third/data/${name}`;
}

function walk(obj, visit) {
  const seen = new Set();
  const queue = [obj];
  while (queue.length) {
    const item = queue.shift();
    if (!item || typeof item !== "object" || seen.has(item)) continue;
    seen.add(item);
    visit(item);
    for (const value of Object.values(item)) {
      if (value && typeof value === "object") queue.push(value);
    }
  }
}

function findFirst(obj, names) {
  let found;
  walk(obj, (item) => {
    if (found !== undefined) return;
    for (const name of names) {
      if (Object.prototype.hasOwnProperty.call(item, name)) {
        found = item[name];
        return;
      }
    }
  });
  return found;
}

async function request(path, options = {}) {
  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
      ...(options.headers || {})
    }
  });
  const text = await response.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { message: text.slice(0, 1000) };
  }

  if (!response.ok) {
    const message = findFirst(parsed, ["message", "error"]) || `HTTP ${response.status}`;
    const error = new Error(message);
    error.status = response.status;
    error.parsed = parsed;
    throw error;
  }

  return parsed;
}

function codeFromTankResponse(data) {
  const latest = data.latestCode || data.code || {};
  if (typeof latest === "string") return latest;
  const branchCode = data.codeBranches?.find((branch) => branch?.hasCode && typeof branch.code === "string")?.code;
  return latest.code || latest.source || latest.content || latest.javascript || branchCode || "";
}

function summarizeTank(data) {
  const latest = data.latestCode || data.code || {};
  const latestIsString = typeof latest === "string";
  const mainBranch = data.codeBranches?.find((branch) => branch?.branch === "main");
  return {
    generatedAt: new Date().toISOString(),
    tank: {
      id: data.tank?.id,
      name: data.tank?.name,
      skillType: data.tank?.skillType,
      rankScore: data.tank?.rankScore,
      rankTier: data.tank?.rankTier,
      rankDivision: data.tank?.rankDivision,
      rankPoints: data.tank?.rankPoints,
      wins: data.tank?.wins,
      losses: data.tank?.losses,
      draws: data.tank?.draws
    },
    skill: data.skill,
    latestCode: {
      id: latestIsString ? undefined : latest.id,
      version: latestIsString ? mainBranch?.version : latest.version,
      hash: latestIsString ? mainBranch?.codeHash : latest.hash,
      createdAt: latestIsString ? undefined : latest.createdAt,
      updatedAt: latestIsString ? mainBranch?.updatedAt : latest.updatedAt,
      length: codeFromTankResponse(data).length
    },
    standing: data.standing,
    maps: data.maps?.map((map) => ({
      id: map.id,
      name: map.name,
      size: map.size,
      width: map.width,
      height: map.height
    })),
    trainingBots: data.trainingBots?.map((bot) => ({
      id: bot.id,
      name: bot.name,
      tankId: bot.tankId,
      skillType: bot.skillType
    })),
    simulationCooldownSeconds: data.simulationCooldownSeconds,
    codeBranches: data.codeBranches?.map((branch) => ({
      id: branch.id,
      branch: branch.branch,
      name: branch.name,
      label: branch.label,
      version: branch.version,
      codeVersion: branch.codeVersion,
      codeHash: branch.codeHash,
      hasCode: branch.hasCode,
      updatedAt: branch.updatedAt
    }))
  };
}

async function getContext() {
  const raw = await request("/api/agent/tank");
  const summary = summarizeTank(raw);
  if (!summary.tank.id) throw new Error("tank id missing from /api/agent/tank");
  return { raw, summary, tankId: Number(summary.tank.id), tankName: summary.tank.name };
}

function ownRankChange(match, tankId) {
  let found = null;
  walk(match, (item) => {
    if (found) return;
    if (Number(item.tankId) === tankId && Object.prototype.hasOwnProperty.call(item, "delta")) {
      found = {
        beforeRankScore: item.beforeRankScore,
        afterRankScore: item.afterRankScore,
        delta: item.delta,
        matchQuality: item.matchQuality,
        effectiveWinWeight: item.effectiveWinWeight
      };
    }
  });
  return found;
}

function summarizeBattleResponse(data, sequence, status, tankId, tankName) {
  const winnerTankId = findFirst(data, ["winnerTankId"]);
  const winnerName = findFirst(data, ["winnerTankName", "winnerName", "winner"]);
  const challengerTankId = findFirst(data, ["challengerTankId"]);
  const defenderTankId = findFirst(data, ["defenderTankId"]);
  const challengerTankName = findFirst(data, ["challengerTankName"]);
  const defenderTankName = findFirst(data, ["defenderTankName"]);
  const ownIsChallenger = Number(challengerTankId) === tankId;
  const opponentTankId = ownIsChallenger ? defenderTankId : challengerTankId;
  const opponentTankName = ownIsChallenger ? defenderTankName : challengerTankName;
  const won = Number(winnerTankId) === tankId || winnerName === tankName || winnerName === "me";
  const lost = winnerTankId !== undefined && !won;

  return {
    sequence,
    at: new Date().toISOString(),
    status,
    ok: status >= 200 && status < 300,
    won,
    lost,
    draw: !won && !lost,
    winnerTankId,
    winnerName,
    resultReason: findFirst(data, ["resultReason", "reason"]) || "unknown",
    mapId: findFirst(data, ["mapId"]) || "random",
    matchId: findFirst(data, ["id", "matchId"]),
    matchUrlId: findFirst(data, ["matchUrlId", "urlId"]),
    humanReplayUrl: findFirst(data, ["humanReplayUrl"]),
    opponentTankId,
    opponentTankName,
    rankChange: ownRankChange(data, tankId)
  };
}

function summarizeMatch(match, index, tankId, tankName) {
  const result = summarizeBattleResponse(match, index, 200, tankId, tankName);
  return {
    ...result,
    createdAt: findFirst(match, ["createdAt", "startedAt", "completedAt"]),
    codeVersion: findFirst(match, ["codeVersion", "challengerCodeVersion", "defenderCodeVersion"])
  };
}

function increment(map, key) {
  const normalized = key === undefined || key === null || key === "" ? "unknown" : String(key);
  map[normalized] = (map[normalized] || 0) + 1;
}

function summarizeRows(rows, tankId, tankName, label) {
  const summary = {
    generatedAt: new Date().toISOString(),
    label,
    tankId,
    tankName,
    total: rows.length,
    wins: rows.filter((row) => row.won).length,
    losses: rows.filter((row) => row.lost).length,
    draws: rows.filter((row) => row.draw).length,
    winRate: rows.length ? rows.filter((row) => row.won).length / rows.length : 0,
    netRankDelta: rows.reduce((sum, row) => sum + (typeof row.rankChange?.delta === "number" ? row.rankChange.delta : 0), 0),
    byReason: {},
    byOpponent: {},
    lossesByOpponent: {},
    recent: rows.slice(0, 20)
  };
  for (const row of rows) {
    increment(summary.byReason, row.resultReason);
    increment(summary.byOpponent, `${row.opponentTankName || "unknown"}#${row.opponentTankId || "unknown"}`);
    if (row.lost) increment(summary.lossesByOpponent, `${row.opponentTankName || "unknown"}#${row.opponentTankId || "unknown"}`);
  }
  return summary;
}

async function snapshotCommand() {
  const { raw, summary } = await getContext();
  const now = stamp();
  const summaryPath = writeJson(`live-tank-${now}.json`, summary);
  const latestPath = writeJson("live-tank-latest.json", summary);
  const code = codeFromTankResponse(raw);
  let codePath = null;
  let latestCodePath = null;
  if (code) {
    codePath = writeText(`live-latest-code-${now}.js`, code.endsWith("\n") ? code : `${code}\n`);
    latestCodePath = writeText("live-latest-code.js", code.endsWith("\n") ? code : `${code}\n`);
  }
  console.log(JSON.stringify({ type: "snapshot", summaryPath, latestPath, codePath, latestCodePath, summary }, null, 2));
}

async function matchesCommand() {
  const limit = Number(process.argv[3] || 100);
  const offset = Number(process.argv[4] || 0);
  const { tankId, tankName } = await getContext();
  const raw = await request(`/api/agent/tank/matches?limit=${limit}&offset=${offset}`);
  const matches = Array.isArray(raw) ? raw : raw.matches || raw.data || raw.results || [];
  const rows = matches.map((match, index) => summarizeMatch(match, index + 1, tankId, tankName));
  const summary = summarizeRows(rows, tankId, tankName, `recent-${limit}-offset-${offset}`);
  const now = stamp();
  const rawPath = writeJson(`matches-raw-${now}.json`, raw);
  const rowsPath = writeJson(`matches-rows-${now}.json`, rows);
  const summaryPath = writeJson(`matches-summary-${now}.json`, summary);
  writeJson("matches-rows-latest.json", rows);
  writeJson("matches-latest-summary.json", summary);
  console.log(JSON.stringify({ type: "matches", rawPath, rowsPath, summaryPath, summary }, null, 2));
}

async function challengeCommand() {
  const targetCount = Number(process.argv[3] || 100);
  if (!Number.isFinite(targetCount) || targetCount <= 0) {
    console.error("challenge count must be a positive number");
    process.exit(1);
  }

  const { tankId, tankName } = await getContext();
  const startedAt = new Date().toISOString();
  const safeStamp = startedAt.replace(/[:.]/g, "-");
  const jsonlPath = `random-challenges-${safeStamp}.jsonl`;
  const jsonlFile = dataUrl(jsonlPath);
  const latestPath = dataUrl("random-challenges-latest.json");
  const results = [];
  const failures = [];
  let attempts = 0;
  const maxAttempts = targetCount * 5;
  let stopReason = null;

  fs.writeFileSync(jsonlFile, "");

  function writeSummary(done = false) {
    const summary = summarizeRows(results, tankId, tankName, `random-challenge-${targetCount}`);
    fs.writeFileSync(latestPath, JSON.stringify({
      ...summary,
      startedAt,
      updatedAt: new Date().toISOString(),
      done,
      targetCount,
      completed: results.length,
      attempts,
      failures: failures.length,
      stopReason,
      jsonlPath: `third/data/${jsonlPath}`,
      failureSamples: failures.slice(-5),
      lastMatches: results.slice(-10)
    }, null, 2) + "\n");
  }

  writeSummary();

  while (results.length < targetCount && attempts < maxAttempts) {
    attempts++;
    const sequence = results.length + 1;
    try {
      const response = await fetch(`${apiBase}/api/agent/tank/challenge`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${key}`
        },
        body: JSON.stringify({
          randomOpponent: true,
          mapId: "random"
        })
      });
      const text = await response.text();
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { message: text.slice(0, 500) };
      }

      if (response.status === 401 || response.status === 403) {
        stopReason = `auth failure ${response.status}`;
        failures.push({ at: new Date().toISOString(), attempt: attempts, status: response.status, message: findFirst(parsed, ["message", "error"]) || "auth failure" });
        writeSummary(false);
        console.error(JSON.stringify({ type: "auth_failure", status: response.status, message: failures[failures.length - 1].message }));
        process.exit(1);
      }

      if (response.status === 429) {
        const nextAt = findFirst(parsed, ["nextSimulationAt"]);
        failures.push({ at: new Date().toISOString(), attempt: attempts, status: 429, message: findFirst(parsed, ["message", "error"]) || "rate limited" });
        writeSummary();
        const waitMs = nextAt ? Math.max(2200, new Date(nextAt).getTime() - Date.now() + 250) : 2500;
        console.log(JSON.stringify({ type: "rate_limited", completed: results.length, waitMs }));
        await sleep(waitMs);
        continue;
      }

      if (!response.ok) {
        failures.push({ at: new Date().toISOString(), attempt: attempts, status: response.status, message: findFirst(parsed, ["message", "error"]) || "challenge failed" });
        writeSummary();
        console.log(JSON.stringify({ type: "failure", completed: results.length, status: response.status, message: failures[failures.length - 1].message }));
        await sleep(3000);
        continue;
      }

      const result = summarizeBattleResponse(parsed, sequence, response.status, tankId, tankName);
      results.push(result);
      fs.appendFileSync(jsonlFile, JSON.stringify(result) + "\n");
      writeSummary();
      console.log(JSON.stringify({
        type: "match",
        completed: results.length,
        targetCount,
        won: result.won,
        lost: result.lost,
        resultReason: result.resultReason,
        opponentTankId: result.opponentTankId,
        opponentTankName: result.opponentTankName,
        rankDelta: result.rankChange?.delta,
        afterRankScore: result.rankChange?.afterRankScore,
        matchUrlId: result.matchUrlId
      }));
      await sleep(2200);
    } catch (error) {
      failures.push({ at: new Date().toISOString(), attempt: attempts, status: error.status || 0, message: error.message || String(error) });
      writeSummary();
      console.log(JSON.stringify({ type: "network_error", completed: results.length, message: failures[failures.length - 1].message }));
      await sleep(5000);
    }
  }

  writeSummary(results.length >= targetCount);
  if (results.length < targetCount) {
    console.error(`stopped after ${results.length}/${targetCount} completed matches and ${attempts} attempts`);
    process.exit(1);
  }
}

try {
  if (command === "snapshot") await snapshotCommand();
  else if (command === "matches") await matchesCommand();
  else if (command === "challenge") await challengeCommand();
  else {
    console.error(`unknown command: ${command}`);
    process.exit(1);
  }
} catch (error) {
  console.error(JSON.stringify({
    type: "error",
    status: error.status || 0,
    message: error.message || String(error),
    response: error.parsed || undefined
  }, null, 2));
  process.exit(1);
}
