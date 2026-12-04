"""Trains the music-agent pipeline skill with SkillOpt on offline operating scenarios; nothing is downloaded.
Set MUSIC_AGENT_SKILL to the skill's SKILL.md and run with --config music-agent.yaml."""

import json
import os
from pathlib import Path

from scripts import train as skillopt_train
from skillopt.model import claude_backend

import jev_gate
import music_agent_env

HERE = Path(__file__).resolve().parent
RUN_DIR = HERE / "runs" / "music-agent"
REPS = 2

os.chdir(HERE)
RUN_DIR.mkdir(parents=True, exist_ok=True)
_frontmatter, body = Path(os.environ["MUSIC_AGENT_SKILL"]).read_text().split("\n---\n", 1)
(RUN_DIR / "seed.md").write_text(body.lstrip())
splits = {"train": music_agent_env.build_items(REPS, "train"), "val": music_agent_env.build_items(REPS, "gate"),
          "test": music_agent_env.build_items(REPS, "holdout")}
for split, chosen in splits.items():
    (RUN_DIR / "split" / split).mkdir(parents=True, exist_ok=True)
    (RUN_DIR / "split" / split / "cases.json").write_text(json.dumps(chosen, indent=2))
skillopt_train._ENV_REGISTRY["music_agent"] = music_agent_env.MusicAgentAdapter
claude_backend._run_claude_print = jev_gate.run_omp_print
skillopt_train.main()
