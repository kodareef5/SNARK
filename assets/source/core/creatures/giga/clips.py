"""A load-bearing stride, hinged bite and a roll onto the hip."""
from math import cos, pi, sin, tau

import bpy
from rig import B, SIDES, SPECIES
from reef_rig import animate
from theropod_clips import GAITS, Pose, ease, pulse, turn

LOOPS = {'idle': 129, 'swim': 44, 'swim_idle': 97, 'fall': 34, 'carried': 51,
         'torpor_idle': 113, **{k: v['frames'] for k, v in GAITS.items()}}
ONCE = {'idle_look': 101, 'idle_scent': 91, 'attack': 37, 'land': 22, 'turn': 32,
        'roar': 61, 'rage': 35, 'call': 64, 'startled': 36, 'flinch': 18, 'torpor_in': 52,
        'torpor_eat': 42, 'torpor_out': 63, 'death': 65}
CLOSE = 27.2


def step(gait, t, power):
    span, duty = gait['stride'], gait['duty']
    half = .5*span*duty
    if t <= duty:
        return half-span*t, 0, 0
    swing = (t-duty)/(1-duty)
    travel = -half*cos(pi*swing)-span*(1-duty)*sin(tau*swing)/tau
    lift = (.73+.49*power)*sin(pi*swing)**1.36
    toe = -(24+14*power)*pulse(swing, .02, .34, .67)+11*pulse(swing, .57, .81, 1)
    return travel, lift, toe


