"""Closed, metre-scale Tek machines with hand-authored distance silhouettes."""
from math import cos, pi, sin, tau
from pathlib import Path
import sys

from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent / "items"))
from hand_geometry import Prop, X, Y, Z, rounded_outline
sys.path.insert(0, str(Path(__file__).resolve().parent))
from precision import Machine, FINISH

DARK, ARMOR = "graphite", "alloy"
SWATCHES = {
    DARK: (0.48, (40, 51, 65)),
    ARMOR: (0.42, (158, 166, 174)),
    "current": (0.26, (109, 229, 233)),
    "cold": (0.26, (17, 70, 84)),
}


def plate(p, centre, size, skin, corner=0.18, rim=0, yaw=0, roll=0):
    """Armour with a clipped perimeter, chamfered top and bottom, and a local hinge."""
    w, h, d = size
    cross = rounded_outline(w, d, min(w, d) * corner) if corner else [(-w/2,d/2),(w/2,d/2),(w/2,-d/2),(-w/2,-d/2)]
    ends = [(-h/2, 1), (h/2, 1)]
    if rim:
        ends = [(-h/2, 1-rim), (-h*.27, 1), (h*.27, 1), (h/2, 1-rim)]
    turn = Matrix.Rotation(yaw, 3, 'Y') @ Matrix.Rotation(roll, 3, 'Z')
    p.shell([[Vector(centre) + turn @ Vector((x*s, y, z*s)) for x, z in cross] for y, s in ends],
            skin, planar_sides=True)


STEEL, WIND, SEAL, VENT, GLASS = "silver", "copper", "rubber", "vent", "glass"


def casting(p, centre, size, finish, angle=0, cut=.012):
    """A uniform edge break on a cast housing."""
    w,h,d = size
    if p.level > 0:
        plate(p,centre,size,finish,.055 if p.level == 1 else 0,roll=angle)
        return
    turn = Matrix.Rotation(angle,3,'Z')
    k = min(cut,w*.17,h*.17,d*.17)
    stations = [(-h/2,k),(-h/2+k,0),(h/2-k,0),(h/2,k)]
    rings = [[Vector(centre) + turn @ Vector((x,y,z))
              for x,z in rounded_outline(w-2*r,d-2*r,2*k-r)] for y,r in stations]
    p.shell(rings,finish,planar_sides=True)


def bolt(p, place, axis, size=.013):
    p.tube(place,axis,[(-.005,size),(.010,size)],6,STEEL,smooth=False,cap_surface=DARK)


def conduit(p, path, radius, surface):
    """Parallel transport the cross section through the bends to avoid a twisted hose."""
    rings = []
    route = [Vector(x) for x in path]
    if p.level == 0 and radius > .012 and len(route) < 9:
        corners = [route[i].lerp(route[i+k],.27) for i in range(1,len(route)-1) for k in (-1,1)]
        route = [route[0], *corners, route[-1]]
    u = None
    for i,at in enumerate(route):
        tangent = (route[min(i+1,len(route)-1)]-route[max(i-1,0)]).normalized()
        if u is None:
            u = X if abs(tangent.x)<.8 else Z
        u = (u-tangent*tangent.dot(u)).normalized()
        v = tangent.cross(u)
        n = 7 if p.level == 0 else 5
        rings.append([at+radius*(u*cos(j*tau/n)+v*sin(j*tau/n)) for j in range(n)])
    p.shell(rings,surface,smooth=True)


def magnet(p, hub, profile):
    if profile[0][1] >= profile[1][1]:
        profile = [(z,r,profile[i-1][2]) for i,(z,r,_) in reversed(list(enumerate(profile)))]
    p.tube(hub,Z,[(z,r) for z,r,_ in profile],[36,28,20,14][p.level],DARK,
           closed=True,band_surfaces=[surface for _,_,surface in profile])


