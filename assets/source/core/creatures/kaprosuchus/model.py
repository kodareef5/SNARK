"""Leave the upper tusks with the snout as the lower jaw drops."""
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
    head = ramp(1.054, 1.383, z+.147*(y-.86))
    hinge = .85-.235*(z-1.364)
    # The lower tusk lies just inside the upper one.
    hinge = np.where((z > 1.87) & (abs(x) < .113), .806, hinge)
    jaw = ramp(1.212, 1.467, z)*ramp(hinge+.021, hinge-.026, y)
    skin['head'] = head*(1-jaw)
    skin['jaw'] = head*jaw
    left -= head
    for key, start, end in [
        ('neck_2', .875, 1.164), ('neck_1', .572, .948), ('chest', -.393, .131),
    ]:
        skin[key] = left*ramp(start, end, z)
        left -= skin[key]
    skin['pelvis'] = left
    limbs = {}
    for s, side in SIDES:
        lateral = s*x
        upper = ramp(.211, .489, lateral)*ramp(1.062, .52, y)*ramp(.391, .164, abs(z+.517))
        free = ramp(.546, .387, y)*ramp(.221, .333, lateral)*ramp(.013, -.336, z)
        leg = np.maximum(upper, free)
        shin = ramp(.69, .33, y+.47*(z+.434))
        ankle = ramp(.408, .161, y+.18*(z+.735))
        foot = ramp(.21, .083, y)
        limbs['thigh_'+side] = leg*(1-shin)
        limbs['shank_'+side] = leg*(shin-ankle)
        limbs['hock_'+side] = leg*(ankle-foot)
        limbs['toes_'+side] = leg*foot
        upper = ramp(.303, .612, lateral)*ramp(.998, .521, y)*ramp(.439, .215, abs(z-.645))
        free = ramp(.574, .382, y)*ramp(.283, .441, lateral)*ramp(.175, .51, z)
        arm = np.maximum(upper, free)
        elbow = ramp(.586, .286, y-.132*(z-.51))
        wrist = ramp(.227, .071, y-.143*(z-.739))
        limbs['arm_'+side] = arm*(1-elbow)
        limbs['forearm_'+side] = arm*elbow*(1-wrist)
        limbs['hand_'+side] = arm*elbow*wrist
    body = 1-sum(limbs.values())
    return {**limbs, **{k: w*body for k, w in skin.items()}}


if __name__ == '__main__':
    make(__file__, BONES, weights)
