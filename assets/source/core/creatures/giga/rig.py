"""Hip, knee, hock and toe pivots measured along the bent standing legs."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
SPECIES = HERE.name
sys.path.insert(0, str(HERE.parent))
from reef_rig import blender as B

BONES = {
    'pelvis': (None, (0, 5.16, -.13)),
    'chest': ('pelvis', (0, 5.05, 1.7)),
    'neck_1': ('chest', (0, 5.67, 3.86)),
    'neck_2': ('neck_1', (0, 6.22, 5.03)),
    'head': ('neck_2', (0, 6.35, 6.15)),
    'jaw': ('head', (0, 6.24, 5.84)),
}
for i, (y, z) in enumerate([(5.13, -1.23), (5.23, -3.13), (5.17, -5.24), (5.04, -7.50),
                            (4.96, -9.86), (4.85, -12.53)], 1):
    BONES['tail_'+str(i)] = ('pelvis' if i == 1 else 'tail_'+str(i-1), (0, y, z))

SIDES = [(1, 'l'), (-1, 'r')]
for s, side in SIDES:
    BONES['thigh_'+side] = ('pelvis', (1.21*s, 5.16, -.13))
    BONES['shank_'+side] = ('thigh_'+side, (1.29*s, 3.29, .53))
    BONES['hock_'+side] = ('shank_'+side, (1.25*s, 1.65, -.77))
    BONES['toes_'+side] = ('hock_'+side, (1.30*s, .388, -.19))
    BONES['arm_'+side] = ('chest', (1.14*s, 5.25, 3.52))
    BONES['forearm_'+side] = ('arm_'+side, (1.38*s, 4.15, 3.58))
    BONES['hand_'+side] = ('forearm_'+side, (1.19*s, 3.91, 4.48))

AT = {k: B(point) for k, (_, point) in BONES.items()}
PARENT = {k: parent for k, (parent, _) in BONES.items()}
