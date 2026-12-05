"""Original mechanical Parasaur body. All dimensions are metres, Y up, +Z forward."""
from math import cos, pi, sin
from pathlib import Path
import sys

import numpy as np

sys.path.append(str(Path(__file__).resolve().parent.parent / 'parasaur'))
from plan import BONES

JOINTS = {name: (np.array(head), np.array(end)) for name, _, head, end in BONES}
ENAMEL, IVORY, BELLY, CREST, FRAME, STEEL, COPPER, DARK, EDGE, SILVER, RUBBER, ALLOY, VENT, SERVICE, TREAD, PISTON, LENS, GLASS = range(18)


def vec(*xyz):
    return np.array(xyz, dtype=float)


def mix(a, b, t):
    return (1 - t) * np.asarray(a) + t * np.asarray(b)


class Assembly:
    def __init__(self, level=0):
        self.level=level
        self.xyz, self.bones, self.faces, self.tiles, self.uv, self.smooth = [], [], [], [], [], []

    def loft(self, rings, bone, tile, smooth=False, trim=None, contour=None):
        """Closed ring loft; caps take planar UVs and the outer skin wraps its length."""
        rings = np.array(rings)
        height, width, _ = rings.shape
        level=self.level
        if level:
            extents=np.sort(np.ptp(rings.reshape(-1,3),axis=0))
            longest,span=extents[-1],extents[-2]
            sole=isinstance(bone,str) and bone.startswith(('manus_','toes_')) and longest>.175 and tile==DARK
            if not sole and tile not in (LENS, GLASS) and (longest<[0,.115,.221,.385][level] or span<[0,.045,.076,.120][level]):
                return
            if tile==LENS and span<.030 and level>=2:
                return
            columns=list(range(width))
            widest=[0,6,5,4][level] if width<25 else [0,16,12,8][level]
            # Remove the least distinctive corner across all rings without shifting any survivor.
            if contour=='shell':
                half=width//2
                arc=np.rint(np.linspace(0,half-1,[0,9,7,5][level])).astype(int)
                columns=[*arc,*(width-1-arc[::-1])]
                widest=len(columns)
            elif contour=='round' and width>widest:
                columns=np.rint(np.arange(widest)*width/widest).astype(int).tolist()
            while len(columns)>widest:
                sections=rings[:,columns]
                chord=np.roll(sections,-1,axis=1)-np.roll(sections,1,axis=1)
                error=np.linalg.norm(np.cross(chord,sections-np.roll(sections,1,axis=1)),axis=2)
                error/=np.maximum(1e-9,np.linalg.norm(chord,axis=2))
                columns.pop(int(np.argmin(error.max(axis=0))))
            rows=list(range(height))
            limit=3 if longest>(.35 if level==1 else .60 if level==2 else .92) else 2
            if sole and height>=3:
                limit=max(limit,3)
            if isinstance(bone,str) and height>limit:
                while len(rows)>limit:
                    path=rings[rows][:,columns]
                    mid=(path[2:]+path[:-2])*.5
                    d=np.linalg.norm(path[1:-1]-mid,axis=2)
                    rows.pop(int(np.argmin(d.max(axis=1)))+1)
            if trim:
                shade=trim
                trim=lambda r,c: shade(rows[r],columns[c])
            rings=rings[rows][:,columns]
            if not isinstance(bone,str):
                bone=[bone[r] for r in rows]
            height,width,_=rings.shape
        xyz = rings.reshape(-1, 3)
        face, swatch, uvs, normals = [], [], [], []
        for end, ring in [(False, rings[0]), (True, rings[-1])]:
            ids = list(range(width))
            normal = np.cross(ring - ring.mean(0), np.roll(ring, -1, axis=0) - ring.mean(0)).sum(0)
            plane = np.delete(ring, np.argmax(np.abs(normal)), axis=1)
            tex = (plane - plane.min(0)) / np.maximum(np.ptp(plane, axis=0), .00001)
            if not end:
                ids.reverse()
            face.append([i + (width * (height - 1) if end else 0) for i in ids])
            swatch.append(tile)
            uvs.append(tex[ids].tolist())
            normals.append(False)
        for j in range(height - 1):
            for i in range(width):
                k = (i + 1) % width
                face.append([j * width + i, j * width + k, (j + 1) * width + k, (j + 1) * width + i])
                swatch.append(trim(j, i) if trim else tile)
                uvs.append([(i / width, j / (height - 1)), ((i+1) / width, j / (height - 1)),
                            ((i+1) / width, (j+1) / (height-1)), (i / width, (j+1) / (height-1))])
                normals.append(smooth)
        # The same tool sweeps plates on either side and tubes along either direction.
        centred = xyz - xyz.mean(0)
        triangles = np.array([[f[0], f[i], f[i+1]] for f in face for i in range(1, len(f)-1)])
        a, b, c = centred[triangles].transpose(1, 0, 2)
        if np.einsum('ij,ij->', a, np.cross(b, c)) < 0:
            face = [f[::-1] for f in face]
            uvs = [u[::-1] for u in uvs]
        off = len(self.xyz)
        self.xyz.extend(xyz.tolist())
        self.bones.extend([bone] * len(xyz) if isinstance(bone, str) else [b for b in bone for _ in range(width)])
        self.faces.extend([[off + k for k in f] for f in face])
        self.tiles.extend(swatch)
        self.uv.extend(uvs)
        self.smooth.extend(normals)