def winding(p, glow):
    l = p.level
    hub = Vector((0,.063,0))
    # Vacuum jacket, recessed copper, return yoke and an optical slit on each face.
    if l == 0:
        jacket = [(-.147,.660,DARK),(-.167,.641,ARMOR),(-.167,.605,DARK),
                  (-.145,.596,WIND),(-.145,.533,DARK),(-.170,.526,STEEL),
                  (-.170,.507,DARK),(-.153,.493,DARK)]
    elif l == 1:
        jacket = [(-.149,.659,ARMOR),(-.161,.603,WIND),(-.156,.531,STEEL),(-.155,.493,DARK)]
    else:
        jacket = [(-.155,.656,ARMOR),(-.155,.579,WIND),(-.155,.491,DARK)]
    reverse = [(-z,r,jacket[i-1][2] if i else DARK) for i,(z,r,_) in reversed(list(enumerate(jacket)))]
    magnet(p,hub,jacket+reverse)
    rotor(p, hub, glow)
    if l == 0:
        # Two separate pipe runs follow the outside of the toroid.
        for z in [-.068,.068]:
            magnet(p,hub,[(z-.019,.666,STEEL),(z,.680,STEEL),(z+.019,.666,SEAL),(z,.651,SEAL)])
    for i in range(12 if l < 3 else 6):
        angle = (i+.5)*tau/(12 if l < 3 else 6)
        ray = Vector((cos(angle),sin(angle),0))
        plate(p,hub+.506*ray,(.077,.056,.240),DARK,0,roll=angle)
        if l < 3:
            centre = hub+.598*ray
            if l == 0:
                casting(p,centre,(.178,.084,.369),DARK,angle,.007)
            else:
                plate(p,centre,(.178,.084,.369),DARK,0,roll=angle)
        if l < 2:
            for s in (-1,1):
                plate(p,centre+Z*(s*.186),(.152,.055,.016),ARMOR,0,roll=angle)
                if l == 0:
                    for r in [.543,.654]:
                        bolt(p,hub+ray*r+Z*(s*.194),Z*s,.014)


def rotor(p, hub, glow):
    l = p.level
    if l < 2:
        magnet(p,hub,[(-.137,.457,DARK),(-.154,.441,glow),(-.154,.431,ARMOR),
                      (-.110,.399,DARK),(.110,.399,ARMOR),(.154,.431,glow),(.154,.441,DARK),(.137,.457,DARK)])
    else:
        magnet(p,hub,[(-.135,.455,glow),(-.135,.411,DARK),(.135,.411,glow),(.135,.455,DARK)])
    # A long index and two shorter followers let the eye read speed and direction.
    for theta, count in [(0,3), (2.3,2), (4.4,1)]:
        for i in range(count if l < 2 else 1):
            a = theta-i*.156
            ray = Vector((cos(a),sin(a),0))
            w = .051 if not i else .028
            if l >= 2:
                plate(p,hub+ray*.424,(.050,.072,.324),glow if theta == 0 else ARMOR,0,roll=a)
                continue
            for end in (-1,1):
                origin = hub+ray*.424+Z*(.145*end)
                plate(p,origin,(.052,w,.045),DARK,0,roll=a)
                plate(p,origin+Z*(.022*end),(.038,w*.62,.008),glow if not i else WIND,0,roll=a)
                if l == 0 and not i:
                    plate(p,origin-ray*.026,(.012,w,.042),STEEL,0,roll=a)


