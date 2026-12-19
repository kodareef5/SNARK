"""Carry each spike with its root where it leans across a joint."""
from pathlib import Path
import sys
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from rig import BONES, SIDES
from reef_rig import make, ramp


def weights(points):
    x, y, z = points.T
    skin = {}
    left = np.ones_like(x)
    spine = np.interp(z, [-4.2, -3.4, -2.4, -1.5, -.8], [1.05, 1.1, 1.18, 1.31, 1.42])
    root = z+.71*np.maximum(0, abs(x)-.12)+.52*np.maximum(0, y-spine)
    for i in range(7, 0, -1):
        key = 'tail_'+str(i)
        at = BONES[key][1][2]
        skin[key] = left*ramp(at+.235, at-.235, root)
        left -= skin[key]
    head = ramp(1.212, 1.516, z)
    hinge = 1.117-.223*(z-1.573)
    jaw = ramp(1.525, 1.659, z)*ramp(hinge+.021, hinge-.032, y)
    skin['head'] = head*(1-jaw)
    skin['jaw'] = head*jaw
    left -= head
    for key, start, end in [
        ('neck_2', .853, 1.192), ('neck_1', .596, .942), ('chest', -.492, .083),
    ]:
        skin[key] = left*ramp(start, end, z-.44*np.maximum(0, y-1.226))
        left -= skin[key]
    skin['pelvis'] = left
    limbs = {}
    for s, side in SIDES:
        lateral = s*x
        upper = ramp(.267, .537, lateral)*ramp(1.307, .711, y)*ramp(.408, .146, abs(z+.578))
        free = ramp(.808, .571, y)*ramp(.187, .383, lateral)*ramp(-.213, -.386, z)
        leg = np.maximum(upper, free)
        shin = ramp(.877, .512, y+.28*(z+.5))
        ankle = ramp(.487, .231, y+.167*(z+.742))
        foot = ramp(.247, .089, y)
        limbs['thigh_'+side] = leg*(1-shin)
        limbs['shank_'+side] = leg*(shin-ankle)
        limbs['hock_'+side] = leg*(ankle-foot)
        limbs['toes_'+side] = leg*foot
        shoulder = ramp(.102, .329, lateral)*ramp(1.052, .727, y)*ramp(.363, .601, z)
        free = ramp(.737, .541, y)*ramp(.037, .11, lateral)*ramp(.218, .486, z)
        arm = np.maximum(shoulder, free)*ramp(1.022, .876, z)
        elbow = ramp(.757, .397, y-.132*(z-.51))
        wrist = ramp(.217, .092, y-.095*(z-.721))
        limbs['arm_'+side] = arm*(1-elbow)
        limbs['forearm_'+side] = arm*elbow*(1-wrist)
        limbs['hand_'+side] = arm*elbow*wrist
    body = 1-sum(limbs.values())
    return {**limbs, **{k: w*body for k, w in skin.items()}}


if __name__ == '__main__':
    make(__file__, BONES, weights)
