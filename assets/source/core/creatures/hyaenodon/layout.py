"""Game coordinates in metres, with the teeth closed at rest."""
from pathlib import Path
import json

GAITS = json.loads(Path(__file__).with_name('gaits.json').read_text())
BONES = {
    'pelvis': (None,(0,.537,-.416)),
    'chest': ('pelvis',(0,.535,-.136)),
    'neck_1': ('chest',(0,.585,.345)),
    'neck_2': ('neck_1',(0,.635,.577)),
    'head': ('neck_2',(0,.666,.754)),
    'jaw': ('head',(0,.578,.888)),
    'ear_l': ('head',(.122,.711,.738)),
    'ear_r': ('head',(-.122,.711,.738)),
    'tail_1': ('pelvis',(0,.626,-.534)),
    'tail_2': ('tail_1',(0,.591,-.699)),
    'tail_3': ('tail_2',(0,.564,-.863)),
    'tail_4': ('tail_3',(0,.560,-1.028)),
}
LEGS = {}
for pair, chain in {
    'fore': [(.157,.564,.382),(.175,.344,.309),(.176,.187,.418),(.176,.064,.45)],
    'hind': [(.139,.526,-.428),(.149,.345,-.363),(.121,.197,-.503),(.139,.064,-.474)]
}.items():
    for side,sign in [('l',1),('r',-1)]:
        parent = 'chest' if pair=='fore' else 'pelvis'
        names = []
        for part,(x,y,z) in zip(('upper','lower','ankle','foot'),chain):
            name = f'{pair}_{part}_{side}'
            BONES[name] = (parent,(sign*x,y,z))
            names.append(name)
            parent = name
        LEGS[parent] = names
