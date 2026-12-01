"""Preserve the supplied pigment and PBR maps, projecting dye regions onto their original UVs."""
from pathlib import Path
import sys
import numpy as np

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'tex'


def layout(filename):
    import bpy
    sys.path.insert(0,str(ROOT))
    from plan import game
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=str(ROOT/'source/model.fbx'),use_anim=False)
    obj,=(o for o in bpy.context.scene.objects if o.type=='MESH')
    mesh=obj.data
    mesh.calc_loop_triangles()
    p=np.array([game(obj.matrix_world@v.co) for v in mesh.vertices])
    triangles=np.array([t.vertices[:] for t in mesh.loop_triangles])
    loops=np.array([t.loops[:] for t in mesh.loop_triangles])
    uv=np.array([v.uv[:] for v in mesh.uv_layers[0].data])[loops]
    np.savez(filename,p=p,tri=triangles,uv=uv)


def surface(data,size):
    points=np.zeros((size,size,3),dtype=np.float32)
    covered=np.zeros((size,size),bool)
    for xyz,uv in zip(data['p'][data['tri']],data['uv']):
        uv=uv*np.array([size,-size])+[-.5,size-.5]
        x0,y0=np.maximum(0,np.ceil(uv.min(0)).astype(int))
        x1,y1=np.minimum(size-1,np.floor(uv.max(0)).astype(int))
        if x1<x0 or y1<y0:continue
        x,y=np.meshgrid(np.arange(x0,x1+1)-uv[0,0],np.arange(y0,y1+1)-uv[0,1])
        e,f=uv[1]-uv[0],uv[2]-uv[0]
        den=e[0]*f[1]-e[1]*f[0]
        if abs(den)<1e-8:continue
        s=(x*f[1]-y*f[0])/den;t=(e[0]*y-e[1]*x)/den
        use=(s>=0)&(t>=0)&(s+t<=1)
        block=points[y0:y1+1,x0:x1+1]
        block[use]=xyz[0]+s[use,None]*(xyz[1]-xyz[0])+t[use,None]*(xyz[2]-xyz[0])
        covered[y0:y1+1,x0:x1+1]|=use
    return points,covered


def fade(a,b,x):
    t=np.clip((x-a)/(b-a),0,1)
    return t*t*(3-2*t)


