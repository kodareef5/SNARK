"""The learner's check on the three toys (tools/learn/toys.ts): PPO on five seeds each and evolution strategies beside
it, every one played greedily on the same 256 held episodes as the toy's known best. Writes report.json and report.md
in the folder given, with each run's curve in its own folder.

    python -I tools/learn/py/toys.py var/learn/toys"""
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import es  # noqa: E402
import ppo  # noqa: E402
from loop import Serve  # noqa: E402

TOYS = {
    "lqr": {"ppo": ["--gamma", "1.0", "--logstd0", "-0.5", "--epochs", "8", "--anneal", "--steps", "50", "--envs", "8", "--minibatches", "4", "--decisions", "1.5e7", "--eval-every", "20"],
            "es": ["--pairs", "32", "--episodes", "8", "--sigma", "0.05", "--lr", "0.01", "--decisions", "3e7"]},
    "bandit": {"ppo": ["--gamma", "1.0", "--steps", "4", "--envs", "16", "--minibatches", "4", "--decisions", "2e5", "--eval-every", "1", "--ent", "0.0"],
               "es": ["--pairs", "16", "--episodes", "16", "--sigma", "0.1", "--lr", "0.05", "--decisions", "1e6", "--eval-every", "1"]},
    "tap": {"ppo": ["--gamma", "0.99", "--steps", "40", "--envs", "8", "--minibatches", "4", "--decisions", "1e6", "--eval-every", "2"],
            "es": ["--pairs", "16", "--episodes", "4", "--sigma", "0.1", "--lr", "0.05", "--decisions", "5e6", "--eval-every", "5"]},
}
SEEDS = [1, 2, 3, 4, 5]


def curve(run):
    out = []
    for line in open(os.path.join(run, "log.jsonl")):
        d = json.loads(line)
        if "eval" in d:
            out.append((d["decisions"], d["eval"]["mean"]))
    return out


def first_reaching(c, score):
    for n, v in c:
        if v >= score:
            return n
    return None


def main(out):
    os.makedirs(out, exist_ok=True)
    serve = Serve(16)
    seeds = list(range(10_000_001, 10_000_257))
    best = {t: float(np.mean(serve.ask(cmd="eval", task=f"toy:{t}", config={}, seeds=seeds, net="best")["returns"][0])) for t in TOYS}
    serve.close()
    report = {"best": best, "toys": {}}
    for t, a in TOYS.items():
        rows = []
        for s in SEEDS:
            run = os.path.join(out, f"ppo-{t}-{s}")
            ppo.main(["--task", f"toy:{t}", "--run", run, "--seed", str(s), *a["ppo"]])
            c = curve(run)
            rows.append({"seed": s, "final": c[-1][1], "best": max(v for _, v in c), "curve": c})
        es_run = os.path.join(out, f"es-{t}-1")
        es.main(["--task", f"toy:{t}", "--run", es_run, "--seed", "1", *a["es"]])
        ec = curve(es_run)
        es_final = ec[-1][1]
        es_need = first_reaching(ec, es_final)
        for r in rows:
            r["gap"] = (r["final"] - best[t]) / abs(best[t])
            r["reach_es"] = first_reaching(r["curve"], es_final)
        report["toys"][t] = {"ppo": rows, "es": {"final": es_final, "decisions": ec[-1][0], "reached_at": es_need, "curve": ec}}
        with open(os.path.join(out, "report.json"), "w") as f:
            json.dump(report, f, indent=1)
    lines = ["# The learner on the toys", "", "Greedy play on 256 held episodes, against the toy's known best played on the same episodes.", "",
             "| toy | best | PPO final by seed | worst gap | ES final (decisions) | PPO decisions to ES's final, by seed |", "|---|---|---|---|---|---|"]
    for t, r in report["toys"].items():
        finals = ", ".join(f"{x['final']:.4f}" for x in r["ppo"])
        gap = min(x["gap"] for x in r["ppo"])
        reach = ", ".join(str(x["reach_es"]) for x in r["ppo"])
        lines.append(f"| {t} | {best[t]:.4f} | {finals} | {100 * gap:.2f}% | {r['es']['final']:.4f} ({r['es']['reached_at']}) | {reach} |")
    with open(os.path.join(out, "report.md"), "w") as f:
        f.write("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main(sys.argv[1])