def tube(a, bone, p, q, profile, tile, n=10, phase=0, smooth=True, trim=None):
    """Sweep an elliptical profile along an actuator axis with local X tangent when possible."""
    p, q = np.array(p), np.array(q)
    axis = (q-p) / np.linalg.norm(q-p)
    side = vec(1, 0, 0) if abs(axis[0]) < .85 else vec(0, 1, 0)
    side -= axis * np.dot(side, axis)
    side /= np.linalg.norm(side)
    up = np.cross(axis, side)
    theta = np.arange(n) * (2*pi/n) + phase
    rings = [mix(p, q, t) + np.outer(np.cos(theta) * w, side) + np.outer(np.sin(theta) * h, up) for t,w,h in profile]
    a.loft(rings, bone, tile, smooth, trim, 'round')


def strut(a, bone, p, q, r, tile=STEEL, n=10, oval=1):
    rings=[(0,.78*r,.78*r*oval),(.10,r,r*oval),(.90,r,r*oval),(1,.78*r,.78*r*oval)]
    if r<.035:
        rings=[(0,r,r*oval),(1,r,r*oval)]
    tube(a, bone, p, q, rings, tile, max(5,n-1))


def disc(a, bone, sign, x, y, z, rad, width, tile, n=16):
    start = (sign*x, y, z)
    end = (sign*(x+width), y, z)
    rings=[(0,rad*.85,rad*.85),(.14,rad,rad),(.78,rad,rad),(1,rad*.82,rad*.82)]
    if rad<.10:
        rings=[(0,rad,rad),(.76,rad,rad),(1,rad*.81,rad*.81)]
    tube(a, bone, start, end, rings, tile, max(6,n-2))


def plate(a, bone, sign, poly, x, thick, tile, bevel=.12, edge=ALLOY):
    """Cast side panel with inclined edges. poly is an outline in Z,Y order."""
    outline = np.array(poly)
    centre = outline.mean(0)
    rings = []
    for off, size in [(0,.92), (.3,1), (.72,1), (1,1-bevel)]:
        ring = centre + (outline-centre)*size
        rings.append([(sign*(x(z,y) if callable(x) else x) + sign*off*thick, y, z) for z,y in ring])
    a.loft(rings, bone, tile, trim=lambda j,i: edge if j == 1 else tile)


def spindle(a, bone, sections, tile, n=12, trim=None, smooth=True):
    theta = np.arange(n) * 2*pi/n
    rings = [[(w*sin(t), y+h*cos(t), z) for t in theta] for z,y,w,h in sections]
    a.loft(rings,bone,tile,smooth,trim,'round')


# The spine and its shell meet the saddle pad just below its four bearing points.
BODY = np.array([
    [-1.58,2.30,.34,.62],[-1.29,2.26,.47,.75],[-.98,2.20,.58,.84],
    [-.58,2.16,.63,.85],[-.18,2.10,.62,.84],[.24,2.00,.56,.86],
    [.62,1.95,.49,.80],[.91,1.89,.43,.69],[1.19,1.88,.35,.48],[1.41,1.91,.26,.34],
])


