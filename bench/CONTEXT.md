# bench

Harnesses that score a skill, agent or extension against planted cases. Runs spend subscription quota and take 10-40 s each.

## Inputs

Working: a case name, `provider/model:level`, a rep number.
Reference: `bench/overlay.yml` (`omp -p` with retries, model fallback, advisor off), the harness's own `README.md` or `cases.md`.

## Which bench

| Target | Folder | Run |
|---|---|---|
| `readonly-reviewer` | `review/` | `review/run.sh <case> <model> <rep>`, then `python3 review/score.py` |
| small roles (tools, commit, scout, task, explore, callers, expiry, guard) | `small/` | `small/run.sh <case> <model> <rep>`, then `python3 small/score.py` |
| `bench-runner` | `bench-runner/` | `bench-runner/run.sh` |
| `git-chores` | `git-chores/` | `git-chores/run.sh` |
| `omp-config` skill | `omp-config/` | `omp-config/run.sh` |
| `repo-audit` | `repo-audit/` | `repo-audit/run.sh` |
| `code` rule | `code-rule/` | `code-rule/run.sh` |
| `writing` rule | `writing-rule/` | `writing-rule/run.sh` |
| `ponytail-compatibility` skill | `ponytail-compat/` | see `ponytail-compat/README.md` |
| `search-hang` skill | `search-hang/` | see `search-hang/README.md` |
| `subagent-scheduler` | `scheduler/` | see `scheduler/README.md` |
| prompt training | `skillopt/` | needs `bench/.venv`; commands in the root README, Bench section |
| ai-factory prompts, music-agent | `ai-factory/`, `music-agent/` | cases only; trained through `skillopt/` |

## Check

Each scorer fails a run answered by a model other than the one requested. Fix the run, not the scorer.

## Outputs

Run results land in each harness's `runs/` folder, which is gitignored.
