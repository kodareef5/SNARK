"""Compact trail saddle, shaped to the Parasaur's ribs and short withers."""
import math
import bpy
import bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from pathlib import Path
import json
import os
from plan import PELVIS, blender

# The saddle tree starts behind the shoulders, clear of the cranial tube.
TREE_START = -.65

class Sculpt:
    def __init__(self):
        self.v=[];self.f=[]
    def rings(self,sections):
        start=len(self.v)
        k=len(sections[0])
        for j,row in enumerate(sections):
            self.v.extend([blender((x, h, z + TREE_START)) for x, h, z in row])
            if j:
                for i in range(k):
                    a=start+k*(j-1)+i; b=start+k*(j-1)+(i+1)%k
                    self.f.append((a,b,b+k,a+k))
        self.f.extend([tuple(start+i for i in reversed(range(k))),
                       tuple(start+k*(len(sections)-1)+i for i in range(k))])
    def obj(self,name):
        mesh=bpy.data.meshes.new(name)
        mesh.from_pydata(self.v,[],self.f)
        obj=bpy.data.objects.new(name,mesh)
        bpy.context.collection.objects.link(obj)
        bm=bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm,faces=bm.faces[:])
        bm.to_mesh(mesh); bm.free()
        return obj

def split_uv_signs(mesh):
    uv=mesh.uv_layers.active.data
    for p in uv:
        p.uv=[round(c*65535)/65535 for c in p.uv]
    for polygon in mesh.polygons:
        a,b,c=[uv[k].uv for k in polygon.loop_indices]
        if (b.x-a.x)*(c.y-a.y)<(b.y-a.y)*(c.x-a.x):
            for k in polygon.loop_indices: uv[k].uv.x+=2/65535

class Tack(Sculpt):
    def __init__(self):
        super().__init__()
        self.tags=[]
    def part(self,rows,tag):
        start=len(self.f);self.rings(rows);self.tags.extend([tag]*(len(self.f)-start))
    def tube(self,points,radii,tag,n=10):
        vectors=[Vector(p) for p in points]
        rows=[]
        previous=None
        for i,(p,r) in enumerate(zip(vectors,radii)):
            axis=(vectors[min(len(points)-1,i+1)]-vectors[max(i-1,0)]).normalized()
            ref=Vector((0,1,0)) if abs(axis.y)<.85 else Vector((0,0,1))
            u=axis.cross(ref).normalized() if previous is None else (previous-axis*previous.dot(axis)).normalized()
            v=axis.cross(u).normalized();previous=u
            rows.append([tuple(p+r*(u*math.cos(j*math.tau/n)+v*math.sin(j*math.tau/n))) for j in range(n)])
        self.part(rows,tag)
    def leather(self,zfront,zback,width,raise_by,depth,tag,back,seat=False):
        rows=[]
        for t in np.linspace(0,1,23):
            z=zback+(zfront-zback)*t
            w=width*(.91+.09*math.sin(math.pi*t))*(1-.21*math.exp(-((t-.72)/.2)**2))
            row=[]
            for a in np.arange(36)*math.tau/36:
                x=w*math.cos(a)
                top = back(z,x) + raise_by(t,x/w) + depth
                bottom = top - 2*depth
                if seat:
                    top = back(z,0) + raise_by(t,x/w) + depth - .10*(x/w)**2
                    bottom = min(top-.018, back(z,x)+.055)
                h = (top+bottom)/2 + (top-bottom)/2*math.sin(a)
                row.append((x,h,z))
            rows.append(row)
        self.part(rows,tag)
    def ribbon(self,pts,width,thick,tag):
        rows=[]
        for x,h,z in pts:
            rows.append([(x+math.copysign(thick,x)*math.cos(a),h+.009*math.cos(a),z+width*math.sin(a)) for a in np.arange(12)*math.tau/12])
        self.part(rows,tag)

