"""Transfer the scan through the simplified surface. All paint fields are defined on the animal in metres."""
from source import *
from numba import njit
raw=np.load(work/"scan.npz")
pos=raw["pos"]
import igl, cv2
from PIL import Image
from scipy.ndimage import distance_transform_edt

dest=Path(sys.argv[1])/'tex'
dest.mkdir(exist_ok=True,parents=True)
layout=np.load(work/'layout.npz')
side=2048
p=pos.astype(float)
f=raw['faces'].astype(np.int64)
u=raw['uv']
idx=layout['index']
@njit(cache=True)
def raster(uv,faces):
    ids=np.full((side,side),-1,np.int32)
    b=np.zeros((side,side,3),np.float32)
    for i in range(len(faces)):
        a,c,d=uv[faces[i]]
        x1,y1=c-a
        x2,y2=d-a
        den=x1*y2-x2*y1
        if abs(den)<1e-8:continue
        for y in range(max(0,int(min(a[1],c[1],d[1]))),min(side,1+int(max(a[1],c[1],d[1])))):
            for x in range(max(0,int(min(a[0],c[0],d[0]))),min(side,1+int(max(a[0],c[0],d[0])))):
                l=((x-a[0])*y2-(y-a[1])*x2)/den
                r=((y-a[1])*x1-(x-a[0])*y1)/den
                if min(l,r,1-l-r)>=-1e-6:
                    ids[y,x]=i
                    b[y,x,0]=1-l-r
                    b[y,x,1]=l
                    b[y,x,2]=r
    return ids,b

def norm(v):
    return v/np.maximum(np.linalg.norm(v,axis=-1,keepdims=True),1e-8)
def tangent(v,uv):
    a,b=v[:,1]-v[:,0],v[:,2]-v[:,0]
    x,y=uv[:,1]-uv[:,0],uv[:,2]-uv[:,0]
    sign=np.sign(x[:,0]*y[:,1]-x[:,1]*y[:,0])[:,None]
    t=norm(a*y[:,1,None]-b*x[:,1,None])*sign
    return np.stack((t,norm(np.cross(np.cross(a,b),t))*sign),1).astype('f')
def transfer():
    lay=layout['faces']
    uv=layout['uv']
    ids,b=raster(uv.astype(float)*side-.5,lay)
    valid=ids>=0
    tri=ids[valid]
    bary=b[valid]
    tree=igl.AABB()
    tree.init(p,f)
    old=tangent(p[f],u[f])
    new=tangent(p[idx[lay]],uv[lay])
    coords=np.empty((len(tri),2),'f')
    cotan=np.empty((len(tri),2,2),'f')
    xyz=np.empty((len(tri),3),'f')
    for start in range(0,len(tri),65536):
        k=slice(start,start+65536)
        points=np.einsum('bi,bij->bj',bary[k],p[idx[lay[tri[k]]]])
        dist,near,foot=tree.squared_distance(p,f,points)
        a,c,d=p[f[near]].transpose(1,0,2)
        mix=igl.barycentric_coordinates(foot,a,c,d)
        coords[k]=np.einsum('bi,bij->bj',mix,u[f[near]])
        cotan[k]=new[tri[k]]@old[near].transpose(0,2,1)
        xyz[k]=foot
    np.savez(work/"transfer.npz",valid=valid,coords=coords,cotan=cotan,xyz=xyz)
if not (work/'transfer.npz').exists():transfer()
t=np.load(work/'transfer.npz')
valid=t['valid']
coords=t['coords']*4096-.5
nearest=tuple(distance_transform_edt(~valid,return_distances=False,return_indices=True))
def sample(i):
    raw=np.array(Image.open(work/('Image_'+str(i))).convert('RGB'))
    return cv2.remap(raw,coords.reshape(-1,256,2) if len(coords)%256==0 else np.pad(coords,((0,-len(coords)%256),(0,0))).reshape(-1,256,2),None,cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE).reshape(-1,3)[:len(coords)].astype('f')
def field(values):
    out=np.zeros((side,side,*values.shape[1:]),values.dtype)
    out[valid]=values
    return out[nearest]
