"""Rigid castings in engine metres. Each part carries its own UV chart and joint."""
from math import cos, pi, sin
from collections import defaultdict

import bpy
from mathutils import Vector

IRON, ENAMEL, SKID, INLAY, RIM, STEEL, COPPER, BELT, VENT, SERVICE, SHOE, BLACK, PLATE, GROOVE, HUB, GLASS, LIGHT = range(17)


def v(point):
    return Vector(point)


def between(a, b, t):
    return v(a).lerp(v(b), t)


def ellipse(n):
    return [(cos(2*pi*i/n), sin(2*pi*i/n)) for i in range(n)]


class Machine:
    def __init__(self, rig, level):
        self.rig, self.level = rig, level
        self.xyz, self.faces, self.tiles, self.uv, self.smooth = [], [], [], [], []
        self.groups = defaultdict(list)

    def joint(self, name, tip=False):
        bone = self.rig.data.bones[name]
        p = bone.tail_local if tip else bone.head_local
        return Vector((p.x, p.z, -p.y))

    def loft(self, joint, rings, tile, *, sides=None, smooth=False):
        rings = [[v(p) for p in ring] for ring in rings]
        if self.level:
            points=[p for section in rings for p in section]
            extents=sorted(max(p[k] for p in points)-min(p[k] for p in points) for k in range(3))
            tiny=(.13,.038) if self.level==1 else (.28,.080)
            if tile!=LIGHT and (extents[2]<tiny[0] or extents[1]<tiny[1]):
                return
            # Keep the corners that define the casting through its full length.
            cols=list(range(len(rings[0])))
            target=8 if self.level==1 else 6
            while len(cols)>target:
                def error(i):
                    a,b,c=cols[i-1],cols[i],cols[(i+1)%len(cols)]
                    return max((r[b]-r[a]).cross(r[c]-r[a]).length / max(.000001,(r[c]-r[a]).length) for r in rings)
                cols.pop(min(range(len(cols)),key=error))
            rows=list(range(len(rings)))
            target=3 if self.level==1 else 2
            while len(rows)>target:
                def error(i):
                    a,b,c=rows[i-1:i+2]
                    return max((rings[b][k]-rings[a][k].lerp(rings[c][k],.5)).length for k in cols)
                rows.pop(min(range(1,len(rows)-1),key=error))
            if sides:
                original=sides
                sides=lambda j,i: original(rows[j],cols[i])
            rings=[[rings[j][i] for i in cols] for j in rows]
        n = len(rings[0])
        first = rings[0]
        normal = sum((a.cross(b) for a,b in zip(first,first[1:]+first[:1])),Vector())
        outward = normal.dot(sum(rings[-1],Vector())-sum(first,Vector())) >= 0
        points = [p for row in rings for p in row]
        off = len(self.xyz)
        self.xyz.extend([(p.x, -p.z, p.y) for p in points])
        self.groups[joint].extend(range(off, off+len(points)))

        def face(indices, finish, tex, rounded=False):
            if not outward:
                indices = indices[::-1]
                tex = tex[::-1]
            self.faces.append([i + off for i in indices])
            self.tiles.append(finish)
            self.uv.append(tex)
            self.smooth.append(rounded)

        for row in (0, len(rings)-1):
            ring = rings[row]
            face_normal = sum((a.cross(b) for a,b in zip(ring,ring[1:]+ring[:1])),Vector())
            axes = [i for i in range(3) if i != max(range(3), key=lambda k: abs(face_normal[k]))]
            ranges = [(min(p[k] for p in ring), max(p[k] for p in ring)) for k in axes]
            uv = [tuple((p[k]-lo)/max(hi-lo, 1e-8) for k,(lo,hi) in zip(axes,ranges)) for p in ring]
            ids = [row*n+i for i in range(n)]
            curved = max(abs((p-ring[0]).dot(face_normal.normalized())) for p in ring) > .035
            face(ids if row else ids[::-1],tile,uv if row else uv[::-1],curved)
        for j in range(len(rings)-1):
            for i in range(n):
                k = (i+1) % n
                u0,u1 = i/n, (i+1)/n
                v0,v1 = j/(len(rings)-1), (j+1)/(len(rings)-1)
                face([j*n+i, j*n+k, (j+1)*n+k, (j+1)*n+i], sides(j,i) if sides else tile,
                     [(u0,v0),(u1,v0),(u1,v1),(u0,v1)], smooth)

    def casting(self, joint, outline, extrusion, tile, bevel=.08, edge=RIM):
        points = [v(p) for p in outline]
        centre = sum(points, Vector()) / len(points)
        delta = v(extrusion)
        profile = [(0,.95), (.17,1), (.74,1), (1,1-bevel)] if self.level == 0 else [(0,.96), (.76,1), (1,1-bevel)]
        self.loft(joint, [[centre+(p-centre)*size+delta*t for p in points] for t,size in profile], tile,
                  sides=lambda j,i: edge if j == len(profile)-2 else tile)

    def cheek(self, joint, side, x, profile, thickness, tile, edge=RIM):
        self.casting(joint, [(side*(x(z,y) if callable(x) else x),y,z) for z,y in profile],
                     (side*thickness,0,0), tile, edge=edge)

    def shaft(self, joint, a, b, profile, tile, *, n=12, sides=None, smooth=False):
        a,b = v(a),v(b)
        axis = (b-a).normalized()
        cross = v((1,0,0)) if abs(axis.x)<.85 else v((0,1,0))
        cross = (cross-axis*axis.dot(cross)).normalized()
        up = axis.cross(cross)
        n = max(5, n - self.level*2)
        ring = ellipse(n)
        self.loft(joint, [[a.lerp(b,t)+cross*(c*w)+up*(s*h) for c,s in ring] for t,w,h in profile],
                  tile, sides=sides, smooth=smooth)

    def rod(self, joint, a, b, width, tile, n=10):
        self.shaft(joint, a,b, [(0,width,width),(1,width,width)], tile,n=n,smooth=True)

    def pivot(self, joint, side, at, radius, deep):
        p = v(at)
        x = v((side,0,0))
        self.shaft(joint,p-x*deep*.36,p+x*deep,[(0,radius*.90,radius*.90),(.2,radius,radius),
                   (.78,radius,radius),(1,radius*.83,radius*.83)],IRON,n=14,sides=lambda j,i: RIM if j==2 else IRON)
        if self.level < 2:
            self.rod(joint,p+x*deep,p+x*(deep+.02),radius*.57,HUB,n=12)
            if self.level==0:
                self.rod(joint,p+x*(deep+.02),p+x*(deep+.032),radius*.25,BLACK,n=6)

    def piston(self, joint, a, b, radius):
        a,b = v(a),v(b)
        self.rod(joint,a,b,radius*.60,STEEL)
        self.shaft(joint, a, a.lerp(b,.62), [(0,radius*.85,radius*.85),(.1,radius,radius),
                   (.82,radius,radius),(1,radius*.86,radius*.86)], BELT,n=12,smooth=True)
        self.rod(joint, a.lerp(b,.54), a.lerp(b,.64), radius*1.04,COPPER)

    def finish(self, name):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.xyz, [], self.faces)
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        for mat in ('tek_shell','tek_optic'):
            mesh.materials.append(bpy.data.materials.get(mat) or bpy.data.materials.new(mat))
        layer = mesh.uv_layers.new(name='Machined surfaces')
        for polygon,tile,uvs,smooth in zip(mesh.polygons,self.tiles,self.uv,self.smooth,strict=True):
            polygon.material_index = int(tile == LIGHT)
            polygon.use_smooth = smooth
            for loop,(u,t) in zip(polygon.loop_indices,uvs,strict=True):
                u,t = .065+.87*u, .065+.87*t
                layer.data[loop].uv = (u,t) if tile==LIGHT else ((tile%4+u)/4,(3-tile//4+t)/4)
        for bone, indices in self.groups.items():
            obj.vertex_groups.new(name=bone).add(indices,1,'REPLACE')
        obj.modifiers.new('Faceted bevels','TRIANGULATE')
        obj.parent=self.rig
        obj.modifiers.new('Rigid articulation','ARMATURE').object=self.rig


def bogie(m, end, side, upper, lower, ankle, shoe, sole, scale):
    """Split clevis, cast thigh, exposed ram and a flared ground shoe."""
    hip, knee, heel = (m.joint(b) for b in (upper,lower,ankle))
    x = v((side,0,0))
    fore = v((0,0,1))
    m.shaft(upper,hip,knee,[(0,.28*scale,.34*scale),(.2,.39*scale,.45*scale),
            (.63,.37*scale,.33*scale),(1,.22*scale,.28*scale)], IRON,n=12)
    m.shaft(lower,knee,heel,[(0,.25*scale,.27*scale),(.25,.26*scale,.25*scale),
            (.82,.17*scale,.19*scale),(1,.14*scale,.18*scale)], SKID,n=10)
    m.pivot(upper,side,hip+x*(.16*scale),.32*scale,.18*scale)
    m.pivot(lower,side,knee+x*(.15*scale),.205*scale,.14*scale)
    for bone,a,b,w,tile in [(upper,hip,knee,.32*scale,ENAMEL),(lower,knee,heel,.19*scale,PLATE)]:
        axis=(b-a).normalized()
        depth=axis.cross(x).normalized()
        centre=between(a,b,.45)+x*(w*.86)
        length=(b-a).length
        corners=[(-.42,-.32),(-.16,-.53),(.30,-.40),(.50,-.08),(.33,.36),(-.26,.48),(-.48,.18)]
        m.casting(bone,[centre+axis*(s*length)+depth*(d*2*w) for s,d in corners],x*(w*.36),tile)
        if m.level<2:
            # A lipped recess reveals the return rod through the outer cheek.
            near=centre-axis*.21*length+x*w*.375
            far=centre+axis*.21*length+x*w*.375
            normal=x*(.018*scale)
            outline=[near-depth*.35*w,near+depth*.48*w,far+depth*.26*w,far-depth*.33*w]
            m.casting(bone,outline,normal,BLACK,bevel=.19,edge=RIM)
            m.piston(bone,near+normal*1.7,far+normal*1.7,.044*scale)
            for s in ((-1,1) if m.level==0 else ()):
                at=centre+axis*(s*length*.25)+depth*(w*.47)+x*w*.385
                m.rod(bone,at,at+x*.017*scale,.025*scale,HUB,n=6)
    m.piston(lower,knee+fore*.13*scale+x*.12*scale,heel+fore*.11*scale+x*.11*scale,.091*scale)
    point=v(sole)
    wide=.355*scale
    long=.401*scale
    outline=[(-.64,-1),(.64,-1),(1,-.53),(.92,.50),(.56,1),(-.56,1),(-.92,.50),(-1,-.53)]
    m.casting(shoe,[(point.x+a*wide,.003,point.z+b*long) for a,b in outline],
              (0,.144*scale,0),SHOE,bevel=.065,edge=BLACK)
    dorsal=[(point.x+a*wide*.89,.13*scale,point.z+b*long*.93) for a,b in outline]
    m.casting(shoe,dorsal,(0,.078*scale,0),SKID,bevel=.15,edge=RIM)
    # Horizontal casting sections let the articulated ankle land on the sole plate.
    rings=[]
    for t,w,d in ((0,.205,.185),(.50,.285,.245),(1,.28,.27)):
        at=(heel+v((0,.13*scale,-.04))).lerp(point+v((0,.142*scale,0)),t)
        rings.append([(at.x+a*w*scale,at.y,at.z+b*d*scale) for a,b in ellipse(12-2*m.level)])
    m.loft(ankle,rings,IRON)
    m.pivot(ankle,side,heel+x*(.16*scale),.141*scale,.102*scale)
    if m.level<2:
        for k in (-1,0,1):
            m.rod(shoe,(point.x+side*wide*.93,.096*scale,point.z+k*.14*scale),
                  (point.x+side*wide*.94,.047*scale,point.z+(k*.14-.035)*scale),.019*scale,BELT,n=6)
    for i in [-1,0,1]:
        tip=point+v((i*wide*.61,.128*scale,long*(.49-.14*abs(i))))
        m.shaft(shoe,tip,tip+fore*long*.57,[(0,.074*scale,.069*scale),(.80,.083*scale,.064*scale),
                (1,.067*scale,.035*scale)],RIM,n=8)
