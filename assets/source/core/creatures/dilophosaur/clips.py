"""Sweep the three frill rays together along the nape, then flash both fans before the spit."""
import json
from math import cos, pi, sin, tau

import bpy
from mathutils import Quaternion

from rig import B, HERE, SPECIES
from theropod_clips import Pose, ease, pulse, turn

GAITS = json.loads((HERE/'gaits.json').read_text())
LOOPS = {'idle': 83, 'swim': 26, 'swim_idle': 43, 'fall': 19, 'carried': 38, 'torpor_idle': 73,
         **{k: v['frames'] for k, v in GAITS.items()}}
ONCE = {'idle_look': 61, 'idle_scent': 51, 'attack': 21, 'spit': 36, 'land': 14, 'turn': 18, 'call': 32,
        'startled': 18, 'flinch': 12, 'torpor_in': 32, 'torpor_eat': 22, 'torpor_out': 39, 'death': 40}
SIDES = [('l', 1), ('r', -1)]
CLOSED = 42


def frill(p, name, f, t):
    for side, sign in SIDES:
        for i, ray in enumerate(('high', 'mid', 'low')):
            # The upper ray leads the opening. The lower edge follows through after release.
            at = f-.59*i-.37*(sign < 0)
            wave = sin(tau*t-.5*i+sign*.31)
            spread = 0
            if name in ('spit', 'call', 'startled', 'attack'):
                begin, peak, fold, end = {
                    'spit': (2, 9, 21, 33), 'call': (3, 9, 19, 29),
                    'startled': (0, 4, 8, 15), 'attack': (0, 5, 11, 18),
                }[name]
                spread = ease((at-begin)/(peak-begin))*ease((end-at)/(end-fold))
                spread *= 1 + .044*sin((at-peak)*1.52)*ease((at-begin)/4)
            elif name in GAITS:
                spread = {'walk': .01, 'trot': .154, 'run': .47}[name]*(1+.073*wave)
            elif name in ('idle', 'idle_look', 'idle_scent'):
                spread = .014+.012*wave+.086*pulse(t, .48, .52, .63)*(1+.38*sign)
            gather = turn(22) @ turn(0, 78*sign) @ turn(0, 0, (1-i)*43*sign) @ turn(14)
            p.rot['frill_'+ray+'_'+side] = gather.slerp(Quaternion(), min(1, spread))
            if spread > 1:
                p.rot['frill_'+ray+'_'+side] @= turn(0, -sign*75*(spread-1))


def step(gait, phase):
    duty, stride = gait['duty'], gait['stride']
    travel = (.5*duty-phase)*stride
    if phase <= duty:
        return travel, 0, 0
    swing = (phase-duty)/(1-duty)
    arch = sin(pi*swing)**1.55
    return travel+stride*ease(swing), (.047+.057*stride)*arch*(1+.16*cos(pi*swing)), -47*arch*cos(pi*swing)


def prone(p, name, t):
    down = {'death': ease(1.4*t), 'torpor_in': ease(t), 'torpor_out': ease(1-t), 'torpor_idle': 1}[name]
    p.rot['pelvis'] = turn(-4*down, 0, 84*down)
    p.rot['chest'] = turn(1.6*sin(t*tau) if name == 'torpor_idle' else 0)
    p.rot['neck_1'] = turn(-9*down, -6*down)
    p.rot['neck_2'] = turn(-7*down, -4*down)
    p.rot['head'] = turn(-4*down, -5*down, -14*down)
    p.rot['jaw'] = turn(CLOSED-(24 if name == 'death' else 4)*down)
    for i in range(6):
        p.rot[f'tail_{i+1}'] = turn((4-i)*down, 2*down)
    for side, sign in SIDES:
        p.rot['thigh_'+side] = turn((39+sign*12)*down)
        p.rot['shank_'+side] = turn(-67*down)
        p.rot['toes_'+side] = turn(-44*down)
        p.rot['arm_'+side] = turn(-34*down)


