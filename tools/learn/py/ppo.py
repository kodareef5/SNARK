"""Proximal policy optimisation for the game's movers. The rollout server (tools/learn/serve.ts) flies the actor in its
workers and writes each batch to files; here each batch's advantages are found by GAE with a critic that reads the
actor's inputs and more, and the actor and critic are stepped by the clipped objective. The actor is written each batch
as the network file the server reads (net.py), so the workers fly the newest one.

    python -I tools/learn/py/ppo.py --task toy:lqr --run var/learn/toys/lqr-1 --decisions 2e6 --seed 1

The run's folder holds log.jsonl (a line a batch), actor.json (the newest), best.json (the best greedy evaluation) and
ckpt.pt. A curriculum (`--stages`) is a list of the task's configs with a gate each (curriculum.py)."""
import argparse
import json
import os
import sys
import time

import numpy as np
import torch

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from loop import Actor, Serve, logp_entropy, read_batch  # noqa: E402

torch.backends.cuda.matmul.fp32_precision = "ieee"


class Critic(torch.nn.Module):
    def __init__(self, inputs, hidden):
        super().__init__()
        sizes = [inputs, *hidden, 1]
        self.layers = torch.nn.ModuleList(torch.nn.Linear(a, b) for a, b in zip(sizes, sizes[1:]))
        self.register_buffer("mean", torch.zeros(inputs))
        self.register_buffer("scale", torch.ones(inputs))

    def forward(self, x):
        x = (x - self.mean) / self.scale
        for i, l in enumerate(self.layers):
            x = l(x)
            if i + 1 < len(self.layers):
                x = torch.relu(x)
        return x.squeeze(-1)


def gae(rew, done, values, last, gamma, lam):
    """Advantages and returns for [T, E] arrays; `done` ends an episode after that decision."""
    T = rew.shape[0]
    adv = torch.zeros_like(rew)
    run = torch.zeros_like(last)
    for t in reversed(range(T)):
        nxt = last if t == T - 1 else values[t + 1]
        live = 1.0 - done[t]
        delta = rew[t] + gamma * nxt * live - values[t]
        run = delta + gamma * lam * live * run
        adv[t] = run
    return adv, adv + values


BOUND = 1.0


CAPS_NOISE = 0.05


def ppo_loss(actor, critic, mb, clip, vf, ent_coef, caps=0.0):
    """The clipped objective on a minibatch: (loss, its parts). `mb` holds obs, cinp, cont, picks, mask, logp, adv, ret."""
    logp, ent = logp_entropy(actor, mb["obs"], mb["cont"], mb["picks"], mb["mask"])
    ratio = torch.exp(logp - mb["logp"])
    adv = mb["adv"]
    pg = -torch.min(ratio * adv, torch.clamp(ratio, 1 - clip, 1 + clip) * adv).mean()
    v = critic(mb["cinp"])
    vloss = 0.5 * ((v - mb["ret"]) ** 2).mean()
    entropy = ent.mean()
    loss = pg + vf * vloss - ent_coef * entropy
    # The actions are clamped to [-1, 1] as flown: a mean pushed past that gets no gradient back, so it is held in.
    C = actor.C
    if C:
        mean = actor(mb["obs"])[..., :C]
        loss = loss + BOUND * (torch.relu(mean.abs() - 1) ** 2).sum(-1).mean()
        # Nearby states, nearby actions (CAPS): the means a little way off each input are held to the means there.
        if caps > 0:
            near = actor(mb["obs"] + CAPS_NOISE * torch.randn_like(mb["obs"]))[..., :C]
            loss = loss + caps * ((near - mean) ** 2).sum(-1).mean()
    with torch.no_grad():
        kl = (mb["logp"] - logp).mean()
        clipped = ((ratio - 1).abs() > clip).float().mean()
    # As tensors, so a step waits on nothing the GPU has not finished; read once an epoch.
    return loss, {"pg": pg.detach(), "v": vloss.detach(), "ent": entropy.detach(), "kl": kl, "clipped": clipped}