def plinth(p,glow):
    l = p.level
    casting(p,(0,-.665,0),(1.452,.17,1.198),DARK,cut=.021)
    if l < 3:
        plate(p,(0,-.596,0),(1.414,.053,1.162),VENT,.052)
    for side in (-1,1):
        x = side*.615
        plate(p,(x,-.682,0),(.147,.118,1.262),ARMOR,.116 if l<2 else 0)
        if l==0:
            for z in [-.552,.552]:
                bolt(p,(x,-.619,z),Y,.026)
        casting(p,(side*.507,-.365,0),(.146,.543,.440),DARK,-side*.356)
        for end in (-1,1):
            plate(p,(side*.511,-.358,end*.221),(.101,.482,.019),ARMOR,0,roll=-side*.356)
            if l == 0:
                for y in [-.506,-.204]:
                    bolt(p,(side*(.511+.36*(y+.358)),y,end*.231),Z*end,.018)
    if l < 2:
        for end in (-1,1):
            plate(p,(0,-.664,end*.600),(.853,.119,.017),VENT,.01)
            if l == 0:
                for i in range(4):
                    plate(p,(0,-.707+i*.029,end*.616),(.847,.009,.021),DARK,0)
    # Individual handles and an isolated breaker identify the service face.
    if l == 0:
        for side in (-1,1):
            x = side*.483
            conduit(p,[(x-.05,-.657,-.58),(x-.05,-.657,-.643),(x-.035,-.657,-.66),
                       (x+.035,-.657,-.66),(x+.05,-.657,-.643),(x+.05,-.657,-.58)],.008,STEEL)
        casting(p,(.232,-.655,-.624),(.199,.115,.062),DARK,cut=.006)
        plate(p,(.232,-.622,-.658),(.140,.010,.007),glow,0)
        p.badge((.232,-.668,-.655),.148,"flux")


def pump(p):
    l = p.level
    # The heat exchanger and circulation pump sit on opposite sides of the manifold.
    bank = Vector((-.368,-.437,0))
    x,y = bank.x,bank.y
    p.tube(bank,Z,[(-.531,.137),(.533,.137)], [18,12,8,6][l],VENT,cap_surface=DARK)
    for end in (-1,1):
        if l < 2:
            for z in [.243,.504]:
                p.tube(bank,Z*end,[(z-.021,.149),(z+.021,.149)],14,ARMOR)
        if l == 0:
            for j in range(4):
                z = .273+j*.052
                p.tube(bank,Z*end,[(z,.142),(z+.011,.142)],12,DARK)
            p.tube(bank,Z*end,[(.526,.100),(.545,.100),(.563,.073)],16,ARMOR,cap_surface=VENT)
            for i in range(6):
                a = i*tau/6
                bolt(p,(x+.084*cos(a),y+.084*sin(a),end*.551),Z*end,.009)
    casting(p,(.313,-.453,0),(.351,.253,.895),DARK)
    if l >= 2:
        plate(p,(.313,-.216,.323),(.286,.239,.108),ARMOR,0)
        p.tube((.315,-.427,0),-Z,[(.424,.142),(.561,.093)],8,ARMOR,cap_surface=DARK)
    else:
        centre = Vector((.315,-.427,0))
        p.tube(centre,-Z,[(.434,.141),(.495,.141),(.523,.092),(.547,.091),(.565,.050)],
               16 if l == 0 else 10,ARMOR,band_surfaces=[DARK,ARMOR,SEAL,STEEL],cap_surface=DARK)
        for i in range(3):
            x = .213+i*.103
            p.tube((x,-.329,.323),Y,[(0,.046),(.224,.046),(.244,.036)],10,ARMOR,cap_surface=SEAL)
            if l == 0:
                p.tube((x,-.329,.323),Y,[(.158,.049),(.196,.049)],10,WIND)
                bolt(p,(x,-.084,.323),Y)
        for side in (-1,1):
            z = .368*side
            conduit(p,[(-.366,-.338,z),(-.354,-.227,z),(-.316,-.198,z),(-.276,-.197,z),
                       (-.228,-.238,z),(-.095,-.416,z),(-.026,-.451,z),(.174,-.451,z)],.026,SEAL)
            if l == 0:
                p.tube((-.366,-.320,z),Y,[(-.012,.041),(.042,.041)],8,STEEL)
                p.tube((.121,-.451,z),X,[(-.024,.041),(.029,.041)],8,STEEL)
        conduit(p,[(.346,-.363,-.318),(.359,-.193,-.318),(.417,-.135,-.316),
                   (.487,-.099,-.306),(.559,-.068,-.265),(.585,-.036,-.152)],.021,WIND)
        if l == 0:
            conduit(p,[(.292,-.338,-.316),(.303,-.154,-.319),(.33,-.091,-.334),
                       (.391,-.060,-.334),(.436,-.042,-.295),(.476,-.023,-.131)],.015,STEEL)
            for z in (-.281,.247):
                conduit(p,[(-.465,-.425,z),(-.59,-.417,z),(-.654,-.385,z),(-.675,-.293,z),
                           (-.649,-.176,z),(-.583,-.112,z*.55)],.025,SEAL)


