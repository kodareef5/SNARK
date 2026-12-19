"""Keep the moving arms clear of the jaw and the neck clear of the saddle."""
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
        skin[key] = left*ramp(at+1, at-1, z)
        left -= skin[key]
    head = ramp(5.41, 6.84, z)
    hinge = 6.25-.29*(z-7.15)
    jaw = ramp(5.85, 6.98, z)*ramp(hinge+.156, hinge-.19, y)
    skin['head'] = head*(1-jaw)
    skin['jaw'] = head*jaw
    left -= head
    for key, start, end in [('neck_2', 4.36, 5.56), ('neck_1', 3.55, 4.44), ('chest', .56, 2.09)]:
        skin[key] = left*ramp(start, end, z)
        left -= skin[key]
    skin['pelvis'] = left
    limbs = {}
    for s, side in SIDES:
        r = s*x
        upper = ramp(.43, 1.53, r)*ramp(6.73, 4.93, y)*ramp(1.81, 1.08, abs(z+.11))
        free = ramp(4.45, 2.84, y)*ramp(.21, .46, r)*ramp(1.27, .67, z)*ramp(-1.66, -1.13, z)
        leg = np.maximum(upper, free)
        leg = np.maximum(leg, ramp(2.98, 2.73, y)*ramp(.1, .44, r))
        shin = ramp(3.81, 2.78, y)
        ankle = ramp(2.08, 1.26, y)
        foot = ramp(1.05, .69, y)
        limbs['thigh_'+side] = leg*(1-shin)
        limbs['shank_'+side] = leg*(shin-ankle)
        limbs['hock_'+side] = leg*(ankle-foot)
        limbs['toes_'+side] = leg*foot
        arm = ramp(.73, 1.28, r)*ramp(5.73, 4.37, y)*ramp(2.76, 3.54, z)
        arm = np.maximum(arm, ramp(.31, .79, r)*ramp(4.43, 4.11, y)*ramp(3.54, 4.01, z))
        elbow = ramp(4.64, 3.89, y-.68*(z-3.68))
        wrist = ramp(4.19, 4.73, z-.39*(y-3.9))
        limbs['arm_'+side] = arm*(1-elbow)
        limbs['forearm_'+side] = arm*elbow*(1-wrist)
        limbs['hand_'+side] = arm*elbow*wrist
    body = 1-sum(limbs.values())
    return {**limbs, **{k: w*body for k, w in skin.items()}}


def refine(body):
    from iris import sculpt
    jaw = body.vertex_groups['jaw'].index
    for v in body.data.vertices:
        w = next((g.weight for g in v.groups if g.group == jaw), 0)
        if w:
            x, z, y = v.co
            f = w*ramp(6.29, 8.54, -z)
            # Extend the dentary along its axis and nest the lower teeth inside the upper row.
            v.co = (x*(1-.117*f), z-.363*f, y-.147*f)
    sculpt(body)


if __name__ == '__main__':
    import bpy
    make(__file__, BONES, weights)
    refine(bpy.data.objects["giga_body"])
