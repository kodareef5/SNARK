"""Centre the shell over the body and keep the tentacle crown forward."""
import numpy as np


def ramp(a, b, t):
    w = np.clip((t-a)/(b-a), 0., 1.)
    return w*w*(3-2*w)


def place(points):
    return points*1.72 + [0., 0., .16]


# The right side of the sculpt has six arms and the left has eight.
PATHS = {
    'sail': [(.24, .523, .598), (.37, .58, .64), (.462, .683, .677), (.584, .69, .659)],
    'reach': [(.141, .545, .792), (.167, .588, .949), (.204, .621, 1.055), (.299, .607, 1.168)],
    'feel': [(.146, .47, .785), (.184, .455, .932), (.211, .478, 1.055), (.31, .437, 1.183)],
    'fan': [(.227, .409, .599), (.351, .401, .645), (.477, .435, .696), (.59, .41, .689)],
    'rake': [(.227, .301, .787), (.3, .23, .863), (.375, .153, .934), (.496, .14, .974)],
    'probe': [(.209, .304, .637), (.299, .198, .703), (.391, .124, .752), (.526, .131, .75)],
    'crest': [(.215, .541, .746), (.313, .563, .835), (.399, .629, .923), (.503, .629, .949)],
    'scoop': [(.165, .324, .808), (.209, .295, .903), (.25, .24, 1.03), (.352, .234, 1.125)],
}
ARMS = {name+'_'+side: np.array(path)*[s, 1, 1]+[shift, 0, 0]
        for s, side, shift in [(1, 'l', 0), (-1, 'r', -.013)]
        for name, path in PATHS.items() if s > 0 or name not in ('crest', 'scoop')}


def nearest(p):
    paths = np.array(list(ARMS.values()))
    a = paths[:, :-1]
    ab = paths[:, 1:]-a
    ap = p[:, None, None, :]-a
    t = np.clip(np.sum(ap*ab, -1)/np.sum(ab*ab, -1), 0, 1)
    distances = np.linalg.norm(ap-ab*t[..., None], axis=-1)
    arm, segment = np.divmod(distances.reshape(len(p), -1).argmin(1), 3)
    rows = np.arange(len(p)), arm, segment
    return arm, segment+t[rows], distances[rows]
