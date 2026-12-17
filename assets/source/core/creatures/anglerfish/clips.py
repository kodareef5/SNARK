"""An angler holds its head on the prey while the fin rays and fishing rod trail its turns."""
from bisect import bisect_right
from functools import lru_cache
from math import cos, radians, sin, tau

import bpy
from mathutils import Euler, Matrix, Vector

from rig import REST_GAPE

TICKS = {
    'idle': 100, 'swim_idle': 108, 'swim': 44, 'swim_sprint': 30, 'swim_surge': 18,
    'swim_turn': 44, 'swim_ascend': 44, 'swim_descend': 44, 'attack': 25, 'flinch': 19,
    'death': 82, 'jump': 19, 'fall': 46, 'land': 41, 'land_swim': 35,
    'torpor_in': 58, 'torpor_idle': 96, 'torpor_eat': 34, 'torpor_out_swim': 62,
}
EXTREMES = ('jaw_shut', 'jaw_open', 'tail_left', 'tail_right', 'stalk_forward',
            'stalk_back', 'fins_flat', 'fins_spread')


@lru_cache(maxsize=None)
def tangents(times, poses):
    slopes = [(b-a)/(v-u) for a,b,u,v in zip(poses, poses[1:], times, times[1:])]
    return (0., *(2*a*b/(a+b) if a*b > 0 else 0. for a,b in zip(slopes, slopes[1:])), 0.)


def key(frame, times, poses):
    i = bisect_right(times, frame) - 1
    if i < 0:
        return poses[0]
    if i >= len(times)-1:
        return poses[-1]
    width = times[i+1] - times[i]
    u = (frame-times[i])/width
    v = 1-u
    speed = tangents(times, poses)
    return ((1+2*u)*v*v*poses[i] + u*v*v*width*speed[i]
            + (1+2*v)*u*u*poses[i+1] - u*u*v*width*speed[i+1])


class Fish:
    def __init__(self, arm):
        self.arm = arm
        self.bones = arm.pose.bones
        self.bind = {b.name: b.matrix_local.to_quaternion() for b in arm.data.bones}
        self.inverse = {name: q.inverted() for name,q in self.bind.items()}

    def reset(self):
        for bone in self.bones:
            bone.rotation_mode = 'QUATERNION'
            bone.matrix_basis = Matrix.Identity(4)

    def turn(self, name, pitch=0, yaw=0, bank=0):
        q = Euler((radians(pitch), radians(bank), radians(yaw)), 'XYZ').to_quaternion()
        self.bones[name].rotation_quaternion = self.inverse[name] @ q @ self.bind[name]

    def shift(self, side=0, ahead=0, up=0):
        self.bones['root'].location = self.inverse['root'] @ Vector((side, -ahead, up))


def stroke(phase):
    # A fin loads over the middle of the sweep and coasts briefly at reversal.
    return sin(phase) * (.88 + .12*sin(phase)**2)


def tail(fish, phase, power, steer=0, droop=0):
    previous = 0
    for i,(swing,delay,curve) in enumerate((
            (1.3, 0, .015), (4.2, .45, .13), (12, 1.03, .35),
            (27, 1.63, .66), (42, 2.20, 1.0))):
        tangent = swing*power*stroke(phase-delay) + steer*curve
        fish.turn('spine_'+str(i+1), pitch=droop*(i+1)/15, yaw=tangent-previous)
        previous = tangent
    for name,delay,twist in [('upper', 2.78, -2.4), ('lower', 2.98, 3.6)]:
        tangent = (49 if name == 'upper' else 54)*power*stroke(phase-delay) + steer
        fish.turn('caudal_'+name, yaw=tangent-previous, bank=twist*power*cos(phase-delay))


def streamed(s):
    # The arch straightens against the current while the hanging bulb folds back.
    return -21*(1-s)**2 + 32*s*s


def line(fish, read):
    # Each joint follows a tangent sampled farther in the past than the one below it.
    old_pitch = old_sway = 0
    for i in range(1, 6):
        pitch, sway = read(i/5)
        fish.turn('stalk_'+str(i), pitch=pitch-old_pitch, bank=sway-old_sway)
        old_pitch, old_sway = pitch, sway
    pitch, sway = read(1.2)
    fish.turn('lure', pitch=.65*(pitch-old_pitch), bank=.65*(sway-old_sway))


