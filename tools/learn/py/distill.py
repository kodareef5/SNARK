"""Distil a smaller city player from a teacher on the student's own flights (DAgger): the student flies with a little
noise and reads heights from the cached height map; at each of its decisions the teacher decides on exact reads, and the
student is fitted to those decisions. The flights mix the courses as the rung 3 run did.

    python3 -I tools/learn/py/distill.py --run var/rung5/student --teacher server/flight-weights/suit-city-player.json.gz
"""
import argparse
import gzip
import json
import sys
import tempfile
import time
from pathlib import Path

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from city_player import CITY_FOCUS_MIX, DISTRICTS, FIRST_LENGTHS, NAMES, NEW, by_decisions, staged, scratch_dir
from loop import Serve, flat_params, read_batch
from net import Net, to_file


def run():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--run", type=Path, required=True)
    p.add_argument("--teacher", required=True)
    p.add_argument("--hidden", default="128,128,64")
    p.add_argument("--seconds", type=int, default=1800)
    p.add_argument("--workers", type=int, default=16)
    p.add_argument("--envs", type=int, default=12)
    p.add_argument("--steps", type=int, default=64)
    p.add_argument("--buffer", type=int, default=1_500_000)
    p.add_argument("--updates", type=int, default=48, help="minibatch steps a batch")
    p.add_argument("--batch", type=int, default=4096)
    p.add_argument("--lr", type=float, default=1e-3)
    p.add_argument("--noise", type=float, default=-1.8, help="log spread of the student's sticks while it flies")
    p.add_argument("--save-every", type=int, default=20)
    p.add_argument("--seed", type=int, default=1)
    a = p.parse_args()
    root = a.run.resolve()
    root.mkdir(parents=True, exist_ok=True)
    torch.manual_seed(a.seed)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    raw = Path(a.teacher).read_bytes()
    teacher = json.loads(gzip.decompress(raw) if a.teacher.endswith(".gz") else raw)
    server = Serve(a.workers, log=lambda s: print(s, file=sys.stderr))
    try:
        spec = server.ask(cmd="spec", task="city-player")
        D = spec["obs"]
        sizes = [D, *[int(x) for x in a.hidden.split(",")], spec["cont"] + sum(spec["heads"])]
        net = Net(sizes, teacher["mean"], teacher["scale"]).to(device)
        opt = torch.optim.Adam(net.parameters(), lr=a.lr)
        layout = spec["layout"]
        names = NAMES + DISTRICTS + NEW
        lengths = list(FIRST_LENGTHS[:len(names)])
        boost = {"courier": 2, "streets": 2, "district-street": 2, "rooftops": 1.5, "district-roof": 1.5}
        base = [m * boost.get(n, 1.) for m, n in zip(CITY_FOCUS_MIX, NAMES + DISTRICTS)]
        mix = by_decisions(base, lengths, .55, staged(1., True, names[len(NAMES + DISTRICTS):]))
        teacher_file = str(Path(a.teacher).resolve())
        scratch = tempfile.TemporaryDirectory(prefix="snark-distil-", dir=scratch_dir(a.workers * a.envs * a.steps * 200 * 4, root))
        weights = Path(scratch.name) / "actor.f32"
        Path(str(weights) + ".json").write_text(json.dumps(to_file(net, layout["name"], layout["inputs"], layout["outputs"])))
        X = torch.zeros((a.buffer, D), device=device)
        Y = torch.zeros((a.buffer, spec["cont"] + 1), device=device)
        filled, at, it, start = 0, 0, 0, time.monotonic()
        C = spec["cont"]
        log = (root / "log.jsonl").open("a")
        while time.monotonic() - start < a.seconds:
            flat_params(net).tofile(weights)
            job = server.ask(cmd="rollout", task="city-player", config={"mix": mix, "difficulty": 1, "mapSplit": "wide", "relayShare": .7,
                             "timeCost": .036, "mistakeScale": 2, "tops": True, "teacher": teacher_file},
                             envs=a.envs, steps=a.steps, seed=a.seed + it * 13, net=str(weights), logstd=[a.noise] * C, dir=scratch.name)
            b = read_batch(job["files"], spec, a.steps, a.envs, teach=True)
            obs = torch.as_tensor(b["obs"].reshape(-1, D), device=device)
            tgt = torch.as_tensor(b["target"].reshape(-1, C + len(spec["heads"])), device=device)
            n = obs.shape[0]
            idx = (torch.arange(n, device=device) + at) % a.buffer
            X[idx] = obs
            Y[idx] = tgt
            at = (at + n) % a.buffer
            filled = min(a.buffer, filled + n)
            for _ in range(a.updates):
                k = torch.randint(0, filled, (a.batch,), device=device)
                out = net(X[k])
                cont = torch.nn.functional.mse_loss(out[:, :C], Y[k, :C].clamp(-1.5, 1.5))
                pick = torch.nn.functional.cross_entropy(out[:, C:], Y[k, C].long())
                loss = cont + .5 * pick
                opt.zero_grad()
                loss.backward()
                opt.step()
            it += 1
            with torch.no_grad():
                agree = float((net(obs)[:, C:].argmax(-1) == tgt[:, C].long()).float().mean())
                err = float((net(obs)[:, :C] - tgt[:, :C].clamp(-1.5, 1.5)).abs().mean())
            fin = job["episodes"]
            row = {"iter": it, "seconds": round(time.monotonic() - start, 1), "rows": filled, "loss": float(loss), "buttonsAgree": round(agree, 4),
                   "stickError": round(err, 4), "wins": sum(e["end"] == "done" for e in fin), "finished": len(fin)}
            log.write(json.dumps(row) + "\n")
            log.flush()
            if it % a.save_every == 0:
                net.cpu()
                (root / f"student-{it}.json").write_text(json.dumps(to_file(net, layout["name"], layout["inputs"], layout["outputs"],
                                                         {"teacher": teacher_file, "iteration": it})))
                net.to(device)
                print(json.dumps(row), flush=True)
        net.cpu()
        (root / "student.json").write_text(json.dumps(to_file(net, layout["name"], layout["inputs"], layout["outputs"], {"teacher": teacher_file, "iteration": it})))
    finally:
        server.close()


if __name__ == "__main__":
    run()
