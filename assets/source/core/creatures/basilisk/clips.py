"""Carry a travelling bend down the spine while the neck tracks the quarry independently."""
from math import asin, cos, degrees, radians, sin, tau

import bpy
from mathutils import Quaternion

from rig import AT, B, TAIL

LOOPS = {'idle': 103, 'walk': 89, 'run': 28, 'swim': 62, 'swim_idle': 77, 'fall': 37,
         'carried': 51, 'torpor_idle': 94}
ONCE = {'idle_look': 78, 'idle_groom': 102, 'attack': 28, 'burrow': 31, 'emerge': 31, 'land': 17,
        'turn': 26, 'call': 43, 'startled': 24, 'flinch': 12, 'torpor_in': 36, 'torpor_eat': 34,
        'torpor_out': 44, 'death': 55}


def ease(x):
    x = min(1, max(0, x))
    return x*x*(3-2*x)


def pulse(t, a, b, c):
    return ease((t-a)/(b-a)) * ease((c-t)/(c-b))


def turn(pitch=0, yaw=0, roll=0):
    return (Quaternion((0, 0, 1), radians(yaw)) @ Quaternion((1, 0, 0), radians(-pitch))
            @ Quaternion((0, 1, 0), radians(roll)))


def slither(name, phase, length):
    # The wave advances one projected stride each cycle. The saddle and the tip travel less.
    peak = {'walk': .71, 'run': .78, 'swim': .83}[name]
    width = .095+(peak-.095)*ease(length/3.6)
    width *= 1-.38*ease((length-11)/5)
    rate = {'walk': .89, 'run': .9, 'swim': .844}[name]
    return width*sin(phase-rate*length)


def height(f, length, dive):
    # A crest runs from shoulder to tail. Each part crosses the ground after its neighbour.
    if dive:
        t = f-.78*length
        flick = .34+.96*ease((length-10)/5)
        return flick*pulse(t, 1, 6, 11)-4.52*ease((t-7)/(15-.27*length))
    t = f-.93*length
    return -4.52*(1-ease(t/12))+.36*pulse(t, 7, 12, 16)


def bend(before, after, distance):
    return degrees(asin(min(.98, max(-.98, (before-after)/distance))))