def fins(fish, phase, scull=1, tuck=0, flare=0, turn=0, trim=0):
    for side, sign in [('l', 1), ('r', -1)]:
        beat = phase + sign*.19
        sweep = scull*(4.8*sin(beat) + 1.2*sin(2*beat-.60))
        feather = scull*5.3*cos(beat-.35)
        fish.turn('pectoral_'+side, pitch=-3*trim, yaw=sign*(sweep+12*tuck-7*flare)-7*turn,
                  bank=sign*(feather-17*tuck+3*flare+8*trim)-8*turn)
        fish.turn('pectoral_tip_'+side, yaw=sign*(3.8*scull*sin(beat-.78)+4*tuck-3*flare),
                  bank=sign*(4.2*scull*cos(beat-1.01)-2*tuck+1.5*flare))
        fish.turn('pelvic_'+side, yaw=sign*(2.1*scull*sin(beat-.41)+5*tuck-4*flare),
                  bank=sign*(2.7*scull*cos(beat-.6)-7*tuck+4*trim))
    fish.turn('dorsal', pitch=-6*tuck+3*flare, bank=2*scull*sin(phase-.69)-5*turn)
    fish.turn('anal', pitch=4*tuck-3*flare, bank=-2.7*scull*sin(phase-.87)-3*turn)


def swim(fish, frame, name):
    p = tau*frame/TICKS[name]
    power, tuck = {'swim_sprint': (1.23, .54), 'swim_surge': (1.46, 1)}.get(name, (1, 0))
    steering = float(name == 'swim_turn')
    trim = int(name == 'swim_ascend') - int(name == 'swim_descend')
    sway = stroke(p)
    fish.shift(side=-.010*power*sway, up=.006*cos(2*p))
    fish.turn('root', pitch=-21*trim+.45*cos(2*p), yaw=.70*power*sway+3*steering,
              bank=.95*power*sin(p-.68)+17*steering)
    tail(fish, p, power, steer=-35*steering, droop=-4*trim)
    fish.turn('skull', pitch=1.6*trim-.30*cos(2*p), yaw=-1.45*power*sway+8*steering,
              bank=-4.3*steering)
    fish.turn('jaw', pitch=-(3+2.2*tuck)+1.7*cos(p-.2))
    fish.turn('throat', pitch=1.8*cos(p-.57))
    fins(fish, p, scull=.9-.6*tuck, tuck=tuck, turn=steering, trim=trim)
    line(fish, lambda s: (tuck*streamed(s)+s*(3.4*cos(2*p-1.55*s)+3*trim),
                          s*(7.2*power*stroke(p-1.86*s)-8*steering)))


def hover(fish, frame):
    p = tau*frame/TICKS['swim_idle']
    # Two short sculls and one long coast hold the animal over the same patch of water.
    breath = sin(2*p-.21)
    fish.shift(side=.012*sin(p), ahead=.015*cos(2*p-.78), up=.027*cos(2*p-.23))
    fish.turn('root', pitch=1.6*sin(p), bank=1.3*sin(p-.47))
    fish.turn('skull', pitch=-.9*sin(p)+.45*breath, yaw=3.2*sin(p))
    fish.turn('jaw', pitch=-5+3.8*breath)
    fish.turn('throat', pitch=3.5*sin(2*p-.89))
    tail(fish, p, .30+.10*cos(2*p), steer=3.5*sin(p-.32))
    fins(fish, 2*p+.18*sin(p), scull=1.55, flare=.33)
    line(fish, lambda s: (s*(8*cos(2*p-1.12*s)+3.4*sin(3*p-.8*s)),
                          s*(11*sin(p-1.3*s)+2.9*cos(2*p-s))))
    fish.bones['lure'].scale = (1+.046*(.5+.5*cos(2*p-1.24))**3,)*3


