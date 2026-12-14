"""Keeps runs/ai-factory/report/index.html current with every ai-factory SkillOpt round, grouped by prompt.
Leave it running beside ai_factory_rounds.py; the page reloads itself while a round is still training."""

import json
import time

import ai_factory_rounds
import report

HERE = report.Path(__file__).resolve().parent
report.RUNS = HERE / "runs" / "ai-factory"
report.RUN_GLOB = "*/round-*/output/config.json"
report.OUT = report.RUNS / "report" / "index.html"
report.TITLE = "ai-factory prompts × SkillOpt"
report.UNIT = "scenarios answered right"
report.BEST_LABEL = "Best skill of this round"
report.FOOTER = ("<p>Each prompt trains round after round; a round starts from the previous round's best skill. Selection "
                 "is the gate split SkillOpt picks the best skill on; test is the holdout split, never used in training. "
                 f"A round is significant when the best skill gains at least {ai_factory_rounds.MIN_GAINED_ANSWERS} "
                 "holdout answers over its seed and its holdout soft score rises; the first round that is not "
                 "significant ends that prompt.</p><p>Target and optimizer: Claude Sonnet at medium thinking. Two "
                 "repetitions per case. Jev grades each answer against the case's reference decision.</p>")
load_run = report.load_run


def load_round(output):
    run = load_run(output)
    round_dir = output.parent
    prompt = round_dir.parent.name
    run["name"] = f"{prompt} · {round_dir.name}"
    run["round"] = prompt
    run["best_skill"] = run["best_skill"] or report.read_text(round_dir / "seed.md")
    run["error"] = report.tail_error(round_dir / "train.log")
    return run


def verdicts():
    for prompt_dir in report.RUNS.glob("*/round-1"):
        prompt = prompt_dir.parent.name
        result = report.read_json(prompt_dir.parent / "results.json")
        report.ROUND_REWARD[prompt] = verdict(result)


def verdict(result):
    if result is None:
        return "Training. A verdict appears when this prompt stops improving."
    lines = [f"Round {entry['round']}: " + (entry["error"] if "error" in entry else
             f"{entry['gained_answers']:+d} holdout answers, {'significant' if entry['significant'] else 'not significant'}")
             for entry in result["rounds"]]
    accepted = result["accepted_skill"]
    lines.append(f"Accepted: {accepted}" if accepted else "No round beat the current prompt; it stays.")
    return " · ".join(lines)


def deck(_runs):
    finished = [json.loads(path.read_text()) for path in report.RUNS.glob("*/results.json")]
    improved = sum(result["accepted_skill"] is not None for result in finished)
    prompts = len(list(ai_factory_rounds.ai_factory_env.CASE_ROOT.glob("*/cases.json")))
    return (f"{len(finished)} of {prompts} prompts have stopped improving; {improved} of them gained significantly "
            "on held-out scenarios.")


report.load_run = load_round
report.deck = deck

while True:
    verdicts()
    report.main()
    time.sleep(report.REFRESH_S)
