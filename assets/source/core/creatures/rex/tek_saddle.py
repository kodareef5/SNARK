"""Original articulated Rex riding armor, fitted against the bare rest skin in metres."""
import json
import math
from pathlib import Path

from tek_hardware import BROW, BLUE, EDGE, GLASS, GLOW, GRAPHITE, GRIP, HIP, HOUSING, PAD, SHOULDER, SILVER, STEEL, TAG, Shell

ROOT = Path(__file__).resolve().parent
SPINE = (0,3.8,.7)


class Die:
    """A pressed blank on a plane raked across the hide, in forward and vertical metres."""

    def __init__(self, mesh, side, bone, anchor, camber=0, sweep=0):
        self.m, self.side, self.bone = mesh, side, bone
        self.x, self.y, self.z = anchor
        self.camber, self.sweep = camber, sweep

    def at(self, z, y, inset=0):
        x = self.x + self.camber*(y-self.y) + self.sweep*(z-self.z) + inset
        return (self.side*x, y, z)

    def stamp(self, outline, mat, depth=.075, offset=0, rim=GRAPHITE):
        normal = (self.side,-self.camber,-self.sweep)
        self.m.solid([self.at(z,y,offset) for z,y in outline],normal,depth,mat,self.bone,rim)

    def lug(self, z, y, offset, radius=.048):
        if self.m.level == 2:
            return
        def ring(low, high, r, mat, sides):
            self.m.line([self.at(z,y,low),self.at(z,y,high)],r,mat,self.bone,sides)
        ring(offset,offset+.017,radius,GRAPHITE,10)
        ring(offset+.013,offset+.033,radius*.74,EDGE,6)
        if self.m.level == 0:
            ring(offset+.032,offset+.035,radius*.33,GRAPHITE,6)


