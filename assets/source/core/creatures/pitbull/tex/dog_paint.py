"""Remove the studio light in sculpt space and paint the fitted parts."""

import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates

from ears import EarField
from landmarks import EYES, LIP
from paint import linear, ramp, srgb
from sculpt_transfer import sample, unit

PALETTE = np.array([(0, 0, 0), (255, 0, 0), (0, 255, 0), (0, 0, 255), (0, 255, 255)], dtype='u1')
LUMA = np.array([.2126, .7152, .0722])


def lip_weight(p):
    keep = np.all((p > LIP.min(axis=0)-.014) & (p < LIP.max(axis=0)+.014), axis=1)
    points = p[keep]
    dist = np.full(len(points), np.inf)
    for a, b in zip(LIP, LIP[1:]):
        ab = b-a
        ap = points-a
        t = np.clip(np.einsum('ij,j->i', ap, ab) / np.dot(ab, ab), 0, 1)
        dist = np.minimum(dist, np.linalg.norm(ap - t[:, None]*ab, axis=1))
    weight = np.zeros(len(p))
    weight[keep] = 1-ramp(.003, .010, dist)
    return weight


def anatomy(p, colour):
    x, h, z = p.T
    light = np.einsum('ij,j->i', colour, LUMA)
    throat_or_paws = ((h < .538) & (z > -.05)) | (h < .085)
    blaze = throat_or_paws * ramp(.43, .55, light)
    nose_radius = ((x + .225) / .031)**2 + ((h - .58) / .023)**2
    nose = (1-ramp(.76, 1.16, nose_radius)) * ramp(.405, .420, z)
    lips = lip_weight(p)
    ear = ramp(.672, .687, h) * ramp(.05, .089, colour[:, 0]-colour[:, 1])
    return blaze, np.maximum(nose, lips), ear


class StudioLight:
    """Blur the coat's linear luminance across UV seams in a 3D grid."""

    cell = .009

    def __init__(self, pos, tri, uv, image):
        corner = pos[tri]
        points = corner.mean(axis=1)
        area = np.linalg.norm(np.cross(corner[:, 1]-corner[:, 0], corner[:, 2]-corner[:, 0]), axis=1)
        colour = sample(image, uv[tri].mean(axis=1)) / 255
        normal = unit(np.cross(corner[:, 1]-corner[:, 0], corner[:, 2]-corner[:, 0]))
        self.ears = EarField(points, normal, area, colour)
        blaze, nose, ear = anatomy(points, colour)
        keep = np.maximum.reduce([blaze, nose, ear]) < .24
        luma = np.clip(np.einsum('ij,j->i', linear(colour), LUMA), .005, .28)
        self.origin = points.min(axis=0) - self.cell
        index = np.rint((points - self.origin) / self.cell).astype(int)
        shape = tuple(index.max(axis=0) + 2)
        weight = np.zeros(shape, 'f4')
        light = np.zeros_like(weight)
        np.add.at(weight, tuple(index[keep].T), area[keep])
        np.add.at(light, tuple(index[keep].T), area[keep] * np.log(luma[keep]))
        # The blur has a 3.4 cm radius at game scale.
        weight = gaussian_filter(weight, 4.4)
        self.grid = np.exp(gaussian_filter(light, 4.4) / np.maximum(weight, 1e-13))

    def coat(self, p, colour, orm):
        broad = map_coordinates(self.grid, ((p-self.origin)/self.cell).T, order=1, mode='nearest')
        blaze, nose, ear = anatomy(p, colour)
        pigment = linear(colour)
        luma = np.einsum('ij,j->i', pigment, LUMA)
        # Lift the belly to the flank exposure while retaining characteristic facial markings.
        gain = np.clip((.100 / np.maximum(broad, .008))**.88, .62, 2.8)
        # Deep fur keeps a cool undertone. The diffuse flank follows the studio swatch.
        light = ramp(.023, .082, luma*gain)[:, None]
        tint = (1-light)*[.90, .99, 1.12] + light*[1.22, .977, .88]
        target = 1.32 * tint * (.15*pigment + .85*luma[:, None])
        # Keep the approved blaze, ear skin, lips and nose on their original curve.
        markings = np.maximum.reduce([ear, nose, blaze])[:, None]
        mark_colour = .50*pigment*[.81, 1.03, 1.35] + .50*luma[:, None]*[.91, 1., 1.13]
        target += markings*(mark_colour-target)
        blend = 1 - np.maximum.reduce([.85*ear, .69*nose, .86*blaze])
        result = srgb(pigment*(1-blend[:, None]) + target*(gain*blend)[:, None])
        rough = np.clip(.71 + .44*(orm[:, 1]-.72), .60, .83)
        rough += nose * (.31+.15*orm[:, 1]-rough)
        orm = np.column_stack([np.ones(len(p)), rough, np.zeros(len(p))])
        region = np.ones(len(p), dtype='u1')
        region[ear > .48], region[nose > .43], region[blaze > .48] = 0, 3, 2
        return result, orm, region


