"""Emit compact levels in engine axes and preserve palette IDs all the way out."""
from bind import *
from PIL import Image
spec=Path(sys.argv[2])
lay=np.load(work/'layout.npz')
sk=np.load(work/'skin.npz')
m=np.concatenate([np.array(Image.open(spec/'tex'/f'{k}.png')) for k in ['mask','mask2']],axis=2)
colors=np.zeros(len(pos),'B')
pixels=np.clip(lay['uv']*len(m),0,len(m)-1).astype(int)
colors[lay['index']]=m[pixels[:,1],pixels[:,0]].argmax(1)+240
from scipy.spatial import cKDTree
painted=np.where(colors>0)[0]
colors[colors==0]=colors[painted[cKDTree(pos[painted]).query(pos[colors==0])[1]]]
# Scutes under the driver flatten into a natural, bare-backed channel.
# Map the depression from the four-foot stance back to the upright rest mesh.
M=actions["Idle.Breathe"][0]@inv
stand=axes(skin(M,j,w))
x,y,z=stand.T
def smooth(v):
    t=np.clip(v,0,1)
    return t*t*(3-2*t)
band=smooth((.30-abs(x))/.16)*smooth((.43-abs(z-.68))/.21)
lower=np.maximum(y-2.038,0)*band*.95
deform=np.einsum('ij,ijkl->ikl',w,M[j,:3,:3])
shift=np.linalg.solve(deform,np.c_[x*0,x*0,-lower][...,None])[...,0]
body=axes(pos+shift)
for k,n in enumerate([40000,14400,5000,1600,600]):
    faces=lay['faces'] if not k else np.fromfile(work/f'faces{n}','I').reshape(-1,3)
    if k<2:
        # Split tangent handedness again after the second reduction, using quantized UVs.
        a,b,c=np.rint(lay['uv'][faces].astype(float)*65535).transpose(1,0,2)
        det=(b-a)[:,0]*(c-a)[:,1]-(c-a)[:,0]*(b-a)[:,1]
        paired,tri=np.unique(faces*2+(det<0)[:,None],return_inverse=True)
        first=paired//2
    else:first,tri=np.unique(faces,return_inverse=True)
    ids=lay['index' if k<2 else 'unique'][first]
    def emit(name,A,dtype='f'):A.astype(dtype).tofile(work/f'{k}.{name}')
    emit('pos',body[ids])
    emit('tri',tri,'I')
    emit('bones',sk['joints'][ids,0],'B')
    if k<2:
        emit('joints',sk['joints'][ids],'B')
        emit('weights',sk['weights'][ids])
        emit('uv',lay['uv'][first])
        emit('normal',axes(raw['normal'][ids]))
    assert colors[ids].min()>=240
    emit('colors',colors[ids],'B')
    print(k,len(first),len(faces))
