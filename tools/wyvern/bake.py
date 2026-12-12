"""Transfer the scan through the simplified surface. All paint fields are defined on the animal in metres."""
from bind import *
import igl, cv2
from PIL import Image
from scipy.ndimage import distance_transform_edt

dest=Path(sys.argv[2])/'tex'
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
    joint=np.empty(len(tri),int)
    xyz=np.empty((len(tri),3),'f')
    for start in range(0,len(tri),65536):
        k=slice(start,start+65536)
        points=np.einsum('bi,bij->bj',bary[k],p[idx[lay[tri[k]]]])
        dist,near,foot=tree.squared_distance(p,f,points)
        a,c,d=p[f[near]].transpose(1,0,2)
        mix=igl.barycentric_coordinates(foot,a,c,d)
        coords[k]=np.einsum('bi,bij->bj',mix,u[f[near]])
        cotan[k]=new[tri[k]]@old[near].transpose(0,2,1)
        joint[k]=j[f[near,mix.argmax(1)],0]
        xyz[k]=axes(foot)
    np.savez(work/'transfer.npz',valid=valid,coords=coords,cotan=cotan,xyz=xyz,joint=joint)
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
joint=t['joint']
wing=((joint>=9)&(joint<71)).astype('f')
skull=((joint==7)|(joint==8)).astype('f')
tail=((joint>=71)&(joint<=80)).astype('f')
tooth=(skull*ramp(z,1.1,1.4)*ramp(h,4.38,4.15)*ramp(g,106,163))
# Amber pupils and the brow, two arcs flowing into the knuckles, broken lines along the barb.
# The original scan has a bright left eye but a much dimmer right one.
iris=np.hypot((z-np.where(t['xyz'][:,0]>0,1.39,1.32))*1.08,h-4.448)
eye=skull*ramp(iris,.051,.027)*ramp(x,.07,.123)

horn=skull*np.maximum(ramp(h,4.53,4.92),ramp(z,.88,.35))
claw=np.array([n.startswith('Claw') for n in names],dtype='f')[joint]
knuckle=wing*ramp(h,4.81,4.99)*ramp(z,.55,.83)
bone=np.maximum.reduce((claw,horn,tooth,knuckle,tail*ramp(-z,5.4,5.93)))
web=wing*ramp(x,1.28,1.85)*ramp(h,4.72,4.44)*ramp(z,.80,.54)
silk=web*ramp(g,47,98)*ramp(r,82,151)
under=ramp(g,53,110)*ramp(g/(r+.01),.47,.66)*(1-wing)
crown=np.maximum(wing,ramp(h+.42*z,3.0,3.45)*ramp(z,1.1,.79))
crown=np.maximum(crown,tail*ramp(h+.20*np.minimum(-z,3),1.45,1.87))
river=h+.27*x+.19*np.sin(x*2.45)+.07*np.sin(z*21+x*3.2)
arc=np.maximum(ramp(abs(river-4.61),.092,.025),ramp(abs(river-4.37),.057,.015)*.72)
glow=web*arc*ramp(x,1.7,2.6)*ramp(x,5.02,4.6)*ramp(g,36,99)
glow=np.maximum(glow,skull*ramp(abs(h-4.51-.24*(1.26-z)+.012*np.cos(z*28)),.023,.009)*ramp(z,.71,1.16)*ramp(z,1.31,1.16)*ramp(x,.09,.18)*.72)
glow=np.maximum(glow,tail*ramp(-z,3.6,5.6)*ramp(np.sin(z*17+h*5),.6,.93)*ramp(r,60,120))
glow=np.maximum(glow,eye)
m=np.zeros((len(r),6),'f')
left=1
for k,a in [(5,glow),(4,bone),(3,silk),(1,under),(2,crown)]:
    m[:,k]=a*left
    left=left*(1-a)
m[:,0]=left
print('Region coverage',m.mean(0))
m1,m2=field(m[:,:3]),field(m[:,3:])
write('mask',m1*255,1024)
write('mask2',m2*255,1024)
# Balance the original dark red scales per tissue before tinting. Keep the crevices.
tone=np.sum(m*np.array([65,138,66,139,91,110],'f'),1)
height=field(luma)
detail=luma-cv2.GaussianBlur(height,(0,0),1.7)[valid]
gray=np.clip(182+1.37*(luma-tone)+.42*detail,26,248)
gray=gray*(1-glow)+glow*243
base=gray  # One channel. Colour is supplied by the six paint fields.
write('base',field(base))
normal=np.einsum('bij,bj->bi',t['cotan'],(sample(2)[:,:2]-127.5)/127.5)
du,dv=[cv2.Sobel(height,-1,i,1-i,ksize=3)[valid] for i in (1,0)]
xy=np.clip(normal*1.35-np.c_[du,dv]*.00068,-.76,.76)
n=norm(np.c_[xy,np.sqrt(np.maximum(.06,1-(xy**2).sum(1)))])
# Filter in tangent space, restore unit length and remove sub-quantum chatter.
small=cv2.resize(field(n),(1024,1024),interpolation=cv2.INTER_AREA)
small=norm(small*np.array([1.10,1.10,1.0],'f'))
Image.fromarray(np.clip(np.rint(small*127.5+127.5),0,255).astype('uint8')).save(dest/'normal.png')
rough=sample(1)[:,1]
ao=np.clip(235+detail*.8+np.minimum(luma-61,0),115,255)
rough=np.clip(146+(rough-180)*.54+silk*39-bone*34-glow*55-.14*detail,68,219)
write('surface',field(np.c_[ao,rough,np.zeros_like(ao)]),512)
# Injury is biased toward the flanks and shoulder, decay into scale creases.
exposed=(1-.74*web)*ramp(h,.25,1.5)
scar=.5+.25*np.sin(18*z+9*h+np.sin(11*x))+.25*np.sin(22*x+17*h+.7*np.cos(9*z))
wound=np.clip(.52*scar+.33*exposed+.32*ramp(-detail,-5,22),0,1)
hurt=cv2.resize(field(np.c_[102+gray*.23,gray*.12,gray*.095,wound]),(256,256),interpolation=cv2.INTER_AREA)
decay=cv2.resize(field(np.c_[gray*.41,gray*.37,gray*.22,255*ramp(180-gray,-73,124)]),(256,256),interpolation=cv2.INTER_AREA)
hurt[:,:,3]=255*ramp(hurt[:,:,3],.748,.955)
decay[:,:,3][hurt[:,:,3]>.4]=0
for name,data in [('hurt',hurt),('decay',decay)]:
    Image.fromarray(np.clip(np.rint(data),0,255).astype('uint8')).save(dest/(name+'.png'))