class Learner:
    def __init__(self, spec, a, device):
        self.spec, self.a, self.device = spec, a, device
        self.actor = Actor(spec, a.hidden, a.logstd0).to(device)
        self.critic = Critic(spec["obs"] + spec["critic"], a.critic_hidden).to(device)
        # Apart, so the critic's larger gradients do not shrink the actor's steps under the clip.
        self.opt = torch.optim.Adam(self.actor.parameters(), lr=a.lr, eps=1e-5)
        self.opt_c = torch.optim.Adam(self.critic.parameters(), lr=a.lr_critic or a.lr, eps=1e-5)
        self.decisions = 0
        self.iters = 0

    def update(self, b):
        a, dev = self.a, self.device
        t = {k: torch.as_tensor(v, device=dev) for k, v in b.items()}
        T, E = t["rew"].shape
        cinp = torch.cat([t["obs"], t["crit"]], -1)
        with torch.no_grad():
            logp, _ = logp_entropy(self.actor, t["obs"].reshape(T * E, -1), t["cont"].reshape(T * E, -1), t["picks"].reshape(T * E, -1), t["mask"].reshape(T * E, -1))
            values = self.critic(cinp.reshape(T * E, -1)).reshape(T, E)
            last = self.critic(torch.cat([t["last_obs"], t["last_crit"]], -1))
            adv, ret = gae(t["rew"] * a.reward_scale, t["done"], values, last, a.gamma, a.lam)
        n = T * E
        flat = {"obs": t["obs"].reshape(n, -1), "cinp": cinp.reshape(n, -1), "cont": t["cont"].reshape(n, -1), "picks": t["picks"].reshape(n, -1),
                "mask": t["mask"].reshape(n, -1), "logp": logp, "adv": adv.reshape(n), "ret": ret.reshape(n)}
        flat["adv"] = (flat["adv"] - flat["adv"].mean()) / (flat["adv"].std() + 1e-8)
        size = n // a.minibatches
        parts, stopped = [], False
        for _ in range(a.epochs):
            order = torch.randperm(n, device=dev)
            epoch = []
            for k in range(a.minibatches):
                idx = order[k * size:(k + 1) * size]
                mb = {key: v[idx] for key, v in flat.items()}
                loss, p = ppo_loss(self.actor, self.critic, mb, a.clip, a.vf, a.ent, a.caps)
                self.opt.zero_grad()
                self.opt_c.zero_grad()
                loss.backward()
                torch.nn.utils.clip_grad_norm_(self.actor.parameters(), a.max_grad)
                torch.nn.utils.clip_grad_norm_(self.critic.parameters(), a.max_grad)
                if self.iters >= a.warmup:
                    self.opt.step()
                self.opt_c.step()
                epoch.append(p)
            parts.extend({k: v.item() for k, v in p.items()} for p in epoch)
            # Past the target, the epochs left are not taken.
            if a.target_kl > 0 and max(p["kl"] for p in parts[-len(epoch):]) > a.target_kl:
                stopped = True
                break
        self.decisions += n
        self.iters += 1
        with torch.no_grad():
            self.actor.logstd.clamp_(a.logstd_min, 1.0)
        mean = {k: float(np.mean([p[k] for p in parts])) for k in parts[0]}
        mean["stopped"] = stopped
        mean["value_explained"] = float(1 - torch.var(ret - values) / (torch.var(ret) + 1e-8))
        return mean

    def save(self, path):
        torch.save({"actor": self.actor.state_dict(), "critic": self.critic.state_dict(), "opt": self.opt.state_dict(), "opt_c": self.opt_c.state_dict(), "decisions": self.decisions, "iters": self.iters}, path)

    def load(self, path, optimiser=True):
        s = torch.load(path, map_location=self.device)
        self.actor.load_state_dict(s["actor"])
        # A taught actor (bc.py) comes with no critic: its own is learned first (--warmup).
        self.fresh = True
        if "critic" in s:
            try:
                self.critic.load_state_dict(s["critic"])
                self.fresh = False
            except RuntimeError as err:
                # A critic for other inputs (a stage added since) is learned again first.
                print(f"critic not loaded: {str(err).splitlines()[0]}", file=sys.stderr)
        if optimiser and "opt" in s:
            self.opt.load_state_dict(s["opt"])
            self.opt_c.load_state_dict(s["opt_c"])
        self.decisions, self.iters = s.get("decisions", 0), s.get("iters", 0)


