"""Faceted armor panels and joint hardware for the SNARK Ankylosaurus."""
from math import cos, pi, sin
import bpy
from mathutils import Vector
from rig import blender_point, legs, tail

PAINT, CAST, STEEL, SEAL, BRASS, GLASS, TREAD, EDGE, LIGHT = range(9)


class Chassis:
    def __init__(self, level):
        self.level = level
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
        if self.level:
            sides = max(4, sides - self.level*2)
            if len(profile)>2 and self.level==2:
                profile = [profile[0],max(profile,key=lambda ring:ring[1]),profile[-1]]
                profile = list(dict.fromkeys(profile))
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

    def plate(self, bone, tile, outline, thick):
        ring = [Vector(p) for p in outline]
        center = sum(ring, Vector()) / len(ring)
        lower = Vector((0,-thick,0))
        crown = [center+(p-center)*.90+Vector((0,thick*.32,0)) for p in ring]
        folds = [ring] if self.level < 2 else []
        self.loft(bone, tile, [[p+lower for p in ring], *folds, crown])

    def rivet(self, bone, start, end, r, tile=STEEL):
        self.beam(bone,tile,start,end,[(0,r*.87,r*.87),(.2,r,r),(.8,r,r),(1,r*.78,r*.78)],8)

    def export(self):
        name = 'tek_anky_body' + (f'_LOD{self.level}' if self.level else '')
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata([blender_point(p) for p in self.points], [], self.faces)
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        for material in ('carapace','signals'):
            mesh.materials.append(bpy.data.materials.get(material) or bpy.data.materials.new(material))
        uv = mesh.uv_layers.new(name='Armor finishes')
        for poly,tile,coords in zip(mesh.polygons, self.tiles, self.uvs, strict=True):
            poly.material_index = int(tile == LIGHT)
            for i,(u,v) in zip(poly.loop_indices, coords):
                uv.data[i].uv = ((tile%4+.04+.92*u)/4, (1-(tile//4)%2+.055+.89*v)/2)
        rig = bpy.data.objects['tek_anky']
        for bone in rig.data.bones:
            vertices = [i for i,owner in enumerate(self.owners) if owner==bone.name]
            if vertices:
                obj.vertex_groups.new(name=bone.name).add(vertices, 1, 'REPLACE')
        obj.parent = rig
        obj.modifiers.new('Panel caps','TRIANGULATE')
        obj.modifiers.new('Rigid chassis joints','ARMATURE').object = rig


def flank(a, sign):
    for i,(z,w,h) in enumerate([(-1.17,1.03,1.60),(-.73,1.26,1.78),(-.24,1.34,1.86),
                                  (.26,1.30,1.81),(.73,1.16,1.68),(1.10,1.00,1.56)]):
        inner = .66 if 2 <= i <= 4 else .07
        points = [(inner,h+.07,z+.26),(.77*w,h,z+.18),(w,h-.27,z+.10),
                  (w*1.03,h-.37,z-.24),(.68*w,h-.08,z-.38),(inner,h+.05,z-.25)]
        a.plate('hull', PAINT if i%3!=1 else CAST, [(sign*x,y,zz) for x,y,zz in points], .105)
        base,tip = (sign*w*.93,h-.29,z-.13),(sign*(w+.36),h-.19,z-.53)
        a.beam('hull',STEEL,base,tip,[(0,.10,.14),(.24,.117,.14),(1,.012,.015)],5)
        if a.level == 0:
            for offset in (-.16,.09):
                x=sign*w*.75
                a.rivet('hull',(x,h-.031,z+offset),(x,h+.014,z+offset),.050,SEAL)
                a.rivet('hull',(x,h+.013,z+offset),(x,h+.024,z+offset),.032,STEEL)
        if a.level < 2 and i in (1,3,4):
            for dz in (-.14,-.05,.04):
                a.plate('hull',SEAL,[(sign*w*.78,h-.009,z+dz),(sign*w*.924,h-.14,z+dz-.052),
                                     (sign*w*.924,h-.14,z+dz-.018),(sign*w*.78,h-.009,z+dz+.035)],.013)
    if a.level == 0:
        for i in range(6):
            z=-.70+i*.14
            a.slab('hull', STEEL, [(sign*1.01,1.02,z,.09,.085),(sign*1.10,.97,z+.05,.11,.075)])
    a.beam('hull',CAST,(sign*.59,1.78,.82),(sign*.59,1.83,1.30),
           [(0,.15,.13),(.12,.17,.16),(.82,.15,.12),(1,.11,.11)])
    a.rivet('hull',(sign*.59,1.83,1.296),(sign*.59,1.83,1.313),.074,GLASS)
    a.rivet('hull',(sign*.59,1.83,1.313),(sign*.59,1.83,1.319),.035,LIGHT)


def body(a):
    a.slab('hull',CAST,[(0,1.19,-1.52,.53,.30),(0,1.27,-1.19,.94,.44),
                         (0,1.27,-.72,1.11,.50),(0,1.25,-.32,.98,.37)])
    a.slab('hull',CAST,[(0,1.24,.94,.67,.28),(0,1.22,1.19,.86,.35),(0,1.19,1.42,.57,.25)])
    a.slab('hull',SEAL,[(0,1.03,-1.38,.48,.20),(0,.94,-.77,.91,.25),
                         (0,.94,.67,.91,.25),(0,1.04,1.26,.46,.22)])
    a.slab('hull',CAST,[(0,1.37,-.56,.32,.39),(0,1.40,-.25,.26,.39),
                         (0,1.41,.61,.24,.35),(0,1.36,1.02,.27,.37)])
    for s in (-1,1):
        a.slab('hull',CAST,[(s*.89,1.22,-.62,.24,.21),(s*.91,1.25,-.34,.23,.29),
                             (s*.91,1.26,.77,.23,.25),(s*.78,1.22,1.02,.14,.20)])
    for sign in (-1,1):
        flank(a,sign)
    a.slab('hull',TREAD,[(0,1.82,-.30,.27,.10),(0,1.81,.02,.28,.08),(0,1.83,.32,.22,.06)])
    a.slab('hull',CAST,[(0,1.88,-.37,.26,.15),(0,1.90,-.28,.30,.18),(0,1.86,-.18,.26,.11)])
    for sign in (-1,1):
        a.beam('hull',STEEL,(sign*.30,1.65,.62),(sign*.23,2.08,.47),[(0,.068,.055),(1,.046,.05)])
        a.beam('hull',SEAL,(sign*.23,2.08,.465),(sign*.23,2.08,.655),[(0,.032,.032),(1,.032,.032)])
        a.beam('hull',BRASS,(sign*.32,1.74,.70),(sign*.65,1.57,.82),[(0,.046,.046),(1,.042,.042)])
        a.slab('hull',TREAD,[(sign*.48,1.23,.46,.12,.025),(sign*.48,1.23,.77,.13,.038)])


def face(a):
    a.beam('neck',SEAL,(0,1.10,1.07),(0,1.04,1.84),[(0,.43,.32),(.55,.45,.29),(1,.35,.22)])
    a.slab('head',PAINT,[(0,1.13,1.54,.31,.21),(0,1.16,1.72,.51,.27),
                          (0,1.15,1.98,.44,.24),(0,1.05,2.28,.31,.14),(0,1.02,2.46,.20,.08)])
    a.slab('jaw',CAST,[(0,.95,1.75,.32,.13),(0,.89,2.12,.35,.115),(0,.92,2.45,.19,.055)])
    for s in (-1,1):
        a.plate('head',BRASS,[(s*.32,1.29,1.86),(s*.41,1.25,1.92),
                              (s*.28,1.15,2.27),(s*.20,1.16,2.23)],.025)
        a.slab('jaw',STEEL,[(s*.21,.90,2.17,.07,.047),(s*.20,.91,2.42,.041,.044)])
        a.beam('head',STEEL,(s*.37,1.23,1.85),(s*.67,1.37,1.48),[(0,.12,.16),(.34,.13,.15),(1,.017,.018)],5)
        a.slab('head',GLASS,[(s*.429,1.13,1.82,.091,.084),(s*.428,1.14,2.03,.070,.075),(s*.369,1.13,2.13,.060,.047)])
        a.beam('head',LIGHT,(s*.525,1.15,1.851),(s*.496,1.15,2.015),[(0,.014,.019),(1,.014,.019)],6)
        a.plate('head',CAST,[(s*.24,1.41,1.68),(s*.54,1.31,1.72),(s*.53,1.24,1.99),(s*.34,1.23,2.19)],.045)


def running_gear(a):
    for key,(hip,knee,ankle,toe) in legs.items():
        s=1 if key.endswith('_l') else -1
        upper,shin,foot = [key+'_'+p for p in ('upper','shin','foot')]
        a.beam(upper,CAST,hip,knee,[(0,.22,.23),(.18,.29,.30),(.66,.26,.22),(1,.17,.18)])
        a.beam(shin,STEEL,knee,ankle,[(0,.17,.17),(.16,.18,.19),(.65,.11,.13),(1,.145,.14)])
        a.beam(shin,PAINT,(knee[0]+s*.06,knee[1]-.06,knee[2]),(ankle[0]+s*.05,ankle[1]+.06,ankle[2]),
               [(0,.19,.19),(.16,.20,.20),(.66,.16,.15),(1,.12,.105)],6)
        for bone,point,r in [(upper,hip,.22),(shin,knee,.175)]:
            x,y,z=point
            a.rivet(bone,(x,y,z),(x+s*.24,y,z),r)
            if a.level < 2:
                a.rivet(bone,(x+s*.23,y,z),(x+s*.259,y,z),r*.60,BRASS)
        x,y,z=ankle
        kx,ky,kz=knee
        hx,hy,hz=hip
        a.beam(upper,PAINT,(hx+s*.15,hy+.04,hz-.05),(kx+s*.10,ky+.06,kz+.04),
               [(0,.18,.22),(.17,.20,.25),(.53,.22,.19),(1,.13,.13)],8)
        a.beam(shin,CAST,(kx-s*.075,ky-.03,kz-.105),(x-s*.065,y+.10,z-.12),
               [(0,.095,.10),(.18,.114,.11),(.63,.106,.105),(.67,.070,.074),(1,.067,.068)])
        a.rivet(foot,(x-s*.145,y+.01,z),(x+s*.16,y+.01,z),.13,SEAL)
        a.rivet(foot,(x+s*.14,y+.01,z),(x+s*.185,y+.01,z),.095,STEEL)
        a.slab(foot,CAST,[(x,.13,z-.19,.145,.08),(x,.12,z-.09,.205,.115),
                          (x,.106,z+.19,.26,.106),(x,.068,z+.33,.22,.068)])
        a.slab(foot,TREAD,[(x,.061,z-.14,.165,.056),(x,.059,z-.04,.22,.059),
                           (x,.053,z+.22,.25,.053),(x,.047,z+.31,.21,.047)])
        if a.level<2:
            for dx in [-.15,0,.15]:
                a.slab(foot,EDGE,[(x+dx,.105,z+.15,.060,.065),(x+dx,.077,z+.29,.065,.068),
                                  (x+dx,.044,z+.39-.10*abs(dx),.048,.044)])


def counterweight(a):
    for i,(p,q) in enumerate(zip(tail[:-2],tail[1:-1])):
        bone = f'tail_{i+1}'
        w = .43-.065*i
        a.beam(bone,SEAL,p,q,[(0,w,w*.76),(.89,w*.87,w*.63),(1,w*.87,w*.63)])
        a.beam(bone,CAST if i%2 else PAINT,p,q,[(.13,w,w*.77),(.21,w*1.12,w*.88),(.81,w,w*.77),(.91,w*.85,w*.68)])
        for s in (-1,1):
            a.beam(bone,STEEL,(s*w*.7,p[1],p[2]),(s*w*.77,q[1],q[2]),[(0,.12,.13),(1,.087,.08)],6)
    for s in (-1,1):
        a.slab('tail_5',CAST,[(s*.13,.89,-3.24,.16,.15),(s*.29,.89,-3.51,.32,.27),
                               (s*.36,.90,-3.83,.40,.29),(s*.24,.89,-4.13,.26,.20),(s*.16,.87,-4.26,.13,.11)])
        a.slab('tail_5',EDGE,[(s*.47,.88,-3.47,.09,.12),(s*.63,.90,-3.67,.17,.21),
                               (s*.61,.91,-3.89,.16,.20),(s*.36,.87,-4.17,.12,.13)])
    a.slab('tail_5',BRASS,[(0,.94,-3.32,.14,.14),(0,1.035,-3.60,.17,.18),(0,.99,-4.14,.14,.11)])


if __name__=='__main__':
    for level in range(3):
        chassis=Chassis(level)
        body(chassis)
        face(chassis)
        running_gear(chassis)
        counterweight(chassis)
        chassis.export()
