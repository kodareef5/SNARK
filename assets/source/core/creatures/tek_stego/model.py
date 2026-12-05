"""Stego carrier. Armor, cast fins and drive gear fit the playable Stego bind."""
from math import cos, sin
from pathlib import Path
import runpy
import sys

import bpy

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent))
from tek_castings import (Machine, between, bogie, v, IRON, ENAMEL, SKID, INLAY, RIM,
                          STEEL, COPPER, BELT, VENT, SERVICE, BLACK, PLATE, GLASS, LIGHT)

host=runpy.run_path(str(HERE.parent/'stego'/'rig.py'))
rig=host['build']()


def hull(m):
    # Shoulder, arched rib cage and hip tank overlap above the moving leg carriers.
    stations=[(-1.63,1.90,.59,.57),(-1.35,1.94,.82,.77),(-1.02,1.97,.94,.90),
              (-.62,1.94,1.03,1.00),(-.20,1.89,1.05,.98),(.21,1.79,1.02,.86),
              (.62,1.67,.91,.76),(1.01,1.59,.81,.68),(1.30,1.53,.62,.63),(1.48,1.46,.44,.48)]
    def profile(z):
        for a,b in zip(stations,stations[1:]):
            if z<=b[0]:
                t=(z-a[0])/(b[0]-a[0])
                return [a[i]+t*(b[i]-a[i]) for i in range(1,4)]
        return stations[-1][1:]
    sections=[(-1.60,-.83,'pelvis'),(-.91,-.33,'pelvis'),(-.40,.32,'spine'),(.20,.88,'chest'),(.78,1.46,'chest')]
    ring=[(-.42,.96),(.42,.96),(.82,.68),(1,.14),(.91,-.53),(.44,-.86),
          (-.44,-.86),(-.91,-.53),(-1,.14),(-.82,.68)]
    for k,(lo,hi,bone) in enumerate(sections):
        rows=[]
        for t,s in [(0,.92),(.12,1),(.80,1),(1,.94)]:
            z=lo+(hi-lo)*t
            y,w,h=profile(z)
            rows.append([(rx*w*s,y+ry*h*s,z) for rx,ry in ring])
        m.loft(bone,rows,IRON,sides=lambda j,i: SKID if i in (3,4,5,6) else IRON)
        for sign in (-1,1):
            # Each rib plate breaks at a longitudinal crease and returns toward its casting.
            width=hi-lo
            for lane in range(2):
                poly=[(.0,.63),(.14,.95),(.76,.90),(1,.51),(.87,.15),(.35,.0),(.08,.18)]
                if lane: poly=[(.0,.46),(.36,.80),(.90,.87),(1,.61),(.72,.13),(.10,.0)]
                outline=[]
                for u,t in poly:
                    z=lo+width*(u-.04*lane)
                    y,w,h=profile(z)
                    angle= (.27+.88*t) if not lane else (1.16+.85*t)
                    outline.append((sign*(w+.045)*sin(angle),y+(h+.05)*cos(angle),z))
                m.casting(bone,outline,(sign*(.085 if lane else .056),.027 if not lane else -.018,0),
                          (ENAMEL,PLATE)[lane] if k % 3 else (PLATE,ENAMEL)[lane],bevel=.045)
            if k in (0,2,4):
                z=(lo+hi)*.5
                y,w,h=profile(z)
                m.cheek(bone,sign,w*.97,[(z-.21,y+.19),(z-.09,y+.31),(z+.21,y+.21),
                           (z+.14,y-.08),(z-.17,y-.13)],.105,BLACK)
                if m.level<2:
                    for j in range(4):
                        c=z-.146+j*.081
                        m.cheek(bone,sign,w*1.00+.09,[(c-.02,y-.045),(c+.009,y-.048),
                                (c+.056,y+.169),(c+.014,y+.176)],.035,STEEL)
    for sign in (-1,1):
        # A bridge between the chest frame and the front axle bears on the shoulder.
        x=.70
        plate=[(.49,1.76),(.56,1.95),(.86,1.95),(1.23,1.67),(1.32,1.41),(1.09,1.19),(.92,1.25),(.72,1.51)]
        m.cheek('chest',sign,x,plate,.25,IRON,edge=STEEL)
        m.cheek('chest',sign,.94,[(.59,1.77),(.66,1.89),(.84,1.89),(1.14,1.66),(1.18,1.50),
                  (.99,1.49),(.88,1.60)],.054,ENAMEL)
        m.piston('chest',(sign*.91,1.69,.74),(sign*.93,1.36,1.23),.092)
        m.piston('pelvis',(sign*.78,1.92,-1.25),(sign*.83,1.64,-.79),.13)
        if m.level<2:
            for i in range(4):
                z=.69+.065*i
                m.rod('chest',(sign*.999,1.818-i*.016,z),(sign*1.002,1.76-i*.013,z+.027),.022,VENT,n=8)



