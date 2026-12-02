"""A run's curve in a few lines: greedy evaluations against decisions, each stage's ends and counts, the spread, and
where the time went. `python -I tools/learn/py/curve.py var/learn/runs/s0-1 [every]`"""
import json
import sys


def main(run, every=5):
    lines = [json.loads(l) for l in open(f"{run}/log.jsonl")]
    evals = [l for l in lines if "eval" in l]
    for i, l in enumerate(evals):
        if i % every and i != len(evals) - 1:
            continue
        by = l["eval"]["by"]
        parts = []
        for st, s in by.items():
            parts.append(f"{st} {s['ret']:.2f} {json.dumps(s['ends'])}")
        print(f"{l['decisions']:>10} eval {l['eval']['mean']:8.3f} | " + " | ".join(parts) + f" | logstd {l['logstd'][0]:.2f} ent {l['loss']['ent']:.2f}")
    t = {k: sum(l["time"][k] for l in lines) for k in ("rollout", "read", "update")}
    w = {k: sum(l["time"][k] for l in lines) / 1000 for k in ("workers_act_ms", "workers_env_ms", "workers_write_ms")}
    n = lines[-1]["decisions"]
    wall = lines[-1]["wall"]
    print(f"{n} decisions in {wall:.0f} s wall: {n / max(1, wall):.0f} a second end to end; rollout {t['rollout']:.0f} s, read {t['read']:.0f} s, update {t['update']:.0f} s;"
          f" workers summed: choosing (inputs, network, sampling) {w['workers_act_ms']:.0f} s, stepping {w['workers_env_ms']:.0f} s, writing {w['workers_write_ms']:.0f} s")


if __name__ == "__main__":
    main(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 5)