def collapse(name, t):
    p = Pose()
    down = {'death': ease(t*1.42), 'torpor_in': ease(t), 'torpor_idle': 1, 'torpor_out': ease(1-t)}[name]
    p.rot['pelvis'] = turn(-3*down, 0, 87*down)
    p.rot['jaw'] = turn(CLOSE-11*down)
    p.rot['chest'] = turn(.86*sin(tau*t) if name == 'torpor_idle' else 0)
    p.rot['neck_1'] = turn(-12*down, -4*down)
    p.rot['neck_2'] = turn(-19*down, -8*down)
    p.rot['head'] = turn(8*down, -6*down, -13*down)
    for i in range(1, 7):
        p.rot[f'tail_{i}'] = turn(6*down, 1.6*down)
    for s, side in SIDES:
        p.rot['thigh_'+side] = turn((37+s*12)*down)
        p.rot['shank_'+side] = turn(-62*down)
        p.rot['hock_'+side] = turn(46*down)
        p.rot['toes_'+side] = turn(-42*down)
        p.rot['arm_'+side] = turn(-23*down, -s*15*down)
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
        jerk = pulse(t, 0, .22, 1)
        return {'neck_2': turn(7*jerk, 10*jerk), 'head': turn(-4*jerk, 5*jerk)}, {}
    if name == 'torpor_eat':
        return {'neck_2': turn(4*beat), 'jaw': turn(-14*beat**2)}, {}
    if name == 'attack':
        tick = 36*t
        rear = pulse(tick, 0, 6, 13)
        drive = ease((tick-6)/10)*ease((35-tick)/16)
        rake = pulse(tick, 3, 11, 17)-pulse(tick, 16, 22, 33)
        tear = pulse(tick, 19, 24, 32)
        gape = ease(tick/8)*ease((16-tick)/5)
        return {'neck_1': turn(6*rear-31*drive, 10*rake),
                'neck_2': turn(7*rear-18*drive, 6*rake),
                'head': turn(8*rear-9*drive+12*tear, 4*rake, 15*rake-9*tear),
                'jaw': turn(-46*gape-7*tear)}, {}
    if name in ('roar', 'rage'):
        angry = name == 'rage'
        hold = ease(4*t)*ease(3.1*(1-t))
        raise_up = hold*(-8 if angry else 16)-6*pulse(t, 0, .106, .29)
        lash = hold*sin(2*phi)*(.98 if angry else .57)
        return {'neck_1': turn(.33*raise_up, lash*7), 'neck_2': turn(.41*raise_up, lash*5),
                'head': turn(.47*raise_up, lash*3, lash*7),
                'jaw': turn(-hold*(35+3*sin(5*phi)))}, {}

    p = Pose()
    gait = GAITS.get(name)
    power = {'trot': .5, 'run': 1}.get(name, 0)
    swim = name in ('swim', 'swim_idle')
    air = name in ('fall', 'carried')
    land = pulse(t, 0, .26, .95) if name == 'land' else 0
    call = pulse(t, .05, .36, 1) if name in ('call', 'startled') else 0
    dip = pulse(t, 0, .49, 1) if name == 'idle_scent' else 0
    look = 0
    if name in ('turn', 'idle_look'):
        look = 43*beat*ease(5*t)*ease(5*(1-t))
    if name == 'idle':
        look = 8*pulse(t, .12, .24, .47)-6*pulse(t, .51, .62, .87)
    dx, dy = .029*beat, -.029+.029*cos(phi)-.548*land-.39*dip
    pitch, yaw, roll = -4*land-5*dip, 0, .85*beat
    nod, sweep, sway = 1.69*beat+13*call-47*dip, 2.3*beat, 1.26
    if gait:
        load = sin(phi-.25)
        impact = cos(2*phi-.83)
        dx = (.207-.088*power)*load
        dy = -.248-.093*power-(.13+.046*power)*impact
        pitch = -1.27*power-1.14*cos(2*phi-1.14)
        yaw, roll = 5.43*cos(phi-.26), (3.47-1.31*power)*load
        nod = -.66*pitch-1.79*cos(2*phi-1.6)
        sweep = (7+power*11)*cos(phi-.59)
        sway = 2.9
    elif swim:
        drift = name == 'swim_idle'
        dy, pitch, roll = .061+.067*beat, 4.6+1.83*cos(phi), 2.04*beat
        sweep, nod = -13*beat, -4.5+2*sin(phi+.49)
    elif air:
        pitch, roll = -1+2.4*beat, 1.72*cos(phi)
    p.shift = B((dx, dy, 0))
    p.rot['pelvis'] = turn(pitch, yaw, roll)
    p.rot['chest'] = turn(.53*beat, -.61*yaw, -.4*roll)
    p.rot['neck_1'] = turn(.48*nod, .33*look-.24*yaw)
    p.rot['neck_2'] = turn(.31*nod, .31*look-.12*yaw)
    p.rot['head'] = turn(.27*nod+7*call, .36*look, -.55*roll+.136*look)
    p.rot['jaw'] = turn(CLOSE-(36+4*cos(3*phi))*call-3*power*beat**2-6*dip)
    for i in range(6):
        wave = phi-.62*i
        p.rot[f'tail_{i+1}'] = turn(-.26*pitch+.48*sin(wave), sway*sin(wave)-.31*yaw)
    for s, side in SIDES:
        phase = (t+(.5 if s < 0 else 0))%1
        swing = -s*sweep
        p.rot['arm_'+side] = turn(swing-8*power, 0, -s*(9*call+11*air))
        p.rot['forearm_'+side] = turn(-.63*swing+5*power+2.35*cos(phi))
        p.rot['hand_'+side] = turn(.4*swing+6*sin(phi-.4))
        if swim:
            stroke = s*(.17 if drift else 1)
            p.rot['thigh_'+side] = turn(-17+24*stroke*beat)
            p.rot['shank_'+side] = turn(-31+24*stroke*cos(phi))
            p.rot['hock_'+side] = turn(21-11*stroke*beat)
            p.rot['toes_'+side] = turn(-46+19*stroke*beat)
        elif gait:
            p.plant(side, *step(gait, phase, power))
        elif air:
            p.plant(side, s*.94-.24, 1.11+.09*beat, -37+s*16+7*beat)
        else:
            p.plant(side, 0, .503*max(0, s*beat)**2 if name == 'turn' else 0)
    return p.rot, {'pelvis': (dx, dy, 0)}


if __name__ == '__main__':
    animate(__file__, LOOPS, ONCE, pose)
