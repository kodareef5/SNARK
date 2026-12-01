"""Fit the native joints to the imported hadrosaur in metres, Y up and +Z forward."""
import math


def blender(p):
    x, h, z = p
    return x, -z, h


def bend(h, z, angle, pivot_h, pivot_z):
    sine = math.sin(math.radians(angle))
    cosine = math.cos(math.radians(angle))
    above = h - pivot_h
    ahead = z - pivot_z
    return pivot_h + cosine * above + sine * ahead, pivot_z + cosine * ahead - sine * above


def fit(x, h, z, neck=0, jaw=0, heel=0):
    h, z = bend(h, z, 10 * jaw, 4.06, 5.68)
    h, z = bend(h, z, 22 * neck, 3.85, 2.62)
    return x * .47, (h + .535 - .103 * heel) * .47, z * .47 - .36


HIND_JOINTS = [
    fit(.87, 4.03, -.49), fit(.96, 2.12, -.29),
    fit(.89, .78, -1.09, heel=.65), fit(.96, -.16, -.84, heel=1),
]
FORE_JOINTS = [
    fit(.72, 3.33, 2.78), fit(.73, 1.29, 2.38), fit(.69, -.10, 2.77),
]
PELVIS = fit(0, 4.03, -.49)
CHEST = fit(0, 3.85, 1.09)
NAPE = fit(0, 3.85, 2.62)
NECK = fit(0, 3.63, 4.02, neck=.7)
SKULL = fit(0, 3.91, 5.46, neck=1)
JAW = fit(0, 4.06, 5.68, neck=1)
BILL = fit(0, 3.28, 7.30, neck=1)
LIP = fit(0, 2.90, 6.99, neck=1, jaw=1)
CREST = [fit(0, h, z, neck=1) for h, z in [(4.87, 6.28), (5.58, 5.28), (5.89, 3.84)]]
BONES = [
    ('pelvis', None, PELVIS, CHEST), ('chest', 'pelvis', CHEST, NAPE),
    ('neck_1', 'chest', NAPE, NECK), ('neck_2', 'neck_1', NECK, SKULL),
    ('skull', 'neck_2', SKULL, BILL), ('jaw', 'skull', JAW, LIP),
    ('crest_root', 'skull', CREST[0], CREST[1]),
    ('crest_tip', 'crest_root', CREST[1], CREST[2]),
]
TAIL = [fit(0, h, z) for h, z in [(4.03, -.49), (4.3, -2.21), (4.46, -3.77),
                                    (4.53, -5.48), (4.49, -7.29), (4.24, -9.34)]]
for i, (a, b) in enumerate(zip(TAIL, TAIL[1:])):
    BONES.append((f'tail_{i+1}', f'tail_{i}' if i else 'pelvis', a, b))
for side, sign in [('l', 1), ('r', -1)]:
    for names, points, parent in [
        (['thigh', 'shank', 'hock', 'toes'], HIND_JOINTS + [fit(.99, -.31, .04, heel=1)], 'pelvis'),
        (['upper_arm', 'forearm', 'manus'], FORE_JOINTS + [fit(.68, -.44, 3.05)], 'chest'),
    ]:
        for i, name in enumerate(names):
            a, b = points[i:i + 2]
            BONES.append((f'{name}_{side}', parent, (sign*a[0], *a[1:]), (sign*b[0], *b[1:])))
            parent = f'{name}_{side}'
