"""Clear the native blanket and rider while preserving the surface charts."""
import argparse
import json
from pathlib import Path
import sys

import numpy as np
from scipy.interpolate import RegularGridInterpolator
from scipy.ndimage import gaussian_filter, maximum_filter

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from fit import apply, matrices, ramp, unit


class Blanket:
    def __init__(self, saddle, spec):
        self.x, self.z = [np.linspace(*spec[key]) for key in ('x', 'z')]
        roof = np.empty((len(self.x), len(self.z)))
        for i, x in enumerate(self.x):
            for j, z in enumerate(self.z):
                pick = ((saddle[:, 0] - x) ** 2 + (saddle[:, 2] - z) ** 2) < .0005 ** 2
                if not pick.any():
                    raise ValueError(f'The worn blanket has no grid point at {x}, {z}')
                roof[i, j] = saddle[pick, 1].min()
        self.roof = roof

    def height(self, x, z):
        # Take the lower of the two triangulations of each native pad quad.
        ix = np.clip((x - self.x[0]) / (self.x[1] - self.x[0]), 0, len(self.x) - 1)
        iz = np.clip((z - self.z[0]) / (self.z[1] - self.z[0]), 0, len(self.z) - 1)
        i = np.minimum(ix.astype(int), len(self.x) - 2)
        j = np.minimum(iz.astype(int), len(self.z) - 2)
        u, v = ix - i, iz - j
        h = self.roof
        plane = h[i, j] * (1 - u - v) + h[i + 1, j] * u + h[i, j + 1] * v
        twist = h[i + 1, j + 1] - h[i + 1, j] - h[i, j + 1] + h[i, j]
        return plane + np.minimum(twist * np.minimum(u, v), twist * np.maximum(0, u + v - 1))

    def subset(self, p, margin=0):
        x, _, z = p.T
        return (x >= self.x[0] - margin) & (x <= self.x[-1] + margin) & (z >= self.z[0] - margin) & (z <= self.z[-1] + margin)


def surface_samples(low):
    p = low['points'][low['tri']]
    for a in range(5):
        for b in range(5 - a):
            yield (a * p[:, 0] + b * p[:, 1] + (4 - a - b) * p[:, 2]) / 4


def penetration(pad, points):
    p = points[pad.subset(points)]
    return (p[:, 1] - pad.height(p[:, 0], p[:, 2])).max(initial=-np.inf)


class Tuck:
    def __init__(self, pad, low, high, clearance):
        self.pad = pad
        width = .23
        step = .014
        xx = np.arange(pad.x[0] - width, pad.x[-1] + width + step, step)
        zz = np.arange(pad.z[0] - width, pad.z[-1] + width + step, step)
        amount = np.zeros((len(xx), len(zz)))
        for source in (high['points'], *surface_samples(low)):
            p = source[pad.subset(source, margin=.024)]
            needed = p[:, 1] - pad.height(p[:, 0], p[:, 2]) + clearance
            loc = np.rint((p[:, [0, 2]] - [xx[0], zz[0]]) / step).astype(int)
            np.maximum.at(amount, (loc[:, 0], loc[:, 1]), needed)
        amount = gaussian_filter(maximum_filter(amount, size=9), 1.55)
        self.field = RegularGridInterpolator((xx, zz), amount, bounds_error=False, fill_value=0)

    def lower(self, p):
        target = self.pad.height(p[:, 0], p[:, 2])
        above = ramp(p[:, 1] - target, -.97, -.19)
        return above * self.field(p[:, [0, 2]])

    def deform(self, surface):
        p, n = surface['points'], surface['normals']
        # The inverse-transpose of a vertical displacement rotates scan detail with its plate.
        for start in range(0, len(p), 32768):
            sl = slice(start, start + 32768)
            q = p[sl].copy()
            shift = self.lower(q)
            if not shift.any():
                continue
            gradient = np.column_stack([(self.lower(q + axis) - self.lower(q - axis)) / .002
                                        for axis in np.eye(3) * .001])
            if gradient[:, 1].max() >= 1:
                raise ValueError('Blanket compression would invert the back')
            n[sl] = unit(n[sl] + gradient * (n[sl, 1] / (1 - gradient[:, 1]))[:, None])
            p[sl, 1] -= shift
            if 'scan' in surface:
                m = matrices(surface['pose'], surface['joints'][sl], surface['weights'][sl])
                surface['scan'][sl] -= m[:, :, 1] * shift[:, None]
                surface['scan_normals'][sl] = unit(np.linalg.solve(m[:, :, :3].transpose(0, 2, 1), n[sl, :, None])[:, :, 0])


def replace(path, data, compress):
    temporary = path.with_suffix('.seat.npz')
    save = np.savez_compressed if compress else np.savez
    save(temporary, **data)
    temporary.replace(path)


