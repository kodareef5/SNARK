"""Faceted armor panels and joint hardware for the SNARK Ankylosaurus."""
from math import cos, pi, sin
import bpy
from mathutils import Vector
from rig import B

PAINT, CAST, STEEL, SEAL, BRASS, GLASS, TREAD, EDGE, LIGHT = range(9)


class Console:
    def __init__(self):
        self.points, self.faces, self.owners, self.tiles, self.uvs = [], [], [], [], []

    def loft(self, bone, tile, rings):
        rings = [[Vector(p) for p in ring] for ring in rings]
        count = len(rings[0])
        start = len(self.points)
        points = [p for ring in rings for p in ring]
        self.points.extend(points)
        self.owners.extend([bone] * len(points))
        ring = rings[0]
        outward = sum((p.cross(ring[(i+1)%count]) for i,p in enumerate(ring)), Vector())
        advance = sum(rings[-1], Vector()) - sum(ring, Vector())
        reverse = outward.dot(advance) < 0

        def face(indices, uv):
            if reverse:
                indices, uv = indices[::-1], uv[::-1]
            self.faces.append([start+i for i in indices])
            self.tiles.append(tile)
            self.uvs.append(uv)

        for r in (0, len(rings)-1):
            ring = rings[r]
            normal = (ring[1]-ring[0]).cross(ring[2]-ring[1])
            axes = sorted(range(3), key=lambda d: abs(normal[d]))[:2]
            ranges = [(min(p[d] for p in ring), max(p[d] for p in ring)) for d in axes]
            uv = [tuple((p[d]-lo)/max(.00001, hi-lo) for d, (lo, hi) in zip(axes, ranges)) for p in ring]
            indices = [r*count+i for i in range(count)]
            face(indices if r else indices[::-1], uv if r else uv[::-1])
        for r in range(len(rings)-1):
            for i in range(count):
                j = (i+1) % count
                v, w = r/(len(rings)-1), (r+1)/(len(rings)-1)
                face([r*count+i, r*count+j, (r+1)*count+j, (r+1)*count+i],
                     [(i/count,v), ((i+1)/count,v), ((i+1)/count,w), (i/count,w)])

    def beam(self, bone, tile, start, end, profile, sides=8):
        start, end = Vector(start), Vector(end)
        axis = (end-start).normalized()
        across = Vector((1,0,0)) if abs(axis.x) < .85 else Vector((0,1,0))
        across = (across - across.dot(axis)*axis).normalized()
        up = axis.cross(across)
        rings = []
        for t, width, height in profile:
            rings.append([start.lerp(end,t) + across*(width*cos(2*pi*(i+.5)/sides))
                          + up*(height*sin(2*pi*(i+.5)/sides)) for i in range(sides)])
        self.loft(bone, tile, rings)

    def slab(self, bone, tile, rows):
        # The crown and the return flange have distinct normals along this folded section.
        contour = [(-.70,1),(.70,1),(1,.48),(1,-.55),(.69,-1),(-.69,-1),(-1,-.55),(-1,.48)]
        self.loft(bone, tile, [[(x+u*w, y+v*h, z) for u,v in contour] for x,y,z,w,h in rows])

    def export(self):
        name = 'controls'
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata([B(p) for p in self.points], [], self.faces)
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        for material in ('carapace','signals'):
            mesh.materials.append(bpy.data.materials.get(material) or bpy.data.materials.new(material))
        body = bpy.data.objects['tek_anky_body']
        uv = mesh.uv_layers.new(name=body.data.uv_layers.active.name)
        for poly,tile,coords in zip(mesh.polygons, self.tiles, self.uvs, strict=True):
            poly.material_index = int(tile == LIGHT)
            for i,(u,v) in zip(poly.loop_indices, coords):
                uv.data[i].uv = (((tile%8)+.05+.9*u)/8, (.08+.84*v)/16)
        rig = bpy.data.objects['tek_anky']
        for bone in rig.data.bones:
            vertices = [i for i,owner in enumerate(self.owners) if owner==bone.name]
            if vertices:
                obj.vertex_groups.new(name=bone.name).add(vertices, 1, 'REPLACE')
        obj.parent = rig
        bpy.ops.object.select_all(action='DESELECT')
        body.select_set(True)
        obj.select_set(True)
        bpy.context.view_layer.objects.active = body
        bpy.ops.object.join()


