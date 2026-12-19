"""Extend the jaw for the grab and drive a swimming wave down the tail."""
from math import cos, pi, sin, tau
import bpy
from rig import B, SIDES, SPECIES
from reef_rig import animate
from theropod_clips import GAITS, Pose, ease, pulse, turn
from stride import plant, step

LOOPS = {'idle': 87, **{k: v['frames'] for k, v in GAITS.items()}, 'swim': 30, 'swim_sprint': 22,
         'swim_idle': 65, 'swim_turn': 30, 'swim_ascend': 30, 'swim_descend': 30,
         'fall': 29, 'carried': 42, 'torpor_idle': 98, 'impale_hold': 37}
ONCE = {'idle_look': 81, 'idle_scent': 74, 'attack': 20, 'attack_right': 31, 'impale_out': 18,
        'jump': 21, 'land': 18, 'turn': 23, 'call': 45, 'startled': 24, 'flinch': 14,
        'torpor_in': 38, 'torpor_eat': 27, 'torpor_out': 44, 'death': 49}
CLOSE = 32


def attack(name, t):
    if name == 'attack':
        ready = pulse(t, 0, .235, .42)
        hit = pulse(t, .19, .421, 1)
        return {'neck_1': turn(6*ready-10*hit, -7*ready), 'neck_2': turn(-6*hit, 5*hit),
                'head': turn(11*ready+7*hit), 'jaw': turn(-37*pulse(t, 0, .294, .421))}, {}
    if name == 'attack_right':
        wind = pulse(t, 0, .112, .29)
        reach = pulse(t, .12, .4, .91)
        open_jaw = pulse(t, .07, .29, .4)
        return {'neck_1': turn(-7*wind-14*reach), 'neck_2': turn(-7*reach),
                'head': turn(18*open_jaw-3*reach), 'jaw': turn(-47*open_jaw)}, {}
    if name == 'impale_hold':
        rock = sin(tau*t)
        return {'neck_1': turn(7+1.5*rock, 5*rock), 'neck_2': turn(3, 3*rock),
                'head': turn(-3, -4*rock, 9*rock), 'jaw': turn(-30-1.5*rock)}, {}
    held = 1-ease(t)
    release = pulse(t, 0, .31, 1)
    return {'neck_1': turn(7*held+4*release), 'neck_2': turn(3*held),
            'head': turn(-3*held+9*release), 'jaw': turn(-30*held-18*release)}, {}


def swimming(name, phi):
    p = Pose()
    beat = sin(phi)
    if name == 'swim_turn':
        for i in range(1, 7):
            p.rot[f'tail_{i}'] = turn(0, -7+1.2*sin(phi-.63*i))
        p.rot['neck_1'] = turn(0, 10)
        p.rot['head'] = turn(0, 6)
        p.rot['chest'] = turn(0, 8, 5+1.5*beat)
        return p.rot, {}
    if name in ('swim_ascend', 'swim_descend'):
        pitch = 1 if name == 'swim_ascend' else -1
        p.rot['pelvis'] = turn(pitch*(13+1.5*beat))
        p.rot['head'] = turn(6*pitch)
        for i in range(1, 7):
            p.rot[f'tail_{i}'] = turn(-pitch*(3+.62*sin(phi-.54*i)))
        return p.rot, {}
    power = {'swim_idle': .19, 'swim': .79, 'swim_sprint': 1}[name]
    p.rot['pelvis'] = turn(2+.72*beat, power*7*beat, 3*power*cos(phi))
    p.rot['chest'] = turn(-.6*beat, -8*power*sin(phi+.38))
    p.rot['neck_1'] = turn(2, -3*power*sin(phi+.97))
    p.rot['head'] = turn(-3, 2*power*beat)
    p.rot['jaw'] = turn(CLOSE-1.6*power*beat**2)
    for i in range(1, 7):
        wave = phi-.73*i
        p.rot[f'tail_{i}'] = turn(1.3*cos(wave), (9+i)*power*sin(wave))
    for s, side in SIDES:
        pull = s*sin(phi)*(.17 if power > .9 else .92)
        p.rot['arm_'+side] = turn(-41-17*power+12*pull, 0, -s*18)
        p.rot['forearm_'+side] = turn(-7-8*pull)
        p.rot['hand_'+side] = turn(-43+13*pull)
        p.rot['thigh_'+side] = turn(-35-13*power+19*pull, 0, -s*17)
        p.rot['shank_'+side] = turn(4-7*pull)
        p.rot['hock_'+side] = turn(-8+10*pull)
        p.rot['toes_'+side] = turn(-21+9*pull)
    return p.rot, {'pelvis': (0, .022*beat, 0)}