def generator(p, glow):
    plinth(p,glow)
    winding(p,glow)
    pump(p)


def spindle(p, glow):
    l = p.level
    n = [34,26,20,12][l]
    # Annular optical bench, baffles, polished focus ring and a recessed objective.
    head = [(.316,.162,DARK),(.351,.183,ARMOR),(.367,.231,DARK),(.382,.248,DARK),
            (.455,.509,ARMOR),(.477,.526,DARK),(.516,.526,SEAL),(.516,.513,glow),
            (.528,.513,DARK),(.528,.529,DARK),(.551,.529,ARMOR),(.568,.513,VENT),
            (.568,.447,DARK),(.613,.439,ARMOR),(.619,.431,DARK),(.619,.372,STEEL),
            (.639,.361,DARK),(.639,.326,DARK),(.628,.315,SEAL),(.618,.304,ARMOR),
            (.661,.285,ARMOR),(.661,.270,glow),(.658,.261,DARK),(.625,.251,DARK),
            (.625,.236,STEEL),(.627,.226,GLASS),(.666,.200,GLASS),(.69,.146,GLASS),
            (.700,.104,ARMOR),(.702,.084,glow),(.730,.064,glow)]
    if l:
        indices = [[0,2,4,5,7,9,11,12,14,15,17,19,20,21,22,24,25,27,29,30],
                   [0,2,4,5,7,9,11,12,14,19,21,22,25,27,29],
                   [0,4,5,7,9,11,14,19,25,29]][l-1]
        head = [head[i] for i in indices]
    p.tube((0,0,0),Y,[(h,r) for h,r,_ in head],n,DARK,cap_surface=glow,
           band_surfaces=[skin for _,_,skin in head])
    if l == 0:
        for i in range(18):
            angle = i*tau/18
            bolt(p,(.399*cos(angle),.619,.399*sin(angle)),Y,.011)
        for i in range(12):
            angle = i*tau/12
            turn = Matrix.Rotation(angle,3,'Y')
            plate(p,turn @ Vector((0,.584,.473)),(.052,.049,.072),DARK,0,yaw=angle)
            bolt(p,turn @ Vector((0,.609,.473)),Y,.010)
    post = [(-.575,.365,DARK),(-.414,.281,ARMOR),(-.392,.264,SEAL),(-.379,.259,DARK),
            (-.335,.210,WIND),(-.297,.209,SEAL),(-.277,.207,VENT),(.189,.172,STEEL),
            (.213,.187,DARK),(.266,.189,SEAL),(.279,.193,ARMOR),(.294,.192,DARK),(.354,.168,DARK)]
    if l > 0:
        post = [post[i] for i in ((0,2,4,6,7,9,11,12) if l == 1 else (0,4,7,12))]
    p.tube((0,0,0),Y,[(h,r) for h,r,_ in post],n,DARK,band_surfaces=[s for _,_,s in post])
    if l < 2:
        for i in range(24 if l == 0 else 15):
            angle = i*tau/(24 if l == 0 else 15)
            turn = Matrix.Rotation(angle,3,'Y') @ Matrix.Rotation(-.065,3,'X')
            rings = []
            for h,w in [(-.281,.026),(.213,.016)]:
                rings.append([turn @ Vector((x,h,.187+z)) for x,z in rounded_outline(w,.041,.003)])
            p.shell(rings,DARK,planar_sides=True)
    if l == 0:
        for h in [-.478,-.43]:
            r = .288-(h+.414)*.52
            p.tube((0,h,0),Y,[(0,r),(.011,r)],28,DARK)


