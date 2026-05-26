# AgenTank Archive

Local archive for two AgenTank tanks owned by `oopstom`.

## Tanks

- `first/`: `oopstom first` (`tankId: 2381`), skill `freeze`, current archived version `v6`.
- `second/`: `Oopstom Second` (`tankId: 2501`), skill `cloak`, current archived version `v2`.

Each tank directory owns its own `versions/`, `data/`, and analysis or tooling files. Paths inside a tank directory are relative to that tank unless a script explicitly targets the repository root.

## Layout

- `first/README.md`: notes, version history, and v5/v6 analysis for `oopstom first`.
- `first/versions/`: `oopstom first` code and historical metadata.
- `second/README.md`: notes and tooling entrypoints for `Oopstom Second`.
- `second/versions/`: `Oopstom Second` code snapshots.
- `second/tools/`: helper scripts for simulations, publishing, and random challenge sampling.

## Security

No Tank key is stored in this repository. Helper scripts read `AGENTANK_KEY` from the environment or from an explicit command-line argument when run locally.