def bite(fish, f):
    times = (0, 4, 8, 9, 11, 12, 15, 18, 21, 25)
    advance = key(f, times, (0, -.048, .012, .083, .235, .245, .185, .136, .06, 0))
    pitch = key(f, times, (0, 2, -6, -7, 2, 3, -1, 1, -.6, 0))
    shake = key(f, (0, 6, 10, 12, 15, 18, 21, 25), (0, -3, 0, 1, -13, 10, -4, 0))
    gape = key(f, times, (REST_GAPE, REST_GAPE+1, 56, 60, 10, 10, 14, 17, 28, REST_GAPE))
    load = key(f, (0, 6, 11, 15, 25), (0, 1, -.7, .26, 0))
    brake = key(f, (0, 8, 12, 16, 25), (0, -.47, -.75, 1, 0))
    fish.shift(ahead=advance, up=.026*load)
    fish.turn('root', pitch=2.6*load, bank=2.5*load)
    fish.turn('skull', pitch=pitch, yaw=shake, bank=.28*shake)
    fish.turn('jaw', pitch=gape-REST_GAPE)
    fish.turn('throat', pitch=2.5*load)
    tail(fish, tau*f/25+.42, .32+.59*abs(load), steer=27*load)
    fins(fish, tau*f/25, scull=.3, flare=max(0,brake), tuck=max(0,-brake))
    def drag(s):
        bend = key(f-3.2*s, (0, 5, 10, 12, 16, 19, 22), (0, 8, -21, -25, 13, -5, 0))
        side = key(f-3*s, (0, 9, 12, 15, 18, 22), (0, 2, -3, 14, -10, 0))
        return -bend/27*streamed(s), s*side
    line(fish, drag)


def layer(fish, f, name):
    if name == 'flinch':
        pain = key(f, (0, 3, 8, 13, 18), (0, 1, -.31, .09, 0))
        fish.turn('skull', pitch=-7*pain, yaw=11*pain, bank=4.2*pain)
        fish.turn('jaw', pitch=6*pain)
        fish.turn('pectoral_l', yaw=-12*pain, bank=7*pain)
        fish.turn('pectoral_r', yaw=7*pain, bank=-3*pain)
        line(fish, lambda s: (0, s*key(f-4*s, (0, 3, 7, 11, 15), (0, -14, 6, -2, 0))))
    else:
        swallow = key(f, (0, 6, 11, 15, 22, 31, 34), (0, 8, 13, -4, -3, 1, 0))
        fish.turn('jaw', pitch=swallow)
        fish.turn('skull', pitch=-.25*swallow)
        fish.turn('throat', pitch=key(f, (0, 7, 13, 19, 27, 34), (0, 1, -2, 8, 3, 0)))
        line(fish, lambda s: (s*key(f-3*s, (0, 12, 17, 23, 31), (0, 3, -2, .7, 0)), 0))


def torpor(fish, f, name):
    sleeping = name == 'torpor_idle'
    waking = name == 'torpor_out_swim'
    p = tau*f/TICKS[name]
    if sleeping:
        slack, beat, effort = 1, 0, 0
    elif waking:
        slack = key(f, (0, 8, 21, 37, 53, 62), (1, 1, .78, .20, -.06, 0))
        effort = key(f, (0, 12, 24, 39, 52, 62), (0, .04, .52, 1, .60, .32))
        beat = sin(p*1.4)*effort
    else:
        slack = key(f, (0, 9, 23, 39, 50, 58), (0, .09, .77, 1.06, 1, 1))
        effort = key(f, (0, 7, 18, 30, 41, 58), (.35, .78, .26, .15, 0, 0))
        beat = sin(p*1.3)*effort
    breath = sin(p) if sleeping else 0
    fish.shift(side=.027*slack, up=-.062*slack)
    fish.turn('root', pitch=8*slack-2.3*beat, bank=35*slack+3.7*beat)
    fish.turn('skull', pitch=5*slack, yaw=4*slack-2*beat)
    fish.turn('jaw', pitch=3.8*slack+.96*breath)
    fish.turn('throat', pitch=(1.1*sin(p)**3 if sleeping else 0))
    tail(fish, 1.5*p, effort, steer=17*slack, droop=-11*slack)
    fins(fish, p, scull=effort, tuck=.49*slack, flare=.48*abs(beat))
    def sink(s):
        if sleeping:
            delayed = slack
        elif waking:
            delayed = key(f-3*s, (0, 11, 24, 39, 53), (1, 1, .76, .1, 0))
        else:
            delayed = key(f-3*s, (0, 12, 25, 38, 52), (0, .07, .75, 1.13, 1))
        return s*(17*delayed+3.5*beat), s*(-12*delayed+2.2*beat)
    line(fish, sink)