def cowl(m, s):
    def shoe(rows):
        m.plate(s,rows,GRAPHITE,.050,.045,"skull",rim=STEEL)
    shoe([(3.48,3,15),(3.64,2,43),(3.94,2,54),(4.20,3,40),(4.54,8,30),(4.81,12,22)])
    shoe([(4.38,3,24),(4.59,2,41),(4.87,2,40),(5.21,4,25),(5.46,8,19)])
    # The folded roofs meet at a spine. Their outside return casts the shadow over the eye.
    m.box_rail(s,[(3.31,.34,5.76,.13,.045),(3.52,.28,5.76,.255,.16),
                  (3.94,.255,5.77,.245,.13),(4.35,.27,5.67,.22,.12),
                  (4.65,.31,5.57,.16,.083),(4.85,.32,5.48,.065,.032)],"skull",STEEL,SILVER)
    visor = Die(m,s,"skull",(.55,5.58,4.20),-.50,.065)
    visor.stamp([(3.34,5.92),(3.58,6.02),(4.04,5.91),(4.68,5.66),(4.91,5.47),
                 (4.53,5.48),(4.16,5.58),(3.83,5.54),(3.55,5.43),(3.49,5.67)],BROW,.135)
    visor.stamp([(3.55,5.87),(3.73,5.95),(4.08,5.84),(4.60,5.63),(4.72,5.55),
                 (4.14,5.72),(3.77,5.77),(3.59,5.71)],STEEL,.042,.145)
    visor.stamp([(3.72,5.64),(3.92,5.70),(4.29,5.63),(4.42,5.58),(4.10,5.62),
                 (3.83,5.60)],GRAPHITE,.025,.16)
    if m.level < 2:
        visor.stamp([(3.60,5.83),(3.70,5.86),(3.79,5.83),(3.67,5.79)],BLUE,.014,.199)
        visor.lug(3.59,5.62,.17,.052)
    # The flared eave follows the orbit down over the iris, then shears away from the nostril.
    lid=Die(m,s,"skull",(.64,5.43,4.58),-.21,.04)
    lid.stamp([(3.74,5.62),(4.01,5.69),(4.30,5.61),(4.55,5.53),(4.87,5.35),
               (5.01,5.21),(4.87,5.225),(4.61,5.285),(4.31,5.34),(4.03,5.36),
               (3.83,5.27),(3.82,5.45)],GRAPHITE,.070)
    lid.stamp([(3.85,5.61),(4.11,5.64),(4.47,5.54),(4.84,5.36),(4.99,5.22),
               (4.69,5.31),(4.30,5.39),(4.11,5.43),(3.92,5.42)],STEEL,.065,.072)
    lid.stamp([(4.06,5.48),(4.23,5.48),(4.67,5.36),(4.87,5.278),
               (4.63,5.34),(4.28,5.425),(4.09,5.445)],SILVER,.019,.144)
    # A forged pocket encloses the bony supraorbital boss between the roof and the visor lip.
    m.box_rail(s,[(4.06,.46,5.57,.12,.081),(4.28,.52,5.58,.21,.103),
                  (4.47,.56,5.59,.27,.126),(4.62,.55,5.54,.275,.134),
                  (4.76,.52,5.45,.238,.116),(4.88,.49,5.36,.166,.073),
                  (4.98,.49,5.295,.067,.036)],"skull",STEEL,SILVER)
    # A folded return ties the overhanging lip back to the crown at its heavy end.
    m.box_rail(s,[(3.77,.49,5.60,.10,.074),(3.86,.53,5.55,.12,.069),
                  (4.03,.55,5.51,.11,.064),(4.17,.57,5.49,.085,.047)],"skull",STEEL,STEEL)
    # These two skids bridge the nasal cartilage and turn down before the nostrils.
    m.box_rail(s,[(4.51,.31,5.52,.13,.079),(4.78,.27,5.47,.145,.095),
                  (5.13,.17,5.39,.115,.092),(5.46,.135,5.30,.085,.075),
                  (5.66,.116,5.19,.062,.035)],"skull",SILVER,STEEL)
    temple = Die(m,s,"skull",(.62,4.94,3.70),-.10,.10)
    temple.stamp([(3.29,5.49),(3.54,5.54),(3.83,5.39),(4.05,5.14),
                  (4.01,4.94),(3.83,4.82),(3.71,4.52),(3.49,4.49),(3.38,4.79)],GRAPHITE,.105)
    temple.stamp([(3.24,5.50),(3.50,5.52),(3.78,5.29),(3.91,5.10),(3.77,4.98),
                  (3.62,4.73),(3.48,4.69),(3.48,4.97),(3.35,5.08)],SILVER,.105,.115)
    temple.stamp([(3.47,5.31),(3.59,5.30),(3.78,5.11),(3.65,4.99),(3.55,5.04)],STEEL,.035,.229)
    temple.lug(3.59,5.17,.265,.085)
    m.plate(s,[(3.94,129,140),(4.08,120,149),(4.28,121,152),(4.55,137,152),
               (4.68,145,149)],GRAPHITE,.054,.043,"jaw",rim=STEEL)
    jaw = Die(m,s,"jaw",(.56,4.49,4.18),.22,.22)
    jaw.stamp([(3.99,4.61),(4.13,4.66),(4.34,4.55),(4.66,4.48),
               (4.51,4.39),(4.22,4.40),(4.06,4.30)],STEEL,.061)
    jaw.lug(4.12,4.51,.079,.050)


def dorsal(m,s):
    # Each keyed neck segment has a high trailing edge and an exposed shear gap ahead of it.
    for z,y,bone in [(2.53,4.84,"neck_1"),(2.81,4.96,"neck_1"),(3.09,5.24,"neck_2")]:
        m.plate(s,[(z,5,17),(z+.04,3,51),(z+.16,4,58),(z+.27,13,43)],
                GRAPHITE,.061,.043,region="trunk")
        m.box_rail(s,[(z-.11,.26,y+.30,.065,.050),(z-.02,.24,y+.29,.145,.116),
                      (z+.12,.22,y+.21,.19,.11),(z+.29,.23,y+.18,.14,.072)],
                   bone,SILVER,STEEL)
        tab=Die(m,s,bone,(.49,y+.04,z),-.54)
        tab.stamp([(z-.07,y+.27),(z+.11,y+.23),(z+.27,y+.11),(z+.21,y-.12),
                   (z+.04,y-.19),(z+.07,y-.03)],STEEL,.064)
    for z,y,bone in [(-2.13,4.31,"tail_2"),(-1.74,4.40,"tail_1"),(-1.38,4.50,"tail_1")]:
        m.plate(s,[(z,6,18),(z+.08,3,47),(z+.24,3,56),(z+.42,10,47)],
                GRAPHITE,.044,.042)
        m.box_rail(s,[(z-.18,.245,y+.22,.08,.043),(z-.08,.25,y+.23,.16,.093),
                      (z+.13,.25,y+.12,.18,.103),(z+.39,.23,y+.12,.134,.060)],
                   bone,STEEL,SILVER)


