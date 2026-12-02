"""Evolution strategies, antithetic, as a learner independent of PPO (ppo.py) on the same environments and the same
network: each generation plays the parameters plus and minus a seeded noise on the same episodes (greedy, as the
server flies), ranks what they scored and steps the mean along the noise by Adam. Its decisions are counted as PPO's
are, so the two can be compared by how many each needed.

    python -I tools/learn/py/es.py --task toy:lqr --run var/learn/toys/es-lqr-1 --decisions 2e7 --seed 1"""
import argparse
import json
import os
import sys
import time

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from loop import Actor, Serve, flat_params, set_flat  # noqa: E402


def ranks(f):
    """Centred ranks in [-0.5, 0.5]."""
    r = np.empty(len(f))
    r[np.argsort(f)] = np.arange(len(f))
    return r / (len(f) - 1) - 0.5


def main(argv=None):
    p = argparse.ArgumentParser()
    p.add_argument("--task", required=True)
    p.add_argument("--config", default="{}")
    p.add_argument("--run", required=True)
    p.add_argument("--workers", type=int, default=16)
    p.add_argument("--pairs", type=int, default=32)
    p.add_argument("--episodes", type=int, default=8)
    p.add_argument("--sigma", type=float, default=0.05)
    p.add_argument("--lr", type=float, default=0.02)
    p.add_argument("--decisions", type=float, default=2e7)
    p.add_argument("--seed", type=int, default=1)
    p.add_argument("--hidden", type=lambda s: [int(x) for x in s.split(",")], default=[64, 64])
    p.add_argument("--eval-every", type=int, default=10)
    p.add_argument("--eval-seeds", type=int, default=256)
    a = p.parse_args(argv)
    os.makedirs(a.run, exist_ok=True)
    rng = np.random.default_rng(a.seed)
    config = json.loads(a.config)
    serve = Serve(a.workers, log=lambda l: print(l, file=sys.stderr))
    spec = serve.ask(cmd="spec", task=a.task, config=config)
    import torch
    torch.manual_seed(a.seed)
    actor = Actor(spec, a.hidden)
    base = os.path.abspath(os.path.join(a.run, "base.json"))
    actor.save(base)
    theta = flat_params(actor.net).astype(np.float64)
    m, v, b1, b2, k = np.zeros_like(theta), np.zeros_like(theta), 0.9, 0.999, 0
    members_file = os.path.abspath(os.path.join(a.run, "members.bin"))
    eval_seeds = list(range(10_000_000 + 1, 10_000_000 + 1 + a.eval_seeds))
    log = open(os.path.join(a.run, "log.jsonl"), "a")
    decisions, gen, best, t0 = 0, 0, -float("inf"), time.time()
    while decisions < a.decisions:
        eps = rng.standard_normal((a.pairs, theta.size))
        pop = np.concatenate([theta + a.sigma * eps, theta - a.sigma * eps]).astype(np.float32)
        pop.tofile(members_file)
        seeds = [int(x) for x in rng.integers(1, 2**31 - 1, a.episodes)]
        got = serve.ask(cmd="eval", task=a.task, config=config, seeds=seeds, net=base, params={"file": members_file, "members": 2 * a.pairs})
        decisions += got["decisions"]
        f = ranks(np.array([np.mean(r) for r in got["returns"]]))
        grad = ((f[:a.pairs] - f[a.pairs:])[:, None] * eps).sum(0) / (a.pairs * a.sigma)
        k += 1
        m = b1 * m + (1 - b1) * grad
        v = b2 * v + (1 - b2) * grad * grad
        theta = theta + a.lr * (m / (1 - b1**k)) / (np.sqrt(v / (1 - b2**k)) + 1e-8)
        gen += 1
        line = {"gen": gen, "decisions": decisions, "wall": round(time.time() - t0, 1), "pop_mean": float(np.mean([np.mean(r) for r in got["returns"]]))}
        if gen % a.eval_every == 0 or decisions >= a.decisions:
            set_flat(actor.net, theta.astype(np.float32))
            path = os.path.abspath(os.path.join(a.run, "actor.json"))
            actor.save(path)
            ev = serve.ask(cmd="eval", task=a.task, config=config, seeds=eval_seeds, net=path)
            line["eval"] = {"mean": float(np.mean(ev["returns"][0]))}
            if line["eval"]["mean"] > best:
                best = line["eval"]["mean"]
                actor.save(os.path.abspath(os.path.join(a.run, "best.json")))
            print(f"gen {gen} decisions {decisions} pop {line['pop_mean']:.4f} eval {line['eval']['mean']:.4f}", flush=True)
        log.write(json.dumps(line) + "\n")
        log.flush()
    serve.close()
    return best


if __name__ == "__main__":
    main()
