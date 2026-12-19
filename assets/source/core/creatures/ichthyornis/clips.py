"""Overlap the primaries against the sides and fan them out in flight."""
import json
from math import cos, pi, radians, sin, sqrt, tau
from pathlib import Path

import bpy
from mathutils import Quaternion

from rig import AT, B, BONES, SPAN

CLOSED = 0
GAITS = json.loads(Path(__file__).with_name('gaits.json').read_text())
LOOPS = {'idle': 65, 'swim': 24, 'swim_idle': 47, 'fall': 18, 'carried': 36, 'held': 41,
         'hover': 12, 'fly': 12, 'fly_fast': 10, 'glide': 36, 'dive': 26,
         'torpor_fall': 21, 'torpor_idle': 78, **{k: v['frames'] for k, v in GAITS.items()}}
ONCE = {'idle_look': 55, 'idle_groom': 62, 'attack': 16, 'attack_air': 16, 'land': 16,
        'take_off': 14, 'turn': 16, 'call': 29, 'startled': 20, 'flinch': 12, 'death': 38,
        'death_air': 38, 'torpor_in': 26, 'torpor_eat': 28, 'torpor_out': 33}


def ease(x):
    x = min(1, max(0, x))
    return x*x*(3-2*x)


def pulse(t, a, b, c):
    return ease((t-a)/(b-a)) * ease((c-t)/(c-b))


def turn(pitch=0, yaw=0, roll=0):
    return (Quaternion((0, 0, 1), radians(yaw)) @ Quaternion((0, 1, 0), radians(roll))
            @ Quaternion((1, 0, 0), radians(-pitch)))


def footpath(gait, t):
    duty = gait['duty']
    span = gait['stride']*duty
    if t <= duty:
        return 0, span*(.5-t/duty), 0
    p = (t-duty)/(1-duty)
    arc = sin(pi*p)**1.6
    return .045*arc, -.5*span*cos(pi*p)-.015*sin(tau*p), -47*arc*cos(pi*p)


def leg(rot, side, hip, goal, pitch):
    upper, lower, foot = 'leg_'+side, 'hock_'+side, 'toes_'+side
    a, b = AT[lower]-AT[upper], AT[foot]-AT[lower]
    reach = goal-hip
    axis = reach.normalized()
    length = min(reach.length, a.length+b.length-.001)
    along = (a.length_squared-b.length_squared+length**2)/(2*length)
    pole = B((.09 if side == 'l' else -.09, 0, -1))
    knee = axis*along + (pole-axis*pole.dot(axis)).normalized()*sqrt(max(0, a.length_squared-along**2))
    q = a.rotation_difference(knee)
    r = b.rotation_difference(axis*length-knee)
    rot[upper] = rot['pelvis'].inverted() @ q
    rot[lower] = q.inverted() @ r
    rot[foot] = r.inverted() @ turn(pitch)


def wing(rot, side, s, spread, sweep, phase, power, bank):
    parent = rot['pelvis'] @ rot['chest']
    for i, (name, yaw, rise, twist) in enumerate([
        ('arm',58,3,53), ('elbow',79,-2,59), ('wrist',93,-4,60),
        ('hand',96,-6,57), ('primaries',98,-9,49), ('tips',98,-12,46),
    ]):
        # The wrist trails the elbow through the turn at the bottom of a stroke.
        wave = phase-.16*i+.15*power*sin(phase-.16*i)
        recovery = power*max(0, -sin(wave))**2
        stroke = 7+power*(37+2.8*i)*cos(wave)
        pitch = 6-i*1.5+power*(11+3*i)*sin(wave-.24)-3*i*recovery
        lift = rise*(1-spread)+stroke*spread+bank
        angle = yaw*(1-spread)+spread*(sweep+i*1.5-7*power*sin(wave)+3*i*recovery)
        q = turn(twist*(1-spread)+pitch*spread, s*angle, -s*lift)
        rot[name+'_'+side] = parent.inverted() @ q
        parent = q


