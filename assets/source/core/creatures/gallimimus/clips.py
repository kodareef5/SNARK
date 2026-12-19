"""The foot pushes off into a long airborne stride. The tail counters the hips."""
from math import acos, cos, pi, sin, sqrt, tau
from mathutils import Quaternion

import bpy
from rig import AT, B, SIDES, SPECIES
from reef_rig import animate
from theropod_clips import GAITS, Pose, ease, pulse, turn

LOOPS = {'idle': 85, 'swim': 26, 'swim_idle': 57, 'fall': 24, 'carried': 43,
         'torpor_idle': 98, **{k: v['frames'] for k, v in GAITS.items()}}
ONCE = {'idle_look': 72, 'idle_scent': 77, 'attack': 21, 'land': 18, 'turn': 24,
        'call': 39, 'startled': 23, 'flinch': 14, 'torpor_in': 38, 'torpor_eat': 27,
        'torpor_out': 44, 'death': 49}
CLOSE = 22.5


def step(gait, t, power):
    span, duty = gait['stride'], gait['duty']
    half = .5*span*duty
    if t <= duty:
        return half-span*t, 0, 0
    swing = (t-duty)/(1-duty)
    arc = sin(pi*swing)
    travel = -half*cos(pi*swing)-span*(1-duty)*sin(tau*swing)/tau
    lift = (.26+.72*power)*arc**1.14
    toe = -(23+24*power)*pulse(swing, 0, .32, .67)+16*pulse(swing, .57, .81, 1)
    return travel, lift, toe


def stride(p, side, s, travel, lift, toe):
    thigh, shank, hock, toes = [name+'_'+side for name in ('thigh', 'shank', 'hock', 'toes')]
    hip = AT['pelvis']+p.shift+p.rot['pelvis'] @ (AT[thigh]-AT['pelvis'])
    a, b, c = AT[shank]-AT[thigh], AT[hock]-AT[shank], AT[toes]-AT[hock]
    ray = AT[toes]+B((0, lift, travel))-hip
    # The long metatarsal folds behind the body as the toes pass under the hip.
    reach = min(a.length+b.length-.002, max(.83, ray.length-c.length+.045, 1.28-.43*lift))
    cosine = (ray.length**2+c.length_squared-reach**2)/(2*ray.length*c.length)
    ankle = Quaternion((1, 0, 0), -acos(min(1., max(-1., cosine)))) @ c.rotation_difference(ray)
    target = ray-ankle @ c
    axis = target.normalized()
    length = min(target.length, a.length+b.length-.001)
    along = (a.length_squared-b.length_squared+length**2)/(2*length)
    pole = B((.095*s, 0, 1))
    knee = axis*along+(pole-axis*pole.dot(axis)).normalized()*sqrt(max(0, a.length_squared-along**2))
    upper = a.rotation_difference(knee)
    lower = b.rotation_difference(axis*length-knee)
    p.rot[thigh] = p.rot['pelvis'].inverted() @ upper
    p.rot[shank] = upper.inverted() @ lower
    p.rot[hock] = lower.inverted() @ ankle
    p.rot[toes] = ankle.inverted() @ turn(toe)


def collapse(name, t):
    p = Pose()
    down = {'death': ease(t*1.42), 'torpor_in': ease(t), 'torpor_idle': 1, 'torpor_out': ease(1-t)}[name]
    p.rot['pelvis'] = turn(-2*down, 0, 88*down)
    p.rot['jaw'] = turn(CLOSE-14*down)
    p.rot['chest'] = turn(.91*sin(tau*t) if name == 'torpor_idle' else 0)
    for i in range(1, 5):
        p.rot[f'neck_{i}'] = turn(-12*down, (-3 if i < 3 else 3)*down)
    for i in range(1, 7):
        p.rot[f'tail_{i}'] = turn(3*down, 1.4*down)
    for s, side in SIDES:
        p.rot['thigh_'+side] = turn((38+s*11)*down)
        p.rot['shank_'+side] = turn(-65*down)
        p.rot['hock_'+side] = turn(47*down)
        p.rot['toes_'+side] = turn(-53*down)
        p.rot['arm_'+side] = turn(-18*down, -s*17*down)
    p.apply(bpy.data.objects[SPECIES], None)
    bpy.context.view_layer.update()
    body = bpy.data.objects[SPECIES+'_body'].evaluated_get(bpy.context.evaluated_depsgraph_get())
    return p.rot, {'pelvis': (0, -min(v.co.z for v in body.data.vertices), 0)}


