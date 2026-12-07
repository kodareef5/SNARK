"""Measure the crown reach and visible silhouette of each retained blade on each packed level."""
import argparse
import json
from pathlib import Path
import sys

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import binary_erosion

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/'scan_refit'))
from review_surface import Surface, camera


def check(review, output):
    plan=json.loads((review/'shots.json').read_text())
    bind=json.loads((HERE/'bind.json').read_text())
    names=bind['names']
    blades=[i for i,n in enumerate(names) if n.startswith(('plate_','spike_'))]
    projections=[s for s in plan['shots'] if s['name'] in ('front','rear','top','quarter','profile')]
    pose=np.array(projections[0]['matrices']).reshape(-1,3,4)
    roots=np.einsum('nij,nj->ni',pose[:,:,:3],np.array(bind['heads']))+pose[:,:,3]
    width,height=plan['width'],plan['height']
    rays=[camera(s,plan['fovY'],width,height)[:2] for s in projections]
    result=[]
    for level,path in enumerate([review,*sorted(review.glob('level-*'))]):
        mesh=Surface(path,pose)
        counts=np.zeros(len(names),int); outline=counts.copy()
        for eye,directions in rays:
            hit=mesh.shoot(eye,directions)['primID'].reshape(height,width)
            visible=hit>=0
            rim=visible & ~binary_erosion(visible)
            counts+=np.bincount(mesh.bones[hit[visible]],minlength=len(names))
            outline+=np.bincount(mesh.bones[hit[rim]],minlength=len(names))
        parts={}
        for b in blades:
            points=mesh.points[np.unique(mesh.tri[mesh.bones==b])]
            reach=np.linalg.norm(points-roots[b],axis=1).max(initial=0)
            parts[names[b]]={'reachMM':round(1000*float(reach),2),'visiblePixels':int(counts[b]),'outlinePixels':int(outline[b])}
        result.append(dict(level=level,triangles=len(mesh.tri),blades=parts))
    output.write_text(json.dumps(result,indent=2)+'\n')
    for row in result:
        missing=[k for k,p in row['blades'].items() if not p['visiblePixels']]
        print('L',row['level'],'triangles',row['triangles'],'hidden',missing)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('review',type=Path); parser.add_argument('output',type=Path)
    args=parser.parse_args()
    check(args.review,args.output)
