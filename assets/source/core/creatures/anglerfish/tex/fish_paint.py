"""Colour and surface finish in the fish's swimming frame."""

import numpy as np

from frame import FLOOR, SCALE
from paint import linear, ramp, srgb
from sculpt_transfer import dot, unit

FINS = ('pectoral_l', 'pectoral_r', 'pelvic_l', 'pelvic_r', 'dorsal', 'anal', 'caudal')
PALETTE = np.array([(0, 0, 0), (255, 0, 0), (0, 255, 0), (0, 0, 255),
                    (0, 255, 255), (255, 0, 255)], dtype='u1')


def mix(base, pigment, weight):
    return base + (pigment-base)*weight[:, None]


def pelvic_source(raw, raw_n):
    root = np.array([.077, .103, -.092])
    axes = np.array([[.021, .017, .050], [.023, -.038, -.062]])
    delta = raw.copy()
    delta[:,0] = np.abs(delta[:,0])
    delta -= root
    u, v = np.clip(np.einsum('ij,jk->ik',delta,np.linalg.pinv(axes)) + [.5,0],0,1).T
    near = np.array([.16,.236,-.015])+u[:,None]*[-.013,-.060,.059]
    far = np.array([.256,.236,-.158])+u[:,None]*[.029,-.125,-.011]
    lookup = near + v[:,None]*(far-near)
    lookup[:,0] *= np.sign(raw[:,0])
    outward = np.column_stack([np.sign(raw_n[:,0]),np.zeros(len(raw)),np.zeros(len(raw))])
    return lookup,outward


def webbing(role, raw, colour):
    side, height, station = raw.T
    if role.startswith('pectoral') or role.startswith('pelvic'):
        across, along = np.abs(side)-.145, .12-station
        angle = np.arctan2(height-.21, along+.23*across)
        amount = ramp(.01, .15, np.hypot(across, np.hypot(along, height-.21)))
        rays = 11
    elif role == 'caudal':
        along = -.40-station
        angle = np.arctan2(height-.237, np.maximum(.001, along))
        amount = ramp(.025, .23, along)
        rays = 15
    else:
        across = np.abs(height-.24)
        angle = np.arctan2(across-.035, -.17-station)
        amount = ramp(.05, .115, across)
        rays = 14
    between = (.5+.5*np.cos(rays*angle))**2
    clear = amount*(.36 + .64*between)
    return mix(colour, np.array([.13, .78, .75]), .08 + .24*clear)


def skin(role, normals, raw, col, orm, gain):
    h = raw[:, 1]
    c = srgb(linear(col)*gain[:, None])
    channel = np.full(len(h), 2, 'u1')
    c = np.clip(c*[.93, 1.01, 1.07], 0, 1)
    sheen = np.clip(.26 + .26*orm[:, 1], .26, .50)
    if role in FINS:
        channel[:] = 3
        c = webbing(role, raw, c)
        sheen = .29 + .12*orm[:, 1]
    elif role == 'stalk':
        channel[:] = 1
        c = mix(c, np.array([.065, .22, .37]), np.full(len(c), .18))
    else:
        shoulder = ramp(.245, .31, h) * ramp(-.36, -.18, raw[:, 2]) * (1-ramp(.06, .19, raw[:, 2]))
        fleck = ramp(.59, .84, c[:, 1]/np.maximum(.01, c[:, 2])) * ramp(.20, .38, c[:, 1])
        c = mix(c, np.array([.09, .83, .80]), .48*shoulder*fleck)
        channel[(normals[:, 2] > .29) & (h > .236)] = 1
        channel[(normals[:, 2] < -.21) & (h < .205)] = 4
        # Replace stray tooth or eye samples on the fitted exterior with the blue lip colour.
        warm = ramp(.03, .16, c[:, 0]-c[:, 2]) * ramp(.20, .26, raw[:, 2])
        ivory = ramp(.37, .60, c[:, 0]) * ramp(.22, .28, raw[:, 2]) * (1-ramp(.04, .17, c[:, 2]-c[:, 0]))
        c = mix(c, np.array([.063, .17, .28]), np.maximum(warm, ivory))
        crest = (1-ramp(.016, .036, abs(raw[:, 0]))) * ramp(.25,.30,h) * ramp(.15,.21,raw[:, 2])
        spill = crest * ramp(.03,.12,c[:,1]-c[:,0]) * ramp(.65,.84,c[:,1]/np.maximum(.01,c[:,2]))
        c = mix(c, np.array([.045,.17,.31]), .96*spill)
    return c, sheen, channel


def fitted(role, points, n):
    x, y, z = points.T
    label = np.zeros(len(x), 'u1')
    if role.startswith('eye_'):
        side = np.where(x < 0, -1., 1.)
        aim = unit(np.column_stack((.78*side, np.full(len(x), -.61), np.full(len(x), -.13))))
        across = unit(np.cross(aim, [0., 0., 1.]))
        u, v = dot(n, across), dot(n, np.cross(across, aim))
        r, theta = np.hypot(u, v), np.arctan2(v, u)
        gold = .82 + .12*np.cos(theta*43 + r*8) + .07*np.sin(theta*87-r*11)
        rim = 1 - .68*ramp(.73, .96, r)
        iris = (.58+.40*np.maximum(0, 1-abs(v-.04)))*gold*rim
        pupil = (1-ramp(.8, 1.07, (u/.14)**2 + ((v+.015)/.69)**2))
        c = iris[:, None]*[1., .59, .065]
        c = mix(c, np.array([.022, .014, .021]), pupil)
        c = mix(np.array([.095,.055,.048]), c, ramp(-.13,.19,dot(n, aim)))
        rough = .12
    elif role.startswith('fang'):
        grain = .018*np.sin(109*x + 36*y + 20*z)
        c = (1+grain[:, None])*np.array([.924, .856, .706])
        rough = .29
    elif role in ('mouth', 'throat', 'gum', 'tongue', 'mouth_bag'):
        lip = 1-ramp(-1.28, -.78, y)
        arc = y + .81*x*x + .018*np.sin(14*x)
        fold = (.5+.5*np.cos(61*arc + 1.2*np.sin(9*z)))**4
        side = ramp(.12,.45,abs(n[:, 0]))
        palate = .94*fold*(1-.58*side)
        flesh = (.31+.64*lip+.20*palate)[:, None]*np.array([.50,.116,.165])
        gum = ramp(.68,.98,lip) * (.31+.69*palate)
        c = mix(flesh,np.array([.49,.194,.244]),.44*gum)
        rough = .21 + .055*(1-palate)
    elif role == 'lure':
        height = (z/SCALE+FLOOR-.30)/.085
        azimuth = np.arctan2(n[:,1], n[:,0])
        lobe = (.5+.5*np.cos(4*azimuth+.28*np.sin(14*height)))**2
        halo = np.exp(-((height-.34)/.34)**2)
        core = np.exp(-((height-.29)/.21)**2)*(.34+.66*lobe)
        filaments = (.5+.5*np.sin(17*azimuth+3.5*np.sin(5*height)))**10
        centre = np.clip(.52*halo+.45*core+.08*filaments*halo,0,1)
        c = mix(np.array([.006,.62,.66]),np.array([.19,1.,.97]),centre)
        c = mix(c,np.array([.83,1.,.98]),np.clip(core*.82,0,1))
        rough = .21
        label[:] = 5
    else:
        raise ValueError(f'Unknown paint role {role}')
    return np.clip(c, 0, 1), rough, label
