"""Align the limb pivots with the thumb spikes and the three-toed feet."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
SPECIES = HERE.name
sys.path.insert(0, str(HERE.parent))
from reef_rig import blender as B

BONES = {
    'pelvis': (None, (0, 1.89, -.59)),
    'chest': ('pelvis', (0, 1.78, .05)),
    'neck_1': ('chest', (0, 1.778, .78)),
    'neck_2': ('neck_1', (0, 1.99, 1.188)),
    'head': ('neck_2', (0, 2.248, 1.618)),
    'jaw': ('head', (0, 2.184, 1.905)),
}
for i, (y, z) in enumerate([(1.832, -1.02), (1.76, -1.6), (1.68, -2.25),
                             (1.617, -2.91), (1.548, -3.64), (1.488, -4.38)], 1):
    BONES['tail_'+str(i)] = ('pelvis' if i == 1 else 'tail_'+str(i-1), (0, y, z))

SIDES = [(1, 'l'), (-1, 'r')]
for s, side in SIDES:
    BONES['thigh_'+side] = ('pelvis', (.347*s, 1.89, -.59))
    BONES['shank_'+side] = ('thigh_'+side, (.343*s, 1.13, -.344))
    BONES['hock_'+side] = ('shank_'+side, (.351*s, .536, -.727))
    BONES['toes_'+side] = ('hock_'+side, (.365*s, .173, -.576))
    BONES['arm_'+side] = ('chest', (.466*s, 1.746, .554))
    BONES['forearm_'+side] = ('arm_'+side, (.57*s, 1.38, .516))
    BONES['hand_'+side] = ('forearm_'+side, (.612*s, 1.114, 1.002))

AT = {k: B(point) for k, (_, point) in BONES.items()}
PARENT = {k: parent for k, (parent, _) in BONES.items()}
