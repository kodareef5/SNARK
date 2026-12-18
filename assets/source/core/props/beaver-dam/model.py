"""A ridge of branches over packed bark, with pale gnawed tips."""

from math import cos, sin, tau
from pathlib import Path
from random import Random
import sys

from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "items"))
from hand_geometry import Prop, Y

SWATCHES = {"bark": (0.36, (87, 59, 38)), "end_grain": (0.20, (180, 136, 84))}


def branch(prop, start, end, radius):
    root = Vector(start)
    axis = Vector(end) - root
    length = axis.length
    sides = (6, 5, 4, 3)[prop.level]
    stations = [(0, radius), (length, radius * .73)]
    if prop.level == 0:
        stations.insert(1, (length - radius, radius * .86))
        stations[-1] = (length, radius * .37)
    surfaces = ["bark", "end_grain"] if prop.level == 0 else None
    prop.tube(root, axis.normalized(), stations, sides, "bark", cap_surface="end_grain",
              wobble=.09, band_surfaces=surfaces)


def ridge(prop):
    count = (10, 8, 6, 5)[prop.level]
    prop.tube((0, 0, 0), Y, [(0, 1.25), (.38, 1.14), (.96, .58)], count,
              "bark", oval=.60, phase=.25, wobble=.07)
    # Cross the long timbers first so that even the distant mound has an uneven crest.
    for side in (-1, 1):
        branch(prop, (-1.38 * side, .13, .58 * side), (1.40 * side, .41, .68 * side), .14)
        branch(prop, (1.23 * side, .4, .51 * side), (-1.18 * side, .74, .42 * side), .13)
        branch(prop, (-1.29 * side, .65, .35 * side), (.91 * side, 1.06, .18 * side), .12)
    for x in ((-.6, .07, .62) if prop.level < 3 else (-.6, .62)):
        branch(prop, (x - .15, .52, -.76), (x + .15, 1.15, .42), .105)
    rng = Random(807)
    for i in range((21, 15, 5, 0)[prop.level]):
        angle = tau * ((i * .618) % 1)
        turn = angle + (-.78 if i % 2 else .78)
        start = (1.35 * cos(angle), rng.uniform(.07, .24), .85 * sin(angle))
        end = (.85 * cos(turn), rng.uniform(.81, 1.21), .45 * sin(turn))
        branch(prop, start, end, rng.uniform(.068, .106))
    if prop.level == 0:
        for i in range(8):
            angle = i * tau / 8
            center = Vector((cos(angle), .62, .59 * sin(angle)))
            axis = Vector((-.31 * sin(angle), .46, .15 * cos(angle)))
            prop.tube(center, axis.normalized(), [(-.38, .042), (.38, .023)], 4,
                      "bark", cap_surface="end_grain")


for level in range(4):
    dam = Prop(level, SWATCHES)
    ridge(dam)
    dam.build("beaver_dam")
