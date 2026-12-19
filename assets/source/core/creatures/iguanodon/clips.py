"""Use matching hind foot phases to move from an upright gait onto the knuckles."""
from math import cos, pi, sin, sqrt, tau
import bpy
from mathutils import Quaternion
from rig import AT, B, SIDES, SPECIES
from reef_rig import animate
from theropod_clips import GAITS, Pose, ease, pulse, turn

BASE = {'idle': 93, **{k: v['frames'] for k, v in GAITS.items()}}
LOOPS = {**BASE, **{'quad_'+k: v for k, v in BASE.items()}, 'swim': 28, 'swim_idle': 61,
         'fall': 32, 'carried': 42, 'torpor_idle': 98}
ONCE = {'biped': 2, 'quadruped': 2, 'idle_look': 81, 'idle_graze': 94, 'attack': 22,
        'attack_right': 25, 'jump': 20, 'land': 18, 'turn': 28, 'call': 49, 'startled': 26,
        'flinch': 14, 'torpor_in': 38, 'torpor_eat': 27, 'torpor_out': 44, 'death': 49}
CLOSE = 21


def step(gait, t, power):
    span, duty = gait['stride'], gait['duty']
    phase = max(0, (t-duty)/(1-duty))
    travel = span*(.5*duty-t+ease(phase))
    lift = (.22+.28*power)*sin(pi*phase)**1.24
    toe = -(20+21*power)*pulse(phase, 0, .32, .65)+15*pulse(phase, .57, .81, 1)
    return travel, lift, toe


def knuckle(p, side, s, travel=0, lift=0, toe=0):
    arm, elbow, hand = [name+'_'+side for name in ('arm', 'forearm', 'hand')]
    torso = p.rot['pelvis'] @ p.rot['chest']
    shoulder = AT['pelvis']+p.shift+p.rot['pelvis'] @ (AT['chest']-AT['pelvis'])+torso @ (AT[arm]-AT['chest'])
    a, b = AT[elbow]-AT[arm], AT[hand]-AT[elbow]
    ray = B((.534*s, .359+lift*.65, .395+travel))-shoulder
    axis = ray.normalized()
    length = min(ray.length, a.length+b.length-.001)
    along = (a.length_squared-b.length_squared+length**2)/(2*length)
    pole = B((.39*s, 0, -1))
    hinge = axis*along+(pole-axis*pole.dot(axis)).normalized()*sqrt(max(0, a.length_squared-along**2))
    upper = a.rotation_difference(hinge)
    lower = b.rotation_difference(axis*length-hinge)
    p.rot[arm] = torso.inverted() @ upper
    p.rot[elbow] = upper.inverted() @ lower
    p.rot[hand] = lower.inverted() @ turn(-19+toe)


def collapse(name, t):
    p = Pose()
    down = {'death': ease(t*1.42), 'torpor_in': ease(t), 'torpor_idle': 1, 'torpor_out': ease(1-t)}[name]
    p.rot['pelvis'] = turn(-2*down, 0, 88*down)
    p.rot['jaw'] = turn(CLOSE-14*down)
    p.rot['chest'] = turn(.91*sin(tau*t) if name == 'torpor_idle' else 0)
    p.rot['neck_1'] = turn(-13*down, -9*down)
    p.rot['neck_2'] = turn(-10*down, 7*down)
    for i in range(1, 7):
        p.rot[f'tail_{i}'] = turn(4*down, 1.7*down)
    for s, side in SIDES:
        p.rot['thigh_'+side] = turn((33+s*11)*down)
        p.rot['shank_'+side] = turn(-48*down)
        p.rot['hock_'+side] = turn(36*down)
        p.rot['toes_'+side] = turn(-36*down)
        p.rot['arm_'+side] = turn(-17*down, -s*11*down)
    p.apply(bpy.data.objects[SPECIES], None)
    bpy.context.view_layer.update()
    body = bpy.data.objects[SPECIES+'_body'].evaluated_get(bpy.context.evaluated_depsgraph_get())
    return p.rot, {'pelvis': (0, -min(v.co.z for v in body.data.vertices), 0)}


