"""A small network as the trainers make it and the server reads it (shared/learn/net.ts): dense layers, ReLU between,
none after the last, inputs scaled by a fixed mean and scale. `save` writes the JSON file the server refuses for any
other layout. Run as a script, it writes the fixture tests/tools/learn-net.test.ts checks the server's forward pass by."""
import json
import sys

import torch
from torch import nn

FNV_OFFSET, FNV_PRIME = 0x811C9DC5, 0x01000193


def hash_string(s: str) -> int:
    """FNV-1a, 32 bit, over each UTF-16 unit's low byte then its high byte (shared/hash.ts)."""
    h = FNV_OFFSET
    for ch in s.encode("utf-16-le"):
        h = ((h ^ ch) * FNV_PRIME) & 0xFFFFFFFF
    return h


def layout_hash(name: str, inputs: list, outputs: list) -> int:
    return hash_string(f"{name}|{','.join(f'{n}:{w}' for n, w in inputs)}|{','.join(f'{n}:{w}' for n, w in outputs)}")


class Net(nn.Module):
    """Dense layers of `sizes`, ReLU between, inputs scaled by `mean` and `scale` (tensors of the first size)."""

    def __init__(self, sizes: list, mean=None, scale=None):
        super().__init__()
        self.sizes = list(sizes)
        self.layers = nn.ModuleList(nn.Linear(a, b) for a, b in zip(sizes, sizes[1:]))
        self.register_buffer("mean", torch.zeros(sizes[0]) if mean is None else torch.as_tensor(mean, dtype=torch.float32))
        self.register_buffer("scale", torch.ones(sizes[0]) if scale is None else torch.as_tensor(scale, dtype=torch.float32))

    def forward(self, x):
        x = (x - self.mean) / self.scale
        for i, layer in enumerate(self.layers):
            x = layer(x)
            if i + 1 < len(self.layers):
                x = torch.relu(x)
        return x


def to_file(net: Net, name: str, inputs: list, outputs: list, about=None) -> dict:
    assert net.sizes[0] == sum(w for _, w in inputs) and net.sizes[-1] == sum(w for _, w in outputs)
    out = {
        "layout": name,
        "hash": layout_hash(name, inputs, outputs),
        "sizes": net.sizes,
        "weights": [layer.weight.detach().cpu().float().reshape(-1).tolist() for layer in net.layers],
        "biases": [layer.bias.detach().cpu().float().tolist() for layer in net.layers],
        "mean": net.mean.cpu().tolist(),
        "scale": net.scale.cpu().tolist(),
    }
    if about:
        out["about"] = about
    return out


def save(path: str, net: Net, name: str, inputs: list, outputs: list, about=None) -> None:
    with open(path, "w") as f:
        json.dump(to_file(net, name, inputs, outputs, about), f)


if __name__ == "__main__":
    # The fixture: a seeded 7-16-16-3 network, its file, inputs and torch's outputs for them.
    torch.manual_seed(7)
    inputs, outputs = [["pose", 4], ["goal", 3]], [["act", 2], ["mode", 1]]
    net = Net([7, 16, 16, 3], mean=torch.randn(7), scale=torch.rand(7) + 0.5)
    x = torch.randn(32, 7) * 3
    with torch.no_grad():
        y = net(x)
    fixture = {"file": to_file(net, "toy", inputs, outputs), "inputs": inputs, "outputs": outputs, "x": x.tolist(), "y": y.tolist()}
    with open(sys.argv[1], "w") as f:
        json.dump(fixture, f)
    print(f"wrote {sys.argv[1]}: hash {fixture['file']['hash']}")
