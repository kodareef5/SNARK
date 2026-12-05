"""Fitted plates, milled housings and sockets for the Rex's riding armor."""
import math
from functools import lru_cache

import bmesh
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import barycentric_transform

from parts import to_blender

SILVER, STEEL, BLUE, GRAPHITE, PAD, GRIP, EDGE, TAG = range(8)
BROW, HIP, SHOULDER, HOUSING, GLOW, GLASS = range(8, 14)
BASIS = [Vector((1,0,0)), Vector((0,1,0)), Vector((0,0,1))]


def game(v):
    return Vector((v.x, v.z, -v.y))


class Shell:
    def __init__(self, level):
        self.level = level
        self.points, self.weights, self.faces, self.surfaces = [], [], [], []
        body = bpy.data.objects["rex_body"]
        mesh = body.data
        mesh.calc_loop_triangles()
        self.skin = [game(body.matrix_world @ v.co) for v in mesh.vertices]
        self.influences = [
            {body.vertex_groups[g.group].name: g.weight for g in v.groups if g.weight > .0001}
            for v in mesh.vertices
        ]
        self.tris = [tri.vertices[:] for tri in mesh.loop_triangles]
        self.trees = {}
        for region,bones in {
                "body": {"pelvis","spine","chest","neck_1","neck_2","tail_1","tail_2","tail_3","thigh_l","thigh_r"},
                "trunk": {"pelvis","spine","chest","neck_1","neck_2"},
                "skull": {"skull","neck_2"}, "jaw": {"jaw"},
        }.items():
            selected = [tri for tri in self.tris if
                        sum(sum(w for b,w in self.influences[i].items() if b in bones) for i in tri) > 1.44]
            self.trees[region] = BVHTree.FromPolygons(self.skin,selected,all_triangles=True), selected, bones

    def point(self, xyz, bone):
        self.points.append(xyz)
        self.weights.append({bone: 1} if isinstance(bone, str) else bone)
        return len(self.points)-1

    def face(self, ids, finish, uv, smooth=False):
        self.faces.append(ids)
        if finish in (GLOW, GLASS):
            self.surfaces.append((1 if finish == GLOW else 2, smooth, uv))
            return
        cols = 4 if finish < BROW else 2
        col, row = (finish % 4, 2 + finish // 4) if finish < BROW else ((finish-BROW) % 2, (finish-BROW) // 2)
        self.surfaces.append((0, smooth, [((col+.055+.89*u)/cols, (row+.055+.89*v)/4) for u,v in uv]))

    @lru_cache(maxsize=None)
    def surface(self, side, angle, z, region):
        a = math.radians(angle)
        d = Vector((side*math.sin(a), math.cos(a), 0))
        # The ray starts outside both the brow ridges and the folded thighs.
        axis = 3.68+.18*z if z < 2.7 else min(4.97, 4.14+.64*(z-2.7))
        if region == "jaw":
            axis = 4.16-.25*(z-4)
        ray = Vector((0,axis,z)) + 4*d
        tree,tris,bones = self.trees[region]
        p, _, face, _ = tree.ray_cast(ray, -d)
        if p is None:
            # A limb can share the facing side of the continuous hide at the edge of a skin patch.
            point,norm,face,_ = tree.find_nearest(Vector((0,axis,z)) + d*(.80 if region != "jaw" else .39))
            if point is not None and abs(point.z-z)<.22:
                p=point
        if p is None:
            raise ValueError(f"No Rex skin at side {side}, angle {angle:.2f}, station {z:.3f}")
        tri = tris[face]
        bary = barycentric_transform(p, *(self.skin[i] for i in tri), *BASIS)
        weights = {}
        for i, portion in zip(tri, bary):
            for bone,w in self.influences[i].items():
                if bone in bones:
                    weights[bone] = weights.get(bone,0) + w*max(0,portion)
        pairs = sorted(weights.items(), key=lambda k:-k[1])[:4]
        total = sum(w for _,w in pairs)
        return p,d,{bone:w/total for bone,w in pairs}

    def plate(self, side, stations, finish, stand=.061, rise=.063, bone=None, rim=EDGE, region="body"):
        # Lower and upper angles at each station trace the bevelled silhouette on the skin.
        if bone in ("skull","jaw"):
            region = bone
        if self.level and stations[-1][0]-stations[0][0] < (.23 if self.level == 1 else .54) and finish in (GRAPHITE, BLUE, GLOW):
            return
        if self.level and len(stations) > 3:
            stations = [stations[0],*stations[1:-1:self.level+1],stations[-1]]
        steps = [(0,.09,.34,.64,.91,1),(0,.25,.75,1),(0,.5,1)][self.level]
        rows, bottom = [], {}
        for j,(z,low,high) in enumerate(stations):
            row = []
            for i,u in enumerate(steps):
                p, normal, weights = self.surface(side, low + (high-low)*u, z, region)
                crown = 0 < i < len(steps)-1 and 0 < j < len(stations)-1
                relief = stand + (rise*(.82+.18*math.sin(u*math.pi)) if crown else 0)
                row.append(self.point(p+normal*relief, bone or weights))
                if i in (0,len(steps)-1) or j in (0,len(stations)-1):
                    bottom[j,i] = self.point(p+normal*max(.009,stand-.038), bone or weights)
            rows.append(row)
        end, outer = len(rows)-1, len(steps)-1
        for j in range(end):
            for i in range(outer):
                quad = [(j,i),(j,i+1),(j+1,i+1),(j+1,i)]
                self.face([rows[y][x] for y,x in quad], finish, [(steps[x],y/end) for y,x in quad])
        edge = [(0,i) for i in range(outer)]+[(j,outer) for j in range(end)]
        edge += [(end,i) for i in range(outer,0,-1)]+[(j,0) for j in range(end,0,-1)]
        for n,(j,i) in enumerate(edge):
            k,t = edge[(n+1)%len(edge)]
            self.face((rows[j][i],rows[k][t],bottom[k,t],bottom[j,i]), rim,
                      [(0,0),(1,0),(1,1),(0,1)])
        # Two longitudinal strips close the back of a convex plate without a fan through its skin.
        for j in range(end):
            self.face((bottom[j,0],bottom[j,outer],bottom[j+1,outer],bottom[j+1,0]), GRAPHITE,
                      [(0,0),(1,0),(1,1),(0,1)])
        for j in (0,end):
            for i in range(1,outer):
                self.face((bottom[j,0],bottom[j,i],bottom[j,i+1]), GRAPHITE, [(0,0),(.5,1),(1,0)])

    def tube(self, stations, finish, bone, sides=12, square=1):
        # Each section is perpendicular to the path. The X tangent stays aligned with the receiver.
        if self.level == 1:
            sides = max(6,sides//2)
        if self.level == 2:
            sides = max(4,sides//2)
            if len(stations)>3:
                stations = [stations[0],*stations[1:-1:2],stations[-1]]
        rings = []
        for i,(x,y,z,rx,ry) in enumerate(stations):
            p = Vector((x,y,z))
            forward = (Vector(stations[min(i+1,len(stations)-1)][:3])-Vector(stations[max(i-1,0)][:3])).normalized()
            across = Vector((1,0,0))
            if abs(across.dot(forward)) > .96:
                across = Vector((0,0,1))
            across = (across-forward*across.dot(forward)).normalized()
            up = forward.cross(across).normalized()
            row = []
            for k in range(sides):
                a = math.tau*k/sides
                c,s = math.cos(a),math.sin(a)
                offset = across*rx*math.copysign(abs(c)**square,c)+up*ry*math.copysign(abs(s)**square,s)
                row.append(self.point(p+offset,bone))
            rings.append(row)
        for j in range(len(rings)-1):
            for i in range(sides):
                k=(i+1)%sides
                self.face((rings[j][i],rings[j][k],rings[j+1][k],rings[j+1][i]), finish,
                          [(i/sides,j/(len(rings)-1)),((i+1)/sides,j/(len(rings)-1)),
                           ((i+1)/sides,(j+1)/(len(rings)-1)),(i/sides,(j+1)/(len(rings)-1))], sides>10)
        uv = [(.5+.46*math.cos(i*math.tau/sides),.5+.46*math.sin(i*math.tau/sides)) for i in range(sides)]
        self.face(rings[0][::-1],finish,uv[::-1])
        self.face(rings[-1],finish,uv)

    def axis(self, side, x, y, rows, finish, bone="chest", sides=12, square=.65):
        self.tube([(side*x, y+dy, z, w, h) for z,w,h,dy in rows],finish,bone,sides,square)

    def line(self, points, r, finish, bone, sides=10):
        if self.level == 2 and r < .04:
            return
        self.tube([(*p,r,r) for p in points],finish,bone,sides)

    def solid(self, face, normal, thickness, finish, bone, rim=STEEL, face_uv=None):
        # Flat-pattern UVs keep a straight press line straight across a triangulated plate.
        pts = [Vector(p) for p in face]
        center = sum(pts,Vector())/len(pts)
        n = Vector(normal).normalized()
        axis = Vector((0,0,1)) if abs(n.z)<.85 else Vector((1,0,0))
        u = (axis - n*axis.dot(n)).normalized()
        v = n.cross(u)
        projected = [(p.z,p.y) for p in pts] if BROW <= finish <= HOUSING else [(p.dot(u),p.dot(v)) for p in pts]
        lo = [min(q[i] for q in projected) for i in range(2)]
        span = [max(q[i] for q in projected)-lo[i] for i in range(2)]
        uv = [tuple((q[i]-lo[i])/max(span[i],.001) for i in range(2)) for q in projected]
        shoulder = .935 if self.level < 2 else .89
        layers = [pts, [p+n*thickness*.73 for p in pts],
                  [center+(p-center)*shoulder+n*thickness for p in pts]]
        if self.level == 2:
            layers.pop(1)
        rings = [[self.point(p,bone) for p in layer] for layer in layers]
        self.face(rings[0][::-1],rim,uv[::-1])
        self.face(rings[-1],finish,face_uv or uv)
        for j in range(len(rings)-1):
            for i in range(len(pts)):
                k=(i+1)%len(pts)
                self.face((rings[j][i],rings[j][k],rings[j+1][k],rings[j+1][i]),
                          finish if j and face_uv is None and finish < BROW else rim, [(0,0),(1,0),(1,1),(0,1)])

    def box_rail(self, side, sections, bone, finish, bevel=EDGE):
        # Rings are clipped rectangles with a broad planar roof and broad side cheeks.
        corners = [(-.70,1),(.70,1),(1,.56),(1,-.66),(.73,-1),(-.73,-1),(-1,-.66),(-1,.56)]
        rings = []
        for z,x,y,width,height in sections:
            rings.append([self.point((side*(x+u*width),y+v*height,z),bone) for u,v in corners])
        cap = [(.5+u*.5,.5+v*.5) for u,v in corners]
        self.face(rings[0][::-1],finish,cap[::-1])
        self.face(rings[-1],finish,cap)
        for j in range(len(rings)-1):
            for i in range(8):
                k=(i+1)%8
                mat = bevel if i in (1,7) else GRAPHITE if i==4 else finish
                self.face((rings[j][i],rings[j][k],rings[j+1][k],rings[j+1][i]),mat,
                          [(0,j/(len(rings)-1)),(1,j/(len(rings)-1)),
                           (1,(j+1)/(len(rings)-1)),(0,(j+1)/(len(rings)-1))])

    def object(self):
        mesh = bpy.data.meshes.new("saddle_tek")
        mesh.from_pydata([to_blender(v) for v in self.points], [], self.faces)
        mesh.update()
        for name in ("rex_tek_shell","rex_tek_lens","rex_tek_glass"):
            mesh.materials.append(bpy.data.materials.get(name) or bpy.data.materials.new(name))
        layer = mesh.uv_layers.new(name="UVMap")
        for poly,(slot,smooth,uv) in zip(mesh.polygons,self.surfaces):
            poly.material_index=slot
            poly.use_smooth=smooth
            for loop,coord in zip(poly.loop_indices,uv):
                layer.data[loop].uv=coord
        bm=bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
        bmesh.ops.triangulate(bm, faces=list(bm.faces), quad_method="BEAUTY")
        # Consistent winding within a thin bent lamina can still face into its closed volume.
        seen=set()
        for start in bm.faces:
            if start in seen: continue
            stack=[start]
            island=[]
            seen.add(start)
            while stack:
                face=stack.pop()
                island.append(face)
                for e in face.edges:
                    for neighbor in e.link_faces:
                        if neighbor not in seen:
                            seen.add(neighbor)
                            stack.append(neighbor)
            origin=start.verts[0].co
            def volume(face):
                a,b,c=(v.co-origin for v in face.verts)
                return a.dot(b.cross(c))
            if sum(volume(f) for f in island)<0:
                bmesh.ops.reverse_faces(bm, faces=island)
        bm.to_mesh(mesh)
        bm.free()
        name = "saddle_tek" + (f"_LOD{self.level}" if self.level else "")
        obj=bpy.data.objects.new(name,mesh)
        bpy.context.scene.collection.objects.link(obj)
        rig=bpy.data.objects["rex"]
        groups={b.name:obj.vertex_groups.new(name=b.name) for b in rig.data.bones}
        for i,weights in enumerate(self.weights):
            for name,w in weights.items():
                groups[name].add([i],w,"REPLACE")
        obj.parent=rig
        obj.modifiers.new("Rex rig","ARMATURE").object=rig
        return obj
