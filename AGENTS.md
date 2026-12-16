# harness-toolbox

Extensions, skills, rules, agents and bench harnesses for the `omp` coding harness; each piece is independent.

## Where things live

| Folder | What it holds | Live-linked |
|---|---|---|
| `extensions/` | omp extensions (`*.ts`); logic shared with tests sits in `src/` | yes, by path in `config.yml` |
| `skills/` | skills; the folder is in `skills.customDirectories` | yes |
| `agents/` | subagent definitions | yes, symlinked |
| `rules/` | startup rules | yes, symlinked |
| `commands/` | slash commands | yes, symlinked |
| `config/` | `roles.example.yml`, a tracked mirror of part of the live config | no |
| `src/` | `guard-core.ts`, `progress-core.ts`, `subagent-scheduler.pl` | via extensions |
| `test/` | tests for extensions and the scheduler | no |
| `bench/` | bench harnesses and SkillOpt training; see [bench/CONTEXT.md](bench/CONTEXT.md) | no |
| `README.md` | the reader-facing tables of every piece | no |

## Route by task

| If | Go to |
|---|---|
| adding or changing an extension | `extensions/<name>.ts`, its test in `test/`, its README row |
| changing a skill, rule or agent | the file, its bench in `bench/<name>/`, its README row |
| `review-high`, `review-low` or `task-fast` | edit `readonly-reviewer.md` or `task.md` first; the bodies must stay identical |
| choosing a model for a role | [bench/CONTEXT.md](bench/CONTEXT.md), then `config/roles.example.yml` |
| a piece that moved to its own repo | the README table row links it |

## Check

```sh
bun run test
```

## The one rule

Never move or rename `agents/`, `extensions/`, `skills/`, `rules/` or `commands/` files: `~/.omp/agent/config.yml` and symlinks in `~/.omp/agent/` hold their paths.
