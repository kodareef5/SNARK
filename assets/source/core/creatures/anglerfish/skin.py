"""Bind the body, then give the teeth, lure and membranes their own attachments."""

import bpy
import numpy as np
from mathutils.bvhtree import BVHTree

from rig import BONES


def ramp(lo, hi, value):
    t = np.clip((value - lo) / (hi - lo), 0, 1)
    return t*t*(3 - 2*t)


def group_weights(obj):
    result = {}
    for vertex in obj.data.vertices:
        for link in vertex.groups:
            name = obj.vertex_groups[link.group].name
            if name not in result:
                result[name] = np.zeros(len(obj.data.vertices))
            result[name][vertex.index] = link.weight
    return result


def bind(obj, arm):
    hints = group_weights(obj)
    obj.vertex_groups.clear()
    bpy.ops.object.select_all(action='DESELECT')
    arm.select_set(True)
    obj.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    heat = group_weights(obj)
    obj.vertex_groups.clear()
    for modifier in list(obj.modifiers):
        if modifier.type == 'ARMATURE':
            obj.modifiers.remove(modifier)

    p = np.array([v.co[:] for v in obj.data.vertices])
    x, y, z = p.T
    names = [name for name, *_ in BONES]
    points = {name: (np.array(a), np.array(b)) for name, _, a, b in BONES}
    weights = np.zeros((len(p), len(names)))

    # Keep the buried edges of separate fin webs on the rib wall.
    clearance = np.zeros(len(p))
    shells = [v for k, v in hints.items() if k != 'jaw_hint']
    if shells:
        detail = np.maximum.reduce(shells) > .5
        hull = [tuple(f.vertices) for f in obj.data.polygons if not any(detail[i] for i in f.vertices)]
        if hull:
            tree = BVHTree.FromPolygons(p, hull)
            for i in np.flatnonzero(detail):
                point, normal, _, distance = tree.find_nearest(p[i])
                if np.dot(p[i] - point, normal) > 0:
                    clearance[i] = distance

    def assign(mask, **parts):
        mask = np.broadcast_to(mask, len(p))
        weights[:] *= 1 - mask[:, None]
        for name, factor in parts.items():
            weights[:, names.index(name)] += mask * factor

    def along(name):
        a, b = points[name]
        return np.sum((p-a)*(b-a), axis=1) / np.dot(b-a, b-a)

    assign(1, skull=1)
    for name in names[1:6]:
        a, b = points[name]
        width = .20 if name == 'spine_1' else .19
        assign(ramp(a[1]-width, a[1]+width, y), **{name: 1})

    # Heat follows the rib wall where neighbouring spine stations turn together.
    auto = np.column_stack([heat.get(n, np.zeros(len(p))) for n in names])
    # UV and normal splits share one heat sample at their common position.
    points_unique, weld, counts = np.unique(p, axis=0, return_inverse=True, return_counts=True)
    weld = weld.reshape(-1)
    accum = np.zeros((len(points_unique), len(names)))
    np.add.at(accum, weld, auto)
    auto = accum[weld] / counts[weld, None]
    auto *= weights > .01
    total = np.maximum(1.e-12, auto.sum(axis=1))
    heat_share = .25*ramp(-.85,-.58,y)*(1-ramp(.18,.37,y))*(total > 1.e-10)
    weights[:] = (weights + heat_share[:,None]*auto/total[:,None]) / (1+heat_share[:,None])

    jaw = ramp(.36, .53, -y) * (1-ramp(.38, .57, z))
    hinge = ramp(.72, 1.01, -y)
    split = .447 + .07*(-y-.83)
    jaw *= ramp(.54, .86, -y+.24-np.abs(x))
    blend = .15 - .107*ramp(.90, 1.22, -y)
    jaw = (1-hinge)*jaw + hinge*(1-ramp(split-blend, split+blend, z))
    if 'jaw_hint' in hints:
        jaw = np.maximum(jaw, hints['jaw_hint'])
    assign(jaw, jaw=1)
    neck = np.linalg.norm((p-[.001,-.82,.255])/[.24,.33,.16], axis=1)
    breath = .72*(1-ramp(.25, 1.1, neck))*weights[:, names.index('jaw')]
    weights[:, names.index('jaw')] -= breath
    weights[:, names.index('throat')] = breath

    for suffix, sign in [('l', 1), ('r', -1)]:
        side = sign*x
        eye = 'eye_' + suffix
        eye_surface = points[eye][0] + np.array([sign*.067, -.049, -.01])
        distance = np.linalg.norm((p-eye_surface)/[.07,.085,.074], axis=1)
        assign(hints.get(eye, 1-ramp(.70, 1.25, distance)), **{eye: 1})

        fin = 'pectoral_' + suffix
        tip = 'pectoral_tip_' + suffix
        ventral = 'pelvic_' + suffix
        width = np.interp(y, [-.65,-.50,-.32,-.12,.14], [.44,.47,.45,.38,.31])
        under = 1-ramp(.71,.94,z)
        membrane = ramp(-.075,.18,side-width) * under * ramp(-.82,-.46,y) * (1-ramp(.12,.44,y))
        tip_share = ramp(.44, 1.46, along(fin))
        if fin in hints or ventral in hints:
            attach = ramp(.015, .22, clearance) * ramp(-.1, .45, along(fin))
            membrane = hints.get(fin, 0) * attach
            lower_mask = hints.get(ventral, 0) * ramp(.04, .44, along(ventral))
        else:
            a, b = points[ventral]
            closest = a + np.clip(along(ventral), 0, 1)[:, None]*(b-a)
            lower_mask = 1-ramp(.04,.13,np.linalg.norm(p-closest, axis=1))
        assign(membrane, **{fin: 1-tip_share, tip: tip_share})
        assign(lower_mask, **{ventral: 1})

    for name, line in [('dorsal', np.interp(y, [.31,.43,.64,.77], [.866,.768,.707,.696])),
                       ('anal', np.interp(y, [.31,.43,.64,.77], [.45,.495,.516,.535]))]:
        delta = z-line if name == 'dorsal' else line-z
        strength = ramp(-.026,.066,delta) * ramp(.29,.42,y) * (1-ramp(.73,.81,y))
        if name in hints:
            strength = hints[name]*ramp(.01,.12,clearance)*ramp(-.1,.51,along(name))
        assign(strength, **{name: 1})
    tail = ramp(.82, 1.08, y)
    upper = ramp(.56,.68,z)
    assign(tail, caudal_upper=upper, caudal_lower=1-upper)

    # Arc length lets the weights cross the crown where horizontal distance reverses.
    chain = ['stalk_' + str(i) for i in range(1,6)] + ['lure']
    distances, stations, lengths = [], [], []
    length = 0
    for name in chain:
        a, b = points[name]
        t = np.clip(along(name), 0, 1)
        distances.append(np.linalg.norm(p-a-t[:,None]*(b-a), axis=1))
        edge = np.linalg.norm(b-a)
        stations.append(length+t*edge)
        length += edge
        lengths.append(length)
    closest = np.argmin(distances, axis=0)
    idx = np.arange(len(p))
    distance = np.array(distances)[closest,idx]
    station = np.array(stations)[closest,idx]
    mask = (1-ramp(.085,.145,distance))*ramp(-.055,.115,station)
    if 'stalk' in hints or 'lure' in hints:
        mask = np.maximum(hints.get('stalk',0), hints.get('lure',0)) * ramp(0,.13,station)
        mask *= ramp(.012,.10,clearance)
    share = np.ones(len(p))
    parts = {}
    for name, end in zip(chain[:-1],lengths):
        remaining = ramp(end-.075, end-.007, station) if name == 'stalk_5' else ramp(end-.085, end+.085, station)
        parts[name] = share*(1-remaining)
        share *= remaining
    parts['lure'] = share
    assign(mask, **parts)
    if 'lure' in hints:
        assign(hints['lure'], lure=1)
    for hint, name in [('fangs_upper','skull'), ('fangs_lower','jaw')]:
        if hint in hints:
            assign(hints[hint], **{name: 1})

    groups = [obj.vertex_groups.new(name=name) for name in names]
    for i,row in enumerate(np.argsort(weights, axis=1)[:, -4:]):
        total = weights[i,row].sum()
        for j in row:
            if weights[i,j] > 1.e-9:
                groups[j].add([i], float(weights[i,j]/total), 'REPLACE')
