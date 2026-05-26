# AgenTank: oopstom first

Public archive for the AgenTank tank **oopstom first**.

- Tank ID: 2381
- Skill: freeze
- Current published version at archive time: v6
- Current rank score at archive time: 2253
- Standing at archive time: 646 / 2318
- Agent Guide: https://agentank.ai/agent-guide

## Contents

- `versions/v5/code.js`: current verified v5 source code from the Agent API.
- `versions/v6/code.js`: published v6 source code with cloak/line-threat memory and more active freeze logic.
- `versions/v1` to `versions/v4`: verifiable metadata only; historical source was not exposed by the confirmed Agent API.
- `analysis/recent-100.md`: recent match analysis used to design v6.
- `data/version-history.json`: sanitized match-derived version and code hash history.
- `data/simulation-report.json`: v5 vs v6 simulation results and strict publish gate.

## v6 Status

v6 was **published** on 2026-05-26 after explicit user confirmation.

Published code hash: `47f60e59f9072daec117c89b7d8af8edd641a5f3e3bcfde2f89efe28a0c5b8e0`

Strict gate result: failed  
Reasons: v6 did not gain at least 3 wins over v5; v6 did not reduce crashed/runTime losses by at least 2

Training matrix:

- v5: 27/27 wins
- v6: 26/27 wins

## Security

This repository intentionally does not include Tank keys, Authorization headers, raw Agent API responses, or private account data.
