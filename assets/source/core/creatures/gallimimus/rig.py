"""The long neck uncoils above the withers while the back carries the saddle."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
SPECIES = HERE.name
sys.path.insert(0, str(HERE.parent))
from reef_rig import blender as B

BONES = {
    'pelvis': (None, (0, 2.34, .057)),
    'chest': ('pelvis', (0, 2.34, .57)),
    'neck_1': ('chest', (0, 2.454, 1.21)),
    'neck_2': ('neck_1', (0, 2.64, 1.566)),
    'neck_3': ('neck_2', (0, 2.914, 1.75)),
    'neck_4': ('neck_3', (0, 3.187, 1.779)),
    'head': ('neck_4', (0, 3.496, 1.788)),
    'jaw': ('head', (0, 3.533, 2.066)),
}
for i, (y, z) in enumerate([(2.344, -.54), (2.325, -1.1), (2.291, -1.72), (2.259, -2.38),
                             (2.222, -3.071), (2.188, -3.713)], 1):
    BONES['tail_'+str(i)] = ('pelvis' if i == 1 else 'tail_'+str(i-1), (0, y, z))

SIDES = [(1, 'l'), (-1, 'r')]
for s, side in SIDES:
    BONES['thigh_'+side] = ('pelvis', (.244*s, 2.34, .057))
    BONES['shank_'+side] = ('thigh_'+side, (.253*s, 1.666, .167))
    BONES['hock_'+side] = ('shank_'+side, (.195*s, 1.104, -.145))
    BONES['toes_'+side] = ('hock_'+side, (.236*s, .104, .016))
    BONES['arm_'+side] = ('chest', (.23*s, 2.273, 1.114))
    BONES['forearm_'+side] = ('arm_'+side, (.487*s, 1.939, 1.109))
    BONES['hand_'+side] = ('forearm_'+side, (.45*s, 1.859, 1.625))

AT = {k: B(point) for k, (_, point) in BONES.items()}
PARENT = {k: parent for k, (parent, _) in BONES.items()}