def death(fish, f):
    bank = key(f, (0, 7, 16, 31, 46, 57, 69, 82), (0, -5, 10, 76, 137, 160, 171, 169))
    slack = key(f, (0, 7, 21, 43, 68), (0, .03, .42, .92, 1))
    last_kick = key(f, (0, 6, 15, 26, 44), (.45, .96, .7, .18, 0))
    fish.shift(side=.075*slack, ahead=.064*slack, up=-.13*slack)
    fish.turn('root', pitch=9*slack-2*last_kick, bank=bank)
    fish.turn('skull', pitch=6*slack, yaw=-8*slack, bank=-3.8*slack)
    fish.turn('jaw', pitch=key(f, (0, 8, 17, 31, 67), (0, 6.4, 1.2, 7.8, 9)))
    fish.turn('throat', pitch=4*slack)
    tail(fish, tau*f/32, last_kick, steer=21*slack, droop=9*slack)
    fins(fish, tau*f/36, scull=last_kick, tuck=.48*slack)
    def drift(s):
        bow = key(f-6*s, (0, 7, 20, 37, 57, 73), (0, -7, 12, 20, 13, 15))
        sway = key(f-9*s, (0, 8, 24, 40, 57, 72), (0, 7, -17, -23, 8, 4))
        return s*bow, s*sway
    line(fish, drift)


def dry(fish, f, name):
    idle = name == 'idle'
    times = (0, 13, 27, 33, 40, 47, 58, 75, 100) if idle else (0, 3, 7, 13, 20, 29, 41)
    force = (0, 0, .20, 1, -.72, .36, 0, 0, 0) if idle else (0, -.31, 1, -.73, .37, -.12, 0)
    flop = key(f, times, force)
    bend = key(f, times, (8, 8, 17, 51, -36, 21, 9, 8, 8) if idle else (8, 20, 52, -32, 20, 1, 8))
    breath = sin(tau*f/50) if idle else 0
    fish.turn('root', bank=12+17*flop, pitch=-1.3*abs(flop))
    fish.turn('skull', pitch=-4*abs(flop), yaw=-4*flop)
    fish.turn('jaw', pitch=2.5*breath+5*abs(flop))
    fish.turn('throat', pitch=1.8*breath)
    tail(fish, tau*f/(50 if idle else 41), .27*abs(flop), steer=bend, droop=10+13*abs(flop))
    fins(fish, tau*f/(50 if idle else 41), scull=.16*abs(flop), tuck=.75, flare=.3*abs(flop))
    for side, sign in [('l',1), ('r',-1)]:
        fish.turn('pelvic_'+side, yaw=sign*(7-2*abs(flop)), bank=-sign*18-7*flop)
        fish.turn('pectoral_'+side, yaw=sign*(10-3*abs(flop)), bank=-sign*16-5*flop)
    def drape(s):
        delayed = (f-3*s) % 100 if idle else f-3*s
        return s*(7+6*abs(flop)), s*(6+12*key(delayed, times, force))
    line(fish, drape)
    fish.shift(up=.065*abs(flop))


def flight(fish, f, name):
    if name == 'jump':
        power = key(f, (0, 4, 9, 14, 19), (.42, 1.15, .85, .31, .20))
        arch = key(f, (0, 6, 14, 19), (0, 1, .38, 0))
        p = tau*(f/19-.1)
    else:
        power = .36+.14*cos(tau*f/46)
        arch = .26*sin(tau*f/46)
        p = tau*f/46
    fish.turn('root', pitch=-5*arch, bank=2*power*sin(p))
    fish.turn('skull', pitch=-4*arch, yaw=-1.5*power*sin(p))
    fish.turn('jaw', pitch=5*arch+1.1*sin(p))
    tail(fish, p, power, steer=6*arch, droop=11*arch)
    fins(fish, p, scull=.5, tuck=.5*power, flare=.55-.24*arch)
    line(fish, lambda s: (s*(-15*arch-4.3*cos(p-1.1*s)), s*7*power*sin(p-1.47*s)))