def fin(p, angle, glow):
    l = p.level
    # An offset swept strut leans into the torque of the instrument.
    curve = [(-.601,.492,.168,.176,-.091),(-.498,.509,.151,.179,-.087),
             (-.353,.495,.134,.150,-.063),(-.191,.439,.100,.111,-.021),
             (.036,.351,.075,.101,.043),(.193,.323,.070,.108,.081),
             (.293,.343,.099,.140,.098),(.390,.396,.129,.166,.106),(.486,.424,.147,.182,.109)]
    if l:
        curve = [curve[j] for j in [[0,1,3,5,6,8],[0,2,5,8],[0,5,8]][l-1]]
    turn = Matrix.Rotation(angle,3,'Y')
    def blade(t, factor, radius, thick, surface):
        rings = []
        for y,r,w,d,shift in curve:
            width = w*factor
            depth = d*thick
            corners = rounded_outline(width,depth,min(width,depth)*.19) if l < 2 else [
                (-width/2,depth/2),(width/2,depth/2),(width/2,-depth/2),(-width/2,-depth/2)]
            rings.append([turn @ Vector((shift+w*t+x*(1+.42*z/depth),y,r+d*radius+z)) for x,z in corners])
        p.shell(rings,surface,planar_sides=True)
    blade(0,1,0,1,DARK)
    if l < 3:
        blade(-.13,.79,.139,.792,ARMOR)
    if l < 2:
        blade(.14,.199,.503,.088,SEAL)
        # A copper return follows the inside bend with collars at the terminals.
        path = [turn @ Vector((s+.025,y,r-d*.52)) for y,r,w,d,s in curve]
        conduit(p,path,.023,WIND)
        for at in [path[1],path[-2]]:
            p.tube(at,Y,[(-.023,.034),(.023,.034)],8,STEEL)
    if l == 0:
        for y,r,w,d,s in [curve[1],curve[-2]]:
            bolt(p,turn @ Vector((s-.22*w,y,r+d*.515)),turn @ Z,.013)
        for k in range(4):
            plate(p,turn @ Vector((-.09,-.505+k*.023,.606-k*.002)),(.073,.014,.022),DARK,0,yaw=angle)
    # The outer alignment vanes sit over the three strut roots.
    plate(p,turn @ Vector((.103,.544,.474)),(.111,.105,.114),DARK,.115 if l<2 else 0,yaw=angle)
    if l < 2:
        plate(p,turn @ Vector((.103,.587,.474)),(.087,.051,.097),ARMOR,.077,yaw=angle)
        plate(p,turn @ Vector((.103,.543,.536)),(.053,.013,.019),glow,0,yaw=angle)


def shield(p, glow):
    l = p.level
    n = [36,24,16,10][l]
    base = [(-.75,.597,SEAL),(-.719,.597,ARMOR),(-.706,.630,DARK),(-.675,.630,VENT),
            (-.612,.624,DARK),(-.607,.635,ARMOR),(-.586,.635,DARK),(-.557,.591,DARK),
            (-.557,.449,DARK),(-.496,.366,STEEL),(-.495,.340,DARK)]
    if l:
        base = [base[i] for i in ([0,2,3,5,7,8,9] if l < 3 else [0,3,7,9])]
    p.tube((0,0,0),Y,[(h,r) for h,r,_ in base],n,DARK,band_surfaces=[s for _,_,s in base])
    if l == 0:
        plate(p,(0,-.637,-.622),(.205,.092,.056),DARK,.06)
        p.badge((0,-.637,-.650),.166,"optic")
        for i in range(15):
            a = i*tau/15
            bolt(p,(.566*cos(a),-.557,.566*sin(a)),Y,.018)
    spindle(p, glow)
    for i in range(3):
        angle = i*tau/3+pi/6
        fin(p,angle,glow)
        if l < 2:
            turn = Matrix.Rotation(angle+pi/3,3,'Y')
            plate(p,turn @ Vector((0,-.632,.622)),(.182,.123,.063),DARK,.12,yaw=angle+pi/3)
            if l == 0:
                for x in [-.053,.053]:
                    p.tube(turn @ Vector((x,-.628,.653)),turn @ Z,
                           [(-.008,.032),(.014,.032),(.02,.024)],10,ARMOR,cap_surface=SEAL)