def episode_score(ev):
    """A greedy evaluation's score: minus the mean cost in seconds where episodes count one (the shaped return would
    favour slow episodes far from the goal), else the mean return."""
    eps = ev["episodes"]
    if eps and "counts" in eps[0] and "cost" in eps[0]["counts"]:
        return -float(np.mean([e["counts"]["cost"] for e in eps]))
    return float(np.mean(ev["returns"][0]))


def summary(episodes):
    by = {}
    for e in episodes:
        s = by.setdefault(e["stage"], {"n": 0, "ret": 0.0, "len": 0.0, "ends": {}})
        s["n"] += 1
        s["ret"] += e["ret"]
        s["len"] += e["n"]
        s["ends"][e["end"]] = s["ends"].get(e["end"], 0) + 1
        if "counts" in e and "cost" in e["counts"]:
            s["cost"] = s.get("cost", 0.0) + e["counts"]["cost"]
        for k in ("middle", "contacts", "downs", "seconds"):
            if "counts" in e and k in e["counts"]:
                s.setdefault("sum", {})[k] = s.get("sum", {}).get(k, 0) + e["counts"][k]
    for s in by.values():
        s["ret"] /= max(1, s["n"])
        if "cost" in s:
            s["cost"] /= max(1, s["n"])
        s["len"] /= max(1, s["n"])
    return by


def args(argv=None):
    p = argparse.ArgumentParser()
    p.add_argument("--task", required=True)
    p.add_argument("--config", default="{}")
    p.add_argument("--run", required=True)
    p.add_argument("--workers", type=int, default=16)
    p.add_argument("--envs", type=int, default=32)
    p.add_argument("--steps", type=int, default=64)
    p.add_argument("--decisions", type=float, default=2e6)
    p.add_argument("--seed", type=int, default=1)
    p.add_argument("--gamma", type=float, default=0.99)
    p.add_argument("--lam", type=float, default=0.95)
    p.add_argument("--clip", type=float, default=0.2)
    p.add_argument("--epochs", type=int, default=4)
    p.add_argument("--minibatches", type=int, default=8)
    p.add_argument("--lr", type=float, default=3e-4)
    p.add_argument("--lr-critic", type=float, default=None)
    p.add_argument("--caps", type=float, default=0.0, help="weight of the nearby-states, nearby-actions term")
    p.add_argument("--anneal", action="store_true", help="the learning rate falls in a line to nothing at the budget's end")
    p.add_argument("--ent", type=float, default=0.0)
    p.add_argument("--vf", type=float, default=0.5)
    p.add_argument("--max-grad", type=float, default=0.5)
    p.add_argument("--target-kl", type=float, default=0.05)
    p.add_argument("--reward-scale", type=float, default=1.0)
    p.add_argument("--hidden", type=lambda s: [int(x) for x in s.split(",")], default=[64, 64])
    p.add_argument("--critic-hidden", type=lambda s: [int(x) for x in s.split(",")], default=[256, 256])
    p.add_argument("--logstd0", type=float, default=-0.5)
    p.add_argument("--logstd-min", type=float, default=-3.0)
    p.add_argument("--eval-every", type=int, default=10)
    p.add_argument("--eval-seeds", type=int, default=256)
    p.add_argument("--eval-config", default=None)
    p.add_argument("--init", default=None, help="a checkpoint to start from")
    p.add_argument("--warmup", type=int, default=0, help="batches at the start that train only the critic")
    p.add_argument("--reset-logstd", type=float, default=None, help="a stage begun from another's checkpoint explores afresh at this spread")
    p.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    return p.parse_args(argv)


