# bench

Harnesses that score a skill, agent or extension against planted cases. Runs spend subscription quota and take 10-40 s each.

## Inputs

Working: a case name (listed in the harness's `cases.md`), `provider/model:level`, a rep number.
Reference: `bench/overlay.yml` (`omp -p` with retries, model fallback, advisor off), the harness's own `README.md` or `cases.md`.

## Which bench

| Target | Folder | Run |
|---|---|---|
| `readonly-reviewer` | `review/` | `review/run.sh <case> <model> <rep>`, then `python3 review/score.py` |
| small roles (tools, commit, scout, task, explore, callers, expiry, guard) | `small/` | `small/run.sh <case> <model> <rep>`, then `python3 small/score.py` |
| `bench-runner` | `bench-runner/` | `bench-runner/run.sh <scenario> <model> <rep>` |
| `git-chores` | `git-chores/` | `git-chores/run.sh <case> <model> <rep>` |
| `omp-config` skill | `omp-config/` | `omp-config/run.sh <case> <model> <rep>` |
| `repo-audit` | `repo-audit/` | `repo-audit/run.sh <case> <model> <rep>` |
| `code` rule | `code-rule/` | `code-rule/run.sh <case> <model> <rep>` |
| `writing` rule | `writing-rule/` | `writing-rule/run.sh <case> <model> <rep>` |
| `ponytail-compatibility` skill | `ponytail-compat/` | `ponytail-compat/run.sh <case> <model> <rep>` |
| `search-hang` skill | `search-hang/` | `search-hang/run.sh <case> <model> <rep>`, then `python3 search-hang/check.py <case> <run.jsonl> <wall.jsonl>` |
| `subagent-scheduler` | `scheduler/` | `python3 scheduler/run.py seed > policy.md`, then `python3 scheduler/run.py policy.md <out-dir> solo` |
| prompt training | `skillopt/` | needs `bench/.venv`; commands in the root README, Bench section |
| ai-factory prompts, music-agent | `ai-factory/`, `music-agent/` | cases only; trained through `skillopt/` |

## Check

Each scorer fails a run answered by a model other than the one requested. Fix the run, not the scorer.

## Outputs

Run results land in each harness's `runs/` folder, which is gitignored.
