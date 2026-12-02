"""The learner checked by hand: one minibatch's clipped loss worked out in plain numpy beside ppo.ppo_loss, its gradient
beside central differences of that hand loss, and GAE beside a loop written out. Prints a line each and exits 1 on a
difference. tests/tools/learn-ppo.test.ts runs it."""
import math
import os
import sys

import numpy as np
import torch

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from loop import Actor  # noqa: E402
from ppo import BOUND, Critic, gae, ppo_loss  # noqa: E402

torch.set_default_dtype(torch.float64)
CLIP, VF, ENT = 0.2, 0.5, 0.01
spec = {"layout": {"name": "check", "inputs": [["x", 3]], "outputs": [["a", 2], ["h1", 3], ["h2", 2]]}, "obs": 3, "cont": 2, "heads": [3, 2], "critic": 1}


def mlp(layers, x):
    for i, (w, b) in enumerate(layers):
        x = x @ w.T + b
        if i + 1 < len(layers):
            x = np.maximum(x, 0)
    return x


def hand_loss(aw, logstd, cw, mb):
    """The loss in numpy, from the layers' weights and the spread."""
    y = mlp(aw, mb["obs"])
    mean, sd = y[:, :2], np.exp(logstd)
    logp = (-0.5 * ((mb["cont"] - mean) / sd) ** 2 - logstd - 0.5 * math.log(2 * math.pi)).sum(1)
    ent = np.full(len(y), (logstd + 0.5 * math.log(2 * math.pi * math.e)).sum())
    at = 2
    for h, n in enumerate([3, 2]):
        logits, allowed = y[:, at:at + n], mb["mask"][:, at - 2:at - 2 + n] > 0.5
        z = np.where(allowed, logits, -np.inf)
        lse = np.log(np.exp(z - z.max(1, keepdims=True)).sum(1, keepdims=True)) + z.max(1, keepdims=True)
        lp = z - lse
        logp = logp + lp[np.arange(len(y)), mb["picks"][:, h].astype(int)]
        p = np.exp(lp)
        ent = ent - np.where(allowed, p * np.where(allowed, lp, 0), 0).sum(1)
        at += n
    ratio = np.exp(logp - mb["logp"])
    pg = -np.minimum(ratio * mb["adv"], np.clip(ratio, 1 - CLIP, 1 + CLIP) * mb["adv"]).mean()
    v = mlp(cw, mb["cinp"])[:, 0]
    vloss = 0.5 * ((v - mb["ret"]) ** 2).mean()
    bound = BOUND * (np.maximum(np.abs(mean) - 1, 0) ** 2).sum(1).mean()
    return pg + VF * vloss - ENT * ent.mean() + bound


def weights(m):
    return [(l.weight.detach().numpy().copy(), l.bias.detach().numpy().copy()) for l in m]


def main():
    torch.manual_seed(3)
    rng = np.random.default_rng(3)
    actor, critic = Actor(spec, [8, 8], logstd0=-0.3), Critic(4, [8])
    with torch.no_grad():
        actor.net.layers[-1].weight.normal_(0, 0.5)
        actor.net.layers[-1].bias[:2].fill_(0.9)
    n = 6
    mask = np.ones((n, 5))
    mask[0, 1] = mask[2, 0] = mask[4, 4] = 0
    picks = np.stack([rng.integers(0, 3, n), rng.integers(0, 2, n)], 1).astype(np.float64)
    picks[0, 0], picks[2, 0], picks[4, 1] = 2, 1, 0
    mb = {"obs": rng.normal(size=(n, 3)), "cont": rng.normal(size=(n, 2)), "picks": picks, "mask": mask, "adv": rng.normal(size=n), "ret": rng.normal(size=n)}
    # Old log-probabilities a little off the new, so some ratios are clipped.
    mb["logp"] = rng.normal(-4, 0.3, n)
    mb["cinp"] = np.concatenate([mb["obs"], rng.normal(size=(n, 1))], 1)
    t = {k: torch.as_tensor(v) for k, v in mb.items()}
    loss, _ = ppo_loss(actor, critic, t, CLIP, VF, ENT)
    aw, cw, ls = weights(actor.net.layers), weights(critic.layers), actor.logstd.detach().numpy().copy()
    hand = hand_loss(aw, ls, cw, mb)
    ok = abs(loss.item() - hand) < 1e-9 * max(1, abs(hand))
    print(f"{'ok' if ok else 'FAIL'} loss {loss.item():.12f} by hand {hand:.12f}")
    loss.backward()
    worst = 0.0
    checks = [("actor", 0, (1, 2)), ("actor", 1, (0, 3)), ("actor", 2, (3, 1)), ("actor", 2, (0, 1)), ("critic", 0, (2, 1)), ("critic", 1, (0, 4)), ("logstd", 0, (1,))]
    for kind, layer, idx in checks:
        h = 1e-6
        if kind == "logstd":
            g = actor.logstd.grad[idx].item()
            up, down = ls.copy(), ls.copy()
            up[idx] += h
            down[idx] -= h
            num = (hand_loss(aw, up, cw, mb) - hand_loss(aw, down, cw, mb)) / (2 * h)
        else:
            mods, ws = (actor.net.layers, aw) if kind == "actor" else (critic.layers, cw)
            g = mods[layer].weight.grad[idx].item()
            up = [(w.copy(), b) for w, b in ws]
            down = [(w.copy(), b) for w, b in ws]
            up[layer][0][idx] += h
            down[layer][0][idx] -= h
            num = ((hand_loss(up, ls, cw, mb) - hand_loss(down, ls, cw, mb)) if kind == "actor" else (hand_loss(aw, ls, up, mb) - hand_loss(aw, ls, down, mb))) / (2 * h)
        err = abs(g - num) / max(1e-6, abs(num))
        worst = max(worst, err)
        print(f"{'ok' if err < 1e-5 else 'FAIL'} gradient {kind} {layer} {idx}: {g:.9f} against {num:.9f}")
        ok = ok and err < 1e-5
    # GAE written out, with an episode ending in the middle.
    rew, done = np.array([[1.0, 0.5], [0.0, -1.0], [2.0, 0.25]]), np.array([[0.0, 0.0], [1.0, 0.0], [0.0, 1.0]])
    values, last, g, lam = np.array([[0.3, -0.2], [0.1, 0.4], [-0.5, 0.2]]), np.array([0.7, -0.3]), 0.9, 0.8
    want = np.zeros_like(rew)
    for e in range(2):
        run = 0.0
        for k in (2, 1, 0):
            nxt = last[e] if k == 2 else values[k + 1, e]
            delta = rew[k, e] + g * nxt * (1 - done[k, e]) - values[k, e]
            run = delta + g * lam * (1 - done[k, e]) * run
            want[k, e] = run
    adv, ret = gae(torch.as_tensor(rew), torch.as_tensor(done), torch.as_tensor(values), torch.as_tensor(last), g, lam)
    gok = np.allclose(adv.numpy(), want, atol=1e-12) and np.allclose(ret.numpy(), want + values, atol=1e-12)
    print(f"{'ok' if gok else 'FAIL'} gae {adv.numpy().round(6).tolist()} by hand {want.round(6).tolist()}")
    sys.exit(0 if ok and gok else 1)


if __name__ == "__main__":
    main()