def collapse(name, t):
    p = Pose()
    down = {'death': ease(t*1.42), 'torpor_in': ease(t), 'torpor_idle': 1, 'torpor_out': ease(1-t)}[name]
    p.rot['pelvis'] = turn(-2*down, 0, 8*down)
    p.rot['jaw'] = turn(CLOSE-8*down)
    p.rot['chest'] = turn(.91*sin(tau*t) if name == 'torpor_idle' else 0)
    p.rot['neck_1'] = turn(-9*down, -13*down)
    p.rot['neck_2'] = turn(4*down, -7*down)
    for i in range(1, 7):
        p.rot[f'tail_{i}'] = turn(1.2*down, 13*down)
    for s, side in SIDES:
        p.rot['thigh_'+side] = turn(-30*down, 0, -s*47*down)
        p.rot['shank_'+side] = turn(-17*down)
        p.rot['hock_'+side] = turn(14*down)
        p.rot['toes_'+side] = turn(-30*down)
        p.rot['arm_'+side] = turn(24*down, 0, -s*57*down)
        p.rot['forearm_'+side] = turn(22*down)
        p.rot['hand_'+side] = turn(-31*down)
    p.apply(bpy.data.objects[SPECIES], None)
    bpy.context.view_layer.update()
    body = bpy.data.objects[SPECIES+'_body'].evaluated_get(bpy.context.evaluated_depsgraph_get())
    return p.rot, {'pelvis': (0, -min(v.co.z for v in body.data.vertices), 0)}


def pose(name, t):
    phi = tau*t
    beat = sin(phi)
    if name in ('death', 'torpor_in', 'torpor_idle', 'torpor_out'):
        return collapse(name, t)
    if name.startswith('swim'):
        return swimming(name, phi)
    if name == 'flinch':
        jerk = pulse(t, 0, .27, 1)
        return {'neck_2': turn(12*jerk, 11*jerk), 'head': turn(-7*jerk, 6*jerk)}, {}
    if name == 'torpor_eat':
        return {'neck_2': turn(4*beat), 'jaw': turn(-13*beat**2)}, {}
    if name.startswith(('attack', 'impale')):
        return attack(name, t)
    p = Pose()
    gait = GAITS.get(name)
    air = name in ('fall', 'carried', 'jump')
    land = pulse(t, 0, .26, .95) if name == 'land' else 0
    call = pulse(t, .05, .36, 1) if name in ('call', 'startled') else 0
    dip = pulse(t, .1, .46, 1) if name == 'idle_scent' else 0
    look = 41*beat*ease(t*5)*ease((1-t)*5) if name in ('turn', 'idle_look') else 0
    dx, dy = .005*beat, -.006+.006*cos(phi)-.14*land-.092*dip
    pitch, yaw, roll = -1.8*land-4*dip, 0, .38*beat
    nod, sway = 1.9*beat+24*call-28*dip, 2.13
    if gait:
        power = {'walk': .2, 'trot': .62, 'run': 1}[name]
        rate = phi if name == 'run' else phi*2
        dx = .018*beat
        dy = -.073-.03*power+(.009+.032*power)*sin(rate-.76)
        pitch = (.52+1.02*power)*sin(rate-.29)
        yaw, roll = 3.3*cos(phi-.19), 1.9*beat
        nod, sway = -pitch+2*cos(rate-.39), 4.75
    elif air:
        pitch, roll = (8 if name == 'jump' else 2.3)*beat, 1.72*cos(phi)
    p.shift = B((dx, dy, 0))
    p.rot['pelvis'] = turn(pitch, yaw, roll)
    p.rot['chest'] = turn(.32*beat, -1.9*yaw, -.39*roll)
    p.rot['neck_1'] = turn(.46*nod, .34*look+.3*yaw)
    p.rot['neck_2'] = turn(.36*nod, .35*look+.34*yaw)
    p.rot['head'] = turn(.18*nod+7*call, .31*look, -.54*roll+.12*look)
    p.rot['jaw'] = turn(CLOSE-(43+4*cos(3*phi))*call-7*dip*sin(4*phi)**2)
    for i in range(6):
        wave = phi-.75*i
        p.rot[f'tail_{i+1}'] = turn(-.16*pitch+.66*sin(wave), sway*sin(wave)-.34*yaw)
    for fore in (True, False):
        for j, (s, side) in enumerate(SIDES):
            i = j if fore else j+2
            if gait:
                args = step(gait, t, i, .117+.127*power)
            elif air:
                leap = pulse(t, .03, .39, .95) if name == 'jump' else .62+.04*beat
                args = (.34 if fore else -.33)*leap, .195*leap, -28*leap
            else:
                args = 0, .13*max(0, beat if i in (0, 3) else -beat)**2 if name == 'turn' else 0, 0
            plant(p, side, s, fore, .86 if fore else .68, *args)
    return p.rot, {'pelvis': (dx, dy, 0)}


if __name__ == '__main__':
    animate(__file__, LOOPS, ONCE, pose)
