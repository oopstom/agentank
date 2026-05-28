import fs from "node:fs";
import dns from "node:dns";

dns.setDefaultResultOrder("ipv4first");

const key = process.env.AGENTANK_KEY;
const command = process.argv[2];
const tankId = 2381;
const tankName = "oopstom first";
const tankRoot = new URL("../", import.meta.url);
const dataDir = new URL("data/", tankRoot);

if (!key) {
  console.error("AGENTANK_KEY is required");
  process.exit(1);
}

if (!command) {
  console.error("usage: node first/tools/agent-first.mjs <snapshot|matches|agent-summaries|simulate|publish|challenge> ...");
  process.exit(1);
}

fs.mkdirSync(dataDir, { recursive: true });

const apiBase = "https://agentank.ai";

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readText(pathOrUrl) {
  return fs.readFileSync(pathOrUrl, "utf8");
}

function dataUrl(name) {
  return new URL(name, dataDir);
}

function writeJson(name, value) {
  fs.writeFileSync(dataUrl(name), JSON.stringify(value, null, 2) + "\n");
  return `first/data/${name}`;
}

function writeText(name, value) {
  fs.writeFileSync(dataUrl(name), value);
  return `first/data/${name}`;
}

async function request(path, options = {}) {
  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer " + key,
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

function codeFromTankResponse(data) {
  const latest = data.latestCode || data.code || {};
  if (typeof latest === "string") return latest;
  const branchCode = data.codeBranches?.find((branch) => branch?.hasCode && typeof branch.code === "string")?.code;
  return latest.code || latest.source || latest.content || latest.javascript || branchCode || "";
}

function summarizeTank(data) {
  const latest = data.latestCode || data.code || {};
  const latestIsString = typeof latest === "string";
  return {
    generatedAt: new Date().toISOString(),
    tank: {
      id: data.tank?.id,
      name: data.tank?.name,
      skillType: data.tank?.skillType,
      rankScore: data.tank?.rankScore,
      rankTier: data.tank?.rankTier,
      rankDivision: data.tank?.rankDivision,
      rankPoints: data.tank?.rankPoints
    },
    skill: data.skill,
    latestCode: {
      id: latestIsString ? undefined : latest.id,
      version: latestIsString ? data.codeBranches?.find((branch) => branch?.branch === "main")?.version : latest.version,
      hash: latestIsString ? data.codeBranches?.find((branch) => branch?.branch === "main")?.codeHash : latest.hash,
      createdAt: latestIsString ? undefined : latest.createdAt,
      updatedAt: latestIsString ? data.codeBranches?.find((branch) => branch?.branch === "main")?.updatedAt : latest.updatedAt,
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

function ownRankChange(match) {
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

function summarizeMatch(match, index) {
  const winnerTankId = findFirst(match, ["winnerTankId"]);
  const winnerName = findFirst(match, ["winnerTankName", "winnerName", "winner"]);
  const challengerTankId = findFirst(match, ["challengerTankId"]);
  const defenderTankId = findFirst(match, ["defenderTankId"]);
  const challengerTankName = findFirst(match, ["challengerTankName"]);
  const defenderTankName = findFirst(match, ["defenderTankName"]);
  const ownIsChallenger = Number(challengerTankId) === tankId;
  const opponentTankId = ownIsChallenger ? defenderTankId : challengerTankId;
  const opponentTankName = ownIsChallenger ? defenderTankName : challengerTankName;
  const reason = findFirst(match, ["resultReason", "reason"]) || "unknown";
  const codeVersion = findFirst(match, ["codeVersion", "challengerCodeVersion", "defenderCodeVersion"]);

  const won = Number(winnerTankId) === tankId || winnerName === tankName || winnerName === "me";
  const lost = winnerTankId !== undefined && !won;

  return {
    index,
    matchId: findFirst(match, ["id", "matchId"]),
    matchUrlId: findFirst(match, ["matchUrlId", "urlId"]),
    createdAt: findFirst(match, ["createdAt", "startedAt", "completedAt"]),
    won,
    lost,
    draw: !won && !lost,
    reason,
    winnerTankId,
    winnerName,
    opponentTankId,
    opponentTankName,
    mapId: findFirst(match, ["mapId"]),
    codeVersion,
    rankChange: ownRankChange(match)
  };
}

function increment(map, key) {
  const normalized = key === undefined || key === null || key === "" ? "unknown" : String(key);
  map[normalized] = (map[normalized] || 0) + 1;
}

function summarizeMatches(raw, label) {
  const matches = Array.isArray(raw) ? raw : raw.matches || raw.data || raw.results || [];
  const rows = matches.map((match, index) => summarizeMatch(match, index + 1));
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
    byVersion: {},
    recent: rows.slice(0, 20)
  };

  for (const row of rows) {
    increment(summary.byReason, row.reason);
    increment(summary.byOpponent, `${row.opponentTankName || "unknown"}#${row.opponentTankId || "unknown"}`);
    if (row.lost) increment(summary.lossesByOpponent, `${row.opponentTankName || "unknown"}#${row.opponentTankId || "unknown"}`);
    increment(summary.byVersion, row.codeVersion);
  }

  return { matches, rows, summary };
}

function summarizeBattleResponse(data, sequence, status) {
  const winnerTankId = findFirst(data, ["winnerTankId"]);
  const winnerName = findFirst(data, ["winnerTankName", "winnerName", "winner"]);
  const challengerTankId = findFirst(data, ["challengerTankId"]);
  const defenderTankId = findFirst(data, ["defenderTankId"]);
  const challengerTankName = findFirst(data, ["challengerTankName"]);
  const defenderTankName = findFirst(data, ["defenderTankName"]);
  const ownIsChallenger = Number(challengerTankId) === tankId;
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
    matchUrlId: findFirst(data, ["matchUrlId", "urlId"]),
    humanReplayUrl: findFirst(data, ["humanReplayUrl"]),
    opponentTankId: ownIsChallenger ? defenderTankId : challengerTankId,
    opponentTankName: ownIsChallenger ? defenderTankName : challengerTankName,
    rankChange: ownRankChange(data)
  };
}

function sanitizePublishResult(result) {
  return {
    generatedAt: new Date().toISOString(),
    tank: {
      id: result.tank?.id,
      name: result.tank?.name,
      codeVersion: result.tank?.codeVersion,
      codeHash: result.tank?.codeHash,
      submittedBy: result.tank?.submittedBy,
      rankScore: result.tank?.rankScore,
      rankTier: result.tank?.rankTier,
      rankDivision: result.tank?.rankDivision,
      rankPoints: result.tank?.rankPoints,
      wins: result.tank?.wins,
      losses: result.tank?.losses,
      draws: result.tank?.draws,
      skillType: result.tank?.skillType,
      updatedAt: result.tank?.updatedAt
    },
    version: {
      id: result.version?.id,
      tankId: result.version?.tankId,
      branch: result.version?.branch,
      version: result.version?.version,
      codeHash: result.version?.codeHash,
      notes: result.version?.notes,
      submittedBy: result.version?.submittedBy,
      createdAt: result.version?.createdAt,
      codeLength: typeof result.version?.code === "string" ? result.version.code.length : undefined
    }
  };
}

function resultFromSimulation(data, version, testCase, status) {
  const result = summarizeBattleResponse(data, 0, status);
  return {
    version,
    opponentId: testCase.opponentId,
    mapId: testCase.mapId,
    randomRun: testCase.randomRun,
    group: testCase.group,
    status,
    ok: status >= 200 && status < 300,
    won: result.won,
    lost: result.lost,
    draw: result.draw,
    resultReason: result.resultReason,
    winnerTankId: result.winnerTankId,
    winnerName: result.winnerName,
    matchUrlId: result.matchUrlId,
    framesTotal: findFirst(data, ["framesTotal"]),
    error: null
  };
}

function simulationCases() {
  const bots = ["nova-scout", "azure-hunter", "crimson-bastion"];
  const maps = ["classic", "arena", "public-map-16", "public-map-15", "public-map-6", "public-map-1"];
  const cases = [];
  for (const opponentId of bots) {
    for (const mapId of maps) {
      cases.push({ opponentId, mapId, group: opponentId });
    }
    for (let randomRun = 1; randomRun <= 3; randomRun++) {
      cases.push({ opponentId, mapId: "random", randomRun, group: opponentId });
    }
  }
  return cases;
}

function summarizeSimulation(results) {
  const summary = {};
  for (const result of results) {
    const bucket = summary[result.version] || {
      total: 0,
      wins: 0,
      losses: 0,
      draws: 0,
      failed: 0,
      crashOrRuntimeLosses: 0,
      byGroup: {}
    };
    summary[result.version] = bucket;
    bucket.total++;
    if (!result.ok) bucket.failed++;
    if (result.won) bucket.wins++;
    else if (result.lost) bucket.losses++;
    else bucket.draws++;
    if (!result.won && (result.resultReason === "crashed" || result.resultReason === "runTime")) {
      bucket.crashOrRuntimeLosses++;
    }

    const group = bucket.byGroup[result.group] || { total: 0, wins: 0, losses: 0, draws: 0, failed: 0 };
    bucket.byGroup[result.group] = group;
    group.total++;
    if (!result.ok) group.failed++;
    if (result.won) group.wins++;
    else if (result.lost) group.losses++;
    else group.draws++;
  }
  return summary;
}

function evaluateGate(summary, versions) {
  if (versions.length < 2) return { passed: true, reasons: ["single-version smoke test"] };
  const baselineLabel = versions[0].label;
  const candidateLabel = versions[versions.length - 1].label;
  const baseline = summary[baselineLabel];
  const candidate = summary[candidateLabel];
  const reasons = [];

  if (!baseline || !candidate) reasons.push("missing baseline or candidate summary");
  if (candidate?.failed) reasons.push("candidate had API/runtime failures");
  if (baseline && candidate && candidate.wins < baseline.wins) reasons.push("candidate won fewer cases than baseline");
  if (baseline && candidate && candidate.crashOrRuntimeLosses > baseline.crashOrRuntimeLosses) {
    reasons.push("candidate increased crash/runtime losses");
  }
  if (baseline && candidate && candidate.wins === baseline.wins && candidate.losses > baseline.losses) {
    reasons.push("candidate added losses without adding wins");
  }
  return { passed: reasons.length === 0, baseline: baselineLabel, candidate: candidateLabel, reasons };
}

async function snapshot() {
  const raw = await request("/api/agent/tank");
  const summary = summarizeTank(raw);
  const now = stamp();
  const summaryPath = writeJson(`live-tank-${now}.json`, summary);
  const latestPath = writeJson("live-tank-latest.json", summary);
  const code = codeFromTankResponse(raw);
  let codePath = null;
  let latestCodePath = null;
  if (code) {
    codePath = writeText(`live-latest-code-${now}.js`, code.endsWith("\n") ? code : code + "\n");
    latestCodePath = writeText("live-latest-code.js", code.endsWith("\n") ? code : code + "\n");
  }
  console.log(JSON.stringify({ type: "snapshot", summaryPath, latestPath, codePath, latestCodePath, summary }, null, 2));
}

async function matchesCommand() {
  const limit = Number(process.argv[3] || 100);
  const offset = Number(process.argv[4] || 0);
  const raw = await request(`/api/agent/tank/matches?limit=${limit}&offset=${offset}`);
  const now = stamp();
  const { rows, summary } = summarizeMatches(raw, `recent-${limit}-offset-${offset}`);
  const rawPath = writeJson(`matches-raw-${now}.json`, raw);
  const rowsPath = writeJson(`matches-rows-${now}.json`, rows);
  const summaryPath = writeJson(`matches-summary-${now}.json`, summary);
  writeJson("matches-rows-latest.json", rows);
  writeJson("matches-latest-summary.json", summary);
  console.log(JSON.stringify({ type: "matches", rawPath, rowsPath, summaryPath, summary }, null, 2));
}

async function agentSummariesCommand() {
  const rowsFile = process.argv[3] || "first/data/matches-rows-latest.json";
  const count = Number(process.argv[4] || 20);
  const onlyLosses = process.argv.includes("--losses");
  const rows = JSON.parse(readText(rowsFile))
    .filter((row) => row.matchUrlId)
    .filter((row) => !onlyLosses || row.lost)
    .slice(0, count);

  const summaries = [];
  for (const row of rows) {
    const response = await fetch(`${apiBase}/api/matches/${row.matchUrlId}/agent.json`, {
      headers: { "Authorization": "Bearer " + key }
    });
    const text = await response.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { message: text.slice(0, 500) };
    }
    summaries.push({
      row,
      status: response.status,
      ok: response.ok,
      summary: parsed
    });
    console.log(JSON.stringify({
      type: "agent_summary",
      matchUrlId: row.matchUrlId,
      ok: response.ok,
      status: response.status,
      won: row.won,
      reason: row.reason,
      opponentTankName: row.opponentTankName
    }));
    await sleep(250);
  }

  const path = writeJson(`agent-summaries-${stamp()}.json`, summaries);
  writeJson("agent-summaries-latest.json", summaries);
  console.log(JSON.stringify({ type: "agent_summaries_done", path, total: summaries.length }, null, 2));
}

async function simulateCommand() {
  const pairs = process.argv.slice(3);
  if (pairs.length < 2 || pairs.length % 2 !== 0) {
    console.error("usage: node first/tools/agent-first.mjs simulate <label> <codeFile> [<label> <codeFile> ...]");
    process.exit(1);
  }

  const versions = [];
  for (let i = 0; i < pairs.length; i += 2) {
    versions.push({ label: pairs[i], code: readText(pairs[i + 1]) });
  }

  const cases = simulationCases();
  const results = [];

  for (const version of versions) {
    for (const testCase of cases) {
      const label = `${version.label} ${testCase.opponentId} ${testCase.mapId}${testCase.randomRun ? "#" + testCase.randomRun : ""}`;
      console.log(JSON.stringify({ type: "simulate_start", label }));

      for (let attempt = 1; attempt <= 4; attempt++) {
        try {
          const response = await fetch(`${apiBase}/api/agent/tank/simulate`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": "Bearer " + key
            },
            body: JSON.stringify({
              opponentId: testCase.opponentId,
              mapId: testCase.mapId,
              code: version.code
            })
          });
          const text = await response.text();
          let parsed;
          try {
            parsed = JSON.parse(text);
          } catch {
            parsed = { message: text.slice(0, 500) };
          }

          if (response.status === 429 && attempt < 4) {
            const nextAt = findFirst(parsed, ["nextSimulationAt"]);
            const waitMs = nextAt ? Math.max(2200, new Date(nextAt).getTime() - Date.now() + 250) : 2500;
            console.log(JSON.stringify({ type: "rate_limited", waitMs }));
            await sleep(waitMs);
            continue;
          }

          if (!response.ok) {
            results.push({
              version: version.label,
              ...testCase,
              status: response.status,
              ok: false,
              won: false,
              lost: true,
              draw: false,
              resultReason: "apiError",
              error: findFirst(parsed, ["message", "error"]) || `HTTP ${response.status}`
            });
          } else {
            results.push(resultFromSimulation(parsed, version.label, testCase, response.status));
          }
          console.log(JSON.stringify(results[results.length - 1]));
          break;
        } catch (error) {
          if (attempt === 4) {
            results.push({
              version: version.label,
              ...testCase,
              status: 0,
              ok: false,
              won: false,
              lost: true,
              draw: false,
              resultReason: "networkError",
              error: error.message || String(error)
            });
            console.log(JSON.stringify(results[results.length - 1]));
          } else {
            await sleep(2500 * attempt);
          }
        }
      }
      await sleep(2200);
    }
  }

  const summary = summarizeSimulation(results);
  const gate = evaluateGate(summary, versions);
  const report = {
    generatedAt: new Date().toISOString(),
    tank: { id: tankId, name: tankName },
    versions: versions.map((version) => ({ label: version.label, codeLength: version.code.length })),
    cases,
    summary,
    gate,
    results
  };
  const reportPath = writeJson(`simulation-report-${stamp()}.json`, report);
  writeJson("simulation-report-latest.json", report);
  console.log(JSON.stringify({ type: "simulation_done", reportPath, gate, summary }, null, 2));
}

