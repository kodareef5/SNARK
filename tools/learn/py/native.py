"""Train one Meridian player on five successive courses, using only its own game rollouts.

python -I tools/learn/py/native.py --run var/flight/native/train --decisions 3000000
Pass --resume to continue the saved optimizer and curriculum with fresh rollout environments.
"""
import argparse
import json
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F

sys.path.insert(0, str(Path(__file__).resolve().parent))
from loop import Serve, read_batch
from ppo import Learner, args as ppo_args

STAGES = ("straight", "off", "onto", "across", "around")


def mix_for(stage, rates):
    if stage == 0:
        return [1, 0, 0, 0, 0]
    needs = [max(.08, 1 - rates[i]) for i in range(stage)]
    share = .65 if rates[stage] < .75 else .45
    return [(1 - share) * n / sum(needs) for n in needs] + [share] + [0] * (4 - stage)


def measure(server, actor, stage, seeds, streets):
    only = [int(k == stage) for k in range(5)]
    got = server.ask(cmd="eval", task="native", config={"mix": only, "streets": streets}, seeds=seeds, net=str(actor))
    episodes = got["episodes"]
    won = [e for e in episodes if e["end"] == "done"]
    return dict(won=len(won), n=len(episodes), rate=len(won) / len(episodes),
                finishSeconds=float(np.mean([e["counts"]["seconds"] for e in won])) if won else None,
                distance=float(np.mean([e["counts"]["distance"] for e in episodes])),
                contacts=sum(e["counts"]["contacts"] for e in episodes),
                flank=sum(e["counts"]["flank"] for e in episodes), short=sum(e["counts"]["short"] for e in episodes),
                left=sum(e["counts"]["left"] for e in episodes), shortLeft=sum(e["counts"]["shortLeft"] for e in episodes))


def write_json(path, value):
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(value, indent=2) + "\n")
    temp.replace(path)


def practice_loss(actor, rows, inputs):
    actions = actor(rows[:, :inputs])
    target = rows[:, inputs:]
    sticks = F.mse_loss(actions[:, :4], target[:, :4])
    buttons = F.kl_div(F.log_softmax(actions[:, 4:] / 2, dim=1),
                       F.softmax(target[:, 4:] / 2, dim=1), reduction="batchmean")
    return 3 * sticks + 4 * buttons


def practice(learner, root, actor_file, inputs, fresh):
    file = root/"practice.bin"
    if fresh:
        learner.actor.save(str(actor_file))
        cmd = ["bun", "tools/learn/native-practice.ts", "--model", str(actor_file), "--out", str(file),
               "--from", "1024", "--seeds", "640"]
        output = subprocess.check_output(cmd, text=True)
        (root/"practice.log").write_text(output)
        print(output, flush=True)
    data = torch.from_numpy(np.fromfile(file, dtype=np.float32).reshape(-1, inputs + 8)).to(learner.device)
    if fresh:
        opt = torch.optim.Adam(learner.actor.parameters(), lr=.00035)
        for _ in range(18):
            for idx in torch.randperm(len(data), device=learner.device).split(512):
                opt.zero_grad()
                practice_loss(learner.actor, data[idx], inputs).backward()
                opt.step()
        learner.opt.state.clear()
    return data


def rank_player(scores, stage, polish, mirrored, paired=False):
    rates = [s["rate"] for s in scores]
    time_cost = -sum(s["finishSeconds"] or 0 for s in scores)
    if mirrored:
        routes = scores[-1]
        if paired:
            rates += [routes["shortLeft"] / max(1, routes["left"]),
                      (routes["short"] - routes["shortLeft"]) / max(1, routes["flank"] - routes["left"])]
        else:
            rates.append(routes["short"] / max(1, routes["flank"]))
    if polish:
        return [min(rates), sum(rates), time_cost]
    return [stage, min(rates), sum(rates), -sum(s["distance"] for s in scores), time_cost]