def fins(m):
    for i,(_,_,height,width,_,_,_) in enumerate(host['PLATES']):
        bone=f'plate_{i:02d}'
        root=m.joint(bone)
        sign=1 if root.x>0 else -1
        skew=(.14 if i<2 else .30)*height
        def point(t,h,x=0):
            return (root.x+sign*(.32*height*h+x),root.y+height*h,root.z+t*width-skew*h)
        # Opposed base jaws hold an offset blade with a broad root and a clipped chisel tip.
        outline=[(-.47,.02),(-.54,.37),(-.30,.74),(-.08,1.05),(.20,.94),(.51,.49),(.39,.12),(.21,-.03)]
        m.casting(bone,[point(t,h,-.042) for t,h in outline],(sign*(.097+.025*height),0,0),ENAMEL,bevel=.035,edge=STEEL)
        if height>.38:
            face=[(-.36,.27),(-.23,.63),(-.06,.93),(.12,.86),(.35,.50),(.20,.29)]
            for outer,x in ((1,.080),(-1,-.054)):
                m.casting(bone,[point(t,h,x) for t,h in face],(outer*sign*.037,0,0),INLAY,bevel=.07,edge=RIM)
                if m.level<2:
                    lip=x+outer*.047
                    n=4 if height>1 else 2
                    for k in range(0,n,1 if m.level==0 else 2):
                        h=.34+k*.097
                        m.rod(bone,point(-.235+.034*k,h,lip),point(.24-.038*k,h+.074,lip),
                              .018*height,BLACK if k%2 else RIM,n=8)
                    m.rod(bone,point(-.02,.69,lip),point(.016,.823,lip),.015*height,LIGHT,n=8)
            # A replaceable outer edge cap has its own bolts at the heel and tip.
            m.casting(bone,[point(t,h,.069) for t,h in [(-.47,.31),(-.25,.74),(-.07,.987),(-.01,.922),(-.20,.70),(-.36,.33)]],
                      (sign*.036,0,0),PLATE,bevel=.045)
        # A fixed socket supports both sides of the pivot through the plate modes.
        parent=m.rig.data.bones[bone].parent.name
        base=[point(-.39,-.17),point(-.44,.02),point(-.17,.13),point(.33,.11),point(.47,-.04),point(.29,-.20)]
        m.casting(parent,base,(sign*(.10+.035*height),0,0),IRON,edge=COPPER)
        m.pivot(bone,sign,point(0,.035,.068),max(.038,.081*height),.049)


def tail(m):
    for i in range(1,8):
        name=f'tail_{i}'
        a,b=m.joint(name),m.joint(name,True)
        r=[.63,.42,.31,.215,.148,.11,.083][i-1]
        w=[.79,.65,.72,.72,.77,.82,.75][i-1]*r
        p=a.lerp(b,-.06)
        q=a.lerp(b,1.10)
        m.shaft(name,p,q,[(0,.77*r,.76*w),(.13,r,w),(.60,.89*r,.87*w),(1,.57*r,.63*w)],
                IRON,n=12,sides=lambda j,i: SKID if j==2 else IRON)
        for side in (-1,1):
            def at(t,h):
                pos=a.lerp(b,t)
                return (pos.x+side*r*(.80-.28*t),pos.y+w*h,pos.z)
            m.casting(name,[at(.03,.36),at(.22,.86),at(.73,.62),at(.90,.1),at(.70,-.31),at(.16,-.28)],
                      (side*r*.14,.015,0),ENAMEL if i%2 else PLATE,bevel=.055)
    for pair in ('front','rear'):
        for label,side in (('l',1),('r',-1)):
            bone=f'spike_{pair}_{label}'
            a,b=m.joint(bone),m.joint(bone,True)
            if pair=='rear' and side==1: b=v(host['SOCKETS']['impale'][1])
            m.shaft(bone,a,b,[(0,.108,.113),(.19,.13,.11),(.36,.090,.084),(.78,.037,.041),
                   (1,.001,.001)],STEEL,n=8,sides=lambda j,i: COPPER if j==0 else RIM if i%3==0 else STEEL)


def head(m):
    for i in range(1,4):
        name=f'neck_{i}'
        a,b=m.joint(name),m.joint(name,True)
        w=[.48,.31,.245][i-1]
        m.shaft(name,a.lerp(b,-.06),a.lerp(b,1.13),[(0,.87*w,.83*w),(.23,w,.98*w),(.71,.85*w,.84*w),
                (1,.60*w,.67*w)],IRON,n=10,sides=lambda j,k: BELT if j==2 else PLATE if k in (1,2,3) else IRON)
    jaw='jaw'
    skull='skull'
    a=m.joint(skull)
    tip=v(host['SOCKETS']['mouth'][1])
    m.shaft(skull,a-v((0,0,.09)),tip,[(0,.20,.12),(.26,.30,.21),(.58,.25,.17),
            (.90,.17,.10),(1,.10,.060)],IRON,n=12)
    m.shaft(jaw,m.joint(jaw),tip-v((0,.074,.016)),[(0,.155,.105),(.44,.22,.117),
            (.87,.138,.068),(1,.108,.044)],SKID,n=10)
    for label,side in (('l',1),('r',-1)):
        z=a.z
        def panel(points,depth,thick,tile):
            m.cheek(skull,side,depth,[(z+u,a.y+h) for u,h in points],thick,tile)
        panel([(-.14,.015),(-.07,.18),(.22,.22),(.41,.12),(.35,.046),(.10,.07),(-.03,-.08)],.17,.083,ENAMEL)
        panel([(-.02,.01),(.075,.109),(.29,.111),(.22,-.02),(.058,-.058)],.228,.045,GLASS)
        panel([(.076,.052),(.12,.081),(.224,.084),(.187,.042),(.105,.022)],.276,.006,LIGHT)
        m.piston(jaw,(side*.128,1.066,z+.31),(side*.176,1.12,z-.055),.033)


def build(level):
    m=Machine(rig,level)
    hull(m)
    fins(m)
    tail(m)
    head(m)
    for end in ('fore','hind'):
        for label,side in (('l',1),('r',-1)):
            shoe=f'{end}_foot_{label}'
            bogie(m,end,side,f'{end}_upper_{label}',f'{end}_lower_{label}',shoe,shoe,
                  host['SOCKETS'][shoe][1],1.09 if end=='hind' else .87)
    m.finish('tek_stego_body'+(f'_LOD{level}' if level else ''))


for level in range(3):
    build(level)