def pose(name, t):
    phi = tau*t
    beat = sin(phi)
    if name in ('death', 'torpor_in', 'torpor_idle', 'torpor_out'):
        return collapse(name, t)
    if name == 'flinch':
        jerk = pulse(t, 0, .27, 1)
        return {'neck_3': turn(12*jerk, 11*jerk), 'head': turn(-7*jerk, 6*jerk)}, {}
    if name == 'torpor_eat':
        return {'neck_4': turn(4*beat), 'jaw': turn(-15*beat**2)}, {}
    if name == 'attack':
        draw = pulse(t, 0, .195, .4)
        hit = pulse(t, .18, .4, 1)
        snap = pulse(t, 0, .276, .4)
        return {'neck_1': turn(-26*hit), 'neck_2': turn(5*draw-26*hit),
                'neck_3': turn(11*draw-20*hit), 'neck_4': turn(-6*draw-13*hit),
                'head': turn(8*draw+18*hit), 'jaw': turn(-26*snap)}, {}

    p = Pose()
    gait = GAITS.get(name)
    power = {'walk': .17, 'trot': .57, 'run': 1}.get(name, 0)
    swim = name in ('swim', 'swim_idle')
    air = name in ('fall', 'carried')
    land = pulse(t, 0, .26, .95) if name == 'land' else 0
    call = pulse(t, .05, .36, 1) if name in ('call', 'startled') else 0
    dip = pulse(t, 0, .49, 1) if name == 'idle_scent' else 0
    look = 0
    if name in ('turn', 'idle_look'):
        look = 55*beat*ease(5*t)*ease(5*(1-t))
    if name == 'idle':
        look = 16*pulse(t, .12, .21, .47)-12*pulse(t, .51, .57, .87)
    dx, dy = .011*beat, -.008+.008*cos(phi)-.245*land-.162*dip
    pitch, yaw, roll = -3.8*land-4*dip, 0, .55*beat
    nod, sweep, sway = 2*beat+14*call-67*dip, 1.7*beat, 1.72
    if gait:
        load = sin(phi+.28)
        dx = (.048-.019*power)*load
        dy = -.081-.162*power-(.029+.049*power)*cos(2*phi-.86)
        pitch = -1.5*power+1.08*sin(2*phi-.33)
        yaw, roll = 3.57*cos(phi-.26), (2.54-1.07*power)*load
        nod = -pitch+2*cos(2*phi-.39)
        sweep = (6+power*13)*cos(phi-.26)
        sway = 2.4
    elif swim:
        drift = name == 'swim_idle'
        dy, pitch, roll = .061+.038*beat, 3.6+1.83*cos(phi), 2.04*beat
        sweep, nod = -13*beat, -3.5+2*sin(phi+.49)
    elif air:
        pitch, roll = -1+2.4*beat, 1.72*cos(phi)
    p.shift = B((dx, dy, 0))
    p.rot['pelvis'] = turn(pitch, yaw, roll)
    p.rot['chest'] = turn(.36*beat, -.63*yaw, -.4*roll)

    # The base bends forward first. The skull levels out as the neck extends.
    stretch = power+(.63 if air else 0)+(.34 if swim else 0)
    for i, lean in enumerate([-9, -14, -11, -3]):
        local = lean*stretch+.2*nod+.81*sin(phi-.49*i)
        p.rot[f'neck_{i+1}'] = turn(local, .134*look-.1*yaw)
    p.rot['head'] = turn(3+31*stretch+.23*nod+9*call, .464*look, -.55*roll+.136*look)
    p.rot['jaw'] = turn(CLOSE-(24+5*cos(3*phi))*call-5*power*beat**2-5*dip)
    for i in range(6):
        wave = phi-.62*i
        p.rot[f'tail_{i+1}'] = turn(-.26*pitch+.72*sin(wave), sway*sin(wave)-.33*yaw)
    for s, side in SIDES:
        phase = (t+(.5 if s < 0 else 0))%1
        swing = -s*sweep
        p.rot['arm_'+side] = turn(swing-13*power, 0, -s*(3+15*call+11*air))
        p.rot['forearm_'+side] = turn(-.63*swing+8*power+2.35*cos(phi))
        p.rot['hand_'+side] = turn(.4*swing+6*sin(phi-.4))
        if swim:
            stroke = s*(.17 if drift else 1)
            p.rot['thigh_'+side] = turn(-17+24*stroke*beat)
            p.rot['shank_'+side] = turn(-43+24*stroke*cos(phi))
            p.rot['hock_'+side] = turn(42-11*stroke*beat)
            p.rot['toes_'+side] = turn(-66+19*stroke*beat)
        elif gait:
            stride(p, side, s, *step(gait, phase, power))
        elif air:
            p.plant(side, s*.49-.17, .44+.057*beat, -37+s*16+7*beat)
        else:
            p.plant(side, 0, .235*max(0, s*beat)**2 if name == 'turn' else 0)
    return p.rot, {'pelvis': (dx, dy, 0)}


if __name__ == '__main__':
    animate(__file__, LOOPS, ONCE, pose)