def build():
    body = bpy.data.objects['parasaur_model']
    bpy.context.view_layer.update()
    tree = BVHTree.FromObject(body, bpy.context.evaluated_depsgraph_get())

    def cast(origin, direction):
        x,h,z = origin
        hit = tree.ray_cast(Vector(blender((x,h,z+TREE_START))), Vector(blender(direction)))[0]
        if hit is None:
            raise ValueError(f'The saddle missed the skin at {origin}')
        return np.array((hit.x, hit.z, -hit.y-TREE_START))

    def back(z, x):
        return cast((x, 5, z), (0, -1, 0))[1]

    def flank(y, z, sign):
        return abs(cast((sign*2, y, z), (-sign, 0, 0))[0])

    m = Tack()
    m.leather(1.06,.03,.38,lambda t,u:.038,.018,0,back)
    flexible = set(range(len(m.v)))
    m.leather(.99,.17,.31,lambda t,u:.095+.095*abs(2*t-1)**2-.023*u*u,.032,1,back,seat=True)
    for z,h in [(.20,.17),(.94,.15)]:
        pts = [(x,back(z,0)+h+.06-.17*(x/.32)**2,z) for x in np.linspace(-.319,.319,23)]
        m.tube(pts,[.031+.014*math.sin(math.pi*t) for t in np.linspace(0,1,len(pts))],2)
    for z in [.33,.86]:
        rows = []
        centre = np.array([0., 1.94, z])
        for t in np.linspace(.22, math.tau-.22, 80):
            direction = np.array([math.sin(t),math.cos(t),0])
            hit = cast(centre, direction)
            rows.append([hit + direction*(.016+.009*math.cos(a)) + [0,0,.039*math.sin(a)]
                         for a in np.arange(12)*math.tau/12])
        start = len(m.v)
        m.part(rows,2)
        flexible.update(range(start,len(m.v)))
    seat_z = .59
    seat_y = back(seat_z,0) + .13
    places = {'seat': (0, seat_y, seat_z)}
    for sign, side in [(1,'l'),(-1,'r')]:
        iron_y = seat_y - .70
        iron_z = .71
        width = max(flank(iron_y+d,iron_z,sign) for d in [0,.09,.19]) + .045
        pts = [(sign*.265, back(.72,.265)+.082,.72)]
        for t in np.linspace(.14,1,10):
            y = (1-t)*pts[0][1]+t*(iron_y+.19)
            x = max(flank(y,.72,sign)+.023 if y < back(.72,0) else .3, width*t)
            pts.append((sign*x,y,.72))
        m.ribbon(pts,.030,.009,2)
        loop = [(0,.196,-.01),(.012,.174,-.065),(.025,.028,-.091),(.023,0,-.075),
                (.023,0,.094),(.025,.027,.106),(.014,.155,.052),(0,.198,-.002)]
        m.tube([(sign*(width+x),iron_y+h,iron_z+z) for x,h,z in loop],[.016]*len(loop),3)
        for z in [.33,.86]:
            y = seat_y-.48
            corners = [(-.04,-.043),(-.037,.043),(.036,.043),(.039,-.043),(-.04,-.043)]
            m.tube([(sign*(flank(y+h,z+dz,sign)+.029),y+h,z+dz) for h,dz in corners],[.008]*5,3,8)
        grip_z = seat_z + .27
        grip_y = seat_y + .30
        grip = [(sign*x,h,z) for x,h,z in [
            (.161,back(.94,.161)+.14,.94),(.172,seat_y+.035,.94),
            (.185,grip_y-.105,grip_z),(.185,grip_y-.058,grip_z),
            (.185,grip_y+.080,grip_z),(.185,grip_y+.092,grip_z)]]
        m.tube(grip,[.034,.031,.025,.019,.019,.014],2,14)
        places.update({f'grip_{side}':(sign*.185,grip_y,grip_z), f'rest_{side}':(sign*(width+.02),iron_y+.09,iron_z-.12),
                       f'sole_{side}':(sign*(width+.02),iron_y+.025,iron_z),
                       f'knee_{side}':(sign*max(.37,flank(seat_y-.27,.74,sign)+.065),seat_y-.27,.74)})
    offsets = {name:[round(float(v),3) for v in np.array(p)+[0,0,TREE_START]-PELVIS] for name,p in places.items()}
    path = Path(__file__).parent/'ref'/'rider.json'
    if os.environ.get('PARASAUR_FIT') == '1':
        path.write_text(json.dumps(offsets,indent=2)+'\n')
    elif json.loads(path.read_text()) != offsets:
        raise ValueError('The rider sockets need fitting with PARASAUR_FIT=1')
    obj = m.obj('saddle')
    obj.data.materials.append(bpy.data.materials.new('parasaur_tack'))
    rig = bpy.data.objects['parasaur']
    obj.parent = rig
    obj.modifiers.new('Saddle skin','ARMATURE').object = rig
    groups = [obj.vertex_groups.new(name=name) for name in ('pelvis','chest')]
    for v in obj.data.vertices:
        t = float(np.clip(((-v.co.y+.36)/.47-.17)/1.5,0,1))
        # The rigid seat, irons and grips share the rider socket’s frame.
        chest = t*t*(3-2*t) if v.index in flexible else 0
        for g,w in zip(groups,[1-chest,chest]):
            if w > 0:
                g.add([v.index],w,'REPLACE')
    uv=obj.data.uv_layers.new(name='Tack')
    # Tile small original woven/stitched/leather/metal swatches along the cuts.
    for face,tag in zip(obj.data.polygons,m.tags):
        face.use_smooth=True
        normal=face.normal
        axis=max(range(3),key=lambda k:abs(normal[k]))
        for j in face.loop_indices:
            p=obj.data.vertices[obj.data.loops[j].vertex_index].co
            a,b=[p[k] for k in range(3) if k!=axis]
            uv.data[j].uv=((tag+.40+.13*a+.035*b)/4,.42+.108*b-.04*a)
    bm=bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.triangulate(bm,faces=bm.faces[:])
    bm.to_mesh(obj.data)
    bm.free()
    split_uv_signs(obj.data)
if __name__=='__main__':
    build()
