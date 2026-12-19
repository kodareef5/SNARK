"""Rest coordinates in metres, X left, Y up, Z towards the nose."""
from pathlib import Path
import json

HERE = Path(__file__).resolve().parent
GAITS = json.loads((HERE/'gaits.json').read_text())
BONES = {
    'pelvis': (None,(0,1.51,-.77)),
    'chest': ('pelvis',(0,1.50,-.16)),
    'neck_1': ('chest',(0,1.54,.63)),
    'neck_2': ('neck_1',(0,1.78,.944)),
    'head': ('neck_2',(0,2.04,1.28)),
    'jaw': ('head',(0,1.835,1.445)),
    'ear_l': ('head',(.112,2.23,1.345)),
    'ear_r': ('head',(-.112,2.23,1.345)),
    'tail_1': ('pelvis',(0,1.70,-1.10)),
    'tail_2': ('tail_1',(0,1.52,-1.345)),
    'tail_3': ('tail_2',(0,1.09,-1.478)),
    'tail_4': ('tail_3',(0,.655,-1.53)),
}
LEGS = {}
for pair, chain in {
    'fore': [(.222,1.495,.756),(.222,1.135,.515),(.172,.709,.772),(.162,.17,.738)],
    'hind': [(.293,1.534,-.779),(.285,1.072,-.525),(.285,.693,-.932),(.305,.17,-.898)]
}.items():
    for side, sign in [('l',1),('r',-1)]:
        parent = 'chest' if pair=='fore' else 'pelvis'
        names = []
        for part,(x,y,z) in zip(('upper','lower','ankle','foot'), chain):
            name = f'{pair}_{part}_{side}'
            BONES[name] = (parent,(sign*x,y,z))
            names.append(name)
            parent = name
        LEGS[parent] = names
