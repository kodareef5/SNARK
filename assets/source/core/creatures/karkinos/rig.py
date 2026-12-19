"""Four pairs of legs under the carapace, two independently hinged hands."""
from pathlib import Path
import sys
import json

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from reef_rig import blender

GAITS = json.loads((HERE/'gaits.json').read_text())
BONES = {
    'shell': (None, (0, 3.8, 0)),
    'head': ('shell', (0, 3.71, 1.04)),
}
SIDES = [(1, 'l'), (-1, 'r')]
LEGS = [
    [(1.14, 3.85, -.66), (2.84, 2.81, -1.65), (3.677, .22, -2.198)],
    [(1.58, 3.81, -.21), (2.54, 2.46, -.16), (2.364, .22, -.098)],
    [(1.63, 4.06, -.16), (3.21, 2.65, -.03), (3.747, .22, .226)],
    [(1.22, 3.94, .56), (3.21, 3.02, 2.19), (3.685, .22, 3.021)],
]
for sign, side in SIDES:
    for i, leg in enumerate(LEGS):
        base = 'shell'
        for name, (x, y, z) in zip(['hip', 'shin', 'toe'], leg):
            key = f'{name}_{i}_{side}'
            BONES[key] = (base, (sign*x, y, z))
            base = key
    BONES['arm_'+side] = ('shell', (sign*1.09, 3.62, .87))
    BONES['elbow_'+side] = ('arm_'+side, (sign*1.51, 3.26, 2.19))
    BONES['forearm_'+side] = ('elbow_'+side, (sign*1.98, 2.67, 4.05))
    BONES['hand_'+side] = ('forearm_'+side, (sign*1.73, 2.16, 5.26))
    BONES['finger_'+side] = ('hand_'+side, (sign*1.62, 1.75, 5.5))

AT = {k: blender(p) for k, (_, p) in BONES.items()}
