"""Pack separately articulated, dyeable shells as a single draw at every distance."""
from articulate import separate
from source import *
from cockpit import hardware, patches, bearings
from scipy.spatial import cKDTree
from PIL import Image
dest=Path(sys.argv[1]);raw=np.load(work/'scan.npz')
names=json.loads((dest/'rig.json').read_text())['names']
lay=np.load(work/'layout.npz')
body=raw['pos'];normal=raw['normal']
m=np.concatenate([np.array(Image.open(dest/'tex'/f'{k}.png')) for k in ['mask','mask2']],axis=2)
palette=patches(m)
pixels=np.clip(lay['uv']*len(m),0,len(m)-1).astype(int)
colors=np.zeros(len(body),'B')
colors[lay['index']]=m[pixels[:,1],pixels[:,0]].argmax(1)+240
painted=np.where(colors>0)[0];unknown=np.unique(lay['unique'])
missing=unknown[colors[unknown]==0]
colors[missing]=colors[painted[cKDTree(body[painted]).query(body[missing])[1]]]
for k,n in enumerate([50500,18500,5600,1600,490]):
    faces=np.fromfile(work/f'faces{n}','I').reshape(-1,3)
    if k<2:
        a,b,c=np.rint(lay['uv'][faces].astype(float)*65535).transpose(1,0,2)
        det=(b-a)[:,0]*(c-a)[:,1]-(c-a)[:,0]*(b-a)[:,1]
        paired,tri=np.unique(faces*2+(det<0)[:,None],return_inverse=True)
        first=paired//2
    else:first,tri=np.unique(faces,return_inverse=True)
    ids=lay['index' if k<2 else 'unique'][first]
    def emit(name,A,dtype='f'):A.astype(dtype).tofile(work/f'{k}.{name}')
    points,tri,bones,dyes,uv,normals=separate(body[ids],tri.reshape(-1,3),colors[ids],
        lay['uv'][first] if k<2 else None,normal[ids],palette,names)
    # Recess the two rear cowl ridges under the sloped first tread.
    # Use the same continuous falloff on both sides of every atlas cut.
    points[:,1]-=.43*np.clip((-points[:,2]-11.85)/.91,0,1)*np.clip((points[:,1]-8.6)/1.15,0,1)
    joints=np.zeros((len(bones),4),'B');joints[:,0]=bones
    weights=np.zeros_like(joints,'f');weights[:,0]=1
    for accessory in ([hardware,bearings] if k==0 else [hardware] if k<3 else []):
        vp,vn,vt,vf,vj,vd=accessory(k,palette,names) if accessory==hardware else bearings(palette,names)
        tri=np.concatenate([tri.reshape(-1,3),vf+len(points)])
        points=np.vstack((points,vp))
        joints=np.vstack((joints,vj))
        weights=np.vstack((weights,np.tile([1,0,0,0],(len(vp),1))))
        dyes=np.concatenate((dyes,vd))
        if k<2:
            uv=np.vstack((uv,vt))
            normals=np.vstack((normals,vn))
    assert np.all(np.ptp(joints[tri,0],axis=1)==0)
    emit('pos',points)
    emit('tri',tri,'I')
    emit('bones',joints[:,0],'B')
    if k<2:
        emit('joints',joints,'B')
        emit('weights',weights)
        emit('uv',uv)
        emit('normal',normals)
    assert dyes.min()>=240
    emit('colors',dyes,'B')
    print(k,len(points),tri.size//3)