def section(z):
    return [np.interp(z,BODY[:,0],BODY[:,i]) for i in [1,2,3]]


def shield(a, owner, start, end, ang, sweep, tile):
    """A broad overlapping armor leaf drawn across the dorsal arc, ending in tucked side points."""
    angles = np.linspace(-ang, ang, 15)
    loops = []
    for along, lift in [(0,.00),(.16,.025),(.78,.028),(1,.006)]:
        line = []
        for t in angles:
            flank = abs(t)/ang
            stagger = sweep * (sin(abs(t))**2 - .32*flank)
            z = start+(end-start)*along+stagger + .05*along*flank**3
            y, w, h = section(z)
            line.append(vec((w+lift)*sin(t), y+(h+lift)*cos(t), z))
        inner = [vec(p[0]*.949,section(p[2])[0]+(p[1]-section(p[2])[0])*.950,p[2]) for p in line]
        loops.append(line+inner[::-1])
    a.loft(loops,owner,tile,trim=lambda j,i: EDGE if j == 0 and i < len(angles)-1 else tile if i < len(angles)-1 else FRAME,contour='shell')


def saddle_recess(assembly):
    """Press the barrel, ribs and overlapping leaves into the shared saddle's stirrup channel."""
    for p in assembly.xyz:
        x,y,z=p
        span=np.interp(z,[-.85,-.46,-.28,.24,.40,.72],[0,.70,1,1,.85,0])
        inset=np.interp(y,[2.02,2.17,2.30,2.48,2.66,2.80,2.94,3.10],[0,.22,.41,.45,.53,.59,.48,0])
        p[0]=x*(1-span*inset)


