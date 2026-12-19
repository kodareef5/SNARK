"""A trail saddle cut to the Castoroides back. Coordinates are metres in the rig's rest pose."""
import math
from pathlib import Path
import sys

from mathutils import Vector

from tack import uv

HERE = Path(__file__).resolve().parent
sys.path.append(str(HERE.parent/'carbonemys'))
from mesh import Surface

PI = math.pi


def power(v, p):
    return math.copysign(abs(v)**p, v)


class Leather(Surface):
    def quad(self, ids, piece, u, v, r, b):
        self.f(ids, [uv(piece, x, y) for x, y in [(u, v), (r, v), (r, b), (u, b)]], 0)

    def panel(self, piece, shape, m, n, thickness, lining='welt'):
        """Turn the edge of a padded panel back onto its lining."""
        rings = []
        for side in (0, 1):
            grid = []
            for j in range(n+1):
                row = []
                for i in range(m+1):
                    u, v = i/m, j/n
                    edge = i in (0, m) or j in (0, n)
                    row.append(self.v(shape(u, v, thickness*(side+(.18-.36*side)*edge)), 'chest'))
                grid.append(row)
            for j in range(n):
                for i in range(m):
                    a, b = grid[j], grid[j+1]
                    self.quad([a[i], a[i+1], b[i+1], b[i]], lining if side else piece,
                              i/m, j/n, (i+1)/m, (j+1)/n)
            rings.append(grid[0][:-1]+[row[-1] for row in grid[:-1]]+
                         grid[-1][:0:-1]+[row[0] for row in grid[:0:-1]])
        a, b = rings
        for i in range(len(a)):
            j = (i+1) % len(a)
            self.quad([a[i], a[j], b[j], b[i]], lining, (i % 4)/4, 0, (i % 4+1)/4, 1)

    def loft(self, piece, sections, sides, point, finish=None):
        """Wrap a continuous hide around a carved profile, with the seam underneath."""
        rings = []
        for row in sections:
            rings.append([self.v(point(row, 2*PI*j/sides), 'chest') for j in range(sides)])
        for i, (a, b) in enumerate(zip(rings, rings[1:])):
            part, v, end = finish(i) if finish else (piece, i/(len(rings)-1), (i+1)/(len(rings)-1))
            for j in range(sides):
                k = (j+1) % sides
                self.quad([a[j], a[k], b[k], b[j]], part, j/sides, v, (j+1)/sides, end)
        for i in (0, -1):
            center = sum((self.points[j] for j in rings[i]), Vector())/sides
            mid = self.v((center.x, center.z, -center.y), 'chest')
            mat = finish(i if i == 0 else len(sections)-2)[0] if finish else piece
            for j in range(sides):
                k = (j+1) % sides
                coords = [uv(mat, .5+.32*math.sin(t*2*PI/sides), .5+.32*math.cos(t*2*PI/sides)) for t in (j, k)]
                self.f([mid, rings[i][j], rings[i][k]], [uv(mat, .5, .5), *coords], 0)


if __name__ == '__main__':
    sys.path.insert(0, str(HERE.parent))
    from field_skirts import make
    make(HERE)
