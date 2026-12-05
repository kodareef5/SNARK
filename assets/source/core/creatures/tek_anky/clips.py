"""Key the Anky's original walking cycle, recoil, club sweep and ground rest."""
from math import cos, exp, pi, radians, sin, sqrt
import bpy
from mathutils import Quaternion
from rig import blender_point, legs

arm = bpy.data.objects['tek_anky']
basis = {b.name: b.matrix_local.to_quaternion() for b in arm.data.bones}
tau = 2*pi


def set_world(name, world, parent):
    arm.pose.bones[name].rotation_quaternion = basis[name].inverted() @ parent.inverted() @ world @ basis[name]


def rotate(name, pitch=0, yaw=0):
    rotation = Quaternion((0,0,1), radians(yaw)) @ Quaternion((1,0,0), radians(-pitch))
    set_world(name, rotation, Quaternion())


def place_leg(key, travel, lift, hull_height=0):
    hip, knee, ankle, toe = map(blender_point, legs[key])
    delta = ankle + blender_point((0,lift-hull_height,travel)) - hip
    direction = delta.normalized()
    a, b = (knee-hip).length, (ankle-knee).length
    distance = max(abs(a-b)+.0001, min(a+b-.0001,delta.length))
    projection = (a*a + distance*distance - b*b)/(2*distance)
    pole = knee-hip
    bend = (pole-direction*pole.dot(direction)).normalized()
    joint = hip + direction*projection + bend*sqrt(max(0,a*a-projection*projection))
    upper = (knee-hip).rotation_difference(joint-hip)
    lower = (ankle-knee).rotation_difference(hip+direction*distance-joint)
    set_world(key+'_upper',upper,Quaternion())
    set_world(key+'_shin',lower,upper)
    set_world(key+'_foot',Quaternion(),lower)


def smooth(t):
    t = min(1,max(0,t))
    return t*t*(3-2*t)


def pose(name, t):
    height = 0
    phases = {'front_l':0,'back_r':.08,'front_r':.5,'back_l':.58}
    if name in ('walk','run','turn'):
        running = name=='run'
        stride = 1.10 if running else .92
        duty = .54 if running else .64
        for key,offset in phases.items():
            phase = (t-offset)%1
            travel = stride*(duty/2-phase)
            lift = 0
            if phase>duty:
                u = (phase-duty)/(1-duty)
                travel = stride*(smooth(u)-duty/2-(1-duty)*u)
                lift = (.22 if running else .145)*sin(pi*u)
            if name=='turn':
                travel *= .48 if key.endswith('l') else -.48
            place_leg(key, travel, lift)
        for i in range(1,6):
            rotate(f'tail_{i}', yaw=2.5*sin(tau*t-i*.42))
        rotate('neck',pitch=2*cos(2*tau*t), yaw=4*sin(tau*t))
    elif name in ('swim','swim_idle','fall','land'):
        for key, offset in phases.items():
            a = tau*(t-offset)
            if name in ('fall','land'):
                lift = (.17+.03*cos(a))*(1-smooth(t) if name=='land' else 1)
                place_leg(key, 0, lift)
            else:
                gain = .27 if name=='swim_idle' else 1
                place_leg(key, .32*cos(a)*gain, .24+.095*sin(a)*gain)
        rotate('neck',pitch=6+2*sin(t*tau))
        for i in range(1,6):
            rotate(f'tail_{i}',yaw=5*sin(tau*t-.45*i))
    elif name in ('club','attack'):
        swing = name=='club'
        for i in range(1,6):
            local = t-.019*i
            windup = exp(-((local-.20)/.105)**2)
            follow = exp(-((local-.53)/.135)**2)
            rotate(f'tail_{i}',pitch=2*windup, yaw=(-8*windup+14*follow)*(1 if swing else .12))
        rotate('neck',yaw=-9*sin(pi*t) if swing else 0,pitch=-14*sin(pi*t) if not swing else 0)
        rotate('jaw',pitch=-27*sin(pi*t)**2 if not swing else 0)
    elif name.startswith('torpor') or name=='death':
        amount = smooth(t) if name in ('torpor_in','death') else 1-smooth(t) if name=='torpor_out' else 1
        height = -.36*amount
        for key in legs:
            place_leg(key, -.05*amount, 0, height)
        rotate('neck',pitch=-16*amount + (1.1*sin(t*tau) if name=='torpor_idle' else 0))
        rotate('jaw',pitch=(-8*sin(pi*t)**2 if name=='torpor_eat' else -3)*amount)
        for i in range(1,6):
            rotate(f'tail_{i}',yaw=(3+i*.45)*amount)
    else:
        gain = 1.8 if name=='idle' else 10 if name=='idle_look' else 15
        rotate('neck',yaw=gain*sin(t*tau),pitch=(7 if name=='call' else 2)*sin(pi*t)**2)
        rotate('head',yaw=2*sin(t*tau))
        if name=='call':
            rotate('jaw',pitch=-18*sin(pi*t)**2)
        for i in range(1,6):
            rotate(f'tail_{i}',yaw=1.8*sin(t*tau-i*.38))
    arm.pose.bones['hull'].location = basis['hull'].inverted() @ blender_point((0,height,0))


def build(name, frames):
    arm.animation_data_create()
    arm.animation_data.action = bpy.data.actions.new(name)
    for f in range(frames+1):
        for bone in arm.pose.bones:
            bone.rotation_mode = 'QUATERNION'
            bone.rotation_quaternion = Quaternion()
            bone.location = (0,0,0)
        pose(name, f/frames)
        for bone in arm.pose.bones:
            bone.keyframe_insert(data_path='rotation_quaternion',frame=f)
        arm.pose.bones['hull'].keyframe_insert(data_path='location',frame=f)
    arm.animation_data.action = None


for name, frames in [('idle',66),('idle_look',80),('walk',27),('run',20),('turn',41),
                     ('club',43),('attack',24),('swim',38),('swim_idle',64),
                     ('call',39),('flinch',16),('startled',27),('fall',29),('land',20),
                     ('torpor_in',44),('torpor_idle',64),('torpor_eat',36),('torpor_out',48),('death',44)]:
    build(name, frames)