def torso(a):
    spindle(a, ['tail_2','tail_1','pelvis','pelvis','pelvis','chest','chest','chest','neck_1','neck_1'],
            [(z,y,w*.91,h*.94) for z,y,w,h in BODY],FRAME,20,
            trim=lambda j,i: RUBBER if j in (1,4,7) else FRAME)
    for start, end, sweep, angle, bone, tile in [
        (-1.55,-1.03,-.16,1.48,'tail_1',STEEL), (-1.05,-.47,-.27,1.61,'pelvis',ENAMEL),
        (-.52,.02,-.24,1.43,'pelvis',ENAMEL), (-.02,.48,-.31,1.56,'chest',IVORY),
        (.45,1.01,-.27,1.68,'chest',ENAMEL), (.99,1.31,-.17,1.45,'neck_1',FRAME)]:
        shield(a,bone,start+.032,end-.022,angle,sweep,tile)
    for s in (-1,1):
        def outer(z,y):
            mid,w,h=section(z)
            return w*np.sqrt(max(.08,1-((y-mid)/h)**2))+.018
        # Each load beam widens toward its own bearing and stops short of the next joint.
        for z,width,drop,bone,tile in [(-1.08,.62,.69,'tail_1',STEEL),(-.65,.79,.88,'pelvis',IVORY),
                (-.13,.47,.56,'pelvis',FRAME),(.24,.52,.60,'chest',STEEL),(.70,.79,.86,'chest',IVORY)]:
            y,_,h=section(z)
            def shaped(outline):
                return [(z+width*dz,y+drop*h*dy) for dz,dy in outline]
            shell=shaped([(-.53,.24),(-.29,.64),(.36,.51),(.51,.31),(.39,.04),
                          (.02,-.57),(-.27,-.72),(-.45,-.56),(-.25,-.25)])
            plate(a,bone,s,shell,outer,.058,tile,.10,ALLOY)
            inner=shaped([(-.28,.34),(.22,.34),(.33,.22),(.16,-.03),(-.16,-.38),
                          (-.28,-.39),(-.15,-.10),(-.01,.17),(-.33,.19)])
            plate(a,bone,s,inner,lambda z,y:outer(z,y)+.053,.020,FRAME,.07,STEEL)
            if width>.7:
                plate(a,bone,s,shaped([(-.19,.28),(.22,.29),(.24,.21),(.12,.17),(-.20,.19)]),
                      lambda z,y:outer(z,y)+.077,.012,COPPER,.08,ALLOY)
        # The hip clutch and shoulder inspection hatch have different covers and fastener patterns.
        for z,y,scale,bone in [(-.89,2.48,1.14,'pelvis'),(.73,2.29,.78,'chest')]:
            def panel(points):
                return [(z+dz*scale,y+dy*scale) for dz,dy in points]
            rim=panel([(-.41,-.01),(-.25,.21),(.09,.23),(.34,.10),(.27,-.07),(.04,-.17),(-.26,-.16)])
            span_z=.18*scale
            span_y=.10*scale
            slope_z=(outer(z+span_z,y)-outer(z-span_z,y))/(2*span_z)
            slope_y=(outer(z,y+span_y)-outer(z,y-span_y))/(2*span_y)
            def face_x(zz,yy):
                return outer(z,y)+slope_z*(zz-z)+slope_y*(yy-y)
            plate(a,bone,s,rim,lambda zz,yy:face_x(zz,yy)+.055,.047,ALLOY,.065,DARK)
            door=panel([(-.32,.005),(-.22,.147),(.085,.159),(.255,.087),(.19,-.034),(.02,-.101),(-.212,-.091)])
            window = bone=='chest' and s==1
            plate(a,bone,s,door,lambda zz,yy:face_x(zz,yy)+.103,.019,GLASS if window else VENT,.055,FRAME)
            if window:
                slit=panel([(-.20,.015),(-.14,.055),(.035,.064),(.052,.049),(.013,.023),(-.16,-.001)])
                plate(a,bone,s,slit,lambda zz,yy:face_x(zz,yy)+.122,.006,LENS,.05,DARK)
            else:
                for k in range(3):
                    dz=(-.17+k*.11)*scale
                    strut(a,bone,(s*(face_x(z+dz,y)+.131),y-.032*scale,z+dz),
                          (s*(face_x(z+dz+.055*scale,y+.084*scale)+.132),y+.084*scale,z+dz+.055*scale),
                          .013*scale,STEEL,6)
            for dz,dy in [(-.27,.103),(.19,.10)]:
                zz,yy=z+dz*scale,y+dy*scale
                disc(a,bone,s,face_x(zz,yy)+.106,yy,zz,.025*scale,.014,FRAME,8)
        for start,y,size,bone in [(-.43,1.56,.94,'pelvis'),(.0,1.47,1,'chest'),(.39,1.43,.90,'chest'),(.70,1.48,.71,'chest')]:
            poly=[(start-.24*size,y+.04),(start-.09*size,y+.27*size),(start+.13*size,y+.23*size),
                  (start+.24*size,y+.03),(start+.04*size,y-.12*size),(start-.17*size,y-.08*size)]
            plate(a,bone,s,poly,lambda z,h: section(z)[1]*(.83 + .22*(h-y)),.035,BELLY,edge=COPPER)
        # Chest heat exchanger and its three protective louvers.
        plate(a,'chest',s,[(.60,1.73),(.68,2.02),(1.06,2.00),(1.21,1.79),(.91,1.56)],.411,.043,DARK)
        plate(a,'chest',s,[(.68,1.77),(.75,1.94),(.99,1.94),(1.09,1.80),(.87,1.64)],.461,.020,VENT)
        for t in range(3):
            z=.73+t*.085
            strut(a,'chest',(s*.481,1.80,z),(s*.482,1.92,z+.067),.012,STEEL,6)