def flank(m,s):
    # The two flank castings carry separate pauldrons, leaving the pilot's knee and heel well exposed.
    z,y = -.05,4.02
    guard = Die(m,s,"pelvis",(1.16,y,z),-.245)

    def face(profile, mat, depth, offset):
        guard.stamp([(z+a*.92,y+b) for a,b in profile],mat,depth,offset)

    face([(-.78,.27),(-.63,.53),(.13,.59),(.63,.33),(.71,-.05),(.46,-.36),
          (.21,-.63),(.05,-.56),(-.25,-.67),(-.44,-.47),(-.68,-.39)],GRAPHITE,.116,0)
    face([(-.79,.33),(-.63,.53),(.14,.55),(.56,.33),(.65,.13),(.35,-.05),
          (-.25,-.14),(-.67,.06)],HIP,.105,.126)
    face([(-.73,.31),(-.54,.45),(.07,.47),(.33,.34),(.13,.29),
          (-.45,.28),(-.64,.19)],STEEL,.040,.242)
    face([(-.58,-.01),(-.35,-.14),(.30,-.06),(.52,.05),(.40,-.23),
          (.17,-.51),(-.02,-.39),(-.26,-.53),(-.37,-.32)],STEEL,.102,.128)
    face([(-.49,.16),(-.33,.25),(.18,.25),(.32,.17),(.21,.07),(-.39,.055)],GRAPHITE,.023,.243)
    for a in (-.32,-.14,.04):
        face([(a,.095),(a+.04,.207),(a+.115,.207),(a+.075,.094)],STEEL,.032,.271)
    if not m.level:
        for a,b in [(-.59,.38),(.43,.24),(-.22,-.26)]:
            guard.lug(z+a*.92,y+b,.283 if b>0 else .235)
    # A diagonal load path from the shoulder mount ends in a pinned rocker above the forelimb.
    chest=Die(m,s,"chest",(1.10,4.10,1.8),-.20)
    chest.stamp([(.99,4.23),(1.32,4.53),(1.73,4.66),(2.23,4.51),(2.37,4.24),
                 (2.24,3.93),(1.89,3.44),(1.61,3.37),(1.32,3.59),(1.15,3.91)],
                GRAPHITE,.111)
    chest.stamp([(1.10,4.24),(1.40,4.51),(1.79,4.55),(2.13,4.37),
                 (2.11,4.23),(1.89,4.11),(1.69,4.17),(1.34,3.78),(1.22,3.83)],
                SHOULDER,.099,.119)
    chest.stamp([(1.31,3.93),(1.62,4.31),(1.83,4.37),(2.04,4.32),
                 (1.91,4.20),(1.71,4.23),(1.38,3.84)],STEEL,.036,.226)
    chest.stamp([(1.43,3.68),(1.71,4.02),(2.23,4.35),(2.34,4.25),
                 (2.19,3.96),(1.82,3.49),(1.58,3.46)],STEEL,.106,.122)
    chest.stamp([(1.64,3.65),(1.76,3.87),(2.13,4.16),(2.23,4.17),
                 (2.12,4.01),(1.79,3.65)],SILVER,.048,.231)
    chest.stamp([(1.72,3.72),(1.81,3.85),(2.01,4.00),(2.06,3.995),
                 (1.90,3.84),(1.78,3.72)],BLUE,.018,.29)
    chest.lug(1.52,4.31,.263,.069)
    chest.lug(1.65,3.61,.24,.105)
    # A scissored bridge behind the stirrup shows how the weight gets back into the tree.
    bridge=Die(m,s,"spine",(1.11,4.30,.72),-.30,-.09)
    bridge.stamp([(.19,4.51),(.36,4.64),(.63,4.61),(1.39,4.02),(1.44,3.91),
                  (1.28,3.84),(.51,4.37),(.26,4.37)],STEEL,.093)
    bridge.stamp([(.55,4.13),(.64,4.27),(.97,4.30),(1.43,4.54),
                  (1.48,4.40),(1.06,4.11),(.71,4.04)],GRAPHITE,.062)
    bridge.lug(.48,4.49,.101,.071)
    bridge.lug(1.28,3.99,.105,.063)


