import fs from "node:fs";
import dns from "node:dns";

dns.setDefaultResultOrder("ipv4first");

const key = process.env.AGENTANK_KEY || process.argv[2];
const targetCount = Number(process.argv[3] || 200);
const tankId = 2501;
const tankName = "Oopstom Second";
const tankRoot = new URL("../", import.meta.url);

if (!key) {
  console.error("AGENTANK_KEY or argv[2] is required");
  process.exit(1);
}

if (!Number.isFinite(targetCount) || targetCount <= 0) {
  console.error("count must be a positive number");
  process.exit(1);
}

const startedAt = new Date().toISOString();
const safeStamp = startedAt.replace(/[:.]/g, "-");
const jsonlPath = `second/data/random-challenges-${safeStamp}.jsonl`;
const jsonlFile = new URL(`data/random-challenges-${safeStamp}.jsonl`, tankRoot);
const summaryFile = new URL("data/random-challenges-latest.json", tankRoot);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

function collectRankChange(data) {
  let ownChange = null;
  walk(data, (item) => {
    if (ownChange) return;
    if (Number(item.tankId) === tankId && Object.prototype.hasOwnProperty.call(item, "delta")) {
      ownChange = {
        beforeRankScore: item.beforeRankScore,
        afterRankScore: item.afterRankScore,
        delta: item.delta,
        beforeRankTier: item.beforeRankTier,
        afterRankTier: item.afterRankTier,
        beforeRankDivision: item.beforeRankDivision,
        afterRankDivision: item.afterRankDivision,
        beforeRankPoints: item.beforeRankPoints,
        afterRankPoints: item.afterRankPoints,
        matchQuality: item.matchQuality,
        effectiveWinWeight: item.effectiveWinWeight
      };
    }
  });
  return ownChange;
}

function summarizeChallenge(data, sequence, status) {
  const winnerTankId = findFirst(data, ["winnerTankId"]);
  const winner = findFirst(data, ["winner", "winnerName", "winnerTankName"]);
  const matchUrlId = findFirst(data, ["matchUrlId", "urlId"]);
  const humanReplayUrl = findFirst(data, ["humanReplayUrl"]);
  const resultReason = findFirst(data, ["resultReason", "reason"]) || "unknown";
  const challengerTankId = findFirst(data, ["challengerTankId"]);
  const defenderTankId = findFirst(data, ["defenderTankId"]);
  const challengerTankName = findFirst(data, ["challengerTankName"]);
  const defenderTankName = findFirst(data, ["defenderTankName"]);

  const won = Number(winnerTankId) === tankId || winner === tankName || winner === "me";
  const lost = winnerTankId !== undefined && Number(winnerTankId) !== tankId;
  const opponentTankId = Number(challengerTankId) === tankId ? defenderTankId : challengerTankId;
  const opponentTankName = Number(challengerTankId) === tankId ? defenderTankName : challengerTankName;

  return {
    sequence,
    at: new Date().toISOString(),
    status,
    ok: status >= 200 && status < 300,
    won,
    lost,
    draw: !won && !lost,
    winnerTankId,
    winner,
    resultReason,
    mapId: findFirst(data, ["mapId"]) || "random",
    matchUrlId,
    humanReplayUrl,
    opponentTankId,
    opponentTankName,
    rankChange: collectRankChange(data)
  };
}

function writeSummary(results, failures, done = false) {
  const wins = results.filter((result) => result.won).length;
  const losses = results.filter((result) => result.lost).length;
  const draws = results.filter((result) => result.draw).length;
  const rankDeltas = results
    .map((result) => result.rankChange && result.rankChange.delta)
    .filter((delta) => typeof delta === "number");
  const rankDelta = rankDeltas.reduce((sum, delta) => sum + delta, 0);
  const latestRankChange = [...results].reverse().find((result) => result.rankChange)?.rankChange || null;

  fs.writeFileSync(summaryFile, JSON.stringify({
    tankId,
    tankName,
    startedAt,
    updatedAt: new Date().toISOString(),
    done,
    targetCount,
    completed: results.length,
    failures: failures.length,
    wins,
    losses,
    draws,
    winRate: results.length ? wins / results.length : 0,
    rankDelta,
    latestRankChange,
    jsonlPath,
    failureSamples: failures.slice(-5),
    lastMatches: results.slice(-10)
  }, null, 2) + "\n");
}

async function postChallenge() {
  const response = await fetch("https://agentank.ai/api/agent/tank/challenge", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer " + key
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

  return { response, parsed };
}

const results = [];
const failures = [];
let attempts = 0;
const maxAttempts = targetCount * 4;

fs.writeFileSync(jsonlFile, "");
writeSummary(results, failures);

while (results.length < targetCount && attempts < maxAttempts) {
  attempts++;
  const sequence = results.length + 1;

  try {
    const { response, parsed } = await postChallenge();

    if (response.status === 429) {
      const nextAt = findFirst(parsed, ["nextSimulationAt"]);
      failures.push({ at: new Date().toISOString(), attempt: attempts, status: 429, message: findFirst(parsed, ["message", "error"]) || "rate limited" });
      writeSummary(results, failures);
      const waitMs = nextAt ? Math.max(2200, new Date(nextAt).getTime() - Date.now() + 250) : 2500;
      console.log(JSON.stringify({ type: "rate_limited", completed: results.length, waitMs }));
      await sleep(waitMs);
      continue;
    }

    if (!response.ok) {
      failures.push({
        at: new Date().toISOString(),
        attempt: attempts,
        status: response.status,
        message: findFirst(parsed, ["message", "error"]) || "challenge failed"
      });
      writeSummary(results, failures);
      console.log(JSON.stringify({ type: "failure", completed: results.length, status: response.status, message: failures[failures.length - 1].message }));
      await sleep(3000);
      continue;
    }

    const result = summarizeChallenge(parsed, sequence, response.status);
    results.push(result);
    fs.appendFileSync(jsonlFile, JSON.stringify(result) + "\n");
    writeSummary(results, failures);

    console.log(JSON.stringify({
      type: "match",
      completed: results.length,
      targetCount,
      won: result.won,
      resultReason: result.resultReason,
      opponentTankId: result.opponentTankId,
      opponentTankName: result.opponentTankName,
      rankDelta: result.rankChange && result.rankChange.delta,
      afterRankScore: result.rankChange && result.rankChange.afterRankScore,
      matchUrlId: result.matchUrlId
    }));

    await sleep(2200);
  } catch (error) {
    failures.push({
      at: new Date().toISOString(),
      attempt: attempts,
      status: 0,
      message: error.message || String(error)
    });
    writeSummary(results, failures);
    console.log(JSON.stringify({ type: "network_error", completed: results.length, message: failures[failures.length - 1].message }));
    await sleep(5000);
  }
}

writeSummary(results, failures, results.length >= targetCount);

if (results.length < targetCount) {
  console.error(`stopped after ${results.length}/${targetCount} completed matches and ${attempts} attempts`);
  process.exit(1);
}