def tail(a):
    # Each repeating shroud rides one joint; the graphite bellows bridge the travel underneath.
    profile = np.array([[-4.74,2.239,.016,.024],[-4.35,2.31,.056,.12],[-3.80,2.40,.094,.19],
                        [-3.30,2.44,.135,.245],[-2.9,2.49,.168,.30],[-2.5,2.48,.213,.39],
                        [-2.10,2.42,.273,.50],[-1.72,2.37,.325,.575],[-1.36,2.29,.40,.70]])
    def cross(z):
        return tuple(np.interp(z,profile[:,0],profile[:,i]) for i in (1,2,3))
    cuts=[-4.75,-4.25,-3.79,-3.34,-2.94,-2.53,-2.13,-1.77,-1.40]
    owners=['tail_5','tail_5','tail_4','tail_4','tail_3','tail_3','tail_2','tail_2']
    for lo,hi,b in zip(cuts,cuts[1:],owners):
        mid=(lo+hi)/2
        y,w,h=cross(mid)
        bearing=[(z,*cross(z)) for z in (lo-.027,mid,hi+.018)]
        spindle(a,b,[(z,cy,ww*.70,hh*.72) for z,cy,ww,hh in bearing],FRAME,8,smooth=False)
        case=[]
        for t,scale in [(0,.73),(.12,1),(.36,1.01),(.81,.88),(1,.68)]:
            z=lo+(hi-lo)*t
            cy,ww,hh=cross(z)
            case.append((z,cy+.15*hh,ww*scale,.82*hh*scale))
        spindle(a,b,case,STEEL,8,trim=lambda j,i: ENAMEL if i in (0,7) else
                IVORY if i in (1,6) and j in (1,2) else FRAME,smooth=False)
        if w>.12:
            for side in (-1,1):
                plate(a,b,side,[(lo-.02,y+.21*h),(mid,y+.52*h),(hi-.035,y+.38*h),
                                (hi-.085,y+.03*h),(mid,y-.07*h),(lo+.03,y-.17*h)],
                      w*.77,.025,ALLOY,.09,DARK)
                strut(a,b,(side*w*.49,y-.56*h,lo+.02),(side*w*.58,y-.60*h,hi-.03),
                      .032 if w>.22 else .019,PISTON,8)


def neck(a):
    points=[(1.06,1.88,.31,.41),(1.27,1.89,.28,.38),(1.44,1.96,.235,.34),
            (1.61,2.08,.20,.30),(1.78,2.24,.192,.282),(1.94,2.42,.182,.27),(2.105,2.60,.177,.236)]
    owner=['neck_1','neck_1','neck_1','neck_2','neck_2','neck_2','skull']
    spindle(a,owner,[(z,y,w*.80,h*.82) for z,y,w,h in points],RUBBER,14)
    # Two rigid spars join the shoulders to the head across the exposed mid-neck pivot.
    for first,last,bone in [(0,3,'neck_1'),(3,6,'neck_2')]:
        rows=points[first:last+1]
        spindle(a,bone,[(z,y+.21*h,w*.98,h*.83) for z,y,w,h in rows],ENAMEL,8,
                trim=lambda j,i: ENAMEL if i in (0,7) else STEEL if i in (1,6) else FRAME,smooth=False)
        z0,y0,w0,h0=rows[0]
        z1,y1,w1,h1=rows[-1]
        for s in (-1,1):
            p=vec(s*w0*.72,y0-.48*h0,z0+.025)
            q=vec(s*w1*.75,y1-.39*h1,z1-.03)
            strut(a,bone,p,q,.035,PISTON,8)
            strut(a,bone,p,mix(p,q,.55),.063,FRAME,8)
            disc(a,bone,s,w0*.89,y0-.10*h0,z0+.08,.078,.048,ALLOY,10)


