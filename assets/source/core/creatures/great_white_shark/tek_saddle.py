"""Shark-fit ceramic brow, floating gill louvers and paired field projectors."""
import math
from functools import lru_cache

import bmesh
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from plan import blender

CARBON, CUSHION, WEB, TITANIUM, RUBBER, COBALT, CERAMIC, COPPER = range(8)
OPTIC = 8
TAU = math.tau


def atlas(tile, u, v):
    return ((tile % 4 + .04 + .92 * u) / 4, (tile // 4 + .04 + .92 * v) / 2)


class Hardware:
    def __init__(self):
        self.points, self.weights, self.faces, self.surfaces = [], [], [], []
        self.tree = BVHTree.FromObject(bpy.data.objects['great_white_body'], bpy.context.evaluated_depsgraph_get())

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
        across = [0, .055, .27, .5, .73, .945, 1.]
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
        def housing(sections, tile, n=12, closed=False):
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
        housing([(1.837,.052,.052,0),(1.862,.050,.050,0),(1.870,.038,.038,0)], RUBBER, 16)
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
        self.plate(side, [(2.013,24,25.5),(2.092,27,29.5),(2.193,28,30.5),(2.259,26,28.5)],
                   OPTIC,.050,.003,'skull',CARBON)
        # Float the rear keeper beside the dorsal root, clear of the pilot's trailing boots.
        self.plate(side, [(.08,28,37),(.15,25,44),(.31,20,49),(.52,19,46),
                          (.63,28,48),(.70,36,44)], CARBON,.032,.025,'body')
        self.plate(side, [(.118,30,34),(.204,28,40),(.33,24,41),(.53,23,37),(.61,31,34)],
                   CERAMIC,.074,.008,'body')
        self.plate(side, [(.19,41,43),(.29,43,45.5),(.40,42,44.5),(.50,39,41)],
                   OPTIC,.062,.002,'body',CARBON)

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
    return armor.finish()


if __name__ == '__main__':
    build()
