"""Keep a dorsal casting under the saddle on its trunk carrier."""
import numpy as np
from fit import apply, matrices, ramp, unit
from source import read_glb


def finish_dorsal(high, assembly, plan, path):
    spec = plan['castings']['dorsal']
    scan = read_glb(path)
    x, y, z = (scan['points'] @ np.asarray(plan['axes'], 'f4').T).T
    # The forward rim slopes across the actual scan because the frill turns to one side.
    distance = np.minimum.reduce([spec['halfWidth']-abs(x), y-spec['above'], z -
                                 spec['rear'], spec['front']+spec['slope']*x-z])
    alpha = ramp(distance, -spec['margin'], 0)
    high['dorsal'] = alpha.astype('f4')
    joint = list(high['bones']).index(spec['bone'])
    for start in range(0, len(alpha), 32768):
        ids = np.flatnonzero(alpha[start:start+32768] > 0) + start
        if not len(ids):
            continue
        old = matrices(assembly, high['joints'][ids], high['weights'][ids])
        standing = apply(old, high['points'][ids])
        normal = np.linalg.solve(old[:, :, :3].transpose(0, 2, 1), high['normals'][ids, :, None])[:, :, 0]
        field = np.zeros((len(ids), len(high['bones'])))
        np.add.at(field, (np.arange(len(ids))[:, None], high['joints'][ids]), high['weights'][ids])
        field *= 1-alpha[ids, None]
        field[:, joint] += alpha[ids]
        bones = np.argsort(-field, axis=1, kind='stable')[:, :4]
        weight = np.take_along_axis(field, bones, axis=1)
        weight /= weight.sum(1, keepdims=True)
        new = matrices(assembly, bones, weight)
        rest = np.linalg.solve(new[:, :, :3], (standing-new[:, :, 3])[:, :, None])[:, :, 0]
        high['points'][ids] = rest
        high['normals'][ids] = unit(np.einsum('nji,nj->ni', new[:, :, :3], normal))
        high['joints'][ids] = bones
        high['weights'][ids] = weight
        fitted = matrices(high['pose'], bones, weight)
        high['scan'][ids] = apply(fitted, rest)
        high['scan_normals'][ids] = unit(np.linalg.solve(
            fitted[:, :, :3].transpose(0, 2, 1), high['normals'][ids, :, None])[:, :, 0])
