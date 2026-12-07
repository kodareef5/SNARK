"""Fit closed, recessed sleeves under the neck, barrel and four articulated legs."""
from pathlib import Path
import sys

import numpy as np
from scipy.spatial import cKDTree
from scipy.ndimage import median_filter
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'scan_refit'))
from low import vertex_normals
from shells import swatch


def sleeve(points, faces, centres, directions, inset, fraction=1.):
    scene = EmbreeScene()
    geometry = TriangleMesh(scene, points, faces)
    n, sides = len(centres), len(directions)
    ray = np.tile(directions, (n, 1))
    centre = np.repeat(centres, sides, axis=0)
    hit = scene.run((centre + 3 * ray).astype('f4'), (-ray).astype('f4'), output=1)
    radius = (3-hit['tfar']).reshape(n,sides)
    for ring in radius:
        valid = (ring > .02) & (ring < 2.4)
        if not valid.any():
            ring[:] = .035
        else:
            ring[:] = np.interp(np.arange(sides), np.flatnonzero(valid), ring[valid], period=sides)
    radius = np.minimum(radius, median_filter(radius, (3,3), mode='nearest')+.035)
    radius = np.maximum(.018, fraction*radius - inset)
    ends = np.array([centres[0],centres[-1]])
    surface = np.concatenate([centre + radius.reshape(-1,1)*ray, ends])
    faces = []
    for k in range(n-1):
        for i in range(sides):
            a = k*sides+i
            b = k*sides+(i+1)%sides
            faces.extend([(a,b,b+sides), (a,b+sides,a+sides)])
    for i in range(sides):
        j = (i+1)%sides
        faces.extend([(j,i,n*sides),((n-1)*sides+i,(n-1)*sides+j,n*sides+1)])
    return surface, np.array(faces, 'i4')


def add_liner(model, high, bind):
    bones = list(high['bones'])
    faces, scan, joint = high['tri'], high['scan'], high['face_owner']
    body = high['face_plate'] < 0
    heads = np.asarray(bind['standingHeads'])
    axial = ['tail_6','tail_5','tail_4','tail_3','tail_2','tail_1','pelvis','spine','chest','neck_1','neck_2','neck_3','skull']
    rings = heads[[bones.index(name) for name in axial]]
    z = np.linspace(rings[0,2]+.09,rings[-1,2]+.09,38)
    centres = np.column_stack([np.interp(z,rings[:,2],rings[:,i]) for i in (0,1)] + [z])
    angle=np.arange(12)*2*np.pi/12
    direction=np.column_stack([np.cos(angle),np.sin(angle),np.zeros_like(angle)])
    keep=body & np.isin(joint,[bones.index(name) for name in axial])
    tubes=[sleeve(scan,faces[keep],centres,direction,.080)]
    for end in ['fore','hind']:
        for side in ['l','r']:
            ids=[bones.index(f'{end}_{part}_{side}') for part in ['foot','lower','upper']]
            rings=heads[ids]
            y=np.linspace(rings[0,1]-.075,rings[-1,1]+.14,7)
            centres=np.column_stack([np.interp(y,rings[:,1],rings[:,0]),y,np.interp(y,rings[:,1],rings[:,2])])
            angle=np.arange(8)*2*np.pi/8
            direction=np.column_stack([np.cos(angle),np.zeros_like(angle),-np.sin(angle)])
            tubes.append(sleeve(scan,faces[np.isin(joint,ids)],centres,direction,.035,.58))
    tri,points=[],[]
    for p,t in tubes:
        tri.extend(t+len(points))
        points.extend(p)
    p,tri=np.asarray(points), np.asarray(tri)
    surface=np.unique(faces[body])
    nearest=surface[cKDTree(scan[surface]).query(p)[1]]
    j,w=high['joints'][nearest],high['weights'][nearest]
    frame=np.einsum('nk,nkij->nij',w,high['assembly_pose'][j])
    rest=np.linalg.solve(frame[:,:,:3],(p-frame[:,:,3])[:,:,None])[:,:,0]
    start=len(model['points'])
    model['joint_skin_start']=len(model['tri'])
    for field,extra in [('points',rest),('survey_points',p),('normals',vertex_normals(rest,tri)),('tri',tri+start),
                        ('weights',w),('joints',j),('face_plate',np.full(len(tri),-1)),
                        ('face_source',np.full(len(tri),-1)),('face_pad',np.zeros(len(tri),bool))]:
        if field in model:
            model[field]=np.concatenate([model[field],extra.astype(model[field].dtype)])
    centre,radius=swatch(model['uv'][:int(model['exterior_count'])])
    uv=np.asarray([[-.3,-.3],[.35,-.3],[0,.4]])*radius+centre
    model['uv']=np.concatenate([model['uv'],np.tile(uv.astype('f4'),(len(tri),1,1))])
    return model