def pose(name, f, t):
    phi = tau*t
    folded = {}
    beat = sin(phi)
    gait = GAITS.get(name)
    draw = hit = gape = 0
    if name in ('attack', 'attack_air'):
        draw = pulse(f, 0, 3, 6)
        hit = pulse(f, 2, 6, 15)
        gape = 39*pulse(f, 0, 4, 6)
        # Only the airborne strike adds to another clip.
        if name == 'attack_air':
            return B((0, 0, 0)), folded, {'neck': turn(19*draw-35*hit, -8*draw), 'head': turn(-6*draw-19*hit),
                                  'jaw': turn(-gape)}
    if name in ('flinch', 'torpor_eat'):
        if name == 'flinch':
            return B((0, 0, 0)), folded, {'neck': turn(15*pulse(t, 0, .27, 1), -12*pulse(t, 0, .3, 1))}
        return B((0, 0, 0)), folded, {'jaw': turn(-15*beat*beat), 'neck': turn(4*beat)}

    shout = pulse(t, 0, .37, 1) if name in ('startled', 'call') else 0
    preen = pulse(t, 0, .41, 1) if name == 'idle_groom' else 0
    glance = beat*ease(7*t)*ease(6*(1-t)) if name in ('idle_look', 'turn') else 0
    down = {'death': ease(t*1.56), 'torpor_in': ease(t), 'torpor_idle': 1, 'torpor_out': ease(1-t)}.get(name, 0)
    limp = name in ('death_air', 'torpor_fall')
    dip, lean, bank = -.005+.003*beat, 2+1.5*beat, 0
    focus = 18*pulse(f, 8, 12, 24)-18*pulse(f, 31, 34, 47) if name == 'idle' else 0
    spread, sweep, power, trail = .005+.004*beat+.29*shout, 8, 0, 0
    if gait:
        dip, lean, bank = -.019-.005*cos(2*phi), 1+2*cos(2*phi), 4*beat
        spread = (.14 if name == 'run' else .057)+.016*cos(2*phi)
    if name in ('hover', 'fly', 'fly_fast', 'glide', 'dive', 'fall'):
        spread, trail = 1, 1
        power = {'hover': 1, 'fly': .83, 'fly_fast': .69, 'fall': .49}.get(name, 0)
        sweep = {'hover': -5, 'fly': 2, 'fly_fast': 11, 'dive': 38}.get(name, 5)
        dip, lean = -.021*power*cos(phi-.55), 13 if name == 'hover' else -16
        bank = 1.6*beat+1.5*cos(2*phi)
        if name == 'dive':
            lean = -31+3*beat
            gape = 18+3*beat
        if name == 'hover':
            trail = .55
    elif name == 'take_off':
        spread = ease(t*2.8)
        power = spread
        trail = .55*ease((t-.15)*1.6)
        dip = -.042*pulse(t, 0, .17, .49)-.021*trail*cos(phi-.55)
        lean += 8*spread
    elif name == 'land':
        spread = ease((1-t)*1.86)
        power = .62*ease((.51-t)*3)
        trail = .55*ease((.34-t)*3)
        dip -= .035*pulse(t, 0, .36, .83)
        lean += 7*spread
    elif name.startswith('swim'):
        spread, sweep, lean, trail = .06, 24, 4, .15
        dip += .008*beat
    elif name == 'held':
        spread, trail = .0, .12
        lean = 4+1.4*beat
        focus = 19*beat
    elif name == 'carried':
        spread, trail = .34, .32
        lean = -17+5*beat
    elif limp:
        dip, lean, bank = 0, -32+4*beat, 24*beat
        trail, spread, sweep = .31, .55+.15*beat, 41
    dip -= .105*down+.013*draw+.021*hit
    lean += 2*draw-9*hit
    spread += .16*draw+.105*hit
    bank += 67*down
    lean += 8*shout-10*down
    shift = B((0, dip, .034*hit-.016*draw))
    rot = {'pelvis': turn(lean, 0, bank),
           'chest': turn(4*shout+beat, 0, -beat),
           'neck': turn(beat+5*shout-14*down+13*draw-27*hit, 23*glance+62*preen-8*draw, -12*preen),
           'head': turn(-.47*lean+13*shout-6*draw-7*hit, focus+38*glance+63*preen, 9*glance-.72*bank),
           'jaw': turn(CLOSED-gape-33*shout-9*preen-5*down-13*limp)}
    rot['crest'] = turn(7*beat+19*shout-11*hit,7*glance)
    if name == 'dive':
        rot['head'] = turn(-17+3*beat)
    for i in range(1, 3):
        rot[f'tail_{i}'] = turn((.46+.33*i)*sin(phi-.68*i)-lean*.31,
                                    (.62+.49*i)*sin(phi-.87*i)+4*glance+3*preen-.39*bank)
    for i, (s, side) in enumerate([(1, 'l'), (-1, 'r')]):
        wing(rot, side, s, spread, sweep, phi, power, 1.4*beat+s*3*preen)
        for part in list(SPAN)[1:]:
            bone = part+'_'+side
            at = AT[bone]-AT[BONES[bone][0]]
            folded[bone] = at*(-.58*(1-spread))
        rise, z, pitch = footpath(gait, (t+i*.5) % 1) if gait else (0, .014, 0)
        if name.startswith('swim'):
            rise, z, pitch = .038+.023*beat*s, -.032+.051*cos(phi)*s, 18*beat*s
        if trail:
            rise += trail*(dip+.008*cos(phi-.4))
            pitch += 9*trail*beat
        if down:
            z += .096*down
        hip = AT['pelvis']+shift+rot['pelvis'] @ (AT['leg_'+side]-AT['pelvis'])
        leg(rot, side, hip, B((s*(.068+.055*down), .023+rise+.106*trail, -.071+z-.143*trail)), pitch+12+72*trail)
    return shift, folded, rot


def animate():
    arm = bpy.data.objects['ichthyornis']
    arm.animation_data_create()
    for name, frames in {**LOOPS, **ONCE}.items():
        arm.animation_data.action = bpy.data.actions.new(name)
        arm.animation_data.action.use_fake_user = True
        loop = name in LOOPS
        for frame in range(frames+int(loop)):
            f = frame % frames
            shift, folded, rot = pose(name, f, f/(frames if loop else frames-1))
            for bone in arm.pose.bones:
                if bone.name.split('_')[0] in SPAN:
                    bone.location = folded.get(bone.name, B((0,0,0)))
                    bone.keyframe_insert('location', frame=frame)
                bone.rotation_quaternion = rot.get(bone.name, Quaternion())
                bone.keyframe_insert('rotation_quaternion', frame=frame)
            root = arm.pose.bones['pelvis']
            root.location = shift
            if name in ('torpor_idle', 'torpor_in', 'torpor_out', 'death'):
                bpy.context.view_layer.update()
                posed = bpy.data.objects['ichthyornis_body'].evaluated_get(bpy.context.evaluated_depsgraph_get())
                root.location.z -= min(v.co.z for v in posed.data.vertices)
            root.keyframe_insert('location', frame=frame)
        arm.animation_data.action = None
    bpy.context.scene.frame_set(0)


if __name__ == '__main__':
    animate()