def head(a):
    # Cast cranium, separate moving lower bill and an inset black commissure between the blades.
    spindle(a,'skull',[(1.89,2.62,.083,.14),(1.99,2.70,.160,.238),(2.14,2.79,.198,.287),
        (2.36,2.84,.198,.267),(2.55,2.80,.156,.194),(2.73,2.73,.112,.122),(2.91,2.67,.119,.077),
        (3.008,2.65,.114,.041)],DARK,14,trim=lambda j,i: FRAME if i in (4,5,6,7,8,9) else ALLOY)
    spindle(a,'jaw',[(2.07,2.57,.083,.085),(2.25,2.54,.157,.089),(2.48,2.516,.143,.076),
        (2.71,2.507,.105,.057),(2.91,2.529,.121,.043),(3.004,2.551,.10,.027)],
        FRAME,12,trim=lambda j,i: BELLY if 3<=i<=8 and j<4 else DARK, smooth=False)
    spindle(a,'skull',[(2.65,2.704,.103,.088),(2.77,2.690,.119,.081),(2.88,2.651,.156,.072),
        (2.99,2.628,.185,.055),(3.075,2.608,.151,.034)],DARK,12,
        trim=lambda j,i: ALLOY if j==2 and i in (1,2,9,10) else DARK)
    # A dark baffle rides the jaw behind the mouth seam. The bill plates can open without exposing a hollow skull.
    spindle(a,'jaw',[(2.21,2.596,.142,.054),(2.42,2.603,.138,.077),(2.62,2.574,.119,.058),
        (2.83,2.567,.101,.036),(2.99,2.567,.099,.018)],RUBBER,12)
    for s in (-1,1):
        plate(a,'skull',s,[(1.94,2.71),(2.01,2.88),(2.23,2.99),(2.46,2.89),(2.41,2.76),
            (2.31,2.67),(2.15,2.61),(2.01,2.63)],lambda z,h:.161+.012*(h-2.7),.050,IVORY,.10,DARK)
        # Black ceramic optical socket, inset lens and an overhanging upper brow.
        plate(a,'skull',s,[(2.175,2.858),(2.236,2.967),(2.427,2.980),(2.523,2.910),
            (2.450,2.844),(2.285,2.819)],.202,.040,GLASS,.08,ALLOY)
        plate(a,'skull',s,[(2.251,2.899),(2.302,2.937),(2.442,2.935),(2.467,2.910),
            (2.413,2.888),(2.303,2.882)],.242,.007,LENS,.09,DARK)
        plate(a,'skull',s,[(2.125,2.908),(2.187,3.020),(2.362,3.075),(2.532,2.974),
            (2.562,2.910),(2.442,2.952),(2.280,2.963)],.187,.059,ENAMEL,.07,STEEL)
        plate(a,'skull',s,[(2.385,2.819),(2.553,2.933),(2.781,2.791),(2.902,2.681),
            (2.784,2.688),(2.562,2.732)],lambda z,h:.155-.1*(z-2.45),.034,IVORY)
        # The steel bill forks into two striking edges and flares across the tip like a duck bill.
        plate(a,'skull',s,[(2.52,2.778),(2.643,2.799),(2.845,2.712),(2.986,2.664),(3.043,2.625),
            (2.962,2.637),(2.837,2.654),(2.762,2.672),(2.628,2.708)],lambda z,h:.146-.023*(z-2.52),.026,ALLOY,.075,DARK)
        plate(a,'skull',s,[(2.575,2.770),(2.635,2.776),(2.770,2.721),(2.737,2.710),(2.63,2.744)],
            .166,.009,DARK,.10,STEEL)
        strut(a,'skull',(s*.201,2.731,2.202),(s*.205,2.750,2.302),.009,COPPER,7)
        plate(a,'jaw',s,[(2.14,2.569),(2.27,2.594),(2.568,2.545),(2.80,2.55),(2.773,2.505),
            (2.579,2.486),(2.34,2.475),(2.195,2.494)],lambda z,h:.132-.06*(z-2.30),.025,BELLY,.08,COPPER)
        plate(a,'skull',s,[(2.017,2.771),(2.055,2.860),(2.160,2.895),(2.212,2.857),
            (2.169,2.803),(2.082,2.758)],.213,.025,DARK,.09,COPPER)
        for j in range(3):
            z=2.070+.032*j
            strut(a,'skull',(s*.239,2.794+.012*j,z),(s*.241,2.844+.012*j,z+.019),.007,ALLOY,6)
        disc(a,'skull',s,.211,2.704,2.104,.041,.015,STEEL,12)
        disc(a,'skull',s,.224,2.704,2.104,.023,.012,COPPER,8)
        disc(a,'jaw',s,.174,2.616,2.181,.067,.035,STEEL,16)
        disc(a,'jaw',s,.207,2.616,2.181,.038,.013,COPPER,12)
        strut(a,'skull',(s*.139,2.728,2.705),(s*.137,2.705,2.759),.015,FRAME,8)
    # The arch separates into two rails over a clear side window. Attach its back half to the tip joint.
    rail=[(2.51,2.977,.108,.102),(2.32,3.113,.139,.117),(2.14,3.216,.130,.103),
          (1.935,3.284,.118,.082),(1.73,3.315,.104,.066),(1.49,3.310,.087,.052),
          (1.24,3.264,.065,.045),(1.048,3.195,.055,.039),(.987,3.143,.036,.035)]
    railbones=['skull','crest_root','crest_root','crest_root','crest_tip','crest_tip','crest_tip','crest_tip','crest_tip']
    spindle(a,railbones,rail,CREST,8,trim=lambda j,i: GLASS if i in (1,6) and 1<=j<6 else FRAME if i in (3,4) else CREST,smooth=False)
    low=[(2.36,3.027,.100,.052),(2.18,3.086,.105,.046),(1.953,3.119,.096,.039),
         (1.73,3.135,.078,.037),(1.493,3.151,.070,.032),(1.248,3.156,.050,.029),(1.021,3.142,.045,.028)]
    spindle(a,['skull','crest_root','crest_root','crest_tip','crest_tip','crest_tip','crest_tip'],low,DARK,8,
            trim=lambda j,i: COPPER if i in (3,4) else DARK,smooth=False)
    for s in (-1,1):
        plate(a,'crest_root',s,[(2.23,3.135),(2.32,3.173),(2.39,3.123),(2.31,3.087)],.103,.034,IVORY)
        for j in [2,3,4,5,6]:
            z,y,w,h=rail[j]; zz,yy,ww,hh=rail[j+1]
            p=(s*(w*.98),y+.012,z);q=(s*(ww*.98), yy+.012,zz)
            strut(a,railbones[j],p,q,.011 if j<5 else .008,LENS,6,oval=.80)
        for z,y,b in [(2.10,3.169,'crest_root'),(1.139,3.178,'crest_tip')]:
            strut(a,b,(s*.064,y-.034,z+.055),(s*.060,y+.043,z-.023),.016,ALLOY,7)