def paint(data):
    from PIL import Image, ImageFilter
    from PIL.Image import Resampling
    def save(name,value):
        Image.fromarray(np.uint8(np.clip(value,0,255))).save(OUT/(name+'.png'),optimize=True)
    raw=Image.open(ROOT/'source/RGB_Alpha.jpg').convert('RGB')
    raw.save(OUT/'skin_base.png',optimize=True)
    normal=np.asarray(Image.open(ROOT/'source/DefaultMaterial_Normal_OpenGL.jpg').convert('RGB'),dtype=np.float32)/127.5-1
    normal/=np.maximum(.01,np.linalg.norm(normal,axis=2,keepdims=True))
    save('skin_normal',127.5+127.5*normal)
    n=1024
    xyz,covered=surface(data,n)
    x,y,z=xyz.transpose(2,0,1)
    rgb=np.asarray(raw.resize((n,n),Resampling.LANCZOS),dtype=float)
    r,g,b=rgb.transpose(2,0,1);luma=.299*r+.587*g+.114*b
    # Restricted mouth and eye guards leave teeth, mucosa and pupil at the author's colour.
    mouth=(z>1.70)&(y<1.085)&((abs(x)<.255)|(r>g*1.13))
    eye=(z>1.64)&(z<2.36)&(abs(x)>.17)&(y>1.08)&(luma<58)
    valid=covered&~mouth&~eye
    tip=np.maximum.reduce([fade(.75,1.18,abs(x)),fade(1.74,1.94,y)*(z<.68)*(z>-.07),
                           fade(2.03,2.44,-z)*fade(.16,.38,abs(y-1.22))])
    center=np.interp(z,[-2.8,-1.9,-.4,.75,1.75,2.56],[1.22,1.23,1.16,1.18,1.16,1.17])
    dorsal=fade(-.015,.22,y-center);belly=1-fade(-.19,.025,y-center)
    weights=np.array([dorsal,(1-dorsal)*(1-belly),(1-dorsal)*belly,tip])
    weights[:3]*=1-tip
    weights*=valid*.82
    ink=np.uint8(np.rint(weights*255)).transpose(1,2,0)
    # Dilate the outside of every UV island to avoid seams in the first few mip levels.
    def pad(picture):
        expanded=np.asarray(Image.fromarray(picture).filter(ImageFilter.MaxFilter(5)))
        return np.where(covered[...,None],picture,expanded)
    save('skin_mask',pad(ink[:,:,:3]))
    save('skin_mask2',pad(np.stack([ink[:,:,3],np.zeros_like(x,dtype='uint8'),np.zeros_like(x,dtype='uint8')],axis=2)))
    rough=np.asarray(Image.open(ROOT/'source/DefaultMaterial_Roughness.jpg').convert('L').resize((n,n),Resampling.LANCZOS))
    occlusion=np.full((n,n),255.)
    occlusion[mouth]=np.clip(182+luma[mouth]*.31,183,245)
    save('skin_mro',np.stack([occlusion,rough,np.zeros_like(rough)],axis=2))
    for layer in ['hurt','decay']:
        side=np.abs(x)
        if layer=='hurt':
            nick=np.zeros_like(x)
            for z0,y0,tilt in [(.75,1.32,.45),(.79,1.31,.44),(.83,1.285,.46),(-.58,1.13,-.20),(-.54,1.154,-.18),(1.32,1.24,.18)]:
                nick=np.maximum(nick,np.exp(-((y-y0-tilt*(z-z0))/.009)**2-((z-z0)/.18)**4))
            alpha=nick*fade(.15,.30,side)*valid
            value=np.stack([105+nick*28,44-14*nick,42-12*nick,alpha*251],axis=2)
        else:
            tide=(np.sin(z*15+y*13)+np.sin(y*28-5*side)+np.cos(z*23+side*26))*.166+.5
            alpha=fade(.56,.83,tide)*fade(.03,.25,side)*valid*.70
            value=np.stack([75+24*tide,83+17*tide,73+17*tide,alpha*255],axis=2)
        picture=Image.fromarray(np.uint8(np.clip(value,0,255))).resize((256,256),Resampling.LANCZOS)
        if layer=='decay':
            pixels=np.asarray(picture).copy()
            pixels[np.asarray(Image.open(OUT/'skin_hurt.png'))[:,:,3]>0,3]=0
            picture=Image.fromarray(pixels)
        picture.save(OUT/('skin_'+layer+'.png'))
    for i,name in enumerate(['back','flanks','belly','fins']):
        mask=weights[i]>.45
        print(name,'fitted pixels',int(mask.sum()),'median source colour',np.median(rgb[mask],axis=0).round().astype(int).tolist())
    # Original marine-tack swatches arranged in the same 3 by 2 grid as the fitted geometry.
    n=512
    yy,xx=np.mgrid[:n,:n]
    row=1-np.minimum(1,yy*2//n); col=xx*3//n; tile=row*3+col
    u=(xx*3/n)%1;v=(1-yy*2/n)%1
    grain=np.sin((xx+yy)*1.73)*np.cos((yy-xx)*.81)
    weave=np.sin(xx*1.79)*np.sin(yy*.72)
    colors=np.array([[39,55,60],[86,71,58],[67,77,70],[154,167,171],[40,42,43],[57,58,58]],float)
    color=colors[tile]*(1+(.028*grain+.042*weave)[...,None])
    stitch=(tile==1)&((abs(v-.041)<.008)|(abs(v-.955)<.008))&(np.cos(u*210)>.05)
    color[stitch]=[154,134,96]
    stripes=(tile==2)&(abs(u-.12)<.015);color[stripes]=[135,146,124]
    save('tack_base',color)
    save('tack_mro',np.stack([np.full_like(xx,249),np.choose(tile,[205,158,198,70,213,180])+weave*4,np.where(tile==3,211,0)],axis=2))
    relief=(.36*grain+.53*weave)*np.choose(tile,[1,.70,1.1,.16,.9,.1])*.012
    dy,dx=np.gradient(relief);tangent=np.stack([-dx,dy,np.full_like(xx,1.)],axis=2)
    tangent/=np.linalg.norm(tangent,axis=2,keepdims=True)
    save('tack_normal',(tangent+1)*127.5)


if __name__=='__main__':
    if '--layout' in sys.argv:
        layout(sys.argv[sys.argv.index('--layout')+1])
    else:
        import subprocess,tempfile
        with tempfile.TemporaryDirectory() as stage:
            path=Path(stage)/'surface.npz'
            subprocess.run(['blender','-b','-t','2','--python-exit-code','1','--python',__file__,'--','--layout',str(path)],check=True)
            paint(np.load(path))
