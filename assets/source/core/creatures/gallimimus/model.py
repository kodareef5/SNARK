"""Fit the serpentine neck and split the limbs away from the body."""
from pathlib import Path
import sys
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from rig import BONES, SIDES
from reef_rig import make, ramp
from saddle import tack


def weights(points):
    x, y, z = points.T
    skin = {}
    left = np.ones_like(x)
    for i in range(6, 0, -1):
        key = 'tail_'+str(i)
        at = BONES[key][1][2]
        skin[key] = left*ramp(at+.32, at-.32, z)
        left -= skin[key]
    head = ramp(3.31, 3.567, y+.26*(z-1.78))
    hinge = 3.54-.214*(z-2.084)
    jaw = ramp(1.997, 2.128, z)*ramp(hinge+.019, hinge-.02, y)
    skin['head'] = head*(1-jaw)
    skin['jaw'] = head*jaw
    left -= head
    for key, axis, start, end in [
        ('neck_4', y, 3.027, 3.342),
        ('neck_3', y, 2.74, 3.074),
        ('neck_2', y+.68*(z-1.566), 2.407, 2.897),
        ('neck_1', z+.15*(y-2.45), 1.038, 1.398),
        ('chest', z, .235, .813),
    ]:
        skin[key] = left*ramp(start, end, axis)
        left -= skin[key]
    skin['pelvis'] = left
    limbs = {}
    for s, side in SIDES:
        lateral = s*x
        upper = ramp(.108, .342, lateral)*ramp(2.45, 1.86, y)*ramp(.443, .167, abs(z-.05))
        free = ramp(1.931, 1.702, y)*ramp(.006, .034, lateral)*ramp(.78, .55, z)
        leg = np.maximum(upper, free)
        shin = ramp(1.926, 1.464, y)
        ankle = ramp(1.253, .947, y)
        foot = ramp(.28, .109, y)
        limbs['thigh_'+side] = leg*(1-shin)
        limbs['shank_'+side] = leg*(shin-ankle)
        limbs['hock_'+side] = leg*(ankle-foot)
        limbs['toes_'+side] = leg*foot
        arm = ramp(.169, .375, lateral)*ramp(2.409, 2.028, y)*ramp(.82, 1.061, z)
        elbow = ramp(2.097, 1.812, y-.59*(z-1.109))
        wrist = ramp(1.478, 1.744, z-.39*(y-1.86))
        limbs['arm_'+side] = arm*(1-elbow)
        limbs['forearm_'+side] = arm*elbow*(1-wrist)
        limbs['hand_'+side] = arm*elbow*wrist
    body = 1-sum(limbs.values())
    return {**limbs, **{k: w*body for k, w in skin.items()}}


if __name__ == '__main__':
    make(__file__, BONES, weights)
    tack()
