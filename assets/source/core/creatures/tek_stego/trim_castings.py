"""Recess exposed chords and casting rims against the fitted high in review poses."""
import json
from pathlib import Path
import sys

import numpy as np

HERE = Path(__file__).resolve().parent
KIT = HERE.parent/'scan_refit'
sys.path.insert(0,str(KIT))


def constrain(model, high, work):
    import subprocess
    from retarget import forward, read_tracks
    from review_surface import posed
    folder = work/'casting-clearance'
    folder.mkdir(exist_ok=True)
    bind=json.loads((work/'bind.json').read_text())
    inputs={}
    for clip, frame in [('idle',0),('walk',15)]:
        count=len(bind['names'])
        matrix=forward(*read_tracks(work/'motion',clip,count),np.asarray(bind['heads']),bind['parent'])[frame]
        inputs[clip] = matrix
        inputs[clip+'_high'] = posed(high['points'],high['joints'],high['weights'],matrix)
    protected=np.isin(model['bones'][model['joints'][:,0]],
                     [name for name in model['bones'] if name.startswith(('plate_','spike_'))])
    protected[np.unique(model['tri'][int(model['joint_skin_start']):])] = False
    np.savez(folder/'input.npz', **inputs, high_tri=high['tri'], points=model['points'], tri=model['tri'],
             joints=model['joints'], weights=model['weights'], protected=protected)
    subprocess.run(['blender','-b','-t','3','--factory-startup','--disable-autoexec','--python-exit-code','1',
                    '--python',str(Path(__file__).resolve()),'--',str(folder)],check=True)
    from low import vertex_normals
    from scipy.spatial.transform import Rotation
    before=model['points']
    after=np.load(folder/'trimmed.npy')
    old,new=[vertex_normals(v,model['tri']) for v in (before,after)]
    axis=np.cross(old,new)
    sine=np.linalg.norm(axis,axis=1)
    angle=np.arctan2(sine,np.einsum('ij,ij->i',old,new))
    rotation=Rotation.from_rotvec(axis*(angle/np.maximum(sine,1.e-12))[:,None])
    model['normals']=rotation.apply(model['normals']).astype('f4')
    model['points']=after
    pose=np.einsum('nk,nkij->nij', model['weights'], high['assembly_pose'][model['joints']])
    model['survey_points']=(np.einsum('nij,nj->ni',pose[:,:,:3],after)+pose[:,:,3]).astype('f4')


def trim(folder):
    from mathutils import Vector
    from review_slivers import signed_distance, surface_tree
    d=np.load(folder/'input.npz')
    p=d['points'].astype('f8')
    tri,protected=d['tri'],d['protected']
    trees={name:surface_tree(d[name+'_high'],d['high_tri']) for name in ['idle','walk']}
    matrices={name:np.einsum('nk,nkij->nij',d['weights'],d[name][d['joints']]) for name in trees}
    bary=np.array([[1,0,0],[0,1,0],[0,0,1],[.5,.5,0],[.5,0,.5],[0,.5,.5],[.34,.33,.33]])
    for it in range(16):
        if it == 2:
            bary = np.array([[i/8, j/8, 1-(i+j)/8] for i in range(9) for j in range(9-i)])
        updates=0
        for name,tree in trees.items():
            m=matrices[name]
            pts=np.einsum('nij,nj->ni',m[:,:,:3],p)+m[:,:,3]
            corners=pts[tri]
            length=np.linalg.norm(corners-np.roll(corners,1,axis=1),axis=2).max(1)
            altitude=np.linalg.norm(np.cross(corners[:,1]-corners[:,0],corners[:,2]-corners[:,0]),axis=1)/np.maximum(length,1e-9)
            risky=tri[(length>=.047)&(length>8.5*altitude)&~protected[tri].any(1)]
            displacement=np.zeros_like(p)
            amount=np.zeros(len(p))
            for t in risky:
                for w in bary:
                    s=w@pts[t]
                    point=Vector(s.tolist())
                    hit,normal,_,dist=tree.find_nearest(point)
                    if dist<=.004 or signed_distance(tree,point)<=.004: continue
                    delta=(np.asarray(hit)-s)*(1+.003/max(dist,1e-9))
                    for index,k in zip(t,w):
                        if k < .2: continue
                        step=delta/max(.55, w.max())
                        size=np.linalg.norm(step)
                        if size>amount[index]:
                            amount[index]=size
                            displacement[index]=np.linalg.solve(m[index,:,:3],step)
            updates+=(amount>0).sum()
            p+=displacement
        if not updates and it >= 2: break
    np.save(folder/'trimmed.npy',p.astype('f4'))


if __name__=='__main__':
    if '--' in sys.argv:
        trim(Path(sys.argv[-1]))
    else:
        work=Path(sys.argv[1]); model=dict(np.load(work/'low0.npz'))
        high=np.load(work/'high.npz')
        sys.path.insert(0,str(HERE))
        from joint_liner import add_liner
        add_liner(model,high,json.loads((work/'bind.json').read_text()))
        constrain(model,high,work)
        np.savez_compressed(work/'trimmed.npz',**model)