def deck(m,s):
    # Tall box flanges break the dorsal outline fore and aft of the rider.
    for x,sections,bone in [
        (.69,[(-1.29,4.86,.08,.06),(-1.09,4.89,.24,.20),(-.65,4.89,.28,.22),
              (.04,4.82,.29,.17),(.37,4.76,.18,.105)],"pelvis"),
        (.61,[(1.52,5.23,.11,.055),(1.66,5.26,.21,.16),(2.03,5.13,.27,.21),
              (2.43,4.99,.23,.17),(2.61,4.86,.12,.075)],"chest")]:
        m.box_rail(s,[(z,x,y,w,h) for z,y,w,h in sections],bone,STEEL,SILVER)
        z0,y0=sections[0][:2]
        skirt=Die(m,s,bone,(x+.21,y0,z0),-.21)
        skirt.stamp([(z0-.10,y0+.26),(z0+.05,y0+.29),(z0+.48,y0+.13),(z0+.66,y0+.01),
                     (z0+.44,y0-.09),(z0+.06,y0+.02),(z0-.11,y0+.12)],SILVER,.095)
        # Back-swept hollow-section impact rail, with a flat sacrificial nose.
        m.box_rail(s,[(z0-.20,x+.095,y0+.36,.065,.044),(z0-.08,x+.092,y0+.32,.116,.088),
                      (z0+.19,x+.07,y0+.21,.125,.138),(z0+.52,x+.035,y0+.067,.096,.099),
                      (z0+.63,x,y0+.012,.065,.052)],bone,STEEL,SILVER)
        if m.level < 2:
            skirt.stamp([(z0+.01,y0+.18),(z0+.10,y0+.18),(z0+.24,y0+.12),(z0+.11,y0+.11)],
                        BLUE,.024,.111)
            skirt.lug(z0+.37,y0+.025,.117)
    m.plate(s,[(-1.30,3,25),(-.97,3,49),(-.49,2,55),(.02,2,54),(.39,8,38)],
            GRAPHITE,.043,.062)
    m.plate(s,[(1.41,7,24),(1.68,2,48),(2.11,2,64),(2.48,4,52),(2.66,8,24)],
            GRAPHITE,.041,.062)
    # The rear glacis overhangs the tail, with a rib down each half of its folded roof.
    m.box_rail(s,[(-1.40,.17,4.63,.065,.047),(-1.13,.23,4.71,.205,.12),
                  (-.41,.26,4.82,.217,.115),(.12,.25,4.88,.188,.107),
                  (.34,.23,4.92,.13,.064)],"pelvis",SILVER,STEEL)


def armor(m,s):
    dorsal(m,s)
    deck(m,s)
    flank(m,s)
    # Ribbed underplates clear the little arms throughout the walk and recoil.
    for z in (1.05,1.39,1.73):
        m.plate(s,[(z,98,118),(z+.09,91,126),(z+.23,93,136),(z+.36,111,138)],
                STEEL,.061,.068,region="trunk",rim=GRAPHITE)
    m.plate(s,[(2.20,62,77),(2.45,60,100),(2.74,68,123),(3.08,90,147),
               (3.27,115,155)],GRAPHITE,.072,.078,region="trunk",rim=STEEL)
    fork=Die(m,s,"chest",(.88,4.10,2.50),-.07,-.38)
    fork.stamp([(2.19,4.65),(2.42,4.64),(2.74,4.30),(3.14,3.77),(3.23,3.49),
                (3.11,3.51),(2.69,3.81),(2.37,4.17),(2.13,4.37)],SILVER,.115)
    fork.stamp([(2.34,4.51),(2.48,4.43),(2.84,3.98),(3.10,3.67),(2.77,3.89),
                (2.50,4.18)],STEEL,.044,.126)
    fork.lug(2.42,4.38,.18,.059)