def legs(a):
    for s,abbr in [(1,'l'),(-1,'r')]:
        for hind in [True,False]:
            names=['thigh','shank','hock','toes'] if hind else ['upper_arm','forearm','manus']
            group=[name+'_'+abbr for name in names]
            girth=[(.213,.342),(.139,.19),(.096,.122)] if hind else [(.154,.206),(.105,.13)]
            for j,(w,h) in enumerate(girth):
                b=group[j];p,q=JOINTS[b]
                tube(a,b,p,q,[(.005,w*.68,h*.68),(.14,w*.86,h*.93),(.75,w*.62,h*.70),(.94,w*.49,h*.49)],FRAME,12)
                # A layered outside greave stops before each axis; a polished piston remains visible in the gap.
                lateral=vec(s*w*.36,0,0)
                tube(a,b,p+lateral,q+lateral,[(.075,w*.77,h*.79),(.18,w*1.11,h*1.01),(.39,w*1.03,h*.98),
                     (.67,w*.83,h*.75),(.83,w*.51,h*.50)],STEEL,8,phase=pi/8,
                     trim=lambda band,k: ALLOY if band==0 else STEEL if band<3 else FRAME,smooth=False)
                shift=vec(s*w*.64,0,(-1 if j%2 else 1)*h*.79)
                drive0=mix(p,q,.29)+shift; drive1=mix(p,q,.93)+shift*.51
                strut(a,b,drive0,drive1,w*.30,PISTON,10)
                strut(a,b,drive0,mix(drive0,drive1,.55),w*.40,FRAME,12)
                strut(a,b,mix(drive0,drive1,.51),mix(drive0,drive1,.60),w*.42,COPPER,12)
                y,z=p[1:];x=abs(p[0]);r=w*(1.18 if not j else .96)
                # The hip cassettes extend outside the pelvic shroud.
                outer=max(x+w*.46,.572 if hind else .42) if j==0 else x+w*.58
                disc(a,b,s,outer-w*.26,y,z,r,w*.66,FRAME)
                disc(a,b,s,outer+w*.35,y,z,r*.82,w*.30,IVORY)
                disc(a,b,s,outer+w*.60,y,z,r*.66,w*.14,ALLOY)
                disc(a,b,s,outer+w*.72,y,z,r*.45,w*.12,COPPER)
                disc(a,b,s,outer+w*.82,y,z,r*.24,w*.09,DARK,8)
                if j==0:
                    xx=outer+w*.38
                    for angle in [.35*pi,1.02*pi,1.66*pi]:
                        disc(a,b,s,xx+w*.30,y+r*.68*cos(angle),z+r*.68*sin(angle),r*.073,.012,FRAME,6)
                if j<2:
                    # The outer drive carries a replaceable greave with a recessed access cut and a bright lower rod.
                    def greave(points):
                        return [(p[2]+(q[2]-p[2])*t+width*h,p[1]+(q[1]-p[1])*t) for t,width in points]
                    def face_x(zz,yy):
                        travel=np.clip((yy-p[1])/(q[1]-p[1]),0,1)
                        return abs(p[0]+(q[0]-p[0])*travel)+w*(1.50-.55*travel)
                    outline=greave([(.14,-.38),(.13,.31),(.24,.72),(.46,.68),(.72,.20),
                                    (.80,-.21),(.65,-.51),(.32,-.68)])
                    plate(a,b,s,outline,face_x,.016,IVORY if j==0 else BELLY,.055,ALLOY)
                    if a.level==0 or (a.level==1 and j==0):
                        key=greave([(.24,-.24),(.23,.25),(.32,.37),(.58,.04),(.72,-.20),
                                    (.48,-.14),(.34,-.35)])
                        plate(a,b,s,key,lambda zz,yy:face_x(zz,yy)+.017,.008,FRAME,.08,STEEL)
                        if a.level==0:
                            vane=greave([(.29,-.16),(.29,.23),(.33,.22),(.36,-.09)])
                            plate(a,b,s,vane,lambda zz,yy:face_x(zz,yy)+.026,.006,COPPER,.04,ALLOY)
            # Three separate rockers carry hard soles; the middle toe leads, the outer toes splay.
            b=group[-1];p,_=JOINTS[b]; x,y,z=p
            length=.421 if hind else .244
            width=.115 if hind else .084
            ankle=abs(x)
            disc(a,b,s,ankle-.028,y+.009,z,width*.78,.082,FRAME,12)
            disc(a,b,s,ankle+.04,y+.009,z,width*.56,.031,ALLOY,10)
            if hind:
                # This lateral rocker bears against the ground while the animal rests on its side.
                outline=np.array([(.015,-.080),(.108,-.044),(.200,.035),(.288,.128),(.296,.187),
                                  (.245,.265),(.156,.303),(.107,.281),(.139,.173),(.085,.091),(.012,.057)])
                centre=outline.mean(0)
                loops=[]
                for yy,scale in [(.018,.84),(.037,1),(.077,1),(.102,.76)]:
                    cross=centre+(outline-centre)*scale
                    loops.append([(x+s*dx,yy,z+dz) for dx,dz in cross])
                a.loft(loops,b,DARK,trim=lambda j,i: TREAD if j<2 else ALLOY)
                strut(a,b,(x+s*.079,.107,z+.020),(x+s*.223,.092,z+.156),.034,BELLY,8,oval=.73)
            for k in [-1,0,1]:
                length1=length*(1 if k==0 else .79)
                start=np.array([x+s*k*width*.39, y*.69,z+.012])
                front=np.array([x+s*k*width*1.20,.052 if hind else .044,z+length1])
                r=width*(.58 if k==0 else .48)
                tube(a,b,start,front,[(0,r*.72,.035),(.19,r,.055),(.61,r*.94,.048),(.89,r*.78,.031),(1,r*.36,.019)],
                     DARK,8,trim=lambda j,i: BELLY if i in (0,1,2,3) else TREAD,smooth=False)
                for t in [.27,.61]:
                    c=mix(start,front,t);q=mix(start,front,t+.19)
                    c[1]+=.037; q[1]+=.032
                    tube(a,b,c,q,[(0,r*.74,.019),(.24,r*.86,.03),(.85,r*.74,.027),(1,r*.6,.015)],EDGE,6,smooth=False)


def detail(level=0):
    a=Assembly(level)
    torso(a)
    saddle_recess(a)
    tail(a)
    neck(a)
    head(a)
    legs(a)
    # Seat the outer hip clutches and pelvic cassettes inside the folded hind limb's bearing envelope.
    for p,bone in zip(a.xyz,a.bones):
        if bone.startswith('thigh_'):
            inset=.29
        elif bone in ('pelvis','chest','tail_1'):
            inset=.27*np.exp(-((p[2]+.74)/.91)**4)
        else:
            continue
        p[0]=np.sign(p[0])*(abs(p[0])-inset*max(0,abs(p[0])-.40))
    return a
