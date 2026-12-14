"""Trains one ai-factory agent prompt with SkillOpt on offline scenarios from bench/ai-factory/<prompt>/cases.json.
Set AI_FACTORY to the ai-factory checkout and AI_FACTORY_PROMPT to a prompt stem under agent/prompts (e.g. coder).
AI_FACTORY_SEED overrides the starting skill and AI_FACTORY_ROUND names the run directory; ai_factory_rounds.py sets both.
Run with --config ai-factory.yaml; other arguments pass through to SkillOpt's train script."""

import json
import os
import sys
from pathlib import Path

from scripts import train as skillopt_train
from skillopt.model import claude_backend

import ai_factory_env
import jev_gate

HERE = Path(__file__).resolve().parent
PROMPT = os.environ["AI_FACTORY_PROMPT"]
SEED = Path(os.environ.get("AI_FACTORY_SEED") or Path(os.environ["AI_FACTORY"]) / "agent" / "prompts" / f"{PROMPT}.md")
RUN_DIR = HERE / "runs" / "ai-factory" / PROMPT / f"round-{os.environ.get('AI_FACTORY_ROUND', '1')}"
ENV_NAME = "ai_factory_" + PROMPT.replace("-", "_")
REPS = 2

os.chdir(HERE)
RUN_DIR.mkdir(parents=True, exist_ok=True)
(RUN_DIR / "seed.md").write_text(SEED.read_text())
splits = {"train": "train", "val": "gate", "test": "holdout"}
for split, case_split in splits.items():
    (RUN_DIR / "split" / split).mkdir(parents=True, exist_ok=True)
    items = ai_factory_env.build_items(PROMPT, REPS, case_split)
    (RUN_DIR / "split" / split / "cases.json").write_text(json.dumps(items, indent=2))
skillopt_train._ENV_REGISTRY[ENV_NAME] = ai_factory_env.adapter_for(PROMPT)
claude_backend._run_claude_print = jev_gate.run_omp_print
sys.argv += ["--cfg-options", f"env.name={ENV_NAME}", f"env.skill_init={RUN_DIR.relative_to(HERE)}/seed.md",
             f"env.split_dir={RUN_DIR.relative_to(HERE)}/split", f"env.out_root={RUN_DIR.relative_to(HERE)}/output"]
skillopt_train.main()
