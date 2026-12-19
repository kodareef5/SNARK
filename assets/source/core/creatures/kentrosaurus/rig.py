"""Seven tail segments carry the paired spines."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
SPECIES = HERE.name
sys.path.insert(0, str(HERE.parent))
from reef_rig import blender as B

BONES = {
    'pelvis': (None, (0, 1.207, -.602)),
    'chest': ('pelvis', (0, 1.01, .112)),
    'neck_1': ('chest', (0, 1.065, .692)),
    'neck_2': ('neck_1', (0, 1.092, 1.017)),
    'head': ('neck_2', (0, 1.131, 1.388)),
    'jaw': ('head', (0, 1.086, 1.573)),
}
for i, (y, z) in enumerate([(1.291, -.95), (1.242, -1.391), (1.177, -1.821), (1.145, -2.272),
                             (1.106, -2.762), (1.074, -3.212), (1.034, -3.658)], 1):
    BONES['tail_'+str(i)] = ('pelvis' if i == 1 else 'tail_'+str(i-1), (0, y, z))

SIDES = [(1, 'l'), (-1, 'r')]
for s, side in SIDES:
    BONES['thigh_'+side] = ('pelvis', (.473*s, 1.182, -.612))
    BONES['shank_'+side] = ('thigh_'+side, (.507*s, .684, -.504))
    BONES['hock_'+side] = ('shank_'+side, (.489*s, .322, -.756))
    BONES['toes_'+side] = ('hock_'+side, (.506*s, .128, -.712))
    BONES['arm_'+side] = ('chest', (.244*s, .972, .693))
    BONES['forearm_'+side] = ('arm_'+side, (.261*s, .564, .516))
    BONES['hand_'+side] = ('forearm_'+side, (.238*s, .103, .721))

AT = {k: B(point) for k, (_, point) in BONES.items()}
PARENT = {k: parent for k, (parent, _) in BONES.items()}
