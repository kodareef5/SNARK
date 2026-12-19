"""The shoulder pivots inside the broad collar behind the jaw."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
SPECIES = HERE.name
sys.path.insert(0, str(HERE.parent))
from reef_rig import blender as B

BONES = {
    'pelvis': (None, (0, .827, -.489)),
    'chest': ('pelvis', (0, .848, .112)),
    'neck_1': ('chest', (0, .846, .748)),
    'neck_2': ('neck_1', (0, .858, 1.012)),
    'head': ('neck_2', (0, .886, 1.232)),
    'jaw': ('head', (0, .858, 1.357)),
}
for i, (y, z) in enumerate([(.838, -.825), (.823, -1.184), (.805, -1.561),
                             (.789, -1.952), (.766, -2.356), (.732, -2.767)], 1):
    BONES['tail_'+str(i)] = ('pelvis' if i == 1 else 'tail_'+str(i-1), (0, y, z))

SIDES = [(1, 'l'), (-1, 'r')]
for s, side in SIDES:
    BONES['thigh_'+side] = ('pelvis', (.397*s, .831, -.502))
    BONES['shank_'+side] = ('thigh_'+side, (.523*s, .497, -.434))
    BONES['hock_'+side] = ('shank_'+side, (.481*s, .254, -.735))
    BONES['toes_'+side] = ('hock_'+side, (.512*s, .113, -.681))
    BONES['arm_'+side] = ('chest', (.458*s, .844, .668))
    BONES['forearm_'+side] = ('arm_'+side, (.624*s, .421, .511))
    BONES['hand_'+side] = ('forearm_'+side, (.557*s, .103, .739))

AT = {k: B(point) for k, (_, point) in BONES.items()}
PARENT = {k: parent for k, (parent, _) in BONES.items()}