async function publishCommand() {
  const codeFile = process.argv[3];
  const notes = process.argv.slice(4).join(" ") || "Codex iterative strategy update";
  if (!codeFile) {
    console.error("usage: node first/tools/agent-first.mjs publish <codeFile> [notes]");
    process.exit(1);
  }

  const code = readText(codeFile);
  const result = await request("/api/agent/tank/code", {
    method: "POST",
    body: JSON.stringify({
      code,
      notes,
      submittedBy: "Codex"
    })
  });
  const sanitized = sanitizePublishResult(result);
  const path = writeJson(`publish-result-${stamp()}.json`, sanitized);
  writeJson("publish-result-latest.json", sanitized);
  console.log(JSON.stringify({ type: "publish", path, result: sanitized }, null, 2));
}

async function challengeCommand() {
  const targetCount = Number(process.argv[3] || 100);
  if (!Number.isFinite(targetCount) || targetCount <= 0) {
    console.error("challenge count must be a positive number");
    process.exit(1);
  }

  const optionArgs = process.argv.slice(4);
  function numberOption(name, fallback) {
    const prefix = `--${name}=`;
    const arg = optionArgs.find((value) => value.startsWith(prefix));
    if (!arg) return fallback;
    const parsed = Number(arg.slice(prefix.length));
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  const minBeforeStop = numberOption("min", 10);
  const stopLoss = numberOption("stop-loss", Number.NEGATIVE_INFINITY);
  const maxLosses = numberOption("max-losses", Number.POSITIVE_INFINITY);

  const startedAt = new Date().toISOString();
  const safeStamp = startedAt.replace(/[:.]/g, "-");
  const jsonlPath = `random-challenges-${safeStamp}.jsonl`;
  const jsonlFile = dataUrl(jsonlPath);
  const latestPath = dataUrl("random-challenges-latest.json");
  const results = [];
  const failures = [];
  let attempts = 0;
  let stopReason = null;
  const maxAttempts = targetCount * 4;

  fs.writeFileSync(jsonlFile, "");

  function writeSummary(done = false) {
    const wins = results.filter((result) => result.won).length;
    const losses = results.filter((result) => result.lost).length;
    const draws = results.filter((result) => result.draw).length;
    const rankDelta = results.reduce((sum, result) => sum + (typeof result.rankChange?.delta === "number" ? result.rankChange.delta : 0), 0);
    fs.writeFileSync(latestPath, JSON.stringify({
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
      stopReason,
      guard: {
        minBeforeStop,
        stopLoss,
        maxLosses
      },
      jsonlPath: `first/data/${jsonlPath}`,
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

      const result = summarizeBattleResponse(parsed, sequence, response.status);
      results.push(result);
      fs.appendFileSync(jsonlFile, JSON.stringify(result) + "\n");
      writeSummary();
      console.log(JSON.stringify({
        type: "match",
        completed: results.length,
        targetCount,
        won: result.won,
        resultReason: result.resultReason,
        opponentTankId: result.opponentTankId,
        opponentTankName: result.opponentTankName,
        rankDelta: result.rankChange?.delta,
        afterRankScore: result.rankChange?.afterRankScore,
        matchUrlId: result.matchUrlId
      }));
      const wins = results.filter((entry) => entry.won).length;
      const losses = results.filter((entry) => entry.lost).length;
      const rankDelta = results.reduce((sum, entry) => sum + (typeof entry.rankChange?.delta === "number" ? entry.rankChange.delta : 0), 0);
      if (results.length >= minBeforeStop && rankDelta <= stopLoss) {
        stopReason = `rankDelta ${rankDelta} <= stop-loss ${stopLoss}`;
        writeSummary(false);
        console.log(JSON.stringify({ type: "guard_stop", completed: results.length, wins, losses, rankDelta, stopReason }));
        break;
      }
      if (results.length >= minBeforeStop && losses >= maxLosses) {
        stopReason = `losses ${losses} >= max-losses ${maxLosses}`;
        writeSummary(false);
        console.log(JSON.stringify({ type: "guard_stop", completed: results.length, wins, losses, rankDelta, stopReason }));
        break;
      }
      await sleep(2200);
    } catch (error) {
      failures.push({ at: new Date().toISOString(), attempt: attempts, status: 0, message: error.message || String(error) });
      writeSummary();
      console.log(JSON.stringify({ type: "network_error", completed: results.length, message: failures[failures.length - 1].message }));
      await sleep(5000);
    }
  }

  writeSummary(results.length >= targetCount);
  if (stopReason) return;
  if (results.length < targetCount) {
    console.error(`stopped after ${results.length}/${targetCount} completed matches and ${attempts} attempts`);
    process.exit(1);
  }
}

try {
  if (command === "snapshot") await snapshot();
  else if (command === "matches") await matchesCommand();
  else if (command === "agent-summaries") await agentSummariesCommand();
  else if (command === "simulate") await simulateCommand();
  else if (command === "publish") await publishCommand();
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
