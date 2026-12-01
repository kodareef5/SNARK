"""A low marine saddle with a split, fin-clearing girth and load-bearing footboards."""
import math
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from plan import blender

SEAT_Z, SEAT_Y = .995, 1.745
SOLE_X, SOLE_Y, SOLE_Z = .525, 1.325, .638
PAD, SEAT, WEB, METAL, GRIP = range(5)


class Tack:
    def __init__(self):
        self.points, self.faces, self.tex, self.flex = [], [], [], []

    def loft(self, rings, tile, flexible=False):
        start=len(self.points)
        rows, sides=len(rings),len(rings[0])
        for row in rings:
            self.points.extend(row)
            self.flex.extend([flexible]*sides)
        def face(indices,uv):
            self.faces.append([start+i for i in indices])
            self.tex.append([((tile%3+.035+.93*u)/3,(tile//3+.035+.93*v)/2) for u,v in uv])
        for j in range(rows-1):
            for i in range(sides):
                k=(i+1)%sides
                face([j*sides+i,j*sides+k,(j+1)*sides+k,(j+1)*sides+i],
                     [(i/sides,j/(rows-1)),((i+1)/sides,j/(rows-1)),((i+1)/sides,(j+1)/(rows-1)),(i/sides,(j+1)/(rows-1))])
        for j in [0,rows-1]:
            indices=list(range(sides)) if j else list(reversed(range(sides)))
            face([j*sides+i for i in indices],[(.5+.49*math.cos(i*math.tau/sides),.5+.49*math.sin(i*math.tau/sides)) for i in indices])

    def tube(self, pts, radii, tile, n=10):
        pts=[Vector(p) for p in pts]
        rows=[]; previous=None
        for i,(p,r) in enumerate(zip(pts,radii)):
            axis=(pts[min(i+1,len(pts)-1)]-pts[max(0,i-1)]).normalized()
            ref=Vector((0,1,0)) if abs(axis.y)<.9 else Vector((0,0,1))
            side=axis.cross(ref).normalized() if previous is None else (previous-axis*axis.dot(previous)).normalized()
            up=axis.cross(side); previous=side
            rows.append([tuple(p+r*(side*math.cos(t)+up*math.sin(t))) for t in np.arange(n)*math.tau/n])
        self.loft(rows,tile)


def build():
    tree=BVHTree.FromObject(bpy.data.objects['great_white_body'],bpy.context.evaluated_depsgraph_get())
    def cast(origin,direction):
        hit=tree.ray_cast(Vector(blender(origin)),Vector(blender(direction)))[0]
        if hit is None: raise ValueError(f'Saddle misses body at {origin}')
        return np.array([hit.x,hit.z,-hit.y])
    def back(x,z): return cast((x,4,z),(0,-1,0))[1]
    m=Tack()
    for is_seat in [False,True]:
        rows=[]
        for u in np.linspace(0,1,23):
            z=(.693+.915*u) if is_seat else (.660+.991*u)
            w=(.282 if is_seat else .371)*(.88+.12*math.sin(math.pi*u))*(1-.17*math.exp(-((u-.72)/.2)**2))
            ring=[]
            for t in np.arange(40)*math.tau/40:
                x=w*math.cos(t); bed=back(x,z)
                if is_seat:
                    sternum=.073*math.exp(-((z-1.407)/.142)**2)+.070*math.exp(-((z-1.345)/.186)**2)
                    top=SEAT_Y+.095*max(0,(SEAT_Z-z)/.302)**2+sternum-.072*(x/w)**2
                    low=min(top-.016,bed+.041)
                else:
                    low,top=bed+.006,bed+.049
                ring.append((x,(low+top)/2+(top-low)/2*math.sin(t),z))
            rows.append(ring)
        m.loft(rows,SEAT if is_seat else PAD,not is_seat)
    # Both bands follow the actual body. The aft band travels behind the pectoral root.
    for rear in [False,True]:
        rows=[]
        for t in np.linspace(.37,math.tau-.37,68):
            s,c=math.sin(t),math.cos(t)
            z=.095+.65*max(0,c)**2 if rear else 1.430-.025*c
            outward=np.array([s,c,0.]);hit=cast((0,1.192,z),outward)
            rows.append([hit+outward*(.015+.010*math.cos(a))+[0,0,.035*math.sin(a)] for a in np.arange(10)*math.tau/10])
        m.loft(rows,WEB,True)
    for side in [-1,1]:
        for z,raise_by in [(.735,.030),(1.589,.032)]:
            pts=[(x,back(x,z)+.089+raise_by*(1-(x/.263)**2),z) for x in np.linspace(-.263,.263,19)]
            if side==1: m.tube(pts,[.032]*len(pts),GRIP)
        for z in [.750,1.081]:
            h=back(side*.242,z)+.065
            start=np.array([side*.235,h,z]);end=np.array([side*(SOLE_X+.023),SOLE_Y+.059,SOLE_Z+(-.075 if z<.90 else .073)])
            rows=[]
            for t in np.linspace(0,1,15):
                center=start*(1-t)+end*t
                y,zz=center[1:]
                edge=cast((side*2,y,zz),(-side,0,0))[0] if y<back(0,zz) else side*.24
                center[0]=side*max(abs(edge)+.017,abs(center[0]))
                rows.append([center+[side*.009*math.cos(a),0,.027*math.sin(a)] for a in np.arange(8)*math.tau/8])
            m.loft(rows,WEB)
        # Raised rubber tread over a bevelled stainless rim with an open outboard keeper.
        outline=[(-.082,-.105),(-.064,-.132),(.060,-.132),(.084,-.103),(.084,.103),(.060,.132),(-.064,.132),(-.082,.105)]
        for tile,base,size in [(METAL,-.023,1),(GRIP,-.009,.93)]:
            rows=[]
            for dy,r in [(0,.89),(.004,1),(.011,1),(.014,.92)]:
                rows.append([(side*(SOLE_X+x*r*size),SOLE_Y+base+dy,z*r*size+SOLE_Z) for x,z in outline])
            m.loft(rows,tile)
        for dz in [-.080,-.040,0,.040,.080]:
            x=side*SOLE_X
            m.tube([(x-side*.047,SOLE_Y,SOLE_Z+dz),(x+side*.047,SOLE_Y,SOLE_Z+dz)],[.005,.005],GRIP,8)
        pts=[(side*(SOLE_X+dx),SOLE_Y+dy,SOLE_Z+dz) for dx,dy,dz in [(.062,-.004,-.111),(.085,.025,-.111),(.092,.093,-.084),(.092,.093,.077),(.085,.025,.112),(.062,-.004,.112)]]
        m.tube(pts,[.011]*len(pts),METAL)
        gx=side*.265; gz=1.795; gy=1.825
        m.tube([(side*.224,back(side*.224,1.555)+.093,1.555),(side*.248,gy-.142,1.65),(gx,gy-.100,gz),(gx,gy+.094,gz)],[.032,.028,.019,.019],METAL)
        m.tube([(gx,gy-.095,gz),(gx,gy-.085,gz),(gx,gy+.082,gz),(gx,gy+.091,gz)],[.018,.019,.019,.018],GRIP,12)
    mesh=bpy.data.meshes.new('Great white marine saddle')
    mesh.from_pydata([blender(p) for p in m.points],[],m.faces)
    mesh.update()
    obj=bpy.data.objects.new('saddle',mesh);bpy.context.collection.objects.link(obj)
    mesh.materials.append(bpy.data.materials.new('shark_tack'))
    uv=mesh.uv_layers.new(name='Tack materials')
    for face,coords in zip(mesh.polygons,m.tex):
        face.use_smooth=True
        for i,p in zip(face.loop_indices,coords): uv.data[i].uv=p
    import bmesh
    bm=bmesh.new();bm.from_mesh(mesh);bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces));bm.to_mesh(mesh);bm.free()
    obj.parent=bpy.data.objects['great_white_shark']
    groups={n:obj.vertex_groups.new(name=n) for n in ['body','chest']}
    for i,(_,y,z) in enumerate(m.points):
        chest=.37+.58*np.clip((z-.30)/1.15,0,1) if m.flex[i] else 1.
        groups['chest'].add([i],chest,'REPLACE')
        if chest<1:groups['body'].add([i],1-chest,'REPLACE')
    obj.modifiers.new('Triangulate closed hardware','TRIANGULATE')
    obj.modifiers.new('Shark saddle skin','ARMATURE').object=obj.parent
    return obj


if __name__=='__main__':
    build()
