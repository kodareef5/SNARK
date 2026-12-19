"""Isolate the moving pincers and split the paired middle legs below their common arch."""
from pathlib import Path
import sys
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from rig import BONES, SIDES, LEGS
from reef_rig import make, ramp


def weights(points):
    x, y, z = points.T
    skin = {}
    left = np.ones_like(x)
    for s, side in SIDES:
        r = s*x
        link = ramp(1.12, 1.77, r)
        edge = ramp(.21, .81, r)*ramp(1.19, 1.65, z)
        near = ramp(2.94, 2.32, r)*ramp(4.14, 3.64, y)
        arm = np.maximum(edge*near, ramp(2.64, 3.22, z)*ramp(.05, .22, r)*ramp(2.93, 2.44, r))
        arm = np.maximum(arm, ramp(.69, 1.35, z)*ramp(.8, 1.09, r)*ramp(1.75, 1.33, r)*ramp(3.92, 3.63, y))
        elbow = ramp(1.92, 2.47, z)
        forearm = ramp(3.67, 4.36, z)
        hand = ramp(4.83, 5.51, z)
        finger = ramp(5.31, 5.9, z)*ramp(1.84, 1.57, y+.42*(z-6.015))
        finger *= ramp(5.93, 6.11, z)+ramp(6.11, 5.93, z)*ramp(.91, 1.24, r)
        skin['arm_'+side] = arm*(1-elbow)
        skin['elbow_'+side] = arm*(elbow-forearm)
        skin['forearm_'+side] = arm*(forearm-hand)
        skin['hand_'+side] = arm*hand*(1-finger)
        skin['finger_'+side] = arm*hand*finger
        leg = (1-arm)*link
        inner = ramp(3.29, 2.91, r+.16*y)
        back = ramp(-.46, -.72, z)
        front = ramp(.24, .64, z)
        mid = 1-back-front
        for i, share in enumerate([back, mid*inner, mid*(1-inner), front]):
            knee = LEGS[i][1][1]
            shin = ramp(knee+.32, knee-.32, y)
            toe = ramp(.65, .29, y)
            suffix = f'_{i}_{side}'
            skin['hip'+suffix] = leg*share*(1-shin)
            skin['shin'+suffix] = leg*share*(shin-toe)
            skin['toe'+suffix] = leg*share*toe
        left -= arm+leg
    face = ramp(.81, 1.36, z)*ramp(1.14, .74, abs(x))
    skin['head'] = left*face
    skin['shell'] = left*(1-face)
    return skin


if __name__ == '__main__':
    make(__file__, BONES, weights)