def pose(arm, name, f, t, keyframe):
    phi = t*tau
    beat = sin(phi)
    locomotion = name in ('walk', 'run', 'swim')
    swimming = name.startswith('swim')
    fall = name in ('carried', 'fall')
    still = name in ('death', 'torpor_in', 'torpor_out', 'torpor_eat', 'torpor_idle')
    rest = 0
    if still:
        rest = ease((f-4)/24) if name in ('death', 'torpor_in') else 1-ease((f-6)/33) if name == 'torpor_out' else 1
    dive = name == 'burrow'
    erupt = name == 'emerge'
    digging = dive or erupt
    dig = ease((f-4)/7) if dive else 1-ease(f/6) if erupt else 0
    rear = pulse(f, 0, 4, 9) if dive else pulse(f, 0, 5, 21) if erupt else 0
    quake = pulse(f, 7, 11, 17)+.7*pulse(f, 13, 19, 28) if dive else pulse(f, 0, 7, 16) if erupt else 0
    strike = name == 'attack'
    recoil = pulse(f, 0, 7, 13) if strike else 0
    drive = pulse(f, 6, 13, 27) if strike else 0
    snap = pulse(f, 1, 10, 14) if strike else 0
    lift = pulse(t, 0, .23, 1) if name in ('call', 'startled') else 0
    if name == 'land':
        lift = -.86*pulse(t, 0, .32, 1)
    toss = pulse(t, 0, .34, 1) if name == 'flinch' else 0
    glance = sin(phi)*ease(5*t)*ease(5*(1-t)) if name in ('idle_look', 'turn') else 0
    coil = pulse(t, 0, .51, 1) if name == 'idle_groom' else 0
    chomp = pulse(t, 0, .33, 1) if name == 'torpor_eat' else 0
    wave = 1 if locomotion else 0
    slide = slither(name, phi, 0) if locomotion else 0
    rise = .061*sin(2*phi) if swimming else .014*beat**2 if locomotion else .006*beat
    rise += .063*recoil+.05*toss+.037*lift-.047*drive-.018*rest
    pitch, yaw, ahead = -4*drive+1.2*lift, 0, .37*drive-.16*recoil
    if locomotion:
        yaw = bend(slide, slither(name, phi, .72), .72)
    if digging:
        rise = height(f, 0, dive)
        pitch = bend(rise, height(f, .72, dive), .72)
        ahead = .92*pulse(f, 4, 14, 26)-.19*rear if dive else -.88*pulse(f, 0, 5, 11)+.54*pulse(f, 6, 12, 20)
    chest = turn(pitch, yaw, 2.5*beat*wave-5*toss)
    rotation = {'chest': chest}
    shifts = {'chest': B((slide, rise, ahead))}
    sizes = {}
    parent = chest
    for i, base in enumerate([34, 63, 56, 25, -4]):
        aim = (1. if not swimming else .24)*base
        if fall:
            aim = .43*base+5
        aim += (1.65+wave)*sin(phi-.46*i) + 7*lift + 7*recoil
        aim = aim*(1-drive)+(12 if i < 4 else -7)*drive
        aim = aim*(1-rear)+[59, 77, 76, 63, 39][i]*rear
        if dive:
            plunge = ease((f-5+.5*i)/7)
            aim = (aim*(1-plunge)+[-31, -56, -76, -81, -77][i]*plunge)*(1-ease((f-14)/12))
        if erupt:
            aim *= 1-dig
        aim = aim*(1-rest)+[1.8,4.,1.8,1.5,2.][i]*rest
        aim += (9*chomp+15*toss)*(i/4)
        look = [10, 6, -5, -11, -6][i]*sin(phi+.35*i) if locomotion else 4*sin(phi+.51*i)
        look += (42*glance+18*toss)*(i+1)/5
        look += [14, 51, 83, 114, 147][i]*coil
        look = look*(1-rest)+[7, 25, 49, 73, 69][i]*rest
        look *= 1-max(dig, drive)
        bank = 4*beat+16*coil-9*glance+14*toss-5*rest
        q = turn(aim, look, bank)
        rotation[f'neck_{i+1}' if i < 4 else 'head'] = parent.inverted() @ q
        parent = q
    roar = pulse(f, 3, 10, 19) if erupt else 0
    gape = 31-2.6*beat-33*snap-28*lift-8*dig-17*chomp+4*drive-32*roar
    rotation['jaw'] = turn(gape)
    # Each link follows the tangent of a wave, keeping the length constant at the tightest bends.
    parent = chest
    for i, bone in enumerate(TAIL):
        length = AT[bone].y
        phase = phi-.87*length
        if locomotion:
            yaw = bend(slither(name, phi, length), slither(name, phi, length+.732), .732)
        else:
            yaw = 34*cos(.7*length+.17*beat)*ease(length/2)
            yaw += 10*sin(phase)*ease((length-10)/5)
            yaw += ease((length-8)/6)*28*cos(.4*length)
            yaw = yaw*(1-rest) + 45*sin(.49*length)*rest
        tilt = 0
        if swimming:
            tilt = 6.3*sin(phase-.52)
        if fall:
            tilt = 23*cos(length*.29-.6*beat)
        if digging:
            here = height(f, length, dive)
            tilt = bend(here, height(f, length+.732, dive), .732)
            sink = ease(-here/4.52)
            yaw = yaw*(1-sink)+sin(.87*length)*67*sink
        q = turn(tilt, yaw, 3*sin(phase)*(1-rest))
        rotation[bone] = parent.inverted() @ q
        parent = q
    # The soil vanishes inside the scales when the animal surfaces, even in water.
    for name, lag in [('earth', 0), ('stones', 2)]:
        exposed = ease((f-6-lag)/5) if dive else 1-ease((f-7-lag)/9) if erupt else 0
        rotation[name] = chest.inverted()
        sizes[name] = .016+(.984+.34*quake)*exposed
        if digging:
            contact = 3.18*(1-ease((f-8)/9)) if dive else 1.12*pulse(f, 0, 5, 13)
            scatter = (.1 if not lag else .58)*quake*exposed
            shifts[name] = chest.inverted() @ B((0, scatter-rise-.36*(1-exposed), contact-ahead))
    for key, q in rotation.items():
        bone = arm.pose.bones[key]
        bone.rotation_quaternion = q
        bone.location = shifts.get(key, (0., 0., 0.))
        bone.scale = (sizes.get(key, 1.),)*3
        if keyframe is not None:
            bone.keyframe_insert('rotation_quaternion', frame=keyframe)
            if key in shifts:
                bone.keyframe_insert('location', frame=keyframe)
            if key in sizes:
                bone.keyframe_insert('scale', frame=keyframe)


def animate():
    arm = bpy.data.objects['basilisk']
    arm.animation_data_create()
    for name, frames in {**LOOPS, **ONCE}.items():
        arm.animation_data.action = bpy.data.actions.new(name)
        arm.animation_data.action.use_fake_user = True
        loop = name in LOOPS
        for frame in range(frames+int(loop)):
            f = frame % frames
            pose(arm, name, f, f/(frames if loop else frames-1), frame)
        arm.animation_data.action = None
    bpy.context.scene.frame_set(0)


if __name__ == '__main__':
    animate()