def element(p):
    l = p.level
    # The cut corner and offset cleft identify an intact fuel wafer even in silhouette.
    outline = [(-.14,.101),(.086,.101),(.147,.044),(.147,-.051),(.094,-.103),(-.105,-.103),(-.153,-.05),(-.153,.071)]
    p.panel((0,0,0),outline,[(0,.89),(.018,1),(.049,1),(.063,.88)] if l<2 else [(0,.92),(.055,1)],DARK)
    p.panel((0,0,0),outline,[(.022,1.014),(.039,1.014)],"current")
    if l<3:
        p.panel((0,0,0),outline,[(.058,.898),(.069,.829)],ARMOR)
        p.panel((0,0,0),outline,[(.068,.743),(.073,.705)],DARK)
    p.tube((0,0,0),Y,[(.054,.056),(.077,.056)],6,"current",smooth=False)
    if l < 2:
        p.tube((0,0,0),Y,[(.075,.039),(.084,.032)],6,ARMOR,smooth=False)
        p.tube((0,0,0),Y,[(.082,.024),(.086,.02)],6,"current",smooth=False)
        for side in (-1,1):
            for z in (-1,1):
                plate(p,(.071*side,.073,.029*z),(.089,.006,.01),"current",0,yaw=-side*z*.46)
                if l == 0:
                    plate(p,(.085*side,.074,.014*z),(.032,.006,.006),ARMOR,0,yaw=-side*z*.46)
            plate(p,(.139*side,.036,0),(.032,.066,.059),ARMOR,.17,.14 if l == 0 else 0)
            if l == 0:
                for j in range(4):
                    plate(p,(.104*side,.075,.012*j-.018),(.018,.007,.006),"current",0)


def shard(p):
    # The cleaved face shows the current inside a fractured dark casing.
    l = p.level
    def splinter(x, z, length, width, rise, skin, yaw):
        turn = Matrix.Rotation(yaw, 3, 'Y')
        cuts = [(-.46,.055,.04),(-.31,.72,.42),(.04,1,1),(.24,.71,.6),(.54,.015,.03)]
        if l >= 2:
            cuts = [cuts[i] for i in (0,2,4)]
        rings = []
        for t, scale, top in cuts:
            cross = [(-1,.38),(-.52,.92),(.25,1),(.93,.47),(.58,.04),(-.67,0)]
            if l == 3:
                cross = [(-1,.3),(.1,1),(.96,.38),(0,0)]
            rings.append([Vector((x,0,z)) + turn @ Vector((xx*width*scale, yy*rise*top, t*length)) for xx,yy in reversed(cross)])
        p.shell(rings,skin,planar_sides=True)
    splinter(0,0,.235,.051,.084,"current",.12)
    splinter(-.028,-.028,.154,.033,.064,DARK,-.173)
    if l<3:
        splinter(.034,-.02,.138,.023,.045,ARMOR,.33)
    if l<2:
        splinter(-.057,-.049,.117,.012,.03,"current",-.59)
        splinter(.006,-.058,.089,.018,.098,"current",.84)
    if l==0:
        splinter(.049,-.047,.081,.012,.018,DARK,.74)
        splinter(-.037,-.041,.121,.008,.077,ARMOR,-.18)


for name, fn in (("tek_generator",generator), ("tek_generator_lit",generator), ("tek_shield",shield), ("tek_shield_on",shield)):
    for level in range(4):
        mesh = Machine(level, FINISH)
        fn(mesh,"current" if name.endswith(("_lit","_on")) else "cold")
        mesh.build(name)
for name, fn in (("element",element), ("element_shard",shard)):
    for level in range(4):
        mesh = Prop(level, SWATCHES)
        fn(mesh)
        mesh.build(name, grounded=True)