def write(name,array,size=2048):
    if size!=side:array=cv2.resize(array,(size,size),interpolation=cv2.INTER_AREA)
    Image.fromarray(np.clip(np.rint(array),0,255).astype('uint8')).save(dest/(name+'.png'))
def ramp(x,a,b):
    k=np.clip((x-a)/(b-a),0,1)
    return k*k*(3-2*k)

rgb=sample(0)
r,g,b=rgb.T
luma=r*.4+g*.5+b*.1
x,h,z=t['xyz'].T
x=abs(x)
# A single plated hide. Derive separate ceramic, graphite, hinge, decking,
# brass trim and power inlay fields from reflectance and the physical panel.
glow=ramp(b-r,18,87)*ramp(g,69,180)
deck=ramp(h,9.54,9.84)*ramp(h,10.6,10.05)*ramp(z,-13.45,-12.46)*ramp(z,6.2,5.3)
metal=ramp(luma,148,78)
hinge=np.maximum(ramp(h,5.4,4.3),ramp(x,2.35,2.98))*ramp(luma,61,101)
brass=ramp(luma,108,157)*np.maximum(ramp(abs(h-9.44),.19,.052)*ramp(z,-13.5,-11.7)*ramp(z,6.1,5.8),ramp(z,11.99,12.7)*ramp(h,15.4,16.1))
for zz,yy,radius in [(5.65,6.48,1.03),(-5.54,6.24,1.09),(5.35,3.81,.55),(-6.83,3.70,.55),(8.44,10.61,.71)]:
    ring=np.abs(np.hypot((z-zz),(h-yy))-radius)
    brass=np.maximum(brass,ramp(ring,.14,.066)*ramp(x,.71,1.25))
m=np.zeros((len(r),6),'f')
left=1
for k,a in [(5,glow),(4,brass),(3,deck),(1,metal),(2,hinge)]:
    m[:,k]=a*left
    left=left*(1-a)
m[:,0]=left
print('Region coverage',m.mean(0))
write('mask',field(m[:,:3])*255,1024)
write('mask2',field(m[:,3:])*255,1024)
height=field(luma)
detail=luma-cv2.GaussianBlur(height,(0,0),1.5)[valid]
gray=np.clip(218+1.21*(luma-173+metal*63)+.5*detail,26,249)
write('base',field(gray*(1-glow)+glow*254))
normal=np.einsum('bij,bj->bi',t['cotan'],(sample(2)[:,:2]-127.5)/127.5)
du,dv=[cv2.Sobel(height,-1,i,1-i,ksize=3)[valid] for i in (1,0)]
xy=np.clip(normal*1.35-np.c_[du,dv]*.00068,-.76,.76)
n=norm(np.c_[xy,np.sqrt(np.maximum(.06,1-(xy**2).sum(1)))])
# Filter in tangent space, restore unit length and remove sub-quantum chatter.
small=cv2.resize(field(n),(1024,1024),interpolation=cv2.INTER_AREA)
small=norm(small*np.array([1.10,1.10,1.0],'f'))
Image.fromarray(np.clip(np.rint(small*127.5+127.5),0,255).astype('uint8')).save(dest/'normal.png')
rough=sample(1)[:,1]
ao=np.clip(243+detail*.63+np.minimum(luma-72,0),95,255)
rough=np.clip(139+(rough-133)*.58+deck*22-brass*50-glow*38,58,225)
write('surface',field(np.c_[ao,rough,np.clip(58+metal*84+brass*96+hinge*21,0,239)]),512)
damage=.55+.2*np.sin(9*h-12*z)+.31*np.sin(9*z+7*x+np.cos(11*h))
for name,base,alpha in [('hurt',[235,109,24],ramp(damage,.78,.96)*ramp(abs(z),16,7)),('decay',[75,53,38],ramp(damage,.4,.66))]:
    fields=np.zeros((side,side,4),'B');fields[:,:,:3]=base
    fields[:,:,3]=(field(alpha)*215).astype('B')
    layer=cv2.resize(fields,(256,256),interpolation=cv2.INTER_AREA)
    if name=='hurt':hurt=layer[:,:,3]>0
    else:layer[:,:,3][hurt]=0
    Image.fromarray(layer).save(dest/(name+'.png'))
