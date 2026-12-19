"""Solve the three moving segments above each paw on the 30 Hz action clock."""
from pathlib import Path
from math import cos, sin, pi, tau, sqrt, radians
import sys
import bpy
from mathutils import Vector, Quaternion

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from reef_rig import turn, blender as B
from layout import BONES, LEGS, GAITS

AT = {k:B(at) for k,(_,at) in BONES.items()}
PARENT = {k:p for k,(p,_) in BONES.items()}
LOOPS = dict(idle=100,swim=27,swim_idle=73,fall=33,torpor_idle=96,
             **{k:v['frames'] for k,v in GAITS.items()})
ONCE = dict(idle_look=94,idle_graze=94,attack=14,jump=29,land=17,turn=31,
            startled=36,flinch=15,call=51,torpor_in=42,torpor_eat=36,torpor_out=52,death=48)


def ease(v):
    u = max(0,min(1,v))
    return u*u*(3-2*u)


def pulse(t,a,b,c):
    return ease((t-a)/(b-a))*ease((c-t)/(c-b))


class Pose:
    def __init__(self):
        self.rot = {name:Quaternion() for name in AT}
        self.offset = Vector()

    def world(self,name):
        return self.world(PARENT[name]) @ self.rot[name] if name else Quaternion()

    def joint(self,name):
        parent = PARENT[name]
        if not parent:
            return AT[name]+self.offset
        return self.joint(parent)+self.world(parent) @ (AT[name]-AT[parent])

    def leg(self,foot,point,pitch,curl):
        upper,lower,ankle,end = LEGS[foot]
        first,second,cannon = AT[lower]-AT[upper],AT[ankle]-AT[lower],AT[end]-AT[ankle]
        reach = point-self.joint(upper)
        axis = reach.normalized()
        length = min(reach.length,first.length+second.length+cannon.length-.002)
        # A folded carpus tucks the fore paw back. The hock folds in the other direction.
        n = -1 if foot.startswith('fore') else 1
        bend = B((0,0,n))
        pole = (bend-axis*bend.dot(axis)).normalized()
        angle = radians((3.4 if n<0 else 8.5)+curl)
        limit = (length**2+cannon.length_squared-(first.length+second.length-.001)**2)/(2*length*cannon.length)
        c = min(1,max(cos(angle),limit))
        shin = (axis*c+pole*sqrt(max(0,1-c*c)))*cannon.length
        wrist = axis*length-shin
        line = wrist.normalized()
        h = (first.length_squared-second.length_squared+wrist.length_squared)/(2*wrist.length)
        hinge = (pole-line*line.dot(pole)).normalized()
        knee = line*h+hinge*sqrt(max(0,first.length_squared-h*h))
        a = first.rotation_difference(knee)
        b = second.rotation_difference(wrist-knee)
        c = cannon.rotation_difference(shin)
        self.rot[upper] = self.world(PARENT[upper]).inverted() @ a
        self.rot[lower] = a.inverted() @ b
        self.rot[ankle] = b.inverted() @ c
        self.rot[end] = c.inverted() @ turn(pitch)

    def apply(self,arm,frame):
        for name,q in self.rot.items():
            bone = arm.pose.bones[name]
            bone.rotation_quaternion = q
            if frame is not None:
                bone.keyframe_insert('rotation_quaternion',frame=frame)
        root = arm.pose.bones['pelvis']
        root.location = self.offset
        if frame is not None:
            root.keyframe_insert('location',frame=frame)


