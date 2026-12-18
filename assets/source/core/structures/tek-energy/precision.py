"""Fit connected metal surfaces to the shared machine atlas before export."""

from collections import defaultdict
from math import cos, sin, tau
from pathlib import Path
import sys

from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "items"))
from hand_geometry import Prop, frame

SKINS = {
    "graphite": (59, 65, 70), "alloy": (131, 132, 127),
    "silver": (177, 179, 175), "copper": (166, 96, 58),
    "rubber": (26, 29, 30), "vent": (40, 45, 47),
    "glass": (17, 32, 37),
}
FINISH = {name: (1, colour) for name, colour in SKINS.items()}
FINISH.update({
    "machined": (1, SKINS["graphite"]), "display": (1, SKINS["glass"]),
    "console": (1, (34, 66, 74)), "meter": (1, (38, 84, 88)),
    "current": (.26, (109, 229, 233)), "cold": (.26, (17, 70, 84)),
})


def charts(mesh):
    # A lathed shoulder and the straight barrel below share their brushed grain up to the UV seam.
    edges = {}
    parent = list(range(len(mesh.faces)))

    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i, (face, uv, tag) in enumerate(zip(mesh.faces, mesh.uv, mesh.surfaces)):
        if tag not in SKINS:
            continue
        row = [(v, round(u, 6), round(w, 6)) for v, (u, w) in zip(face, uv)]
        for a, b in zip(row, row[1:]+row[:1]):
            other = edges.get((tag, b, a))
            if other is not None:
                parent[root(i)] = root(other)
            edges[tag, a, b] = i
    islands = defaultdict(list)
    for i, tag in enumerate(mesh.surfaces):
        if tag in SKINS:
            islands[root(i)].append(i)
    return islands.values()


def shadow(mesh, tree, i):
    points = [mesh.points[j] for j in mesh.faces[i]]
    centre = sum(points, Vector()) / len(points)
    n = sum((a.cross(b) for a, b in zip(points, points[1:]+points[:1])), Vector()).normalized()
    u, v = frame(n)
    start = centre + n * .0004
    occlusion = 0
    for k in range(10):
        angle = tau * k * .381966
        r = ((k+.5) / 10)**.5
        ray = (cos(angle)*u + sin(angle)*v)*r + n*(1-r*r)**.5
        hit = tree.ray_cast(start, ray, .16)[3]
        if hit is not None:
            occlusion += 1 - hit/.16
    return occlusion / 10


def surface(mesh, tree, island):
    tag = mesh.surfaces[island[0]]
    slot = list(SKINS).index(tag)
    us, vs = zip(*(uv for i in island for uv in mesh.uv[i]))
    u0, v0 = min(us), min(vs)
    across, up = max(us)-u0, max(vs)-v0
    turn = up > across
    long, short = (up, across) if turn else (across, up)
    # Sample cavity depth on the actual assembled parts, then select the matching trim strip.
    probes = island[::max(1, len(island)//12)]
    shade = sum(shadow(mesh, tree, i) for i in probes) / len(probes)
    width = min(466, max(20, long*860))
    height = min(126, max(12, short*850))
    x = 256 + 512*(slot % 2) + (466-width)*.4*sin(island[0])
    y = 256*(slot//2) + 80 + shade*105
    for i in island:
        mesh.surfaces[i] = "machined"
        chart = [(u-u0, v-v0) for u, v in mesh.uv[i]]
        if turn:
            chart = [(v, short-u) for u, v in chart]
        mesh.uv[i] = [((x + width*(u/max(long, 1e-8)-.5))/1024,
                       1-(y - height*(v/max(short, 1e-8)-.5))/1024) for u, v in chart]


class Machine(Prop):
    def badge(self, centre, width, tag):
        if self.level:
            return
        x, y, z = centre
        ring = [(x+u*width, y+v*width/3) for u, v in ((-.5,.5), (.5,.5), (.5,-.5), (-.5,-.5))]
        self.shell([[(u, v, d) for u, v in ring] for d in (z+.001, z-.003)], "graphite")
        self.surfaces[-1] = "machined"
        top = {"flux": 780, "optic": 907}[tag]
        self.uv[-1] = [(u/1024, 1-(top+v)/1024) for u, v in ((946,0), (598,0), (598,116), (946,116))]

    def build(self, name, **options):
        if self.textured:
            tree = BVHTree.FromPolygons(self.points, self.faces)
            for island in charts(self):
                surface(self, tree, island)
            for i, tag in enumerate(self.surfaces):
                if tag not in ("meter", "console"):
                    continue
                # The operator looks toward +Z, so +X is on the left of the instrument.
                x, y = zip(*[(-self.points[j].x, self.points[j].y) for j in self.faces[i]])
                left, top, w, h = (12, 12, 288, 480) if tag == "console" else (316, 18, 186, 103)
                self.surfaces[i] = "display"
                self.uv[i] = [((left+w*(u-min(x))/(max(x)-min(x)))/512,
                               1-(top+h*(max(y)-v)/(max(y)-min(y)))/512) for u, v in zip(x, y)]
        super().build(name, **options)