def eye_coverage(p):
    weight = np.zeros(len(p))
    for center, aim in EYES.values():
        delta = p - center
        horizontal = unit(np.cross([0, 1, 0], aim))
        u = np.einsum('ij,j->i', delta, horizontal)/.014
        v = np.einsum('ij,j->i', delta, np.cross(aim, horizontal))/.010
        depth = np.abs(np.einsum('ij,j->i', delta, aim))
        weight = np.maximum(weight, (1-ramp(.79, 2.8, u*u+v*v))*(1-ramp(.014, .028, depth)))
    return weight


def lid_sample(points):
    lookup = points.copy()
    # The clone starts above the iris irrespective of the lid's height.
    right = points[:, 0] < -.216
    lookup[:, 0] += np.where(right, -.002, .002)
    height = np.where(right, EYES['eye_r'][0][1], EYES['eye_l'][0][1])
    lookup[:, 1] = height + .019 + .30*(points[:, 1]-height)
    lookup[:, 2] -= .006
    return lookup


def fitted(role, p, n, raw, gaze):
    colour = np.zeros_like(p)
    x, y, z = p.T
    weave = np.sin(2600*x+110*z)*np.sin(2350*y+180*z)
    grain = .53*np.sin(x*1473+y*1277)*np.cos(z*1577-x*519) + .47*np.sin(y*649-z*1751)
    region = np.zeros(len(p), 'u1')
    metal = 0
    if role in EYES:
        aim = gaze[role]
        d = np.einsum('ij,j->i', n, aim)
        side = unit(np.cross(aim, [0, 0, 1]))
        angle = np.arctan2(np.einsum('ij,j->i', n, np.cross(aim, side)), np.einsum('ij,j->i', n, side))
        height = np.einsum('ij,j->i', n, unit([0, 0, 1]-aim*aim[2]))
        across = np.einsum('ij,j->i', n, side)
        radius = np.hypot(across, height)
        pupil = ramp(.335, .38, np.hypot(across, height-.08))
        spokes = .06*np.sin(39*angle+4*radius) + .045*np.sin(87*angle-9*radius)
        value = .72 + .20*np.exp(-((radius-.44)/.14)**2) + spokes
        colour[:] = [.109, .079, .072]
        iris = (d > 0) & (radius < .655)
        rim = 1 - .70*ramp(.54, .655, radius)
        lid_shadow = 1 - .59*ramp(-.20, .45, height)
        iris_colour = (value*rim*lid_shadow)[:, None] * [.75, .47, .243]
        colour[iris] = ([.028, .021, .018] + pupil[:, None]*(iris_colour - [.028, .021, .018]))[iris]
        region[iris & (pupil > .5)] = 4
        rough = .13
    elif role == 'eye_rim':
        colour[:] = (.16, .129, .138)
        rough = .35
    elif role == 'collar':
        colour[:] = (.28, .158, .097)
        colour *= (1+.10*grain)[:, None]
        rough = .53 + .035*grain
    elif role == 'ring':
        colour[:] = (.70, .67, .60)
        rough, metal = .25, 1
    elif role in ('pack', 'pack_trim'):
        main = role == 'pack'
        colour[:] = (.285, .28, .185) if main else (.18, .139, .103)
        colour *= (1+.075*weave+.035*grain)[:, None]
        rough = .77 if main else .57
    elif role == 'teeth':
        colour[:] = (.91, .864, .746)
        rough = .29
    elif role in ('throat', 'gum_upper', 'gum_lower', 'tongue'):
        light = ramp(.317, .428, raw[:, 2])
        if role == 'tongue':
            tint = [.78, .425, .443]
            rough = .32
        elif role == 'throat':
            tint = [.36, .115, .146]
            rough = .38
        else:
            tint = [.58, .275, .304]
            rough = .35
        colour[:] = (.32 + .68*light + .017*grain)[:, None] * tint
    else:
        raise ValueError(f'Missing paint for {role}')
    orm = np.ones_like(colour)
    orm[:, 1] = rough
    orm[:, 2] = metal
    return colour, orm, region
