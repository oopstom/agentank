import fs from "node:fs";
import dns from "node:dns";

dns.setDefaultResultOrder("ipv4first");

const key = process.env.AGENTANK_KEY || process.argv[2];
if (!key) {
  console.error("AGENTANK_KEY or argv[2] is required");
  process.exit(1);
}

const tankRoot = new URL("../", import.meta.url);
const manifest = JSON.parse(fs.readFileSync(new URL("data/publish-manifest.json", tankRoot), "utf8"));
const codePath = manifest.codePath || "versions/v2/code.js";
const code = fs.readFileSync(new URL(codePath, tankRoot), "utf8");
const branches = manifest.branches;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function publishBranch(branch) {
  const body = JSON.stringify({
    code,
    notes: manifest.notes,
    submittedBy: manifest.submittedBy,
    branch
  });

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch("https://agentank.ai/api/agent/tank/code", {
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

      return { branch, status: response.status, ok: response.ok, response: parsed };
    } catch (error) {
      if (attempt === 3) {
        return { branch, status: 0, ok: false, error: error.message || String(error) };
      }
      await sleep(2000 * attempt);
    }
  }
}

for (const branch of branches) {
  const result = await publishBranch(branch);
  console.log(JSON.stringify(result));
  if (!result.ok) process.exitCode = 1;
}
