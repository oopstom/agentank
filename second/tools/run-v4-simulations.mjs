import fs from "node:fs";

const key = process.env.AGENTANK_KEY || process.argv[2];
if (!key) {
  console.error("AGENTANK_KEY or argv[2] is required");
  process.exit(1);
}

const tankId = 2501;
const tankName = "Oopstom Second";
const tankRoot = new URL("../", import.meta.url);
const versions = [
  { label: "v3", code: fs.readFileSync(new URL("versions/v3/code.js", tankRoot), "utf8") },
  { label: "v4", code: fs.readFileSync(new URL("versions/v4/code.js", tankRoot), "utf8") }
];

const bots = ["nova-scout", "azure-hunter", "crimson-bastion"];
const fixedMaps = ["classic", "arena", "public-map-16", "public-map-15", "public-map-6", "public-map-1"];
const cases = [];

for (const opponentId of bots) {
  for (const mapId of fixedMaps) {
    cases.push({ opponentId, mapId, group: opponentId });
  }
  for (let i = 1; i <= 3; i++) {
    cases.push({ opponentId, mapId: "random", randomRun: i, group: opponentId });
  }
}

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

function hasOwnCloakUse(data) {
  let used = false;
  walk(data, (item) => {
    if (used) return;
    if (item.event === "skill_cast" && item.skill === "cloak") {
      const tank = String(item.tank || "").toLowerCase();
      if (!tank || tank === "me" || tank === tankName.toLowerCase()) used = true;
    }
    if (item.type === "skill" && item.action === "cast" && item.skillType === "cloak" && (item.by === 0 || item.by === "me" || item.by === undefined)) {
      used = true;
    }
    if (typeof item.skillUsed === "number" && item.skillUsed > 0 && item.diagnosis !== "never used its skill") {
      used = true;
    }
  });
  return used;
}

function summarizeResponse(data) {
  const winnerTankId = findFirst(data, ["winnerTankId"]);
  const winner = findFirst(data, ["winner", "winnerName", "winnerTankName"]);
  const resultReason = findFirst(data, ["resultReason", "reason"]) || "unknown";
  const error = findFirst(data, ["error", "message"]);
  let won = false;

  if (winnerTankId !== undefined && Number(winnerTankId) === tankId) {
    won = true;
  } else if (typeof winner === "string") {
    const normalizedWinner = winner.toLowerCase();
    won = winner === tankName || normalizedWinner === "me" || normalizedWinner === "challenger" || normalizedWinner === "player";
  }

  return {
    ok: !error,
    won,
    winnerTankId,
    winner,
    resultReason,
    framesTotal: findFirst(data, ["framesTotal"]),
    usedCloak: hasOwnCloakUse(data),
    error: error || null
  };
}

async function simulate(version, testCase) {
  const body = JSON.stringify({
    opponentId: testCase.opponentId,
    mapId: testCase.mapId,
    code: version.code
  });

  for (let attempt = 1; attempt <= 4; attempt++) {
    const response = await fetch("https://agentank.ai/api/agent/tank/simulate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + key
      },
      body
    });

    const responseText = await response.text();
    let parsed;
    try {
      parsed = JSON.parse(responseText);
    } catch {
      parsed = { message: responseText.slice(0, 500) };
    }

    if (response.status === 429 && attempt < 4) {
      await sleep(2400);
      continue;
    }

    if (response.status < 200 || response.status >= 300) {
      return {
        version: version.label,
        ...testCase,
        status: response.status,
        ok: false,
        won: false,
        usedCloak: false,
        resultReason: "apiError",
        error: parsed.message || parsed.error || "simulate failed"
      };
    }

    return {
      version: version.label,
      ...testCase,
      status: response.status,
      ...summarizeResponse(parsed)
    };
  }
}

function summarize(results) {
  const summary = {};
  for (const result of results) {
    const bucket = summary[result.version] || {
      total: 0,
      wins: 0,
      losses: 0,
      failed: 0,
      crashOrRuntimeLosses: 0,
      cloakUses: 0,
      byGroup: {}
    };
    summary[result.version] = bucket;

    bucket.total++;
    if (!result.ok) bucket.failed++;
    if (result.usedCloak) bucket.cloakUses++;
    if (result.won) bucket.wins++;
    else {
      bucket.losses++;
      if (result.resultReason === "crashed" || result.resultReason === "runTime") {
        bucket.crashOrRuntimeLosses++;
      }
    }

    const group = bucket.byGroup[result.group] || { total: 0, wins: 0, losses: 0, failed: 0, cloakUses: 0 };
    bucket.byGroup[result.group] = group;
    group.total++;
    if (!result.ok) group.failed++;
    if (result.usedCloak) group.cloakUses++;
    if (result.won) group.wins++;
    else group.losses++;
  }
  return summary;
}

function evaluateGate(summary) {
  const candidate = summary.v4;
  const reasons = [];
  if (!summary.v3 || !candidate) reasons.push("missing v3 or v4 summary");
  if (candidate && candidate.failed > 0) reasons.push("v4 had API/runtime failures");
  if (summary.v3 && candidate && candidate.wins < summary.v3.wins) reasons.push("v4 won fewer cases than v3");
  if (summary.v3 && candidate) {
    const baseAzure = summary.v3.byGroup["azure-hunter"] || { wins: 0 };
    const candidateAzure = candidate.byGroup["azure-hunter"] || { wins: 0 };
    if (candidateAzure.wins < baseAzure.wins) reasons.push("v4 regressed against azure-hunter");
  }
  if (candidate && candidate.cloakUses === 0) reasons.push("v4 did not visibly use cloak in the suite");
  return { passed: reasons.length === 0, reasons };
}

const results = [];
for (const version of versions) {
  for (const testCase of cases) {
    const label = `${version.label} ${testCase.opponentId} ${testCase.mapId}${testCase.randomRun ? "#" + testCase.randomRun : ""}`;
    console.log("simulate", label);
    const result = await simulate(version, testCase);
    results.push(result);
    console.log(JSON.stringify({
      version: result.version,
      opponentId: result.opponentId,
      mapId: result.mapId,
      randomRun: result.randomRun,
      ok: result.ok,
      won: result.won,
      usedCloak: result.usedCloak,
      resultReason: result.resultReason,
      error: result.error
    }));
    await sleep(2200);
  }
}

const summary = summarize(results);
const gate = evaluateGate(summary);
const report = {
  generatedAt: new Date().toISOString(),
  tank: {
    id: tankId,
    name: tankName,
    baseCodeVersion: 3,
    baseCodeHash: "f561b95ef0ac586bb44beb67dd0056fd3f2d5e863c81fde3f9cf510b35470fbf",
    candidate: "v4"
  },
  gate,
  summary,
  results
};

fs.writeFileSync(new URL("data/simulation-report-v4.json", tankRoot), JSON.stringify(report, null, 2) + "\n");
console.log("gate", JSON.stringify(gate));
