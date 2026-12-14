"""Trains ai-factory prompts in parallel, round after round, until a round brings no significant holdout gain.
Each round starts from the previous round's best skill. Usage, with AI_FACTORY set:
  ../.venv/bin/python ai_factory_rounds.py [prompt ...]   # default: every prompt with cases under bench/ai-factory
Writes runs/ai-factory/<prompt>/results.json; the accepted skill is the last significant round's best_skill.md."""

import json
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import ai_factory_env

HERE = Path(__file__).resolve().parent
# One holdout answer moves the score by 1/(cases × reps); a gain under two answers is within sampling noise.
MIN_GAINED_ANSWERS = 2
MAX_ROUNDS = 5


def main():
    prompts = sys.argv[1:] or sorted(path.parent.name for path in ai_factory_env.CASE_ROOT.glob("*/cases.json"))
    with ThreadPoolExecutor(len(prompts)) as pool:
        results = dict(zip(prompts, pool.map(train_until_flat, prompts)))
    print(json.dumps(results, indent=2))


def train_until_flat(prompt):
    rounds = []
    seed = ""
    for number in range(1, MAX_ROUNDS + 1):
        try:
            summary, best = train_round(prompt, number, seed)
        except subprocess.CalledProcessError:
            rounds.append({"round": number, "error": f"training failed, see runs/ai-factory/{prompt}/round-{number}/train.log"})
            break
        holdout_answers = len(json.loads((best.parent / "test_eval_baseline" / "rollouts.json").read_text()))
        gained = round(summary["test_delta_hard"] * holdout_answers)
        significant = gained >= MIN_GAINED_ANSWERS and summary["test_soft"] > summary["baseline_test_soft"]
        rounds.append({"round": number, "baseline_test_hard": summary["baseline_test_hard"],
                       "test_hard": summary["test_hard"], "gained_answers": gained,
                       "baseline_test_soft": summary["baseline_test_soft"], "test_soft": summary["test_soft"],
                       "significant": significant, "best_skill": str(best)})
        if not significant:
            break
        seed = str(best)
    accepted = [entry["best_skill"] for entry in rounds if entry.get("significant")]
    result = {"rounds": rounds, "accepted_skill": accepted[-1] if accepted else None}
    (HERE / "runs" / "ai-factory" / prompt / "results.json").write_text(json.dumps(result, indent=2))
    return result


def train_round(prompt, number, seed):
    run_dir = HERE / "runs" / "ai-factory" / prompt / f"round-{number}"
    run_dir.mkdir(parents=True, exist_ok=True)
    env = os.environ | {"AI_FACTORY_PROMPT": prompt, "AI_FACTORY_ROUND": str(number), "AI_FACTORY_SEED": seed}
    with (run_dir / "train.log").open("w") as log:
        subprocess.run([sys.executable, "train_ai-factory.py", "--config", "ai-factory.yaml"], cwd=HERE, env=env,
                       stdout=log, stderr=subprocess.STDOUT, check=True)
    output = run_dir / "output"
    return json.loads((output / "summary.json").read_text()), output / "best_skill.md"


if __name__ == "__main__":
    main()
