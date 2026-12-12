"""Separate rigid shells at the scanned bearing races, keeping the original atlas."""
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

def shells(points, names):
    x,y,z=points.T
    w=np.full(len(x),names.index('hull'))
    def cut(name,select):w[select]=names.index(name)
    for i,z0 in enumerate([-10.8,-13.18,-15.68,-17.5,-20.08,-23.05,-25.95,-28.80]):
        cut('tail_'+str(i),(z<z0)&(y<8.7))
    neck=(z>6.41)&(y>7.75)
    for i,(h,p,s) in enumerate([(8.84,7.09,.39),(10.57,8.46,.37),(12.51,9.74,.49),(14.17,10.59,.52),(15.38,11.78,.69)]):
        cut('neck_'+str(i+1),neck&(y+s*(z-p)>h))
    cut('skull',(z>12.85)|((y>16.17)&(z>10)))
    cut('jaw',(z>13.64)&(y<15.46-.29*(z-13.69)))
    for side,sign in [('l',1),('r',-1)]:
        for part,hip,knee,ankle in [
                ('fore',(6.50,5.64),(3.86,5.35),(1.16,5.93)),
                ('hind',(6.31,-5.52),(3.72,-6.83),(1.32,-7.26))]:
            front=part=='fore'
            # Leave the fixed outer cowl with the hull. The circular hub and
            # the complete piston below it are a single moving casting.
            radius=np.hypot(y-hip[0],z-hip[1])
            outer=x*sign
            leg=(outer>1.36)&(abs(z-hip[1])<3.55)
            arm=((y<4.55)|((outer>1.92)&(y<hip[0]-.55)&(abs(z-hip[1]+(.18 if front else .57))<1.34)))
            cut(part+'_upper_'+side,leg&(arm|((radius<.86)&(outer>2.66))))
            cut(part+'_lower_'+side,leg&((y<knee[0]+(.11 if front else .29)*(knee[1]-z))|
                                      ((np.hypot(y-knee[0],z-knee[1])<.57)&(outer>3.19))))
            cut(part+'_ankle_'+side,leg&((y<ankle[0]+.08)|((np.hypot(y-ankle[0],z-ankle[1])<.42)&(outer>3.6))))
            cut(part+'_foot_'+side,leg&(y<.78))
            cut(part+'_toe_'+side,leg&(y<.84)&(z>ankle[1]+.91))
    return w

def separate(points, faces, dyes, uv, normals, palette, names):
    # Each face belongs to one casting. Reindex its vertices by (atlas index,
    # joint), including the flat distance meshes, so no triangle can stretch.
    joint=shells(points[faces].mean(1),names)
    key,tri=np.unique(faces.astype('int64')*len(names)+joint[:,None],return_inverse=True)
    src=key//len(names)
    pos=points[src];bones=key%len(names)
    tint=dyes[src]
    tri=tri.reshape(-1,3)
    if uv is None:return pos,tri,bones,tint,None,None
    # Find boundary edges after welding UV seams, separately per casting.
    # Close each cut to a recessed point in graphite, inset towards the link.
    _,ids=np.unique(np.c_[pos,bones],axis=0,return_inverse=True)
    edges=np.stack([tri,np.roll(tri,-1,axis=1)],axis=-1).reshape(-1,2)
    # Use oriented balance. Some simplified edges have more than two faces.
    ends=ids[edges]
    pairs,rev=np.unique(np.sort(ends,axis=1),axis=0,return_inverse=True)
    count=np.bincount(rev,weights=np.sign(ends[:,0]-ends[:,1])).astype(int)
    endpoints=pairs[count!=0].copy()
    endpoints[count[count!=0]<0]=endpoints[count[count!=0]<0,::-1]
    endpoints=np.repeat(endpoints,abs(count[count!=0]),axis=0)
    first=np.zeros(len(ids),int)
    first[ids]=np.arange(len(ids))
    edge=first[endpoints]
    graph=coo_matrix((np.ones(len(edge)),endpoints.T),shape=(len(ids),)*2)
    _,labels=connected_components(graph,directed=False)
    clusters=labels[endpoints[:,0]]
    mid=np.zeros((len(edge),3))
    for group in np.unique(clusters):
        mask=clusters==group
        here=pos[edge[mask,0]]
        center=here.mean(0)
        inward=pos[bones==bones[edge[mask,0][0]]].mean(0)-center
        mid[mask]=center+inward*(min(.21,.16*np.linalg.norm(np.ptp(here,axis=0)))/max(.01,np.linalg.norm(inward)))
    ring,ix=np.unique(edge,return_inverse=True)
    _,at,center=np.unique(clusters,return_index=True,return_inverse=True)
    cap=np.c_[ix.reshape(-1,2),center+len(ring)]
    verts=np.vstack((pos[ring],mid[at]))
    n=np.cross(verts[cap[:,1]]-verts[cap[:,0]],mid-verts[cap[:,0]])
    smooth=np.zeros_like(verts)
    for j in range(3):np.add.at(smooth,cap[:,j],n)
    smooth/=np.maximum(np.linalg.norm(smooth,axis=1,keepdims=True),1e-9)
    smooth[np.linalg.norm(smooth,axis=1)<.5]=[0,1,0]
    normals=np.vstack((normals[src],smooth))
    # Constant albedo on the cut's untextured inner wall.
    uv=np.vstack((uv[src],np.tile(palette[1],(len(verts),1))))
    bones=np.r_[bones,bones[ring],bones[edge[at,0]]]
    tint=np.r_[tint,np.full(len(verts),241)]
    return np.vstack((pos,verts)),np.vstack((tri,cap+len(pos))),bones,tint,uv,normals
