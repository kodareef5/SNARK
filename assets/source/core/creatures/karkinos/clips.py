"""Alternating four-foot support and separate additive pincer actions."""
from math import cos, pi, sin, sqrt, tau
import bpy
from rig import AT, SIDES, LEGS, GAITS
from reef_rig import animate, blender as B, turn
from reef_rig import ramp, pulse


def ease(t):
    return ramp(0, 1, t)

LOOPS = {'idle': 116, 'swim': 36, 'swim_idle': 87, 'fall': 32, 'torpor_idle': 110,
         'hold_l': 40, 'hold_r': 40, **{k: v['frames'] for k, v in GAITS.items()}}
ONCE = {'idle_look': 87, 'idle_groom': 96, 'attack': 29, 'attack_right': 29,
        'grab_l': 24, 'grab_r': 24, 'throw_l': 24, 'throw_r': 24,
        'land': 18, 'jump': 29, 'turn': 29, 'call': 55, 'startled': 32, 'flinch': 12,
        'torpor_in': 47, 'torpor_eat': 31, 'torpor_out': 58, 'death': 52}


def action(name, t):
    side = 'r' if name.endswith(('_r', '_right')) else 'l'
    sign = 1 if side == 'l' else -1
    wind = slam = snatch = hold = release = shut = 0
    if name.startswith('attack'):
        wind = pulse(t, 0, .21, .404)
        slam = ease((t-.21)/.214)*ease((1-t)/.49)
        shut = pulse(t, .21, .41, .93)
    if name.startswith('grab'):
        snatch = pulse(t, 0, 12/23, .89)
        hold = ease((t-.51)/.49)
        shut = ease((t-.29)/.24)
    if name.startswith('hold'):
        shut = 1
        hold = 1+.042*sin(tau*t)
    if name.startswith('throw'):
        hold = ease((.53-t)/.39)
        release = pulse(t, .15, 12/23, 1)
        snatch = pulse(t, 0, .18, .44)*.59
        shut = ease((.54-t)/.1)
    return {
        'arm_'+side: turn(16*wind-6.8*slam-6*snatch+8*hold+19*release,
                          sign*(7*wind-5*slam+4*hold-1.6*snatch)),
        'elbow_'+side: turn(11*wind-3*slam-3.6*snatch+4*hold+12*release, -sign*4*release),
        'forearm_'+side: turn(-9*wind+5*slam+3*snatch-5*hold-6*release),
        'hand_'+side: turn(-12*wind-2*slam+6*snatch-6*hold+12*release, 0, -sign*4*hold),
        'finger_'+side: turn(35*shut-7*wind-8*release),
    }, {}


def stride(gait, t):
    span, duty = gait['stride'], gait['duty']
    if t <= duty:
        return span*(duty*.5-t), 0
    swing = (t-duty)/(1-duty)
    travel = -.5*duty*span*cos(pi*swing)-span*(1-duty)*sin(tau*swing)/tau
    return travel, (.24+.034*gait['speed'])*sin(pi*swing)**1.48


def plant(q, shift, suffix, s, travel, lift, spread):
    hip, shin, toe = [prefix+suffix for prefix in ['hip', 'shin', 'toe']]
    a = AT[shin]-AT[hip]
    b = AT[toe]-AT[shin]
    top = AT['shell']+shift+q['shell'] @ (AT[hip]-AT['shell'])
    ray = AT[toe]+B((s*spread, lift, travel))-top
    axis = ray.normalized()
    extent = min(ray.length, a.length+b.length-.00001)
    u = (a.length_squared-b.length_squared+extent**2)/(2*extent)
    pole = B((s, 0, -.36*AT[toe].y))
    knee = axis*u+(pole-axis*pole.dot(axis)).normalized()*sqrt(max(0, a.length_squared-u*u))
    upper = a.rotation_difference(knee)
    lower = b.rotation_difference(axis*extent-knee)
    q[hip] = q['shell'].inverted() @ upper
    q[shin] = upper.inverted() @ lower
    q[toe] = lower.inverted()


