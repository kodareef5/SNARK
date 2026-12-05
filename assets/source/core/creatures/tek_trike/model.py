"""Armored Trike with a layered frontal shield and rigid load-bearing horn sockets."""
from math import cos, sin
from pathlib import Path
import runpy
import sys

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent))
sys.path.insert(0,str(HERE.parent/'trike'))
from plan import HORNS, NASAL, GROUND
from tek_castings import (Machine, between, bogie, v, IRON, ENAMEL, SKID, INLAY, RIM,
                          STEEL, COPPER, BELT, VENT, SERVICE, BLACK, PLATE, GLASS, LIGHT)

host=runpy.run_path(str(HERE.parent/'trike'/'rig.py'))
rig=host['build']()


def torso(m):
    rings=[(-2.09,1.93,.57,.69),(-1.73,1.96,.88,.88),(-1.35,1.96,1.00,.98),
           (-.82,1.96,1.04,1.07),(-.29,1.95,1.06,1.07),(.18,1.92,1.08,.99),
           (.62,1.87,.93,.86),(1.10,1.87,.66,.67),(1.44,1.87,.46,.44)]
    def fit(z):
        for a,b in zip(rings,rings[1:]):
            if z<=b[0]:
                t=(z-a[0])/(b[0]-a[0])
                return [a[i]+t*(b[i]-a[i]) for i in range(1,4)]
        return rings[-1][1:]
    cross=[(-.23,.99),(.23,.99),(.60,.79),(.89,.51),(1,.14),(.97,-.37),(.70,-.70),
           (.26,-.93),(-.26,-.93),(-.70,-.70),(-.97,-.37),(-1,.14),(-.89,.51),(-.60,.79)]
    bays=[(-2.07,-1.32,'pelvis'),(-1.41,-.59,'pelvis'),(-.67,.07,'body'),(-.01,.77,'chest'),(.64,1.40,'chest')]
    for i,(lo,hi,bone) in enumerate(bays):
        rows=[]
        for t,s in [(0,.94),(.15,1),(.83,1),(1,.97)]:
            z=lo+(hi-lo)*t
            y,w,h=fit(z)
            rows.append([(x*w*s,y+a*h*s,z) for x,a in cross])
        m.loft(bone,rows,IRON,sides=lambda j,k: SKID if k in range(4,10) else IRON)
        for side in (-1,1):
            def point(u,angle,lift=.0):
                z=lo+(hi-lo)*u
                y,w,h=fit(z)
                return (side*(w+lift)*sin(angle),y+(h+lift)*cos(angle),z)
            top=[(.01,.18),(.62,.13),(.91,.41),(1,.88),(.82,1.16),(.23,1.10),(-.05,.81)]
            m.casting(bone,[point(u,t,.018) for u,t in top],(side*.042,.041,0),
                      PLATE if i in (1,4) else ENAMEL,bevel=.045)
            lower=[(-.04,1.13),(.38,1.05),(.87,1.18),(1,1.46),(.58,2.13),(.23,2.11),(-.14,1.61)]
            m.casting(bone,[point(u,t,.046) for u,t in lower],(side*.068,0,0),SKID,bevel=.08)
            if i in (0,2,3):
                inlet=[(.06,1.24),(.32,1.16),(.73,1.24),(.65,1.58),(.20,1.77),(.05,1.60)]
                m.casting(bone,[point(u,t,.135) for u,t in inlet],(side*.012,0,0),VENT,edge=BLACK)
                if m.level<2:
                    for n in range(4):
                        off=.16+n*.122
                        m.rod(bone, point(off,1.59-.035*n,.166),point(off+.05,1.25,.166),.024,STEEL,n=8)
    # The saddle tree bears on the broad longitudinal shoulder deck.
    m.casting('chest',[(-.31,2.93,-.66),(.31,2.93,-.66),(.50,2.87,-.39),(.46,2.90,.15),
              (.29,2.92,.28),(-.29,2.92,.28),(-.46,2.90,.15),(-.50,2.87,-.39)],(0,.072,0),BELT,edge=SKID)