def pose(name,t):
    p = Pose()
    phase = t*tau
    beat, sway = sin(phase),cos(phase)
    pitch = yaw = roll = dx = forward = rise = look = nod = gape = poll = flick = 0
    tail = 2
    legs = {foot:(AT[foot],0,0) for foot in LEGS}
    if name in ('torpor_in','torpor_out','torpor_idle','death'):
        down = {'death':ease(t*1.5),'torpor_in':ease(t),'torpor_out':ease(1-t),'torpor_idle':1}[name]
        p.rot['pelvis'] = turn(-4*down,0,86*down)
        p.rot['neck_1'] = turn(-8*down,-13*down)
        p.rot['neck_2'] = turn(-6*down,12*down)
        p.rot['jaw'] = turn(-5*down)
        if name=='torpor_idle':
            p.rot['chest'] = turn(.6*beat)
            p.rot['ear_l'] = turn(6*pulse(t,.43,.5,.59))
        for i,foot in enumerate(LEGS):
            fore = i<2
            upper,lower,ankle,_ = LEGS[foot]
            p.rot[upper] = turn((-18 if fore else 24)*down)
            p.rot[lower] = turn((31 if fore else -40)*down)
            p.rot[ankle] = turn((-26 if fore else 32)*down)
            p.rot[foot] = turn(-16*down)
        return p
    if name in ('attack','flinch','torpor_eat'):
        # These turns are added to the locomotion clip while the paws keep their gait.
        if name=='attack':
            wind, snap = pulse(t,0,.21,.44),pulse(t,.21,.48,1)
            p.rot['neck_1'] = turn(9*wind-14*snap,-10*wind+6*snap)
            p.rot['neck_2'] = turn(5*snap,-6*snap)
            p.rot['head'] = turn(-7*snap+6*wind)
            p.rot['jaw'] = turn(-45*pulse(t,.02,.29,.51)-7*pulse(t,.52,.66,.89))
        elif name=='flinch':
            p.rot['head'] = turn(7*pulse(t,0,.24,1),-13*pulse(t,0,.32,1))
            p.rot['ear_r'] = turn(18*pulse(t,0,.22,1))
        else:
            p.rot['jaw'] = turn(-8*beat**2)
            p.rot['head'] = turn(2*beat)
        return p

    if name in GAITS:
        gait = GAITS[name]
        fast = name=='run'
        span = gait['stride']
        duty = gait['duty']
        heave = sin(phase*(1 if fast else 2)-.9)
        rise = (-.10+.024*heave) if fast else -.076+.008*heave
        pitch = (2.1 if fast else .57)*sin((1 if fast else 2)*phase-.13)
        dx,roll,yaw = .009*beat,.66*beat,.8*sway
        p.rot['chest'] = turn(.63*heave,-1.1*sway,-.7*beat)
        nod = -pitch*.91-2.1*heave
        poll = 1.6*sin(phase+.49)
        tail, flick = (6,22) if fast else (4,8)
        for i,foot in enumerate(LEGS):
            u = (t-gait['plant'][i])%1
            swing = max(0,(u-duty)/(1-duty))
            arc = sin(pi*swing)
            z = span*(.5*duty-u+ease(swing))
            y = (.042+.029*span)*arc
            tip = -41*arc*cos(pi*(swing-.11))
            curl = (30 if i<2 else 24)*arc
            legs[foot] = (AT[foot]+B((0,y,z)),tip,curl)
    elif name=='startled':
        wary = pulse(t,0,.31,.93)
        pitch,rise = 4*wary,-.063*wary
        forward = -.076*wary
        look,nod,gape = 11*wary,8*wary,18*wary
        tail,flick = 7,-22*wary
        foot = list(LEGS)[0]
        legs[foot] = AT[foot]+B((0,.13*wary,-.09*wary)),-61*wary,51*wary
    elif name in ('swim','swim_idle'):
        strength = 1 if name=='swim' else .30
        rise,pitch,yaw = .012*beat,2.4,1.7*beat
        nod, look = 3.1-.9*sway,2.1*sin(phase-.59)
        tail,flick = 8,42
        for i,foot in enumerate(LEGS):
            k = phase+(pi if i in (1,2) else 0)
            target = AT[foot]+B((0,.185+.094*strength*cos(k),.192*strength*sin(k)-.09))
            legs[foot] = target,-34+21*strength*sin(k),22
    elif name in ('jump','fall'):
        lift = .91+.06*beat if name=='fall' else pulse(t,0,.43,1)
        pitch = -3 if name=='fall' else 10*beat*lift
        for i,foot in enumerate(LEGS):
            legs[foot] = (AT[foot]+B((0,.192*lift,(-.083 if i<2 else .092)*lift)),-39*lift,36*lift)
        flick = 22*lift
    elif name=='land':
        w = pulse(t,0,.27,1)
        rise,pitch,nod = -.105*w,-2*w,-5*w
    elif name=='turn':
        for i,foot in enumerate(LEGS):
            step = max(0,beat if i in (0,3) else -beat)
            legs[foot] = (AT[foot]+B((0,.054*step,.021*step)),-6*step,9*step)
        look = 4*sin(t*pi)
    elif name=='idle_graze':
        down = ease(t/.29)*ease((1-t)/.24)
        rise,pitch = -.062*down,-3*down
        nod,poll = -48*down,4*down
        look,gape = 5*beat*down,6*sin(phase*5)**2*down
    elif name=='idle_look':
        look,poll = 33*beat*sin(t*pi),4.8*beat
        tail = 11
    elif name=='call':
        w = pulse(t,0,.34,1)
        nod,gape,poll = 26*w,32*w,15*w+4*w*sin(phase*3)
        flick = 11*w
    else:
        rise = -.007-.003*(1-sway)
        p.rot['chest'] = turn(.52*beat)
        nod,look = .54*beat,.71*beat
        tail = 2+15*pulse(t,.52,.69,.94)

    p.offset = B((dx,rise,forward))
    p.rot['pelvis'] = turn(pitch,yaw,roll)
    p.rot['neck_1'] = turn(.56*nod,.47*look)
    p.rot['neck_2'] = turn(.44*nod,.32*look)
    p.rot['head'] = turn(poll,.21*look,-.51*roll)
    p.rot['jaw'] = turn(-gape)
    for sign,side in [(1,'l'),(-1,'r')]:
        ear = pulse(t,.16,.27,.45) if sign>0 else pulse(t,.31,.47,.63)
        p.rot['ear_'+side] = turn(17*ear+4*beat,sign*(19*ear+3*beat),sign*7*ear)
    for i in range(4):
        p.rot['tail_'+str(i+1)] = turn(-flick*(.50 if i==0 else .19)+2.7*sin(phase-.6*i),tail*sin(phase-.52*i))
    for foot,args in legs.items():
        p.leg(foot,*args)
    return p


arm = bpy.data.objects['hyaenodon']
body = bpy.data.objects['hyaenodon_body']
arm.animation_data_create()
for name,frames in {**LOOPS,**ONCE}.items():
    arm.animation_data.action = bpy.data.actions.new(name)
    arm.animation_data.action.use_fake_user = True
    loop = name in LOOPS
    for frame in range(frames+int(loop)):
        t = (frame%frames)/(frames if loop else frames-1)
        p = pose(name,t)
        if name in ('torpor_in','torpor_idle','torpor_out','death'):
            p.apply(arm,None)
            bpy.context.view_layer.update()
            posed = body.evaluated_get(bpy.context.evaluated_depsgraph_get())
            p.offset.z -= min(v.co.z for v in posed.data.vertices)
        p.apply(arm,frame)
    arm.animation_data.action = None
Pose().apply(arm,None)
bpy.context.scene.frame_set(0)
