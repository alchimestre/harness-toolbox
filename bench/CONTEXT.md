# bench

Harnesses that score a skill, agent or extension against planted cases. Runs spend subscription quota and take 10-40 s each.

## Inputs

Run every command from the repo root. Working: a case name (listed in the harness's `cases.md`), `provider/model:level`, a rep number.
Reference: `bench/overlay.yml` (`omp -p` with retries, model fallback, advisor off, no MCP servers loaded), the harness's own `README.md` or `cases.md`.

## Which bench

| Target | Folder | Run |
|---|---|---|
| `readonly-reviewer` | `review/` | `bench/review/run.sh <case> <model> <rep>`, then `python3 bench/review/score.py` |
| small roles (tools, commit, scout, task, explore, callers, expiry, guard) | `small/` | `bench/small/run.sh <case> <model> <rep>`, then `python3 bench/small/score.py` |
| `bench-runner` | `bench-runner/` | `bench/bench-runner/run.sh <scenario> <model> <rep>` |
| `git-chores` | `git-chores/` | `bench/git-chores/run.sh <case> <model> <rep>` |
| `omp-config` skill | `omp-config/` | `bench/omp-config/run.sh <case> <model> <rep>` |
| `repo-audit` | `repo-audit/` | `bench/repo-audit/run.sh <case> <model> <rep>` |
| `code` rule | `code-rule/` | `bench/code-rule/run.sh <case> <model> <rep>` |
| `writing` rule | `writing-rule/` | `bench/writing-rule/run.sh <case> <model> <rep>` |
| `ponytail-compatibility` skill | `ponytail-compat/` | `bench/ponytail-compat/run.sh <case> <model> <rep>` |
| `search-hang` skill | `search-hang/` | `bench/search-hang/run.sh <case> <model> <rep>`, then `python3 bench/search-hang/check.py <case> <run.jsonl> <wall.jsonl>` |
| `subagent-scheduler` | `scheduler/` | `python3 bench/scheduler/run.py seed > policy.md`, then `python3 bench/scheduler/run.py policy.md <out-dir> solo` |
| prompt training | `skillopt/` | needs `bench/.venv`; commands in the root README, Bench section |
| ai-factory prompts, music-agent | `ai-factory/`, `music-agent/` | cases only; trained through `skillopt/` |

## Check

Each scorer fails a run answered by a model other than the one requested. Fix the run, not the scorer.

## Outputs

Run results land in each harness's `runs/` folder, which is gitignored. `search-hang` writes to `bench/skillopt/runs/search-hang/` unless `RUN_TAG` is set.