def collapse(name, t):
    down = {'death': ease(1.41*t), 'torpor_in': ease(t), 'torpor_out': ease(1-t), 'torpor_idle': 1}[name]
    breath = .84*sin(tau*t) if name == 'torpor_idle' else 0
    q = {'shell': turn(-1.8*down, 0, 1.35*down), 'head': turn(-21*down+breath)}
    for s, side in SIDES:
        for i in range(4):
            suffix = f'_{i}_{side}'
            q['hip'+suffix] = turn(0, 0, s*(-39, -57, -38, -34)[i]*down)
            q['shin'+suffix] = turn(0, 0, s*(-18, -44, -31, -34)[i]*down)
            q['toe'+suffix] = turn(0, 0, s*11*down)
        q['arm_'+side] = turn(19*down, s*22*down)
        q['elbow_'+side] = turn(3*down, s*8*down)
        q['forearm_'+side] = turn(6*down)
        q['hand_'+side] = turn(5*down, 0, s*43*down)
        q['finger_'+side] = turn(24*down+breath)
    arm = bpy.data.objects['karkinos']
    arm.pose.bones['shell'].location = (0, 0, 0)
    for key, rotation in q.items():
        arm.pose.bones[key].rotation_quaternion = rotation
    bpy.context.view_layer.update()
    body = bpy.data.objects['karkinos_body'].evaluated_get(bpy.context.evaluated_depsgraph_get())
    return q, {'shell': (0, -min(v.co.z for v in body.data.vertices), 0)}


def pose(name, t):
    if name.startswith(('attack', 'grab_', 'hold_', 'throw_')):
        return action(name, t)
    phi = tau*t
    beat = sin(phi)
    if name in ('death', 'torpor_in', 'torpor_idle', 'torpor_out'):
        return collapse(name, t)
    if name == 'flinch':
        jerk = pulse(t, 0, .24, 1)
        return {'head': turn(-12*jerk), 'arm_l': turn(6*jerk), 'arm_r': turn(5*jerk)}, {}
    if name == 'torpor_eat':
        return {'head': turn(-8*beat), 'hand_l': turn(6*beat)}, {}
    gait = GAITS.get(name)
    air = ease(3*t) if name == 'jump' else float(name in ('fall', 'swim', 'swim_idle'))
    compress = .46*pulse(t, 0, .28, 1) if name == 'land' else 0
    call = pulse(t, 0, .41, 1) if name in ('call', 'startled') else 0
    groom = pulse(t, 0, .54, 1) if name == 'idle_groom' else 0
    look = 16*beat*ease(5*t)*ease(5*(1-t)) if name in ('turn', 'idle_look') else 0
    dx = .026*beat
    dy = .026*(cos(phi)-1)-compress
    pitch, yaw, roll = .43*beat+2*call, .24*look, .46*beat
    if gait:
        dx, dy = .059*beat, -.241+.046*cos(2*phi)
        pitch, yaw, roll = .93*sin(2*phi), 2.12*beat, 1.24*beat
    shift = (dx, dy, 0)
    q = {'shell': turn(pitch, yaw, roll), 'head': turn(1.38*beat+7*call-5*groom, .8*look)}
    for s, side in SIDES:
        for i in range(len(LEGS)):
            phase = (t-.5*((i+(s < 0))%2))%1
            if gait:
                travel, lift = stride(gait, phase)
            else:
                travel = air*(.55 if name == "swim" else .074)*sin(tau*phase)
                lift = air*(.99+.19*cos(tau*phase))
                if name == 'turn':
                    lift = .31*max(0, sin(tau*phase))**2
            plant(q, B(shift), f'_{i}_{side}', s, travel, lift, air*.38)
        swing = 2.04*s*beat if gait else .66*beat
        clean = groom if s > 0 else 0
        q['arm_'+side] = turn(swing+17*call+7*air+4*compress, s*(11*call+3*air+8*clean))
        q['elbow_'+side] = turn(-.47*swing+12*call+4*air+6*clean)
        q['forearm_'+side] = turn(-4*call+9*clean)
        q['hand_'+side] = turn(-4*air+6*call-11*clean, -s*19*clean, 0)
        q['finger_'+side] = turn(4*(1-cos(phi))+11*call*(1+cos(4*phi))+9*clean)
    return q, {'shell': shift}


if __name__ == '__main__':
    animate(__file__, LOOPS, ONCE, pose)