def optic(m, side, x, y):
    # The retaining ring stands proud of the recessed glass and its luminous core.
    sides = (28, 16, 6)[m.level]
    profile = [
        (.138, .119, 3.594, GRAPHITE), (.138, .119, 3.618, STEEL),
        (.127, .110, 3.641, EDGE), (.112, .097, 3.641, STEEL),
        (.106, .092, 3.630, GRIP), (.103, .089, 3.614, GRAPHITE),
        (.099, .085, 3.616, GLASS), (.085, .074, 3.626, GLASS),
        (.059, .050, 3.630, GLASS), (.042, .036, 3.624, GLASS),
        (.036, .031, 3.616, GRAPHITE), (.030, .026, 3.620, GLOW),
    ]
    if m.level == 2:
        profile = [profile[i] for i in (0, 2, 5, 8, 11)]
    rings, coords = [], []
    for width, height, z, _ in profile:
        row, uv = [], []
        for k in range(sides):
            angle = math.tau*k/sides
            dx = width*math.copysign(abs(math.cos(angle))**.84, math.cos(angle))
            dy = height*math.copysign(abs(math.sin(angle))**.84, math.sin(angle))
            row.append(m.point((side*x+dx, y+dy, z), "chest"))
            uv.append((.5+dx/.21, .5+dy/.18))
        rings.append(row)
        coords.append(uv)
    cap_uv = [(.5+.46*math.cos(k*math.tau/sides), .5+.46*math.sin(k*math.tau/sides)) for k in range(sides)]
    m.face(rings[0][::-1], GRAPHITE, cap_uv[::-1])
    for row in range(1,len(rings)):
        finish = profile[row][3]
        for k in range(sides):
            n = (k+1) % sides
            uv = [coords[row-1][k], coords[row-1][n], coords[row][n], coords[row][k]] if finish == GLASS else [
                (k/sides,0), ((k+1)/sides,0), ((k+1)/sides,1), (k/sides,1)]
            m.face((rings[row-1][k],rings[row-1][n],rings[row][n],rings[row][k]), finish, uv, finish == GLASS)
    m.face(rings[-1], GLOW, cap_uv)


def projector(m,s):
    x,y=1.23,4.57
    def rail(rows,mat,rim=STEEL):
        m.box_rail(s,[(z,x+ox,y+oy,w,h) for z,ox,oy,w,h in rows],"chest",mat,rim)
    # The two hard stops and their gussets carry the load into the chest.
    for z in (1.86,2.32):
        m.line([(s*.69,4.58,z+.10),(s*.93,4.39,z),(s*1.23,4.48,z)],.119,GRAPHITE,"chest",8)
        m.line([(s*.80,4.68,z+.13),(s*1.08,4.57,z+.06),(s*1.23,4.54,z+.04)],.070,STEEL,"chest",8)
    rail([(1.35,0,.04,.15,.12),(1.54,0,.04,.248,.226),(2.41,0,.025,.252,.22),
          (2.67,0,0,.19,.18),(3.43,0,0,.129,.12)],GRAPHITE)
    rail([(1.39,0,.18,.14,.068),(1.59,0,.215,.239,.119),(2.05,0,.22,.239,.116),
          (2.34,0,.17,.227,.117),(2.55,0,.105,.145,.075)],SILVER,STEEL)
    rail([(2.47,0,0,.155,.145),(2.68,0,0,.181,.163),(3.32,0,0,.148,.143)],STEEL)
    for z in (2.71,2.84,2.97):
        rail([(z,0,0,.174,.167),(z+.041,0,0,.181,.172),(z+.072,0,0,.170,.160)],GRAPHITE,STEEL)
    rail([(3.10,0,.011,.147,.137),(3.29,0,.013,.228,.184),(3.48,0,.013,.228,.184),
          (3.57,0,0,.19,.165)],SILVER,STEEL)
    rail([(3.55,0,0,.184,.156),(3.601,0,0,.175,.148)],GRAPHITE)
    optic(m,s,x,y)
    cheek=Die(m,s,"chest",(1.47,y,2.0))
    cheek.stamp([(1.30,4.78),(1.48,4.88),(1.92,4.88),(2.19,4.73),(2.65,4.69),
                 (2.96,4.48),(2.58,4.48),(2.38,4.40),(1.49,4.40),(1.36,4.47)],HOUSING,.088)
    cheek.stamp([(1.39,4.75),(1.54,4.81),(1.84,4.81),(2.05,4.71),(1.92,4.67),(1.45,4.67)],SILVER,.043,.098)
    cheek.stamp([(1.54,4.57),(1.64,4.62),(2.20,4.62),(2.37,4.52),(1.58,4.52)],
                GRAPHITE,.033,.100)
    for n in range(3):
        z=1.65+n*.14
        cheek.stamp([(z,4.55),(z+.046,4.60),(z+.104,4.60),(z+.064,4.55)],
                    BLUE if n==0 else STEEL,.019,.14)
    if m.level == 0:
        # The little data plate reads from the outside of either mirrored housing.
        zmid, ymid = 1.72, 4.75
        plaque = [cheek.at(zmid+s*dz,ymid+dy,.15) for dz,dy in
                  [(.201,.075),(-.201,.075),(-.201,-.075),(.201,-.075)]]
        m.solid(plaque,(s,0,0),.020,TAG,"chest",STEEL,[(0,0),(0,1),(1,1),(1,0)])
    # Split cheek forks overhang the aperture without blocking its central ray.
    for sign in (-1,1):
        shroud=Die(m,s,"chest",(x+sign*.192,y,3.4))
        shroud.stamp([(3.18,4.66),(3.36,4.73),(3.62,4.72),(3.71,4.65),
                      (3.58,4.59),(3.55,4.47),(3.37,4.48),(3.26,4.55)],STEEL,.043)
    cheek.lug(1.51,4.55,.147,.045)
    cheek.lug(2.45,4.59,.101,.045)

