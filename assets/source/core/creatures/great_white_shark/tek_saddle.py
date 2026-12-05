"""A fitted metal cuirass with floating gill louvers and articulated ventral and tail plates."""
import math
from functools import lru_cache

import bmesh
import bpy
from mathutils import Vector
from mathutils.geometry import barycentric_transform
from mathutils.bvhtree import BVHTree

from plan import blender

CARBON, CUSHION, WEB, TITANIUM, RUBBER, COBALT, CERAMIC, GLASS = range(8)
OPTIC = 8
TAU = math.tau


def atlas(tile, u, v):
    return ((tile % 4 + .04 + .92 * u) / 4, (tile // 4 + .04 + .92 * v) / 2)


class Hardware:
    def __init__(self):
        self.points, self.weights, self.faces, self.surfaces = [], [], [], []
        graph = bpy.context.evaluated_depsgraph_get()
        body = bpy.data.objects['great_white_body'].evaluated_get(graph)
        mesh = body.to_mesh(preserve_all_data_layers=True, depsgraph=graph)
        mesh.calc_loop_triangles()
        self.skin_points = [v.co.copy() for v in mesh.vertices]
        self.skin_weights = [{body.vertex_groups[g.group].name:g.weight for g in v.groups} for v in mesh.vertices]
        self.skin_faces = [tri.vertices[:] for tri in mesh.loop_triangles]
        self.tree = BVHTree.FromPolygons(self.skin_points, self.skin_faces, all_triangles=True)
        body.to_mesh_clear()

    def vert(self, point, bone):
        self.points.append(point)
        self.weights.append({bone: 1.} if isinstance(bone, str) else bone)
        return len(self.points) - 1

    def face(self, vertices, tile, uv, smooth=True):
        self.faces.append(vertices)
        self.surfaces.append((int(tile == OPTIC), [atlas(min(tile, 7), u, v) for u, v in uv], smooth))

    def cockpit(self, saddle):
        # Both saddles use the actual same bars, footboards, straps and pilot cushion.
        data = saddle.data
        for v in data.vertices:
            self.vert((v.co.x, v.co.z, -v.co.y), {saddle.vertex_groups[g.group].name: g.weight for g in v.groups})
        uv = data.uv_layers.active.data
        for f in data.polygons:
            loops = [uv[i].uv for i in f.loop_indices]
            x = int(sum(t.x for t in loops) / len(loops) * 3)
            y = int(sum(t.y for t in loops) / len(loops) * 2)
            tile = 3 * y + x
            self.face(list(f.vertices), tile, [((3*t.x-x-.035)/.93, (2*t.y-y-.035)/.93) for t in loops], f.use_smooth)

    @lru_cache(None)
    def shell(self, side, degrees, z, clearance):
        angle = math.radians(degrees)
        sx, cy = side * math.sin(angle), math.cos(angle)
        hit = self.tree.ray_cast(Vector(blender((0, 1.185, z))), Vector(blender((sx, cy, 0))))[0]
        if hit is None:
            raise ValueError(f'Panel at {degrees} degrees, {z:g} m has no skin beneath it')
        return (hit.x + clearance*sx, hit.z + clearance*cy, z)

    def plate(self, side, stations, tile, lift, thickness, bone, rim=TITANIUM):
        # Each cross section fits the surface. A narrow raised perimeter catches the light.
        arc = max(high-low for _,low,high in stations)
        across = [0,.5,1] if arc<11 else [0,.12,.52,.88,1]
        rows = []
        for j, (z, low, high) in enumerate(stations):
            row = []
            for i, u in enumerate(across):
                corner = min(1, j, len(stations)-j-1, i, len(across)-i-1)
                radius = lift + .006*math.sin(u*math.pi) + corner*thickness
                row.append(self.vert(self.shell(side, low+(high-low)*u, z, radius), bone))
            rows.append(row)
        last_row, last_col = len(rows)-1, len(across)-1
        for j in range(last_row):
            v0, v1 = j/last_row, (j+1)/last_row
            for i in range(last_col):
                u0, u1 = across[i:i+2]
                self.face([rows[j][i], rows[j][i+1], rows[j+1][i+1], rows[j+1][i]],
                          tile, [(u0,v0),(u1,v0),(u1,v1),(u0,v1)])
        border = [(0,i) for i in range(last_col)] + [(j,last_col) for j in range(last_row)]
        border += [(last_row,i) for i in range(last_col,0,-1)] + [(j,0) for j in range(last_row,0,-1)]
        top, base = [], []
        for j, i in border:
            z, low, high = stations[j]
            top.append(rows[j][i])
            base.append(self.vert(self.shell(side, low+(high-low)*across[i], z, lift-.012), bone))
        for i in range(len(top)):
            k = (i+1) % len(top)
            self.face([top[i],top[k],base[k],base[i]], rim, [(i/len(top),0),((i+1)/len(top),0),((i+1)/len(top),1),(i/len(top),1)])
        # The underside is curved too, so a concave fan cannot cut through the outside.
        mid = []
        for z, low, high in stations:
            mid.append(self.vert(self.shell(side, (low+high)/2, z, lift-.023), bone))
        boundary = dict(zip(border,base))
        for j in range(last_row):
            for i in [0,last_col]:
                self.face([mid[j],boundary[j,i],boundary[j+1,i],mid[j+1]], CARBON, [(.5,j/last_row),(i/last_col,j/last_row),(i/last_col,(j+1)/last_row),(.5,(j+1)/last_row)])
        for j in [0,last_row]:
            for i in range(last_col):
                self.face([mid[j],boundary[j,i],boundary[j,i+1]], CARBON, [(0,.5),(.9,0),(.9,1)])

    def form(self, circles, tile, bone, closed=False, smooth=True):
        count = len(circles[0])
        rings = [[self.vert(p, bone) for p in ring] for ring in circles]
        segments = len(rings) if closed else len(rings)-1
        for j in range(segments):
            k = (j+1) % len(rings)
            for i in range(count):
                n = (i+1) % count
                self.face([rings[j][i],rings[j][n],rings[k][n],rings[k][i]], tile,
                          [(i/count,j/segments),((i+1)/count,j/segments),((i+1)/count,(j+1)/segments),(i/count,(j+1)/segments)], smooth)
        if not closed:
            for j in [0,-1]:
                self.face(rings[j],tile,[(.5+.46*math.cos(i*TAU/count),.5+.46*math.sin(i*TAU/count)) for i in range(count)])

    def pod(self, side):
        x, y = side*.514, 1.245
        def housing(sections, tile, n=8, closed=False):
            self.form([[(x+side*rx*math.cos((i+.5)*TAU/n), y+dy+ry*math.sin((i+.5)*TAU/n), z)
                        for i in range(n)] for z,rx,ry,dy in sections], tile, 'chest', closed)
        # The broad aft shoulder narrows into a recessed, ring-lit face.
        housing([(1.034,.028,.035,.018),(1.092,.087,.068,.025),(1.235,.119,.096,.026),
                 (1.485,.114,.106,.015),(1.642,.085,.081,0),(1.825,.066,.066,0)], CARBON)
        housing([(1.073,.059,.052,.025),(1.09,.084,.069,.025),(1.113,.092,.073,.025)], TITANIUM)
        housing([(1.123,.095,.078,.028),(1.186,.122,.099,.029),(1.376,.124,.103,.030),
                 (1.436,.116,.106,.026)], COBALT)
        housing([(1.442,.113,.102,.023),(1.464,.119,.110,.020),(1.497,.120,.109,.019),
                 (1.518,.110,.100,.015)], TITANIUM)
        housing([(1.527,.115,.105,.016),(1.595,.108,.092,.010),(1.668,.086,.078,0)], CERAMIC)
        for z, r in [(1.676,.082),(1.735,.077)]:
            housing([(z,r,r,0),(z+.010,r+.002,r+.002,0),(z+.018,r,r,0)], OPTIC)
        housing([(1.754,.075,.075,0),(1.778,.086,.086,0),(1.835,.092,.092,0),
                 (1.880,.085,.085,0),(1.880,.066,.066,0),(1.849,.059,.059,0),(1.765,.054,.054,0)], TITANIUM, 16, True)
        housing([(1.861,.062,.062,0),(1.876,.070,.070,0),(1.876,.055,.055,0),(1.860,.051,.051,0)], OPTIC, 20, True)
        housing([(1.837,.052,.052,0),(1.862,.050,.050,0),(1.870,.038,.038,0)], GLASS, 16)
        housing([(1.867,.021,.021,0),(1.873,.016,.016,0)], OPTIC, 12)

    def fairing(self, side):
        # Separate cheeks make space for the gill openings and leave the jaw hinges free.
        self.plate(side, [(.69,45,53),(.72,44,58),(.89,43,70),(1.11,45,73),
                          (1.29,51,68),(1.35,54,58)], COBALT,.030,.018,'chest')
        self.plate(side, [(.82,76,82),(.87,72,85),(1.03,68,97),(1.22,70,99),
                          (1.38,78,93),(1.45,83,86)], CARBON,.024,.022,'chest')
        for i in range(3):
            z = .90 + .105*i
            self.plate(side, [(z,72,75),(z+.010,71,78),(z+.065,72,88),
                              (z+.088,77,92),(z+.097,87,92)], TITANIUM,.056,.006,'chest',CARBON)
        self.plate(side, [(.75,47,51),(.80,46,55),(.98,50,62),(1.075,54,58)], GLASS,.051,.003,'chest',RUBBER)
        self.plate(side, [(.755,50,51.6),(.80,51.5,53.7),(1.01,57,58.7),(1.075,56.3,58)], OPTIC,.058,.002,'chest',CARBON)
        self.plate(side, [(1.27,57,61),(1.32,51,70),(1.51,52,79),(1.64,59,79),
                          (1.78,67,75),(1.82,71,73)], CERAMIC,.047,.023,'chest')
        # Brackets join the emitter to the hull beneath the overhanging cheeks.
        self.plate(side, [(1.13,75,84),(1.17,71,97),(1.30,73,99),(1.33,82,93)],
                   TITANIUM,.087,.020,'chest',RUBBER)
        self.plate(side, [(1.53,67,75),(1.55,66,91),(1.63,69,94),(1.66,74,88)],
                   CARBON,.113,.023,'chest',TITANIUM)
        self.pod(side)
        # The brow follows the skull on a bite while the shoulder fork and projectors stay on the chest.
        self.plate(side, [(1.545,22,37),(1.59,12,53),(1.72,6,58),(1.85,4,51),
                          (1.92,5,45),(1.98,11,36),(2.02,19,28)], CARBON,.018,.023,'chest')
        self.plate(side, [(1.67,11,25),(1.72,8,35),(1.84,7,35),(1.91,8,28),(1.96,13,20)],
                   COBALT,.061,.009,'chest')
        self.plate(side, [(1.69,38,39.5),(1.76,40,42),(1.85,37,39),(1.94,29,31)],
                   OPTIC,.049,.002,'chest',CARBON)
        self.plate(side, [(1.942,5,14),(1.976,4,30),(2.042,4,43),(2.145,4,47),
                          (2.234,6,41),(2.325,12,32),(2.393,15,20)], CERAMIC,.026,.018,'skull',CARBON)
        self.plate(side, [(1.997,8,14),(2.034,7,17),(2.179,8,20),(2.261,12,19),(2.297,15,17)],
                   COBALT,.063,.008,'skull')
        self.plate(side, [(2.004,19,24),(2.045,16,31),(2.175,19,34),(2.260,23,29)], GLASS,.047,.005,'skull',CARBON)
        self.plate(side, [(2.013,24,25.5),(2.092,27,29.5),(2.193,28,30.5),(2.259,26,28.5)],
                   OPTIC,.050,.003,'skull',CARBON)
        # Float the rear keeper beside the dorsal root, clear of the pilot's trailing boots.
        self.plate(side, [(.08,28,37),(.15,25,44),(.31,20,49),(.52,19,46),
                          (.63,28,48),(.70,36,44)], CARBON,.032,.025,'body')
        self.plate(side, [(.118,30,34),(.204,28,40),(.33,24,41),(.53,23,37),(.61,31,34)],
                   CERAMIC,.074,.008,'body')
        self.plate(side, [(.19,41,43),(.29,43,45.5),(.40,42,44.5),(.50,39,41)],
                   OPTIC,.062,.002,'body',CARBON)

    @lru_cache(None)
    def skin(self, side, degrees, z):
        # The outside ray finds the lower lip even when the mouth is open.
        a = math.radians(degrees)
        ray = Vector(blender((side*math.sin(a), math.cos(a), 0)))
        center = Vector(blender((0,1.185,z)))
        point, _, face, _ = self.tree.ray_cast(center+2*ray, -ray)
        if point is None:
            raise ValueError(f'No skin under plate at {degrees:g} degrees and {z:g} metres')
        ids = self.skin_faces[face]
        coords = [self.skin_points[i] for i in ids]
        basis = [Vector((1,0,0)), Vector((0,1,0)), Vector((0,0,1))]
        amounts = barycentric_transform(point, *coords, *basis)
        weights = {}
        for i, portion in zip(ids, amounts):
            for bone, weight in self.skin_weights[i].items():
                weights[bone] = weights.get(bone,0) + max(0,portion)*weight
        best = sorted(weights.items(), key=lambda b: -b[1])[:4]
        total = sum(w for _,w in best)
        return (point.x,point.z,z), {n:w/total for n,w in best if w>0}, (ray.x,ray.z,0)

    def fitted(self, side, angle, z, thickness):
        point, weights, radial = self.skin(side,angle,z)
        return self.vert(tuple(a+b*thickness for a,b in zip(point,radial)),weights)

    def panel(self, side, aft, fore, angles, tile, sweep, rise, lip, keel=False):
        # A chamfered perimeter catches grazing light. Each outer vertex follows its underlying skin triangle.
        if keel and (fore-aft<.16 or tile in (OPTIC,GLASS)):
            us, vs = [0,.5,1], [0,.27,.72,1]
        elif keel:
            us, vs = [0,.30,.75,1], [0,.17,.80,1]
        else:
            us, vs = [0,.07,.28,.70,.93,1], [0,.09,.58,.91,1]
        top, grid = [], []
        for j,v in enumerate(vs):
            line, coords = [], []
            for i,u in enumerate(us):
                end = max(0,1-4*min(u,1-u))
                z = aft+(fore-aft)*v + sweep*(1-abs(2*u-1)) + .024*end*(1-2*v)*min(1,(fore-aft)*3)
                low,high = angles(z)
                theta = low + (high-low)*u
                bevel = min(1,i,len(us)-i-1,j,len(vs)-j-1)
                # A narrow chine gives the long side panels a break in slope between two broad planes.
                ridge = max(0,1-abs(u-.28)/(.28 if u<=.28 else .72))
                crown = rise*(.32+.68*ridge)*bevel
                line.append(self.fitted(side,theta,z,lip+crown))
                coords.append((theta,z))
            top.append(line)
            grid.append(coords)
        w,h = len(us)-1,len(vs)-1
        for j in range(h):
            for i in range(w):
                self.face([top[j][i],top[j][i+1],top[j+1][i+1],top[j+1][i]],tile,
                          [(us[i],vs[j]),(us[i+1],vs[j]),(us[i+1],vs[j+1]),(us[i],vs[j+1])])
        border = [(0,i) for i in range(w)]+[(j,w) for j in range(h)]
        border += [(h,i) for i in range(w,0,-1)]+[(j,0) for j in range(h,0,-1)]
        edge = {(j,i):self.fitted(side,*grid[j][i],lip-.008) for j,i in border}
        for n,(j,i) in enumerate(border):
            k,t = border[(n+1)%len(border)]
            self.face([top[j][i],top[k][t],edge[k,t],edge[j,i]],TITANIUM,
                      [(n/len(border),0),((n+1)/len(border),0),((n+1)/len(border),1),(n/len(border),1)])
        centers = [self.fitted(side,*row[w//2],lip-.012) for row in grid]
        for j in range(h):
            for i in [0,w]:
                self.face([centers[j],edge[j,i],edge[j+1,i],centers[j+1]],CARBON,
                          [(.5,vs[j]),(us[i],vs[j]),(us[i],vs[j+1]),(.5,vs[j+1])])
        for j in [0,h]:
            for i in range(w):
                self.face([centers[j],edge[j,i],edge[j,i+1]],CARBON,[(.5,.5),(us[i],0),(us[i+1],0)])

    def cuirass(self, side):
        def window(z, start, end, feather):
            t = max(0,min(1,(z-start)/feather,(end-z)/feather))
            return t*t*(3-2*t)
        def spine(z):
            return 3 + 23*window(z,-.12,.80,.20) + 22*window(z,-2.20,-1.50,.21)
        def flank(z):
            return 55 + 6*math.cos(z*2.4) - 13*window(z,.36,1.18,.21)
        def joint(z):
            return window(z,.25,1.27,.22)
        def belly(z):
            return 148 + 20*window(z,-.88,-.34,.14)
        panels = [(-1.99,-1.69),(-1.65,-1.34),(-1.30,-.84),(-.80,-.23),
                  (-.19,.36),(.40,.84),(.87,1.09)]
        for i,(aft,fore) in enumerate(panels):
            size = min(1,max(.42,(fore+2.30)*.90))
            high = lambda z: (spine(z),flank(z)-2.2)
            self.panel(side,aft,fore,high,TITANIUM if i in (1,3,4) else CERAMIC,
                       -.083*size,.016*size,.021*size)
            lateral = lambda z: (flank(z)+2.0,110-30*joint(z))
            self.panel(side,aft-.034,fore-.028,lateral,CARBON if i in (0,5) else COBALT if i==2 else TITANIUM,
                       .107*size,.024*size,.017*size)
            lower = lambda z: (112+32*joint(z),belly(z)-2-28*window(z,-.89,-.35,.12))
            self.panel(side,aft+.023,fore+.015,lower,CARBON if i in (0,2,4,6) else CERAMIC,
                       -.059*size,.018*size,.018*size,keel=True)
        # Pairs of keel shells nearly meet at the ventral seam; successive joints are offset from the side plates.
        ribs = [(-1.91,-1.54),(-1.51,-1.12),(-1.10,-.72),(-.70,-.29),(-.27,.15),(.17,.67),
                (.69,1.12),(1.14,1.60)]
        for i,(aft,fore) in enumerate(ribs):
            keel = (lambda z: (belly(z)+.5,178.8))
            self.panel(side,aft,fore,keel,CERAMIC if i%3 else TITANIUM,
                       .024,.013,.018,keel=True)
        # The gill slots and eye stay exposed. This hooked guard continues below the emitter into the throat.
        self.panel(side,1.12,1.56,lambda z:(141-33*window(z,1.12,1.79,.18),148),
                   CERAMIC,-.057,.019,.021,keel=True)
        self.panel(side,1.60,1.96,lambda z:(128+max(0,z-1.68)*69,176.8),
                   TITANIUM,-.025,.018,.022,keel=True)
        self.panel(side,1.985,2.145,lambda z:(149+max(0,z-2.01)*96,178),
                   CERAMIC,-.012,.012,.018,keel=True)
        # Three pressure windows have a milled metal flange, a gasket and a smoked face.
        for aft,fore in [(-1.53,-1.37),(-.72,-.35),(-.11,.28)]:
            low = lambda z: flank(z)+9
            self.panel(side,aft,fore,lambda z:(low(z)-3,low(z)+12),CARBON,-.032,.005,.048,keel=True)
            self.panel(side,aft+.018,fore-.018,lambda z:(low(z),low(z)+9),GLASS,-.028,.003,.054,keel=True)
            self.panel(side,aft+.037,(aft+fore)*.5,lambda z:(low(z)+1.8,low(z)+3.3),
                       OPTIC,-.021,.001,.059,keel=True)
        # The leading and trailing lands sit on the same patch of moving hide as the plates they clamp.
        for z in [-1.64,-.82,-.21,.38]:
            self.panel(side,z-.041,z+.048,lambda t:(flank(t)+18,flank(t)+29),CARBON,
                       .032,.007,.027,keel=True)
            self.panel(side,z-.026,z+.019,lambda t:(flank(t)+19,flank(t)+27),CERAMIC,
                       .032,.003,.039,keel=True)

    def finish(self):
        mesh = bpy.data.meshes.new('Great white Tek dive saddle')
        mesh.from_pydata([blender(p) for p in self.points], [], self.faces)
        mesh.update()
        obj = bpy.data.objects.new('saddle_tek', mesh)
        bpy.context.collection.objects.link(obj)
        for name in ['tek_shark_shell', 'tek_shark_optic']:
            mesh.materials.append(bpy.data.materials.new(name))
        uv = mesh.uv_layers.new(name='Field armor atlas')
        for face, (slot,coords,smooth) in zip(mesh.polygons,self.surfaces):
            face.material_index, face.use_smooth = slot, smooth
            for i, coord in zip(face.loop_indices,coords):
                uv.data[i].uv = coord
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        bm.to_mesh(mesh)
        bm.free()
        obj.parent = bpy.data.objects['great_white_shark']
        groups = {name:obj.vertex_groups.new(name=name) for name in sorted(set().union(*self.weights))}
        for i, weights in enumerate(self.weights):
            for name, weight in weights.items():
                groups[name].add([i],weight,'REPLACE')
        obj.modifiers.new('Closed armor faces','TRIANGULATE')
        obj.modifiers.new('Armor on the swimming rig','ARMATURE').object = obj.parent
        return obj


def build():
    armor = Hardware()
    armor.cockpit(bpy.data.objects['saddle'])
    for side in [-1, 1]:
        armor.fairing(side)
        armor.cuirass(side)
    return armor.finish()


if __name__ == '__main__':
    build()
