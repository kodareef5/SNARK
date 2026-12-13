"""Periodic finishes for the machines and the cut faces of their fuel."""
from math import pi
from pathlib import Path
import sys
import numpy as np

here = Path(__file__).resolve().parent
sys.path.insert(0, str(here.parent.parent / "items"))
from swatch_maps import grain, write_maps

folder = here / "tex"
folder.mkdir(exist_ok=True)
rng = np.random.default_rng(4220)
tau = 2 * pi
side = 256
y, x = (np.mgrid[:side, :side] + 0.5) / side


def edge(d, w):
    return np.clip(1.5 - np.abs(d) / w, 0, 1)


def line(t, w):
    return edge((t + 0.5) % 1 - 0.5, w)


def tint(colour, level):
    return np.array(colour) * level[..., None]


def coat(name, metal, tone, rough, intensity):
    streak = grain(rng, side, 0.3, 12)
    dust = grain(rng, side, 0.12, 0.12)
    haze = grain(rng, side, 11, 22)
    u, v = x * 3 + 0.27, y * 3 + 0.28
    s = v - np.clip(np.abs((u + 0.5) % 1 - 0.5) - 0.34, 0, 1)
    joint = np.maximum(line(u, 0.014), line(s, 0.015))
    seam = line(u - 0.06, 0.009)
    border = np.maximum(line(u + 0.026, 0.016), line(s + 0.035, 0.013))
    notch = line(s - 0.079, 0.020) * line(u - 0.31, 0.065)
    dots = line(u + 0.14, 0.025) * line(v - 0.5, 0.19) * line(v * 8, 0.22)
    incised = np.maximum.reduce((joint, dots, seam * 0.48))
    polish = (0.035 * streak + 0.027 * dust + 0.032 * haze)
    light = 1 + polish + intensity * (0.15 * border - 0.47 * incised)
    albedo = tint(tone, light)
    albedo += tint([118, 54, 6], notch) - tint(tone, notch * 0.54)
    height = -0.34 * incised + 0.091 * border + 0.014 * streak + 0.018 * dust
    write_maps(folder, name, albedo, height, rough + 0.038 * haze + 0.04 * dust + 0.24 * joint,
               metal - 0.13 * incised, 0.97 - 0.25 * incised)


def plasma(name, tone, core, rim):
    y = (np.arange(side)[:, None] + 0.5) / side + 0.065
    u = x + 0.024 * np.sin(tau * y) + 0.012 * np.sin(6 * tau * y)
    v = y + 0.008 * np.sin(tau * 5 * x)
    vein = line(7 * u + 2 * v, 0.061)
    facet = np.sin(tau * (5 * x - 3 * y)) * np.sin(tau * (x + y))
    detail = grain(rng, side, 0.3, 3.2)
    flow = np.cos(tau * (2 * u + v)) + 0.35 * np.sin(tau * 11 * u)
    cells = line(12 * y + 0.42, 0.095) * line(16 * x + 0.45, 0.25)
    albedo = tint(tone, 1 + 0.16 * facet + 0.035 * detail) + tint(core, vein + 0.4 * cells)
    albedo += tint(rim, 0.5 + 0.38 * flow)
    write_maps(folder, name, albedo, 0.08 * facet + 0.1 * vein + 0.01 * detail,
               0.23 + 0.026 * detail, 0.29 + 0.12 * facet, 0.99)


coat("graphite", 0.74, [42, 52, 70], 0.37, 0.96)
coat("alloy", 0.78, [183, 199, 208], 0.31, 0.50)
plasma("current", [16, 148, 222], [123, 89, 68], [20, 98, 38])
plasma("cold", [14, 54, 86], [25, 63, 70], [22, 50, 43])
