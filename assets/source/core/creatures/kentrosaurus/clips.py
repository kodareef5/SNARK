"""Keep the feet planted under a counterbalancing neck and a sweeping tail."""
from math import cos, sin, tau
import sys
import bpy
from rig import B, HERE, SIDES, SPECIES
from reef_rig import animate
from theropod_clips import GAITS, Pose, ease, pulse, turn

sys.path.append(str(HERE.parent/'kaprosuchus'))
from stride import plant, step

LOOPS = {'idle': 104, **{k: v['frames'] for k, v in GAITS.items()}, 'swim': 32,
         'swim_idle': 69, 'fall': 29, 'carried': 42, 'torpor_idle': 98}
ONCE = {'idle_look': 81, 'idle_graze': 118, 'attack': 32, 'attack_right': 32,
        'impale_in': 29, 'impale_hold': 181, 'impale_out': 24,
        'land': 18, 'turn': 29, 'call': 46, 'startled': 24, 'flinch': 14,
        'torpor_in': 38, 'torpor_eat': 27, 'torpor_out': 44, 'death': 49}
CLOSE = 17


def attack(name, t):
    if name.startswith('attack'):
        side = 1 if name == 'attack' else -1
        wind = pulse(t, 0, .254, .438)
        swing = pulse(t, .235, .615, 1)
        force = side*(swing-.39*wind)
        arc = force*16
        pitch = 1.06*swing-1.54*wind
    elif name == 'impale_in':
        draw = pulse(t, 0, .224, .459)
        thrust = ease(t/.454)
        force = draw*.55+.149*thrust
        arc = force*11
        pitch = -2.2*draw+1.3*thrust
    elif name == 'impale_hold':
        lift = ease(t*11)
        force = .149+lift*(.49+.079*sin(5*tau*t))
        arc = force*11
        pitch = 1.3-lift*(4.47+.53*sin(6*tau*t))
    else:
        release = 1-ease(t)
        force = .639*release
        arc = force*11
        pitch = -3.17*release+1.1*pulse(t, 0, .554, 1)
    rot = {'neck_1': turn(2*force, -11*force), 'neck_2': turn(0, -8*force),
           'head': turn(0, -5*force), 'jaw': turn(-14*abs(force))}
    for i in range(1, 8):
        rot[f'tail_{i}'] = turn(pitch, arc*(.81 if i < 3 else 1.08))
    return rot, {}


def swimming(name, phi):
    p = Pose()
    power = .25 if name == 'swim_idle' else 1
    p.rot['pelvis'] = turn(2+.5*sin(phi), 2*cos(phi), 1.5*sin(phi))
    p.rot['chest'] = turn(.77*cos(phi), -3.1*cos(phi))
    p.rot['neck_1'] = turn(8+.6*cos(phi))
    p.rot['head'] = turn(-6)
    p.rot['jaw'] = turn(CLOSE)
    for i in range(1, 8):
        p.rot[f'tail_{i}'] = turn(.76*cos(phi-.53*i), 2.84*power*sin(phi-.58*i))
    for s, side in SIDES:
        swing = s*power
        p.rot['arm_'+side] = turn(-25+31*swing*sin(phi), 0, -s*10)
        p.rot['forearm_'+side] = turn(8+24*swing*cos(phi))
        p.rot['hand_'+side] = turn(-35+12*swing*sin(phi))
        p.rot['thigh_'+side] = turn(-17-28*swing*sin(phi))
        p.rot['shank_'+side] = turn(-23-19*swing*cos(phi))
        p.rot['hock_'+side] = turn(23+14*swing*sin(phi))
        p.rot['toes_'+side] = turn(-32+16*swing*cos(phi))
    return p.rot, {'pelvis': (0, .025*sin(phi), 0)}


def collapse(name, t):
    p = Pose()
    down = {'death': ease(t*1.42), 'torpor_in': ease(t), 'torpor_idle': 1, 'torpor_out': ease(1-t)}[name]
    p.rot['pelvis'] = turn(-2*down, 0, 77*down)
    p.rot['jaw'] = turn(CLOSE-8*down)
    p.rot['chest'] = turn(.91*sin(tau*t) if name == 'torpor_idle' else 0)
    p.rot['neck_1'] = turn(-9*down, -13*down)
    p.rot['neck_2'] = turn(4*down, -7*down)
    for i in range(1, 8):
        p.rot[f'tail_{i}'] = turn(1.2*down, 3*down)
    for s, side in SIDES:
        p.rot['thigh_'+side] = turn(-30*down, 0, -s*8*down)
        p.rot['shank_'+side] = turn(-17*down)
        p.rot['hock_'+side] = turn(14*down)
        p.rot['toes_'+side] = turn(-30*down)
        p.rot['arm_'+side] = turn(24*down, 0, -s*7*down)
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
    air = name in ('fall', 'carried')
    land = pulse(t, 0, .26, .95) if name == 'land' else 0
    call = pulse(t, .05, .36, 1) if name in ('call', 'startled') else 0
    dip = ease(t/.32)*ease((1-t)/.28) if name == 'idle_graze' else 0
    look = 41*beat*ease(t*5)*ease((1-t)*5) if name in ('turn', 'idle_look') else 0
    dx, dy = .005*beat, -.006+.006*cos(phi)-.14*land-.159*dip
    pitch, yaw, roll = -1.8*land-4*dip, 0, .38*beat
    nod, sway = 1.9*beat+24*call-51*dip, 1.21
    if gait:
        power = {'walk': .2, 'trot': .62, 'run': 1}[name]
        rate = phi if name == 'run' else phi*2
        dx = .018*beat
        dy = -.108-.03*power+(.009+.014*power)*sin(rate-.76)
        pitch = (.49+.89*power)*sin(rate-.29)
        yaw, roll = 2.1*cos(phi-.19), 1.9*beat
        nod, sway = -pitch+2*cos(rate-.39), 1.87
    elif air:
        pitch, roll = 2.3*beat, 1.72*cos(phi)
    p.shift = B((dx, dy, 0))
    p.rot['pelvis'] = turn(pitch, yaw, roll)
    p.rot['chest'] = turn(.32*beat, -1.9*yaw, -.39*roll)
    p.rot['neck_1'] = turn(.46*nod, .34*look+.3*yaw)
    p.rot['neck_2'] = turn(.36*nod, .35*look+.34*yaw)
    p.rot['head'] = turn(.18*nod+7*call, .31*look, -.54*roll+.12*look)
    p.rot['jaw'] = turn(CLOSE-(26+3*cos(3*phi))*call-7*dip*sin(4*phi)**2)
    for i in range(7):
        wave = phi-.75*i
        p.rot[f'tail_{i+1}'] = turn(-.16*pitch+.66*sin(wave), sway*sin(wave)-.34*yaw)
    for fore in (True, False):
        for j, (s, side) in enumerate(SIDES):
            i = j if fore else j+2
            if gait:
                args = step(gait, t, i, .117+.127*power)
            elif air:
                leap = .62+.04*beat
                args = (.34 if fore else -.33)*leap, .195*leap, -28*leap
            else:
                args = 0, .13*max(0, beat if i in (0, 3) else -beat)**2 if name == 'turn' else 0, 0
            plant(p, side, s, fore, .21 if fore else .24, *args)
    return p.rot, {'pelvis': (dx, dy, 0)}


if __name__ == '__main__':
    animate(__file__, LOOPS, ONCE, pose)
