"""Feather the arm roots where the elbows leave the ribs."""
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
    for i in range(6, 0, -1):
        key = 'tail_'+str(i)
        at = BONES[key][1][2]
        skin[key] = left*ramp(at+.34, at-.34, z)
        left -= skin[key]
    head = ramp(1.404, 1.76, z+.31*(y-2.24))
    hinge = 2.211-.457*(z-1.905)+.036*np.exp(-((z-2.052)/.12)**2)
    jaw = ramp(1.846, 2.036, z)*ramp(hinge+.017, hinge-.016, y)
    skin['head'] = head*(1-jaw)
    skin['jaw'] = head*jaw
    left -= head
    for key, axis, start, end in [
        ('neck_2', z+.4*(y-1.99), .927, 1.48),
        ('neck_1', z+.26*(y-1.79), .572, 1.048),
        ('chest', z, -.496, .028),
    ]:
        skin[key] = left*ramp(start, end, axis)
        left -= skin[key]
    skin['pelvis'] = left
    limbs = {}
    for s, side in SIDES:
        lateral = s*x
        upper = ramp(.12, .46, lateral)*ramp(2.06, 1.34, y)*ramp(.65, .245, abs(z+.55))
        free = ramp(1.29, 1.09, y)*ramp(.003, .15, lateral)*ramp(.02, -.21, z)
        leg = np.maximum(upper, free)
        shin = ramp(1.45, .862, y)
        ankle = ramp(.736, .387, y)
        foot = ramp(.33, .115, y)
        limbs['thigh_'+side] = leg*(1-shin)
        limbs['shank_'+side] = leg*(shin-ankle)
        limbs['hock_'+side] = leg*(ankle-foot)
        limbs['toes_'+side] = leg*foot
        shoulder = ramp(.301, .552, lateral)*ramp(1.96, 1.352, y)*ramp(.254, .51, z)
        free = ramp(.271, .442, lateral)*ramp(1.622, 1.251, y)*ramp(.289, .436, z)
        arm = np.maximum(shoulder, free)
        elbow = ramp(1.573, 1.22, y-.53*(z-.51))
        wrist = ramp(.802, 1.158, z-.68*(y-1.13))
        limbs['arm_'+side] = arm*(1-elbow)
        limbs['forearm_'+side] = arm*elbow*(1-wrist)
        limbs['hand_'+side] = arm*elbow*wrist
    body = 1-sum(limbs.values())
    return {**limbs, **{k: w*body for k, w in skin.items()}}


if __name__ == '__main__':
    make(__file__, BONES, weights)
