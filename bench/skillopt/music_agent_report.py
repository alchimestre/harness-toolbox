"""Keeps runs/music-agent/report/index.html current with every music-agent SkillOpt run under outputs/.
Leave it running beside a training run; the page reloads itself while a run is still training."""

import time

import report

HERE = report.Path(__file__).resolve().parent
report.RUNS = HERE / "outputs"
report.RUN_GLOB = "skillopt_music_agent_*/history.json"
report.OUT = HERE / "runs" / "music-agent" / "report" / "index.html"
report.SEED_SKILL = HERE / "runs" / "music-agent" / "seed.md"
report.TITLE = "music-agent skill × SkillOpt"
report.UNIT = "scenarios answered right"
report.BEST_LABEL = "Current best skill"
report.ROUND_REWARD = {report.CURRENT_ROUND: "Offline operating scenarios, graded by Jev against a reference decision. "
                                             "Nothing is searched or downloaded."}
report.FOOTER = ("<p>Selection is the gate split SkillOpt picks the best skill on; test is the holdout split, never used "
                 "in training but already scored in earlier seed-vs-candidate comparisons. A pass is Jev's 'sound' at p ≥ 0.7.</p>"
                 "<p>Six cases, two repetitions each: one answer moves a score by about 8 pp.</p>")

while True:
    report.main()
    time.sleep(report.REFRESH_S)
