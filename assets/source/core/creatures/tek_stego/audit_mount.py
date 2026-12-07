"""Measure the packed survivor, saddle and dorsal blades over every mounted clip and plate mode."""
import argparse
import json
from pathlib import Path
import sys

import numpy as np

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
sys.path.insert(0,str(HERE.parent/'scan_refit'))
from fitted_clearance import Casting, gaps
from motion_mesh import MotionQueries


def geometry(root, name):
    p=np.fromfile(root/(name+'.f32'),'<f4').reshape(-1,3)
    t=np.fromfile(root/(name+'.u32'),'<u4').reshape(-1,3)
    return p,t


def measure(path, result):
    config=json.loads((HERE/'review.json').read_text())
    pack=json.loads((path/'pack.json').read_text())
    seat=json.loads((path/'seat.json').read_text())
    if not seat['fixed'] or not seat['fixedSaddle']:
        raise ValueError('This audit requires a fixed seat and controls')
    bone=seat['bone']; names=pack['names']
    ride=next(s for s in json.loads((path/'shots.json').read_text())['shots'] if s['name']=='ridden')
    first=np.asarray(ride['matrices']).reshape(-1,3,4)[bone]
    rider, rtri=geometry(path,'rider')
    rider=(rider-first[:,3]) @ first[:,:3]
    saddle, stri=geometry(path,'saddle')
    p=np.fromfile(path/'rest.f32','<f4').reshape(-1,3)
    t=np.fromfile(path/'tri.u32','<u4').reshape(-1,3)
    j=np.fromfile(path/'joints.u8','u1').reshape(-1,4)
    wt=np.fromfile(path/'weights.f32','<f4').reshape(-1,4)
    rigid=(wt[t,0]>.9999).all(1)&(j[t,0]==j[t[:,:1],0]).all(1)
    owners=j[t[:,0],0]
    worker=MotionQueries()
    rider=Casting(worker,bone,rider,rtri)
    tack=Casting(worker,bone,saddle,stri)
    groups={k:Casting(worker,int(k),p,t[rigid & (owners==k)]) for k in np.unique(owners[rigid])}
    assays=[]
    for folder in sorted(path.glob('subframes*')):
        for clip in config['riddenClips']:
            poses=np.fromfile(folder/(clip+'.f32'),'f4').reshape(-1,len(names),3,4)
            body=np.full(len(poses),.5)
            plates=body.copy()
            saddle_plates=body.copy()
            for k,g in groups.items():
                if names[k].startswith('plate_'):
                    plates=gaps(poses,g,rider,plates)
                    saddle_plates=gaps(poses,g,tack,saddle_plates)
                else:
                    body=gaps(poses,g,rider,body)
            def closest(d):
                i=d.argmin()
                return {'mm':round(float(1000*d[i]),2),'frame':float(i)/2,'crossedSamples':int((d<1e-6).sum())}
            assays.append(dict(mode=folder.name,clip=clip,poses=len(poses),body=closest(body),
                               plates=closest(plates),saddlePlates=closest(saddle_plates)))
    result.write_text(json.dumps({'pack':pack['sha256'],'samples':sum(row['poses'] for row in assays),'clips':assays},indent=2)+'\n')
    for key in ['body','plates','saddlePlates']:
        row=min(assays,key=lambda row:row[key]['mm'])
        print(key,row['mode'],row['clip'],row[key],flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('review',type=Path)
    parser.add_argument('output',type=Path)
    args=parser.parse_args()
    measure(args.review,args.output)