def main(argv=None):
    a = args(argv)
    os.makedirs(a.run, exist_ok=True)
    torch.manual_seed(a.seed)
    np.random.seed(a.seed)
    config = json.loads(a.config)
    eval_config = json.loads(a.eval_config) if a.eval_config else dict(config)
    # The potential is paid at the learner's own discount, or the shaping would change what is best.
    config["gamma"] = eval_config["gamma"] = a.gamma
    serve = Serve(a.workers, log=lambda l: print(l, file=sys.stderr))
    spec = serve.ask(cmd="spec", task=a.task, config=config)
    learner = Learner(spec, a, a.device)
    if a.init:
        learner.load(a.init, optimiser=False)
        # Each run's budget and warm-up count from its own start.
        learner.decisions = learner.iters = 0
        if learner.fresh and a.warmup == 0:
            a.warmup = 20
        if a.reset_logstd is not None:
            with torch.no_grad():
                learner.actor.logstd.fill_(a.reset_logstd)
    actor_path, log = os.path.join(a.run, "actor.json"), open(os.path.join(a.run, "log.jsonl"), "a")
    with open(os.path.join(a.run, "args.json"), "w") as f:
        json.dump({**vars(a), "spec": spec}, f, indent=1)
    best = -float("inf")
    seeds = list(range(10_000_000 + 1, 10_000_000 + 1 + a.eval_seeds))
    t_start = time.time()
    while learner.decisions < a.decisions:
        t0 = time.time()
        learner.actor.save(actor_path)
        logstd = learner.actor.logstd.detach().cpu().tolist()
        got = serve.ask(cmd="rollout", task=a.task, config=config, envs=a.envs, steps=a.steps, seed=a.seed, net=os.path.abspath(actor_path), logstd=logstd, dir=os.path.abspath(a.run))
        t1 = time.time()
        b = read_batch(got["files"], spec, a.steps, a.envs)
        t2 = time.time()
        if a.anneal:
            k = max(0.0, 1 - learner.decisions / a.decisions)
            for g in learner.opt.param_groups:
                g["lr"] = a.lr * k
            for g in learner.opt_c.param_groups:
                g["lr"] = (a.lr_critic or a.lr) * k
        parts = learner.update(b)
        t3 = time.time()
        line = {"iter": learner.iters, "decisions": learner.decisions, "wall": round(time.time() - t_start, 1),
                "time": {"rollout": round(t1 - t0, 3), "read": round(t2 - t1, 3), "update": round(t3 - t2, 3), "workers_act_ms": round(got["ms"]["act"]), "workers_env_ms": round(got["ms"]["env"]), "workers_write_ms": round(got["ms"]["write"])},
                "rate": round(got["decisions"] / max(1e-9, t3 - t0)), "train": summary(got["episodes"]), "loss": parts, "logstd": [round(x, 3) for x in logstd]}
        if learner.iters % a.eval_every == 0 or learner.decisions >= a.decisions:
            learner.actor.save(actor_path)
            ev = serve.ask(cmd="eval", task=a.task, config=eval_config, seeds=seeds, net=os.path.abspath(actor_path))
            score = episode_score(ev)
            line["eval"] = {"mean": score, "by": summary(ev["episodes"])}
            if score > best:
                best = score
                learner.actor.save(os.path.join(a.run, "best.json"))
                learner.save(os.path.join(a.run, "best.pt"))
            learner.save(os.path.join(a.run, "ckpt.pt"))
        log.write(json.dumps(line) + "\n")
        log.flush()
        ev = line.get("eval", {}).get("mean")
        print(f"iter {learner.iters} decisions {learner.decisions} rate {line['rate']}/s train {json.dumps({k: round(v['ret'], 3) for k, v in line['train'].items()})}" + (f" eval {ev:.4f}" if ev is not None else ""), flush=True)
    serve.close()
    return best


if __name__ == "__main__":
    main()