def rider_relief(surface, spec, key='rider_relief'):
    stamp = json.dumps(spec, sort_keys=True)
    if key in surface:
        if str(surface[key]) != stamp:
            raise ValueError('Rebuild the surface before changing its rider clearance')
        return False
    points, normals = surface['points'], surface['normals']
    centre, radii = np.asarray(spec['centre']), np.asarray(spec['radii'])
    shift = np.asarray(spec['shift'], dtype=float)
    if shift[0] or np.any(radii <= 0) or centre[0] <= radii[0]:
        raise ValueError('The paired rider clearance needs disjoint left and right patches')
    offset = points.copy()
    offset[:, 0] = np.abs(offset[:, 0])
    offset -= centre
    radius = np.linalg.norm(offset / radii, axis=1)
    affected = np.flatnonzero(radius < 1)
    t = 1 - radius[affected]
    delta = (t * t * (3 - 2 * t))[:, None] * shift
    slope = -6 * t * (1 - t) / np.maximum(radius[affected], 1e-12)
    gradient = slope[:, None] * offset[affected] / radii ** 2
    gradient[:, 0] *= np.sign(points[affected, 0])
    determinant = 1 + gradient @ shift
    if np.any(determinant <= 0):
        raise ValueError('The rider clearance would fold a plate')
    # The unit normal follows the inverse transpose of this local displacement.
    n = normals[affected]
    normals[affected] = unit(n - gradient * ((n @ shift) / determinant)[:, None])
    points[affected] += delta
    if 'scan' in surface:
        mat = matrices(surface['pose'], surface['joints'][affected], surface['weights'][affected])
        surface['scan'][affected] += np.einsum('nij,nj->ni', mat[:, :, :3], delta)
        normal_matrix = mat[:, :, :3].transpose(0, 2, 1)
        surface['scan_normals'][affected] = unit(np.linalg.solve(normal_matrix, normals[affected, :, None])[:, :, 0])
    surface[key] = np.asarray(stamp)
    return True


def round_trip(high):
    error = 0
    for start in range(0, len(high['points']), 32768):
        sl = slice(start, start + 32768)
        m = matrices(high['pose'], high['joints'][sl], high['weights'][sl])
        error = max(error, np.linalg.norm(apply(m, high['points'][sl]) - high['scan'][sl], axis=1).max())
    if error > .001:
        raise ValueError('The tucked scan missed its one-millimetre round trip')
    return error


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('species')
    parser.add_argument('--scratch', type=Path, default=Path('/private/tmp/snark-tek'))
    parser.add_argument('--rider', action='store_true', help='clear the boots after closing the castings')
    parser.add_argument('--surface', type=Path, help='closed low mesh to clear for the rider')
    args = parser.parse_args()
    folder = HERE.parent / args.species
    plan = json.loads((folder / 'landmarks.json').read_text())
    if args.rider:
        high_path, low_path = args.scratch / 'high.npz', args.surface or folder / 'low0.npz'
        with np.load(high_path) as h, np.load(low_path) as l:
            high, low = dict(h), dict(l)
        if 'exterior_count' not in low:
            raise ValueError('The rider fit needs the closed low mesh')
        changed_high = rider_relief(high, plan['riderRelief'])
        changed_low = rider_relief(low, plan['riderRelief'])
        error = round_trip(high)
        if changed_high:
            replace(high_path, high, False)
        if changed_low:
            replace(low_path, low, True)
        print(f'Rider clearance applied to high={changed_high}, low={changed_low}. Round trip {1000 * error:.6f} mm.')
        return
    spec = plan['blanket']
    saddle = np.fromfile(args.scratch / plan['family'] / 'saddle.bin', 'f4').reshape(-1, 3)
    pad = Blanket(saddle, spec)
    high_path, low_path = args.scratch / 'high.npz', args.scratch / 'low.npz'
    with np.load(high_path) as h, np.load(low_path) as l:
        high, low = dict(h), dict(l)
    before = [penetration(pad, high['points']), max(penetration(pad, p) for p in surface_samples(low))]
    if max(before) <= -spec['clearance'] * .75:
        print(f'Blanket already clears both surfaces by {-max(before) * 1000:.1f} mm')
        return
    warp = Tuck(pad, low, high, spec['clearance'])
    warp.deform(high)
    warp.deform(low)
    after = [penetration(pad, high['points']), max(penetration(pad, p) for p in surface_samples(low))]
    if max(after) >= 0:
        raise ValueError(f'The blanket still intersects the body by {max(after) * 1000:.1f} mm')
    error = round_trip(high)
    replace(high_path, high, False)
    replace(low_path, low, True)
    print(f'Blanket depth at high and low: {np.round(np.array(before)*1000, 1)} mm before; '
          f'{np.round(np.array(after)*1000, 1)} mm after. Round trip {1000*error:.5f} mm.')


if __name__ == '__main__':
    main()