def head(m):
    m.shaft('neck',(0,1.88,.73),(0,1.92,1.77),[(0,.54,.47),(.25,.60,.50),
            (.59,.58,.46),(1,.43,.40)],IRON,n=12)
    m.shaft('skull',(0,1.96,1.50),(0,1.49,3.19),[(0,.49,.41),(.22,.64,.41),
            (.48,.54,.33),(.74,.39,.29),(.93,.30,.21),(1,.215,.145)],ENAMEL,n=14)
    m.shaft('jaw',m.joint('jaw'),(0,1.34,3.16),[(0,.24,.17),(.22,.43,.20),(.59,.38,.15),
            (.87,.28,.136),(1,.206,.087)],SKID,n=10)
    for side,label in [(-1,'r'),(1,'l')]:
        bone='frill_'+label
        def shield(u,h,offset=0):
            return (side*u, h, 1.93-(h-1.77)*.58-u*.22+offset)
        outline=[(.02,2.05),(.11,2.84),(.27,3.03),(.45,3.10),(.58,3.01),
                 (.79,3.10),(.98,2.97),(.99,2.84),(1.20,2.81),(1.27,2.60),
                 (1.15,2.27),(.93,2.10),(.64,1.95),(.30,1.92)]
        m.casting(bone,[shield(u,h,-.24) for u,h in outline],(0,-.015,.33),IRON,bevel=.045,edge=RIM)
        # Two deep buttresses join each brow bearing to the crown and its shoulder.
        for u,h in [(.48,2.94),(.95,2.72)]:
            root=shield(.43,2.17,.10)
            end=shield(u,h,-.18)
            m.shaft(bone,root,end,[(0,.108,.16),(.27,.143,.164),(.78,.105,.108),(1,.065,.09)],SKID,n=8)
            m.piston(bone,shield(.51,2.01,-.30),shield(u,h,-.25),.073)
        # Three overlapping banks radiate from the root of each horn.
        banks=[[(.11,2.24),(.15,2.81),(.29,2.99),(.42,3.035),(.50,2.89),(.42,2.49),(.29,2.28)],
               [(.34,2.23),(.43,2.60),(.59,2.91),(.78,3.025),(.92,2.96),(.89,2.71),(.65,2.39),(.49,2.24)],
               [(.50,2.17),(.72,2.40),(1.0,2.71),(1.16,2.72),(1.20,2.55),(1.08,2.32),(.81,2.16)]]
        for i,outline in enumerate(banks):
            m.casting(bone,[shield(u,h,.070) for u,h in outline],(side*.01,.025,.068),
                      [ENAMEL,PLATE,ENAMEL][i],bevel=.06)
            if m.level==0:
                for u,h in (outline[1],outline[-2]):
                    p=shield(u,h,.148)
                    m.rod(bone,p,v(p)+v((0,.004,.018)),.028,BLACK,n=6)
        m.rod(bone,shield(.36,2.39,.117),shield(.50,2.80,.114),.030,COPPER)
        m.rod(bone,shield(.69,2.39,.123),shield(.89,2.66,.125),.016,LIGHT)
        for z,y,tile,depth,w in [(2.01,2.04,BLACK,.584,.240),(2.045,2.053,GLASS,.624,.16),
                                    (2.057,2.059,LIGHT,.650,.087)]:
            poly=[(z-w*.88,y-.03),(z-w*.60,y+.078),(z+w*.58,y+.064),(z+w,y+.006),(z+w*.22,y-.047)]
            m.cheek('skull',side,depth,poly,(.032 if tile!=LIGHT else .009),tile,edge=SKID)
        m.cheek('skull',side,.515,[(1.66,2.04),(1.77,2.23),(2.03,2.29),(2.48,2.13),
                (2.52,2.035),(2.20,2.055),(1.95,2.14),(1.78,2.00)],.105,ENAMEL)
        m.cheek('skull',side,.453,[(1.70,1.80),(1.91,1.90),(2.35,1.83),(2.63,1.65),
                (2.46,1.60),(2.07,1.67),(1.83,1.62)],.080,PLATE)
        nose=[(2.28,1.91),(2.48,1.96),(2.93,1.75),(3.14,1.65),(3.16,1.42),
              (3.00,1.35),(2.69,1.44),(2.40,1.57)]
        m.cheek('skull',side,lambda z,y:.40-.19*(z-2.28),nose,.085,SKID,edge=RIM)
        m.cheek('skull',side,lambda z,y:.48-.19*(z-2.28),[(2.44,1.84),(2.60,1.87),(2.91,1.70),
                  (3.00,1.59),(2.89,1.57),(2.60,1.68)],.035,ENAMEL)
        for i in range(3):
            z=2.61+.086*i
            m.cheek('skull',side,lambda z,y:.524-.19*(z-2.28),[(z-.025,1.78-.034*i),(z+.012,1.79-.034*i),
                    (z+.07,1.70-.034*i),(z+.02,1.695-.034*i)],.011,BLACK)
        m.cheek('jaw',side,.31,[(1.94,1.65),(2.14,1.72),(2.58,1.59),(2.80,1.43),
                    (2.74,1.32),(2.46,1.29),(2.08,1.40)],.09,SKID)
        m.piston('jaw',(side*.29,1.59,1.95),(side*.32,1.52,2.57),.055)
    for horn,layout,side in [('horn_l',HORNS,1),('horn_r',HORNS,-1),('horn_nose',NASAL,1)]:
        points=[(v((side*p[0],p[1]-GROUND,p[2])),r) for p,r in layout]
        start=points[0][0]
        axis=(points[1][0]-start).normalized()
        m.shaft(horn,start-axis*.13,start+axis*.21,[(0,.20,.20),(.22,.23,.23),(.68,.22,.22),
                (1,.163,.163)],COPPER,n=14,sides=lambda j,k: IRON if j==0 else RIM if j==2 else COPPER)
        if horn!='horn_nose':
            m.shaft(horn,start+axis*.18,start+axis*.36,[(0,.179,.178),(.21,.184,.181),
                    (.77,.164,.165),(1,.14,.143)],SKID,n=12,sides=lambda j,k: COPPER if j==1 and k%3==0 else SKID)
        # Successive horn rings share a section, keeping the tapered point continuous.
        rows=[]
        from tek_castings import ellipse
        for i,(p,radius) in enumerate(points):
            tangent=(points[min(len(points)-1,i+1)][0]-points[max(0,i-1)][0]).normalized()
            sidevec=v((1,0,0))
            sidevec=(sidevec-tangent*tangent.dot(sidevec)).normalized()
            up=tangent.cross(sidevec)
            rows.append([p+(sidevec*a+up*b)*radius for a,b in ellipse(10)])
        m.loft(horn,rows,STEEL,sides=lambda j,k: SKID if k==5 else RIM if k==2 else STEEL)


