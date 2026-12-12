"""Chamfered, dyeable cockpit hardware on the chassis bones."""
import numpy as np
from scipy.ndimage import uniform_filter
from scipy.spatial.transform import Rotation

def patches(m):
    # Use actual broad fields of the baked paint atlas for each hardware finish.
    fields=[]
    for channel in range(6):
        p=m[:,:,channel].astype(float)
        score=uniform_filter(p,11)+.24*uniform_filter(p,31)
        score[:16]=score[-16:]=score[:,:16]=score[:,-16:]=0
        y,x=np.unravel_index(score.argmax(),score.shape)
        fields.append([(x+.5)/len(p),(y+.5)/len(p)])
    return np.array(fields)

def hardware(level,palette,names):
    v=[];normal=[];uv=[];faces=[];joints=[];tint=[]
    def panel(at,size,region,pitch=0,detail=1):
        if level>detail:return
        width,height,length=size
        x,d=width/2,length/2
        bevel=min(x,d,.32)*.37
        shape=[(-x+bevel,-d),(-x,-d+bevel),(-x,d-bevel),(-x+bevel,d),
               (x-bevel,d),(x,d-bevel),(x,-d+bevel),(x-bevel,-d)]
        if level or min(x,d)<.026:shape=[(-x,-d),(-x,d),(x,d),(x,-d)]
        sides=len(shape)
        rot=Rotation.from_euler('x',pitch,degrees=True)
        def surface(poly):
            poly=rot.apply(poly)+at
            n=np.cross(poly[1]-poly[0],poly[2]-poly[0])
            n/=np.linalg.norm(n)
            offset=len(v)
            for k,point in enumerate(poly):
                v.append(point);normal.append(n)
                phi=k*np.pi*2/len(poly)
                uv.append(palette[region]+np.array([np.cos(phi),np.sin(phi)])*.0024)
                tint.append(240+region)
                joints.append([names.index('chair'),0,0,0])
                if k>1:faces.append([offset,offset+k-1,offset+k])
        top=[(a,height/2,b) for a,b in shape]
        low=[(a,-height/2,b) for a,b in shape]
        surface(top);surface(low[::-1])
        for j in range(sides):
            i=(j+1)%sides
            surface([low[j],low[i],top[i],top[j]])
    for side in [-1,1]:
        panel((.4*side,9.754,4.59),(.287,.329,.68),1)
        panel((.4*side,9.896,4.59),(.302,.061,.675),2,detail=0)
        panel((.205*side,10.482,4.756),(.075,.506,.088),2,-18)
        panel((.205*side,10.745,4.675),(.061,.18,.069),1,-18,detail=0)
        panel((.205*side,10.84,4.642),(.067,.032,.072),4,-18,detail=0)
        panel((.211*side,10.785,4.073),(.061,.74,.126),2,-8)
    panel((0,10.081,4.259),(.488,.879,.608),1,detail=2)
    panel((0,10.417,4.262),(.582,.131,.479),3)
    panel((0,10.765,4.036),(.477,.779,.112),1,-8,detail=2)
    panel((0,11.091,3.939),(.325,.061,.046),5,-8,detail=0)
    panel((0,10.128,4.844),(.487,.586,.191),3)
    panel((0,10.56,4.924),(.536,.318,.103),1,-28)
    panel((0,10.572,4.866),(.267,.151,.018),5,-28,detail=0)
    return [np.array(k) for k in (v,normal,uv,faces,joints,tint)]

def bearings(palette,names):
    """Turn a stepped seal, luminous annulus and recessed hub around the X axle."""
    v=[];normal=[];uv=[];faces=[];joints=[];tint=[]
    def race(bone,side,at,y,z,r,n):
        # Outside to inside. Every band gets its own normals and paint field.
        profile=[(1.,-.69,1),(1.,-.026,2),(.89,.04,1),(.72,.04,4),
                 (.65,.075,5),(.51,.077,1),(.44,.048,2),(.34,.086,1)]
        def ring(size,dx,region,nx,nr):
            for k in range(n):
                a=k*2*np.pi/n
                c,s=np.cos(a),np.sin(a)
                v.append([side*(at+r*dx),y+r*size*c,z+r*size*s])
                normal.append([side*nx,nr*c,nr*s])
                uv.append(palette[region])
                tint.append(240+region)
                joints.append([names.index(bone),0,0,0])
        def face(a,b,c):
            faces.append([a,b,c] if side>0 else [c,b,a])
        for i,(rad,dx,region) in enumerate(profile):
            if i==0:continue
            start=len(v)
            prev,bx,paint=profile[i-1]
            nx,nr=(prev-rad),(dx-bx)
            length=np.hypot(nx,nr)
            ring(prev,bx,paint,nx/length,nr/length)
            ring(rad,dx,paint,nx/length,nr/length)
            for k in range(n):
                a=start+k;b=start+(k+1)%n
                face(a,b,a+n);face(a+n,b,b+n)
            if i==1:
                for k in range(1,n-1):face(start,start+k+1,start+k)
        start=len(v)
        ring(rad,dx,region,1.,0.)
        for k in range(1,n-1):face(start,start+k,start+k+1)
    for s,side in [(1,'l'),(-1,'r')]:
        race('fore_upper_'+side,s,3.45,6.5,5.64,.855,16)
        race('hind_upper_'+side,s,3.66,6.31,-5.52,.89,16)
        race('fore_lower_'+side,s,3.75,3.86,5.35,.596,12)
        race('hind_lower_'+side,s,3.82,3.72,-6.83,.596,12)
        race('fore_ankle_'+side,s,4.104,1.16,5.93,.412,10)
        race('hind_ankle_'+side,s,4.146,1.32,-7.26,.423,10)
        race('neck_2',s,1.046,10.57,8.46,.502,12)
        race('jaw',s,.717,15.46,13.69,.287,10)
    return [np.array(k) for k in (v,normal,uv,faces,joints,tint)]