def run():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--run", type=Path, required=True)
    p.add_argument("--decisions", type=int, default=3000000, help="total decisions including the saved run")
    p.add_argument("--workers", type=int, default=8)
    p.add_argument("--envs", type=int, default=12, help="environments per worker")
    p.add_argument("--steps", type=int, default=48)
    p.add_argument("--width", type=int, default=96)
    p.add_argument("--seed", type=int, default=39)
    p.add_argument("--eval-every", type=int, default=6)
    p.add_argument("--eval-seeds", type=int, default=32)
    p.add_argument("--lr", type=float, default=.0004)
    p.add_argument("--ent", type=float, default=.005)
    p.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    p.add_argument("--resume", action="store_true")
    p.add_argument("--route-bonus", type=float, default=0, help="reward a clean finish via the shorter side of paired buildings")
    p.add_argument("--practice", action="store_true", help="practice the faster of the player's own normal and mirrored flights")
    p.add_argument("--streets", action="store_true", help="mix left and right short lanes with freestanding buildings")
    p.add_argument("--switch-cost", type=float, default=0, help="reward cost of changing jump or sprint between decisions")
    p.add_argument("--polish", action="store_true", help="keep practicing the five skills with a higher time cost")
    a = p.parse_args()
    if not (1 <= a.workers <= 16 and 1 <= a.eval_seeds <= 512 and a.steps > 0 and a.envs > 0
            and np.isfinite(a.route_bonus) and a.route_bonus >= 0
            and np.isfinite(a.switch_cost) and a.switch_cost >= 0 and a.eval_every > 0 and a.width > 0 and a.decisions > 0):
        p.error("invalid native training configuration")
    root = a.run.resolve()
    root.mkdir(parents=True, exist_ok=True)
    initial, actor, state = root/"initial.json", root/"actor.json", root/"training.pt"
    if a.resume != state.exists() or (initial.exists() and not a.resume):
        p.error("choose a new run directory or resume an existing training checkpoint")

    if a.practice and not (a.resume and a.polish and a.streets):
        p.error("mirrored practice continues a player on the street courses")
    if a.polish and not a.resume:
        p.error("polish resumes a player that has reached the last stage")
    torch.set_num_threads(3)
    torch.manual_seed(a.seed)
    np.random.seed(a.seed)
    batch_size = a.steps * a.envs * a.workers
    mb = max(k for k in range(1, 17) if batch_size % k == 0 and (batch_size // k >= 256 or k == 1))
    args = ppo_args(["--task", "native", "--run", str(root), "--hidden", f"{a.width},{a.width}",
                     "--critic-hidden", "128,128", "--epochs", "5", "--minibatches", str(mb),
                     "--lr", str(a.lr), "--lr-critic", ".0008", "--gamma", ".995", "--lam", ".95",
                     "--logstd0", "-.55", "--logstd-min", "-2.5", "--ent", str(a.ent),
                     "--target-kl", ".05"])
    seeds = list(range(40001, 40001 + a.eval_seeds))
    server = Serve(a.workers, log=lambda s: print(s, file=sys.stderr))
    try:
        spec = server.ask(cmd="spec", task="native")
        learner = Learner(spec, args, a.device)
        stage, rates, best, best_by_stage = 0, [0.] * 5, None, {}
        if a.resume:
            saved = torch.load(state, map_location=a.device, weights_only=False)
            if saved["seed"] != a.seed:
                p.error("resume needs the original initialization seed")
            learner.actor.load_state_dict(saved["actor"])
            learner.critic.load_state_dict(saved["critic"])
            learner.opt.load_state_dict(saved["opt"])
            learner.opt_c.load_state_dict(saved["opt_c"])
            learner.decisions, learner.iters = saved["decisions"], saved["iters"]
            stage, rates, best, best_by_stage = saved["stage"], saved["rates"], saved["best"], saved["best_by_stage"]
            torch.set_rng_state(saved["torch_rng"].cpu())
            if a.device.startswith("cuda") and saved.get("cuda_rng") is not None:
                torch.cuda.set_rng_state(saved["cuda_rng"].cpu())
            for group in learner.opt.param_groups:
                group["lr"] = a.lr
        else:
            learner.actor.save(str(initial), {"seed": a.seed, "decisions": 0})
            write_json(root/"setup.json", {**vars(a), "run": str(root), "spec": spec, "devSeeds": seeds,
                                            "trainingSeeds": [1, 32768], "weights": "random"})
        if a.polish and stage != 4:
            p.error("unlock all stages before polishing")
        if a.resume and (saved.get("polish", False) != a.polish or saved.get("streets", False) != a.streets
                         or saved.get("practice", False) != a.practice or saved.get("route_bonus", 0) != a.route_bonus
                         or saved["evalSeeds"] != seeds):
            best, best_by_stage = None, {}
        practice_rows = None
        if a.practice:
            fresh = not saved.get("practice", False)
            practice_rows = practice(learner, root, actor, spec["obs"], fresh)
            if fresh:
                learner.actor.save(str(actor))
                scores = [measure(server, actor, i, seeds, True) for i in range(5)]
                best = rank_player(scores, stage, True, True, a.route_bonus > 0)
                about = {"decisions": learner.decisions, "weights": "self-practice", "stage": STAGES[stage],
                         "development": dict(zip(STAGES, scores)), "seed": a.seed}
                learner.actor.save(str(root/"player.json"), about)
                print("After mirrored practice", about["development"], flush=True)
        with (root/"sessions.jsonl").open("a") as sessions:
            sessions.write(json.dumps({**vars(a), "run": str(root), "from": learner.decisions}) + "\n")
        session_seed = a.seed + learner.iters
        start, initial_count = time.monotonic(), learner.decisions
        while learner.decisions < a.decisions:
            mix = mix_for(stage, rates)
            learner.actor.save(str(actor))
            job = server.ask(cmd="rollout", task="native", config={"mix": mix, "polish": a.polish, "switchCost": a.switch_cost, "streets": a.streets, "routeBonus": a.route_bonus}, envs=a.envs, steps=a.steps,
                             seed=session_seed, net=str(actor), logstd=learner.actor.logstd.detach().cpu().tolist(), dir=str(root))
            batch = read_batch(job["files"], spec, a.steps, a.envs)
            loss = learner.update(batch)
            if practice_rows is not None:
                idx = torch.randint(len(practice_rows), (512,), device=a.device)
                learner.opt.zero_grad()
                practice_loss(learner.actor, practice_rows[idx], spec["obs"]).backward()
                torch.nn.utils.clip_grad_norm_(learner.actor.parameters(), .5)
                learner.opt.step()
            epochs = job["episodes"]
            row = {"iter": learner.iters, "decisions": learner.decisions, "stage": STAGES[stage],
                   "mix": mix, "polish": a.polish, "switchCost": a.switch_cost, "rolloutWins": sum(e["end"] == "done" for e in epochs), "episodes": len(epochs),
                   "rate": round((learner.decisions - initial_count) / max(.001, time.monotonic() - start)),
                   "logstd": learner.actor.logstd.detach().cpu().tolist(), "loss": loss}
            passed = False
            if learner.iters % a.eval_every == 0 or learner.decisions >= a.decisions:
                about = {"weights": "random start, direct player controls", "decisions": learner.decisions,
                         "stage": STAGES[stage], "seed": a.seed, "streets": a.streets}
                learner.actor.save(str(actor), about)
                scores = [measure(server, actor, i, seeds, a.streets) for i in range(stage+1)]
                rates[:stage+1] = [s["rate"] for s in scores]
                clean = rates[:stage+1]
                rank = rank_player(scores, stage, a.polish, a.practice, a.route_bonus > 0)
                about["development"] = dict(zip(STAGES, scores))
                row["dev"] = about["development"]
                if best is None or rank > best:
                    best = rank
                    name = "streets.json" if a.streets else ("polished.json" if a.polish else "best.json")
                    name = "player.json" if a.practice else name
                    learner.actor.save(str(root/("street-player.json" if a.route_bonus else name)), about)
                name = STAGES[stage]
                if not a.polish and (name not in best_by_stage or rank > best_by_stage[name]):
                    best_by_stage[name] = rank
                    learner.actor.save(str(root/(name+".json")), about)
                passed = not a.polish and stage == 4 and min(clean) >= .90
                if stage < 4 and clean[-1] >= .85 and min(clean) >= .75:
                    stage += 1
                    row["unlocked"] = STAGES[stage]
                tmp = root/"training.tmp"
                torch.save({"actor": learner.actor.state_dict(), "critic": learner.critic.state_dict(),
                            "opt": learner.opt.state_dict(), "opt_c": learner.opt_c.state_dict(), "seed": a.seed,
                            "evalSeeds": seeds, "route_bonus": a.route_bonus, "practice": a.practice, "streets": a.streets, "polish": a.polish, "stage": stage, "rates": rates, "best": best, "best_by_stage": best_by_stage,
                            "decisions": learner.decisions, "iters": learner.iters, "torch_rng": torch.get_rng_state(),
                            "cuda_rng": torch.cuda.get_rng_state() if a.device.startswith("cuda") else None}, tmp)
                tmp.replace(state)
                print(f"{learner.decisions} decisions, {row['rate']}/s, " +
                      ", ".join(f"{k} {v['won']}/{v['n']}" for k, v in row["dev"].items()), flush=True)
            with (root/"log.jsonl").open("a") as out:
                out.write(json.dumps(row, allow_nan=False) + "\n")
            if passed:
                break
    finally:
        server.close()


if __name__ == "__main__":
    run()