def tail(m):
    for i,name in enumerate(('tail_1','tail_2','tail_3','tail_tip')):
        a,b=m.joint(name),m.joint(name,True)
        r=[.64,.39,.21,.105][i]
        m.shaft(name,a.lerp(b,-.04),a.lerp(b,1.12),[(0,r,r*.92),(.25,r*.97,r*.89),
                (.65,r*.74,r*.68),(1,r*.49,r*.48)],IRON,n=12)
        for side in (-1,1):
            def point(t,h):
                p=a.lerp(b,t)
                return (side*r*(.70-.32*t),p.y+r*h,p.z)
            m.casting(name,[point(.0,.23),point(.13,.85),point(.65,.58),point(.93,.08),
                     point(.73,-.25),point(.20,-.16)],(side*r*.2,.022,0),PLATE if i%2 else ENAMEL)
            if not i: m.piston(name,point(.13,.11),point(.79,-.21),.07)


def build(level):
    m=Machine(rig,level)
    torso(m)
    head(m)
    tail(m)
    for end in ('front','back'):
        for side,label in ((-1,'r'),(1,'l')):
            upper,lower,ankle,shoe=(f'{end}_{p}_{label}' for p in ('upper','lower','foot','toes'))
            at=m.joint(shoe)+v((0,-.095,.10))
            bogie(m,end,side,upper,lower,ankle,shoe,at,1.10 if end=='front' else 1.03)
    m.finish('tek_trike_body'+(f'_LOD{level}' if level else ''))


for level in range(3):
    build(level)
