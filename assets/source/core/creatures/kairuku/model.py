"""Fit the shoulders inside the back and keep the webbed toes together."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from reef_rig import make, ramp

SIDES = [(1, 'l'), (-1, 'r')]
BONES = {
    'pelvis': (None, (0, .297, -.024)),
    'chest': ('pelvis', (0, .45, .003)),
    'neck': ('chest', (0, .662, .014)),
    'head': ('neck', (0, .818, .039)),
    'jaw': ('head', (0, .888, .146)),
    'tail': ('pelvis', (0, .169, -.107)),
}
for s, side in SIDES:
    BONES['arm_'+side] = ('chest', (.147*s, .602, -.012))
    BONES['elbow_'+side] = ('arm_'+side, (.201*s, .403, -.023))
    BONES['tip_'+side] = ('elbow_'+side, (.222*s, .222, -.034))
    BONES['leg_'+side] = ('pelvis', (.063*s, .217, .042))
    BONES['hock_'+side] = ('leg_'+side, (.063*s, .107, -.029))
    BONES['toes_'+side] = ('hock_'+side, (.063*s, .027, .019))


def weights(points):
    x, y, z = points.T
    chest = ramp(.33, .56, y)
    neck = ramp(.57, .742, y)
    skull = ramp(.746, .858, y)
    jaw = ramp(.113, .17, z)*ramp(.897, .883, y)
    tail = ramp(-.075, -.154, z)*ramp(.308, .16, y)
    torso = {'pelvis': 1-chest-tail, 'tail': tail, 'chest': chest-neck,
             'neck': neck-skull, 'head': skull*(1-jaw), 'jaw': skull*jaw}
    limbs = {}
    for s, side in SIDES:
        # The air gap between the flipper and the belly narrows toward the shoulder.
        edge = .165-.152*(y-.4)
        blade = ramp(edge-.006, edge+.006, x*s)*ramp(.674, .554, y)
        outer, tip = ramp(.49, .315, y), ramp(.301, .147, y)
        limbs['arm_'+side] = blade*(1-outer)
        limbs['elbow_'+side] = blade*(outer-tip)
        limbs['tip_'+side] = blade*tip
        leg = ramp(.234, .098, y)*ramp(.003, .03, x*s)*(1-blade)*ramp(-.109, -.048, z)
        shin, foot = ramp(.154, .084, y), ramp(.072, .041, y)
        limbs['leg_'+side] = leg*(1-shin)
        limbs['hock_'+side] = leg*(shin-foot)
        limbs['toes_'+side] = leg*foot
    trunk = 1-sum(limbs.values())
    return {**limbs, **{k: w*trunk for k, w in torso.items()}}


if __name__ == '__main__':
    make(__file__, BONES, weights)