def splash(fish, f):
    brake = key(f, (0, 4, 10, 19, 35), (0, 1, .82, .23, 0))
    recoil = key(f, (0, 6, 14, 24, 35), (1, .24, -.57, .17, 0))
    p = tau*(1.35*f/35-.14)
    fish.shift(up=-.065*brake, ahead=.03*recoil)
    fish.turn('root', pitch=8*recoil, bank=6*brake)
    fish.turn('skull', pitch=3.5*recoil)
    fish.turn('jaw', pitch=-4.4*brake)
    tail(fish, p, .62+.55*brake, droop=10*recoil)
    fins(fish, p, scull=.52, flare=brake, tuck=max(0,-recoil))
    line(fish, lambda s: (s*key(f-3*s, (0, 5, 13, 20, 31), (6, 19, -12, 4, 0)),
                          s*5*brake*sin(p-1.3*s)))


def pose(fish, name, frame):
    if name == 'swim_idle':
        hover(fish, frame)
    elif name.startswith('swim'):
        swim(fish, frame, name)
    elif name == 'attack':
        bite(fish, frame)
    elif name in ('flinch', 'torpor_eat'):
        layer(fish, frame, name)
    elif name.startswith('torpor_'):
        torpor(fish, frame, name)
    elif name == 'death':
        death(fish, frame)
    elif name in ('idle', 'land'):
        dry(fish, frame, name)
    elif name == 'land_swim':
        splash(fish, frame)
    else:
        flight(fish, frame, name)


def extreme(arm, name):
    fish = Fish(arm)
    fish.reset()
    if name in ('jaw_shut', 'jaw_open'):
        fish.turn('jaw', pitch=(10 if name == 'jaw_shut' else 60)-REST_GAPE)
    elif name in ('tail_left', 'tail_right'):
        tail(fish, 4.3 if name == 'tail_left' else 4.3+tau/2, 1.46)
    elif name in ('stalk_forward', 'stalk_back'):
        line(fish, lambda s: ((-.68 if name == 'stalk_forward' else 1.0)*streamed(s), 0))
    elif name in ('fins_flat', 'fins_spread'):
        fins(fish, 0, scull=0, tuck=int(name == 'fins_flat'), flare=int(name == 'fins_spread'))
    else:
        raise ValueError(name)
    bpy.context.view_layer.update()


def build():
    arm = bpy.data.objects['anglerfish']
    fish = Fish(arm)
    meshes = [child for child in arm.children if child.type == 'MESH']
    body = max(meshes, key=lambda obj: len(obj.data.polygons), default=None)
    arm.animation_data_create()
    for name, ticks in TICKS.items():
        arm.animation_data.action = bpy.data.actions.new(name)
        arm.animation_data.action.use_fake_user = True
        fish.reset()
        for frame in range(ticks+1):
            pose(fish, name, frame)
            if body is not None and name in ('idle', 'land'):
                # The loaded fin, chin or belly supports the flop as the roll changes.
                bpy.context.view_layer.update()
                posed = body.evaluated_get(bpy.context.evaluated_depsgraph_get())
                floor = min(corner[2] for corner in posed.bound_box)
                fish.bones['root'].location += fish.inverse['root'] @ Vector((0, 0, -floor))
            for bone in fish.bones:
                bone.keyframe_insert(data_path='rotation_quaternion', frame=frame, group=bone.name)
            fish.bones['root'].keyframe_insert(data_path='location', frame=frame, group='root')
            if name == 'swim_idle':
                fish.bones['lure'].keyframe_insert(data_path='scale', frame=frame, group='lure')
        arm.animation_data.action = None
    fish.reset()
    bpy.context.scene.frame_set(0)


if __name__ == '__main__':
    build()