def cockpit(m):
    # The pan and control frame follow the same spine as the rider's contact solver.
    def cushion(rows, mat):
        m.axis(1,0,5.025,rows,mat,"spine",16,.58)
    cushion([(.37,.225,.08, .005),(.45,.43,.115,-.013),(.67,.446,.121,-.049),
             (.97,.365,.090,-.066),(1.24,.306,.075,-.047),(1.44,.205,.079,-.030),
             (1.52,.100,.046,-.009)],GRAPHITE)
    cushion([(.43,.234,.071,.103),(.49,.385,.087,.066),(.63,.359,.085,.010),
             (.83,.314,.071,-.042),(1.00,.25,.061,-.061),(1.20,.215,.065,-.047),
             (1.34,.137,.047,.007)],PAD)
    cushion([(.36,.241,.046,.146),(.42,.315,.053,.149),(.49,.35,.029,.123)],STEEL)
    rider=json.loads((ROOT/"ref/rider.json").read_text())
    for s,label in ((1,"l"),(-1,"r")):
        def xyz(name):
            return tuple(a+b for a,b in zip(SPINE,rider[name+"_"+label]))
        gx,gy,gz=xyz("grip")
        x,y,z=xyz("sole")
        for off in (-.102,.103):
            m.line([(s*.374,4.935,z+off-.15),(s*.59,4.81,z+off-.10),
                    (x, y-.062,z+off)],.048,STEEL,"spine",8)
        board=[(x+s*dx,y-.052,z+dz) for dx,dz in [(-.15,-.13),(-.13,-.182),(.105,-.182),
               (.16,-.086),(.152,.14),(.098,.174),(-.117,.174),(-.15,.095)]]
        m.solid(board,(0,1,0),.048,GRAPHITE,"spine",EDGE)
        for dz in (-.089,-.02,.048,.112):
            m.line([(x-s*.104,y-.017,z+dz),(x+s*.107,y-.017,z+dz)],.018,GRIP,"spine",8)
        m.line([(s*.195,4.991,1.18),(s*.209,5.075,1.219),(gx,gy-.09,gz-.079),
                (gx,gy,gz),(gx,gy-.018,gz+.10),(s*.165,4.998,1.51)],.028,EDGE,"spine")
        m.line([(gx,gy-.078,gz-.069),(gx,gy,gz),(gx,gy-.011,gz+.081)],.031,GRIP,"spine",12)
        for dz in (-.049,.048):
            m.line([(gx,gy-.021,gz+dz),(gx,gy-.017,gz+dz+.010)],.034,STEEL,"spine")
        m.line([(gx+s*.018,gy-.03,gz-.071),(gx+s*.07,gy-.067,gz-.018),
                (gx+s*.062,gy-.053,gz+.064)],.013,EDGE,"spine",8)
        m.solid([(s*.13,5.019,1.49),(s*.22,5.033,1.51),(s*.181,5.03,1.65),
                 (s*.073,5.027,1.67)],(0,1,0),.038,BLUE,"spine")
        m.line([(s*.091,5.072,1.62),(s*.165,5.072,1.59)],.014,GLOW,"spine",8)


def build():
    for level in range(3):
        m=Shell(level)
        for s in (-1,1):
            armor(m,s)
            cowl(m,s)
            projector(m,s)
        cockpit(m)
        obj=m.object()
        print(f"Rex Tek saddle level {level}: {len(obj.data.polygons)} polygons fitted to the native rig")


if __name__ == "__main__":
    build()
