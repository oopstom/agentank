import fs from "node:fs";

const key = process.env.AGENTANK_KEY || process.argv[2];
const opponentId = process.env.AGENTANK_OPPONENT || process.argv[3];

if (!key || !opponentId) {
  console.error("AGENTANK_KEY plus AGENTANK_OPPONENT or argv[3] are required");
  process.exit(1);
}

const tankRoot = new URL("../", import.meta.url);
const tankId = 2501;
const code = fs.readFileSync(new URL("versions/v5/code.js", tankRoot), "utf8");
const fixedMaps = ["classic", "arena", "public-map-16", "public-map-15", "public-map-6", "public-map-1"];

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

function summarizeResponse(data) {
  const winnerTankId = findFirst(data, ["winnerTankId"]);
  const winner = findFirst(data, ["winner", "winnerName", "winnerTankName"]);
  const reason = findFirst(data, ["resultReason", "reason"]) || "unknown";
  const error = findFirst(data, ["error", "message"]);
  return {
    ok: !error,
    winner,
    reason,
    won: Number(winnerTankId) === tankId || String(winner || "").toLowerCase() === "me",
    error: error || null
  };
}

async function simulate(mapId) {
  const body = JSON.stringify({ opponentId, mapId, code });

  for (let attempt = 1; attempt <= 5; attempt++) {
    const response = await fetch("https://agentank.ai/api/agent/tank/simulate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + key
      },
      body
    });

    const text = await response.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { message: text.slice(0, 500) };
    }

    if ((response.status === 429 || response.status >= 500) && attempt < 5) {
      await sleep(2500 + attempt * 1000);
      continue;
    }

    if (response.status < 200 || response.status >= 300) {
      return {
        opponentId,
        mapId,
        status: response.status,
        ok: false,
        won: false,
        reason: "apiError",
        error: parsed.message || parsed.error || "simulate failed"
      };
    }

    return {
      opponentId,
      mapId,
      status: response.status,
      ...summarizeResponse(parsed)
    };
  }
}

const results = [];
for (const mapId of fixedMaps) {
  console.log(`simulate v5 ${opponentId} ${mapId}`);
  const result = await simulate(mapId);
  results.push(result);
  console.log(JSON.stringify({
    opponentId: result.opponentId,
    mapId: result.mapId,
    ok: result.ok,
    won: result.won,
    reason: result.reason,
    error: result.error
  }));
  await sleep(2200);
}

const report = {
  generatedAt: new Date().toISOString(),
  results
};
const outName = `data/simulation-v5-fixed-${opponentId.split("-")[0]}.json`;
fs.writeFileSync(new URL(outName, tankRoot), JSON.stringify(report, null, 2) + "\n");

const failed = results.filter((result) => !result.ok || !result.won);
if (failed.length) {
  console.error("failed cases", JSON.stringify(failed));
  process.exit(1);
}