def fit():
    c = Console()
    h = 'chest'
    c.slab(h, CAST, [(0,2.683,-.20,.255,.06), (0,2.68,.176,.295,.071), (0,2.67,.245,.248,.045)])
    c.slab(h, TREAD, [(0,2.738,-.16,.236,.035), (0,2.739,.17,.258,.043), (0,2.71,.226,.235,.032)])
    c.slab(h, SEAL, [(0,2.889,-.239,.215,.205), (0,2.885,-.196,.236,.219), (0,2.853,-.156,.201,.178)])
    c.slab(h, BRASS, [(0,3.11,-.251,.212,.025), (0,3.109,-.185,.21,.021)])
    c.slab(h, SEAL, [(0,3.183,-.272,.137,.078), (0,3.173,-.198,.155,.093), (0,3.16,-.161,.127,.071)])
    c.slab(h, STEEL, [(0,2.286,.226,.31,.033), (0,2.286,.61,.314,.036)])
    for side, sign in [('l',1), ('r',-1)]:
        deck = .186*sign
        c.slab(h, TREAD, [(deck,2.306,.31,.096,.016), (deck,2.306,.617,.096,.016)])
        c.slab(h, BRASS, [(deck,2.331,.602,.093,.023), (deck,2.331,.626,.094,.024)])
        c.slab(h, STEEL, [(.259*sign,2.77,-.189,.038,.172), (.28*sign,2.765,.123,.038,.107),
                          (.28*sign,2.757,.167,.033,.061)])
        c.slab(h, BRASS, [(.292*sign,2.855,-.183,.012,.034), (.311*sign,2.818,.123,.012,.028)])
        c.slab(h, STEEL, [(.375*sign,2.713,.477,.048,.14), (.38*sign,2.714,.581,.059,.167)])
        c.slab(h, LIGHT, [(.346*sign,2.895,.552,.019,.019), (.346*sign,2.904,.568,.013,.012)])
        x = .309*sign
        c.slab(h, CAST, [(.346*sign,2.823,.559,.066,.118), (x,2.924,.399,.044,.051),
                         (x,2.941,.301,.033,.037)])
        c.beam(h, STEEL, (x,2.933,.345), (x,3.032,.345), [(0,.044,.044),(1,.029,.029)])
        c.beam(h, SEAL, (x,3.014,.345), (x,3.202,.345), [(0,.026,.026),(.08,.022,.022),(.96,.022,.022),(1,.025,.025)], 10)
        c.beam(h, BRASS, (x,3.195,.345), (x,3.212,.345), [(0,.029,.029),(1,.024,.024)])
        c.beam(h, LIGHT, (x,3.212,.345), (x,3.216,.345), [(0,.018,.018),(1,.016,.016)])
        # Keep the ion core and its shroud on the same rigid slide as the barrel.
        gun = 'gun_'+side
        x, y = sign*1.105, 2.446
        def tube(tile, z, end, profile):
            c.beam(gun, tile, (x,y,z), (x,y,end), [(t,r,r) for t,r in profile], 12)
        tube(STEEL,3.592,3.764,[(0,.179),(.72,.193),(1,.16)])
        tube(SEAL,3.76,3.772,[(0,.137),(1,.13)])
        tube(LIGHT,3.771,3.776,[(0,.108),(1,.105)])
        tube(GLASS,3.774,3.778,[(0,.079),(1,.076)])
        tube(LIGHT,2.95,2.981,[(0,.128),(1,.128)])
        tube(CAST,1.601,2.098,[(0,.169),(.83,.168),(1,.139)])
        tube(LIGHT,2.054,2.076,[(0,.163),(1,.154)])
        c.slab(h, CAST, [(x, y, .78, .23, .235), (x, y, 1.39, .231, .229),
                         (x, y, 1.59, .196, .208), (x, y, 1.716, .176, .18)])
        c.slab(h, STEEL, [(x, y, 1.52, .216, .223), (x, y, 1.59, .204, .219)])
        c.slab(h, LIGHT, [(x, y, 1.609, .198, .211), (x, y, 1.632, .194, .206)])
        for height in (.057,-.057):
            c.slab(gun, LIGHT, [(x+sign*.105,y+height,2.095,.011,.009), (x+sign*.105,y+height,3.21,.011,.009)])
    c.export()


if __name__ == '__main__':
    fit()