def pose(name, t):
    phi = tau*t
    beat = sin(phi)
    if name in ('biped', 'quadruped'):
        return {'pelvis': Quaternion()}, {}
    if name in ('death', 'torpor_in', 'torpor_idle', 'torpor_out'):
        return collapse(name, t)
    if name == 'flinch':
        jerk = pulse(t, 0, .27, 1)
        return {'neck_2': turn(12*jerk, 11*jerk), 'head': turn(-7*jerk, 6*jerk)}, {}
    if name == 'torpor_eat':
        return {'neck_2': turn(4*beat), 'jaw': turn(-11*beat**2)}, {}
    if name == 'attack':
        draw = pulse(t, 0, .195, .4)
        hit = pulse(t, .18, .43, 1)
        return {'neck_1': turn(7*draw-31*hit), 'neck_2': turn(4*draw-19*hit),
                'head': turn(-5*draw+14*hit), 'jaw': turn(-25*pulse(t, 0, .29, .43))}, {}
    if name == 'attack_right':
        draw = pulse(t, 0, .235, .39)
        hit = pulse(t, .21, .42, .97)
        return {'arm_l': turn(-19*draw+77*hit, -13*hit, -7*draw), 'forearm_l': turn(16*draw-47*hit),
                'hand_l': turn(-4*hit, -9*hit), 'arm_r': turn(15*draw-25*hit),
                'head': turn(-6*hit, 12*hit), 'jaw': turn(-13*hit)}, {}

    p = Pose()
    quad = name.startswith('quad_')
    name = name.removeprefix('quad_')
    gait = GAITS.get(name)
    power = {'walk': .21, 'run': 1}.get(name, 0)
    swim = name in ('swim', 'swim_idle')
    air = name in ('fall', 'carried', 'jump')
    land = pulse(t, 0, .26, .95) if name == 'land' else 0
    call = pulse(t, .05, .36, 1) if name in ('call', 'startled') else 0
    dip = ease(t/.34)*ease((1-t)/.32) if name == 'idle_graze' else 0
    look = 0
    if name in ('turn', 'idle_look'):
        look = 54*beat*ease(5*t)*ease(5*(1-t))
    if name == 'idle':
        look = 16*pulse(t, .12, .21, .47)-12*pulse(t, .51, .57, .87)
    dx, dy = .013*beat, -.008+.008*cos(phi)-.23*land-.275*dip
    pitch, yaw, roll = -3.8*land-11*dip, 0, .55*beat
    nod, sweep, sway = 1.7*beat+14*call-58*dip, 1.7*beat, 1.72
    if gait:
        load = sin(phi+.28)
        dx = (.048-.019*power)*load
        dy = -.128-.058*power-(.022+.04*power)*cos(2*phi-1)
        pitch = -1.5*power+1.06*sin(2*phi-.33)
        yaw, roll = 3.57*cos(phi-.26), (2.54-1.07*power)*load
        nod = -pitch+2*cos(2*phi-.39)
        sweep = (6+power*13)*cos(phi-.26)
        sway = 2.4
    elif swim:
        drift = name == 'swim_idle'
        dy, pitch, roll = .041*beat, 3.6+1.83*cos(phi), 2.04*beat
        sweep, nod, sway = -21*beat, -3.5+2*sin(phi+.49), 4
    elif air:
        pitch, roll = (9 if name == 'jump' else 2.4)*beat, 1.72*cos(phi)
    if quad:
        dy -= .129 if gait else .214
        pitch -= 26 if gait else 22
        nod += 25 if gait else 21
    p.shift = B((dx, dy, 0))
    p.rot['pelvis'] = turn(pitch, yaw, roll)
    p.rot['chest'] = turn(.36*beat, -.63*yaw, -.4*roll)
    p.rot['neck_1'] = turn(.67*nod-6*power, .27*look-.2*yaw)
    p.rot['neck_2'] = turn(.45*nod, .31*look-.22*yaw)
    p.rot['head'] = turn(4*power-.11*nod+7*call, .42*look, -.55*roll+.12*look)
    p.rot['jaw'] = turn(CLOSE-(24+4*cos(3*phi))*call-4*power*beat**2-13*dip*sin(4*phi)**2)
    for i in range(6):
        wave = phi-.67*i
        trail = [.52, .37, .13, 0, 0, 0][i]
        p.rot[f'tail_{i+1}'] = turn(-trail*pitch+.72*sin(wave), sway*sin(wave)-.31*yaw)
    for s, side in SIDES:
        phase = (t+(.5 if s < 0 else 0))%1
        swing = -s*sweep
        if quad:
            args = step(gait, (phase+.5)%1, power) if gait else ()
            knuckle(p, side, s, *args)
        else:
            p.rot['arm_'+side] = turn(swing-11*power+21*air, 0, -s*(11*call+12*air))
            p.rot['forearm_'+side] = turn(-.56*swing+8*power+2.35*beat)
            p.rot['hand_'+side] = turn(.32*swing+6*beat)
        if swim:
            stroke = s*(.17 if drift else 1)
            p.rot['thigh_'+side] = turn(-17+24*stroke*beat)
            p.rot['shank_'+side] = turn(-43+24*stroke*cos(phi))
            p.rot['hock_'+side] = turn(42-11*stroke*beat)
            p.rot['toes_'+side] = turn(-66+19*stroke*beat)
        elif gait:
            p.plant(side, *step(gait, phase, power))
        elif air:
            p.plant(side, s*.33-.17, .4+.057*beat, -34+s*16+7*beat)
        else:
            p.plant(side, 0, .211*max(0, s*beat)**2 if name == 'turn' else 0)
    return p.rot, {'pelvis': (dx, dy, 0)}


if __name__ == '__main__':
    animate(__file__, LOOPS, ONCE, pose)
