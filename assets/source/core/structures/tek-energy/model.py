"""Closed, metre-scale Tek machines with hand-authored distance silhouettes."""
from math import cos, pi, radians, sin, tau
from pathlib import Path
import sys

from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent / "items"))
from hand_geometry import Prop, X, Y, Z, rounded_outline

DARK, ARMOR = "graphite", "alloy"
SWATCHES = {
    DARK: (0.48, (35, 45, 60)),
    ARMOR: (0.42, (170, 190, 203)),
    "current": (0.26, (43, 218, 218)),
    "cold": (0.26, (17, 95, 95)),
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


def ribbon(p, centre, inner, outer, depth, start, end, steps, skin, upright=False, chamfer=0):
    """A section of the field coil or projection crown, swept along its arc."""
    cross = [(inner,-depth),(outer,-depth),(outer,depth),(inner,depth)]
    if chamfer:
        t = min(chamfer, depth*.8, (outer-inner)*.4)
        cross = [(inner,-depth+t),(inner+t,-depth),(outer-t,-depth),(outer,-depth+t),
                 (outer,depth-t),(outer-t,depth),(inner+t,depth),(inner,depth-t)]
    path = []
    for i in range(steps+1):
        a = start + (end-start)*i/steps
        ring = [(r*cos(a), r*sin(a), -z) if upright else (r*cos(a), z, r*sin(a)) for r, z in cross]
        path.append([Vector(centre) + Vector(pt) for pt in ring])
    p.shell(path, skin, planar_sides=True)


def foot(p, glow, span):
    l = p.level
    rim = 0.075 if l < 2 else 0
    clip = 0.24 if l < 3 else 0.21
    plate(p, (0, -.643, 0), (span, .214, 1.23), DARK, clip, rim)
    if l < 3:
        plate(p, (0, -.535, 0), (span*.96, .062, 1.18), glow, clip)
    plate(p, (0, -.443, 0), (span*.98, .166, 1.20), ARMOR, clip, rim)
    if l < 2:
        for side in (-1, 1):
            for end in (-1, 1):
                plate(p, (side*(span/2-.172), -.60, end*.433), (.30,.296,.34), DARK, .15, rim if l==0 else 0, -side*end*.29)
                if l == 0:
                    plate(p, (side*(span/2-.172), -.52, end*.435), (.329,.109,.36), ARMOR, .18, .09, -side*end*.29)
        for end in (-1,1):
            plate(p, (0,-.587,end*.606), (.593,.18,.045), DARK, 0)
            for i in range(-2,3):
                plate(p, (i*.102,-.584,end*.631), (.042,.099,.012), glow, 0, roll=(1 if i<0 else -1)*.38)


def generator(p, glow):
    l = p.level
    foot(p, glow, 1.45)
    rim = .09 if l < 2 else 0
    n = [24,16,12,8][l]
    # The armoured arch is open below, with a second, thinner return conductor.
    hub = (0,.018,0)
    a, b = radians(-22), radians(202)
    if l < 3:
        ribbon(p,hub,.465,.664,.136,a,b,n,DARK,True,.028 if l < 2 else 0)
    ribbon(p,hub,.438,.485 if l < 3 else .551,.146,a,b,n,glow,True)
    if l < 2:
        ribbon(p,hub,.386,.409,.045,radians(-11),radians(191),n,glow,True)
    count = [9,7,5,1][l]
    for i in range(count):
        start = a + (b-a)*i/count
        end = a + (b-a)*(i+1)/count
        gap = [.034,.026,.017,0][l]
        height = .725 if i == count//2 else .704
        steps = [3,2,2,8][l]
        ribbon(p,hub,.542,height,.181,start+gap,end-gap,steps,ARMOR,True,.036 if l == 0 else 0)
        if l == 0:
            mid = (start+end)/2
            ribbon(p,hub,.57,height+.007,.194,mid-.052,mid+.052,1,DARK,True)
            ribbon(p,hub,.602,height+.011,.199,mid-.019,mid+.019,1,glow,True)
    # Twin jaw plates bracket the suspended core, facing both approaches.
    for side in (-1, 1):
        if l < 3:
            plate(p,(.49*side,-.248,0),(.304,.507,.635),DARK,.21,rim,roll=-side*.46)
        plate(p,(.52*side,-.205,0),(.257,.384,.717),ARMOR,.2 if l<3 else 0,rim,roll=-side*.46)
        if l < 3:
            plate(p,(.51*side,-.19,0),(.058,.283,.731),glow,0,roll=-side*.46)
        if l == 0:
            for dent in range(3):
                plate(p,(.448*side+dent*.038*side,-.288+dent*.072,0),(.177,.027,.743),DARK,0,roll=-side*.46)
        if l < 2:
            for end in (-1,1):
                # Swept wing roots and silver side blades break up the broadside silhouette.
                plate(p,(.424*side,-.214,end*.38),(.077,.589,.165),ARMOR,.22, .08 if l==0 else 0, roll=-side*.64)
                plate(p,(.474*side,-.161,end*.47),(.046,.307,.036),glow,0,roll=-side*.64)
                if l==0:
                    for k in range(3):
                        plate(p,((.467-.035*k)*side,-.225+k*.045,end*(.429+.037*k)),(.087,.027,.228), DARK,0,0,-end*side*.44,-side*.47)
                plate(p,(.335*side,-.29,end*.41),(.16,.235,.317),DARK,.21,rim if l==0 else 0,roll=-side*.5)
    # The narrow pole is visually separate from the inner arc at every level.
    p.tube((0,0,0),Y,[(-.41,.35),(-.284,.317),(-.208,.163)],n,DARK,smooth=False)
    if l < 3:
        p.tube((0,0,0),Y,[(-.275,.299),(-.235,.236)],n,glow,smooth=False)
    p.tube((0,0,0),Y,[(-.173,.036),(.055,.164),(.298,.028)],8 if l < 2 else 5,glow,smooth=False)
    if l < 3:
        p.tube((0,0,0),Y,[(-.209,.124),(-.134,.158),(-.081,.109)],8,ARMOR,smooth=False)
    if l < 2:
        p.tube((0,0,0),Y,[(.193,.109),(.235,.154),(.296,.061)],8,ARMOR,smooth=False)
        for i in range(8):
            angle = i*tau/8
            plate(p,(.199*sin(angle),-.093,.199*cos(angle)),(.064,.199,.05),DARK,0,yaw=angle,roll=.25)
        if l == 0:
            for i in range(8):
                angle = i*tau/8
                plate(p,(.19*sin(angle),-.05,.19*cos(angle)),(.031,.181,.025),glow,0,yaw=angle,roll=.24)


def shield(p, glow):
    l = p.level
    foot(p,glow,1.366)
    n = [24,16,10,6][l]
    stem = [(-.397,.489),(-.231,.41),(-.113,.265),(.353,.234),(.489,.401),(.59,.426)]
    if l >= 2:
        stem = [stem[i] for i in (0,2,3,5)]
    p.tube((0,0,0),Y,stem,n,DARK,smooth=False)
    p.tube((0,0,0),Y,[(-.213,.407),(-.154,.35)],n,glow,smooth=False)
    # Four swept talons leave a clear bore above the lens.
    for i in range(4):
        angle = pi/4+i*pi/2
        x,z = sin(angle),cos(angle)
        bevel = .115 if l == 0 else 0
        plate(p,(.312*x,.099,.312*z),(.242,.72,.13),ARMOR,.24 if l < 2 else 0,bevel,angle)
        if l < 3:
            plate(p,(.376*x,.12,.376*z),(.098,.495,.038),DARK,0,0,angle)
            plate(p,(.396*x,.155,.396*z),(.048,.324,.017),glow,0,0,angle)
        if l < 2:
            plate(p,(.44*x,-.253,.44*z),(.347,.32,.236),ARMOR,.19,bevel,angle)
            plate(p,(.452*x,-.237,.452*z),(.356,.062,.244),DARK,.19,0,angle)
        if l == 0:
            for j in range(3):
                rr = .431 + j*.023
                plate(p,(rr*x,.075+j*.106,rr*z),(.218,.164,.051),DARK,.16,.11,angle,.4)
                plate(p,((rr+.02)*x,.064+j*.106,(rr+.02)*z),(.182,.11,.037),ARMOR,.18,.13,angle,.4)
    if l < 2:
        for y in (-.03,.098,.226):
            p.tube((0,y,0),Y,[(-.025,.276),(.025,.276)],12,glow,smooth=False)
    disk = [(.422,.36),(.485,.527),(.589,.546),(.656,.397)]
    p.tube((0,0,0),Y,disk if l<2 else [(.441,.374),(.635,.535)],n,DARK,smooth=False)
    p.tube((0,0,0),Y,[(.51,.55),(.557,.555)],n,glow,smooth=False)
    p.tube((0,0,0),Y,[(.618,.24),(.664,.243),(.711,.151)],n if l < 2 else 6,glow,smooth=False)
    petals = [8,8,6,4][l]
    for i in range(petals):
        a, b = (i+.052)*tau/petals, (i+.948)*tau/petals
        ribbon(p,(0,.641,0),.304,.59,.096,a,b,[3,2,2,1][l],ARMOR,False,.034 if l==0 else 0)
        if l < 2:
            mid = (a+b)*.5
            ribbon(p,(0,.663,0),.349,.593,.079,mid-.101,mid+.101,1,DARK)
            if l==0:
                ribbon(p,(0,.678,0),.39,.597,.069,mid-.039,mid+.039,1,glow)
    if l < 2:
        p.tube((0,0,0),Y,[(.648,.285),(.743,.285),(.743,.25),(.648,.25)],n,glow,closed=True)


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
        mesh = Prop(level, SWATCHES)
        fn(mesh,"current" if name.endswith(("_lit","_on")) else "cold")
        mesh.build(name)
for name, fn in (("element",element), ("element_shard",shard)):
    for level in range(4):
        mesh = Prop(level, SWATCHES)
        fn(mesh)
        mesh.build(name, grounded=True)