def pose(name, f, t):
    p = Pose()
    phi = tau*t
    beat, sway = sin(phi), cos(phi)
    if name == 'flinch':
        recoil = pulse(t, 0, .24, 1)
        p.rot['neck_1'] = turn(11*recoil, -13*recoil)
        p.rot['head'] = turn(-9*recoil, 4*recoil, 15*recoil)
        return p
    if name == 'torpor_eat':
        p.rot['jaw'] = turn(-12*beat*beat)
        p.rot['head'] = turn(4*beat)
        return p
    frill(p, name, f, t)
    if name in ('death', 'torpor_idle', 'torpor_in', 'torpor_out'):
        prone(p, name, t)
        return p
    lean = yaw = roll = rise = shift = forward = arm = gape = nod = tilt = look = 0
    wave = 2.4
    feet = [(0, 0, 0)]*2
    if name in GAITS:
        gait = GAITS[name]
        speed = {'walk': .18, 'trot': .55, 'run': 1}[name]
        rise = -.047-.025*speed-(.014+.029*speed)*cos(2*phi-tau*gait['duty'])
        lean = 1.6*sin(2*phi)-4*speed
        roll, shift, yaw = (2.4-speed)*beat, .016*beat, 3.7*sway
        nod, tilt = -lean*.7, 1.8*speed*cos(2*phi-.43)
        gape = speed**2*(3.4+1.8*sin(2*phi-.7))
        wave, arm = 3.2, (7+speed*10)*sin(phi-.29)
        feet = [step(gait, (t+i*.5) % 1) for i in range(2)]
    elif name == 'spit':
        # The throat loads behind the display, then the muzzle snaps level on release.
        draw = ease(f/10)*ease((16-f)/4)
        launch = pulse(f, 12, 17, 24)
        recoil = pulse(f, 17, 23, 35)
        rise, forward = -.064*draw-.022*launch, -.076*draw+.123*launch-.051*recoil
        lean, nod = 6*draw-2*launch+4*recoil, 12*draw-6*launch+5*recoil
        tilt = -11*draw+14*launch+3*recoil
        gape = 43*ease((f-5)/6)*ease((26-f)/9)+2*sin(phi*4)*draw
        arm, wave = 11*draw-21*launch+8*recoil, 5
    elif name == 'attack':
        draw, snap, pull = pulse(f, 0, 5, 10), pulse(f, 5, 10, 17), pulse(f, 11, 15, 20)
        rise, forward = -.055*snap, -.036*draw+.138*snap-.025*pull
        lean, roll = 3*draw-6*snap, 3*draw-4*pull
        nod, tilt, look = 7*draw-9*snap, 6*draw+4*snap, -8*draw+10*pull
        gape = 47*pulse(f, 0, 7, 10)+3*pull
        arm, wave = 16*draw-14*snap, 4
    elif name in ('call', 'startled'):
        alert = pulse(t, 0, .31, 1)
        rise, forward = -.035*alert, -.051*alert
        lean, nod, tilt = 4*alert, 14*alert, (6+4*sin(4*phi))*alert
        gape = (44+4*sin(4*phi))*alert
        arm, wave, look = 18*alert, 5, 11*beat*alert
    elif name.startswith('swim'):
        drive = .27 if name == 'swim_idle' else 1
        rise, lean = .017*sin(2*phi), 4
        roll, yaw, nod = 4*drive*beat, 4*drive*sway, 4+1.6*sway
        wave, arm = 8*drive, -17*drive
        feet = [(-.148+sign*.159*drive*sway, .136+sign*.084*drive*beat, -37+sign*25*beat) for _, sign in SIDES]
    elif name in ('fall', 'carried'):
        lean, nod = -5+3*beat, 4*sway
        feet = [(sign*.103, .128+.024*sway, -26+11*beat) for _, sign in SIDES]
    elif name == 'land':
        rise = -.105*pulse(t, 0, .31, 1)
        lean, arm = 51*rise, -155*rise
    elif name == 'turn':
        look, yaw = 28*beat, 6*beat
        feet = [(0, .074*max(0, sign*beat), 0) for _, sign in SIDES]
    elif name == 'idle_scent':
        dip = pulse(t, 0, .48, 1)
        rise, lean = -.066*dip, -7*dip
        nod, tilt, look = -36*dip, (4*sin(4*phi)-9)*dip, 15*dip
    elif name == 'idle_look':
        look, nod, tilt = 56*beat*ease(5*t)*ease(5*(1-t)), 6*(1-sway), 3*beat
    else:
        p.rot['chest'] = turn(.77*beat)
        look = 14*pulse(f, 8, 13, 28)-19*pulse(f, 44, 48, 65)
        nod, tilt = 1.4*beat+.6*sin(2*phi), 1.6*sin(2*phi-.3)
        gape = 2.1*pulse(f, 54, 58, 67)
        shift = .009*sin(phi-.4)
        arm = 2.2*sin(phi-.6)
    p.shift = B((shift, rise, forward))
    p.rot['pelvis'] = turn(lean, yaw, roll)
    p.rot['neck_1'] = turn(.47*nod, .26*look-.56*yaw)
    p.rot['neck_2'] = turn(.36*nod, .28*look-.44*yaw)
    p.rot['head'] = turn(.17*nod+tilt, .46*look, -.72*roll+.13*look)
    p.rot['jaw'] = turn(CLOSED-gape)
    for i in range(6):
        lag = phi-.67*i
        balance = (.12+.024*i)*yaw+.046*look
        p.rot[f'tail_{i+1}'] = turn(-lean*.25+(.42+.14*i)*sin(lag),
                                     wave*(.61+.17*i)*sin(lag-.13*i)-balance)
    for i, (side, sign) in enumerate(SIDES):
        swing = -sign*arm if name in GAITS else arm
        p.rot['arm_'+side] = turn(swing+2*beat, sign*2*sin(phi-.22*sign))
        p.rot['forearm_'+side] = turn(-.48*swing+1.6*sin(phi-.44))
        p.rot['hand_'+side] = turn(.29*swing-3.1*sin(phi-.79))
        p.plant(side, *feet[i])
    return p


def animate():
    arm, body = bpy.data.objects[SPECIES], bpy.data.objects[SPECIES+'_body']
    arm.animation_data_create()
    for name, frames in {**LOOPS, **ONCE}.items():
        arm.animation_data.action = bpy.data.actions.new(name)
        arm.animation_data.action.use_fake_user = True
        loop = name in LOOPS
        for frame in range(frames+int(loop)):
            f = frame % frames
            p = pose(name, f, f/(frames if loop else frames-1))
            if name in ('torpor_in', 'torpor_out', 'torpor_idle', 'death'):
                p.apply(arm, None)
                bpy.context.view_layer.update()
                skin = body.evaluated_get(bpy.context.evaluated_depsgraph_get())
                p.shift.z -= min(v.co.z for v in skin.data.vertices)
            p.apply(arm, frame)
        arm.animation_data.action = None
    Pose().apply(arm, None)
    bpy.context.scene.frame_set(0)


if __name__ == '__main__':
    animate()
