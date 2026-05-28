import fs from "node:fs";
import path from "node:path";

const dataDir = "second/data";
const start = process.argv[2] || "2026-05-27T07:05:00.000Z";
const sampleSize = Number(process.argv[3] || 100);
const generatedAt = new Date().toISOString();
const stamp = generatedAt.replace(/[:.]/g, "-");

const files = fs.readdirSync(dataDir)
  .filter((file) => /^random-challenges-2026-05-27T07-.*\.jsonl$/.test(file))
  .sort();

const rows = [];
const parseErrors = [];
for (const file of files) {
  const fullPath = path.join(dataDir, file);
  const text = fs.readFileSync(fullPath, "utf8").trim();
  if (!text) continue;

  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line);
      if (row.at >= start && row.matchUrlId) {
        rows.push({ ...row, sourceFile: file });
      }
    } catch (error) {
      parseErrors.push({ file, line: index + 1, message: error.message });
    }
  }
}

const byId = new Map();
for (const row of rows) {
  if (!byId.has(row.matchUrlId)) byId.set(row.matchUrlId, row);
}

const unique = [...byId.values()].sort((a, b) => a.at.localeCompare(b.at));
const sample = unique.slice(0, sampleSize);
const extras = unique.slice(sampleSize);

function increment(target, key, by = 1) {
  const safeKey = key || "unknown";
  target[safeKey] = (target[safeKey] || 0) + by;
}

function reasonText(reasons) {
  return Object.entries(reasons)
    .sort((a, b) => b[1] - a[1])
    .map(([key, value]) => `${key}: ${value}`)
    .join(", ") || "none";
}

function summarize(list) {
  const wins = list.filter((row) => row.won).length;
  const losses = list.filter((row) => row.lost).length;
  const draws = list.filter((row) => row.draw).length;
  const rankDelta = list.reduce((sum, row) => (
    sum + (typeof row.rankChange?.delta === "number" ? row.rankChange.delta : 0)
  ), 0);
  const byReason = {};
  const winsByReason = {};
  const lossesByReason = {};
  const byOpponent = {};

  for (const row of list) {
    increment(byReason, row.resultReason);
    if (row.won) increment(winsByReason, row.resultReason);
    if (row.lost) increment(lossesByReason, row.resultReason);

    const id = row.opponentTankId ?? "unknown";
    const name = row.opponentTankName || String(id);
    const key = `${name}#${id}`;
    const bucket = byOpponent[key] || {
      opponentTankId: id,
      opponentTankName: name,
      matches: 0,
      wins: 0,
      losses: 0,
      draws: 0,
      rankDelta: 0,
      reasons: {}
    };
    byOpponent[key] = bucket;
    bucket.matches++;
    if (row.won) bucket.wins++;
    else if (row.lost) bucket.losses++;
    else bucket.draws++;
    if (typeof row.rankChange?.delta === "number") bucket.rankDelta += row.rankChange.delta;
    increment(bucket.reasons, row.resultReason);
  }

  const opponents = Object.values(byOpponent);
  const topOpponents = opponents
    .sort((a, b) => b.matches - a.matches || b.losses - a.losses || a.rankDelta - b.rankDelta)
    .slice(0, 12);
  const topLossOpponents = opponents
    .filter((opponent) => opponent.losses > 0)
    .sort((a, b) => b.losses - a.losses || a.rankDelta - b.rankDelta)
    .slice(0, 12);
  const lastRankChange = [...list].reverse().find((row) => row.rankChange)?.rankChange || null;

  return {
    total: list.length,
    wins,
    losses,
    draws,
    winRate: list.length ? wins / list.length : 0,
    rankDelta,
    firstAt: list[0]?.at || null,
    lastAt: list[list.length - 1]?.at || null,
    latestRankScore: lastRankChange?.afterRankScore ?? null,
    latestRankTier: lastRankChange?.afterRankTier ?? null,
    latestRankDivision: lastRankChange?.afterRankDivision ?? null,
    latestRankPoints: lastRankChange?.afterRankPoints ?? null,
    byReason,
    winsByReason,
    lossesByReason,
    topOpponents,
    topLossOpponents
  };
}

const sampleSummary = summarize(sample);
const allSummary = summarize(unique);
const extraSummary = summarize(extras);

const report = {
  generatedAt,
  tank: { id: 2501, name: "Oopstom Second", codeVersion: "v5" },
  source: {
    startFilter: start,
    sourceFiles: files,
    parsedRows: rows.length,
    uniqueMatches: unique.length,
    parseErrors,
    note: "Statistics use the first chronological unique random challenge matches after the run started."
  },
  requestedSample: sampleSummary,
  extraAfterRequestedSample: extraSummary,
  allRecordedThisRun: allSummary,
  matches: sample,
  extraMatches: extras
};

const jsonPath = `second/data/v5-random-100-stat-${stamp}.json`;
const mdPath = `second/data/v5-random-100-stat-${stamp}.md`;
fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2) + "\n");

const pct = (value) => `${(value * 100).toFixed(1)}%`;
const opponentRows = sampleSummary.topLossOpponents.slice(0, 8)
  .map((opponent) => `| ${opponent.opponentTankName}#${opponent.opponentTankId} | ${opponent.matches} | ${opponent.wins}-${opponent.losses}-${opponent.draws} | ${opponent.rankDelta} | ${reasonText(opponent.reasons)} |`)
  .join("\n");

const markdown = `# v5 Random 100 Battle Statistics

Generated: ${generatedAt}

## Requested 100-match sample

- Matches: ${sampleSummary.total}
- Record: ${sampleSummary.wins}W / ${sampleSummary.losses}L / ${sampleSummary.draws}D
- Win rate: ${pct(sampleSummary.winRate)}
- Rank delta: ${sampleSummary.rankDelta}
- Latest rank score at sample end: ${sampleSummary.latestRankScore}
- Window: ${sampleSummary.firstAt} to ${sampleSummary.lastAt}
- Result reasons: ${reasonText(sampleSummary.byReason)}
- Win reasons: ${reasonText(sampleSummary.winsByReason)}
- Loss reasons: ${reasonText(sampleSummary.lossesByReason)}

## Top loss opponents in sample

| Opponent | Matches | W-L-D | Rank delta | Reasons |
|---|---:|---:|---:|---|
${opponentRows}

## Extra recorded matches

The automation recorded ${extras.length} additional unique matches after the first ${sampleSize}. This happened because retry handling around PowerShell JSON decoding launched real battles before rejecting a few malformed-name summaries.

- All recorded this run: ${allSummary.total}
- All-recorded record: ${allSummary.wins}W / ${allSummary.losses}L / ${allSummary.draws}D
- All-recorded win rate: ${pct(allSummary.winRate)}
- All-recorded rank delta: ${allSummary.rankDelta}
- Latest rank score after all recorded matches: ${allSummary.latestRankScore}
`;

fs.writeFileSync(mdPath, markdown);
console.log(JSON.stringify({
  jsonPath,
  mdPath,
  sample: sampleSummary,
  extras: extras.length,
  all: allSummary
}, null, 2));
