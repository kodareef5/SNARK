"""The learner's side of the rollout server (tools/learn/serve.ts): starting it, asking it, reading its batch files,
and the policy's pieces both learners share: the actor (net.py's Net plus a spread for each continuous action), the
log-probability of an action under it with each choice's mask, and its entropy."""
import json
import math
import os
import subprocess

import numpy as np
import torch

from net import Net, to_file

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
MARK = "@serve "


class Serve:
    """The rollout server as a child process: a line of JSON out, a line back."""

    def __init__(self, workers: int, log=None):
        self.proc = subprocess.Popen(["bun", "tools/learn/serve.ts", "--workers", str(workers)], cwd=ROOT, stdin=subprocess.PIPE,
                                     stdout=subprocess.PIPE, text=True, bufsize=1)
        self.log = log
        self.ready = self._read()

    def _read(self) -> dict:
        for line in self.proc.stdout:
            if line.startswith(MARK):
                out = json.loads(line[len(MARK):])
                if "error" in out:
                    raise RuntimeError(out["error"])
                return out
            if self.log:
                self.log(line.rstrip())
        raise RuntimeError("the rollout server stopped")

    def ask(self, **cmd) -> dict:
        self.proc.stdin.write(json.dumps(cmd) + "\n")
        self.proc.stdin.flush()
        return self._read()

    def close(self):
        try:
            self.proc.stdin.write('{"cmd": "quit"}\n')
            self.proc.stdin.flush()
            self.proc.wait(timeout=30)
        except Exception:
            self.proc.kill()


def read_batch(files, spec, steps, envs, teach=False):
    """The batch files of every worker (`envs` each), joined along the environments: arrays of [T, E, ...]."""
    D, K, C, H, M = spec["obs"], spec["critic"], spec["cont"], len(spec["heads"]), sum(spec["heads"])
    T, E = steps, envs
    names = [("obs", T * E * D, (T, E, D)), ("crit", T * E * K, (T, E, K)), ("cont", T * E * C, (T, E, C)), ("picks", T * E * H, (T, E, H)),
             ("mask", T * E * M, (T, E, M)), ("rew", T * E, (T, E)), ("done", T * E, (T, E)), ("last_obs", E * D, (E, D)), ("last_crit", E * K, (E, K))]
    if teach:
        names.append(("target", T * E * (C + H), (T, E, C + H)))
    parts = {n: [] for n, _, _ in names}
    for f in files:
        flat = np.fromfile(f, dtype=np.float32)
        at = 0
        for n, size, shape in names:
            parts[n].append(flat[at:at + size].reshape(shape))
            at += size
        assert at == flat.size, f"{f}: {flat.size} numbers, expected {at}"
    axis = {"last_obs": 0, "last_crit": 0}
    return {n: np.concatenate(v, axis=axis.get(n, 1)) for n, v in parts.items()}


class Actor(torch.nn.Module):
    """The policy: a Net whose outputs are the continuous actions' means then each head's logits, and a spread each."""

    def __init__(self, spec, hidden, logstd0=-0.5):
        super().__init__()
        self.spec = spec
        self.C, self.heads = spec["cont"], list(spec["heads"])
        out = self.C + sum(self.heads)
        self.net = Net([spec["obs"], *hidden, out])
        # A small last layer, so the first actions are near nothing and the first choices near even.
        with torch.no_grad():
            self.net.layers[-1].weight.mul_(0.01)
            self.net.layers[-1].bias.zero_()
        self.logstd = torch.nn.Parameter(torch.full((self.C,), float(logstd0)))

    def forward(self, obs):
        return self.net(obs)

    def save(self, path, about=None):
        layout = self.spec["layout"]
        f = to_file(self.net, layout["name"], layout["inputs"], layout["outputs"], about)
        with open(path + ".part", "w") as fh:
            json.dump(f, fh)
        os.replace(path + ".part", path)


def head_logps(y, C, heads, picks, mask):
    """Each head's masked log-softmax and the picked choice's log-probability."""
    out, at, m = [], C, 0
    for h, n in enumerate(heads):
        logits = y[..., at:at + n].masked_fill(mask[..., m:m + n] < 0.5, -1e9)
        lp = torch.log_softmax(logits, dim=-1)
        out.append((lp, lp.gather(-1, picks[..., h:h + 1].long()).squeeze(-1), mask[..., m:m + n] > 0.5))
        at += n
        m += n
    return out


def logp_entropy(actor, obs, cont, picks, mask):
    """Log-probability of each action and the policy's entropy there (both summed over its parts)."""
    y = actor(obs)
    C, heads = actor.C, actor.heads
    logp = torch.zeros(y.shape[:-1], device=y.device)
    ent = torch.zeros(y.shape[:-1], device=y.device)
    if C:
        mean, logstd = y[..., :C], actor.logstd
        logp = logp + (-0.5 * ((cont - mean) / logstd.exp()) ** 2 - logstd - 0.5 * math.log(2 * math.pi)).sum(-1)
        ent = ent + (logstd + 0.5 * math.log(2 * math.pi * math.e)).sum().expand_as(ent)
    for lp, picked, allowed in head_logps(y, C, heads, picks, mask):
        logp = logp + picked
        p = lp.exp()
        ent = ent - (p * lp).masked_fill(~allowed, 0).sum(-1)
    return logp, ent


def flat_params(net: Net) -> np.ndarray:
    """The parameters in the network file's order: each layer's weights row by row, then its constants."""
    return np.concatenate([np.concatenate([l.weight.detach().cpu().numpy().reshape(-1), l.bias.detach().cpu().numpy()]) for l in net.layers]).astype(np.float32)


def set_flat(net: Net, flat: np.ndarray):
    at = 0
    with torch.no_grad():
        for l in net.layers:
            n = l.weight.numel()
            l.weight.copy_(torch.as_tensor(flat[at:at + n]).reshape(l.weight.shape))
            at += n
            l.bias.copy_(torch.as_tensor(flat[at:at + l.bias.numel()]))
            at += l.bias.numel()
