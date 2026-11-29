"""Animate the head, shoulders, spine and planted soles in the rig's rest axes."""
import math
import bpy
from mathutils import Euler, Vector

rig = bpy.data.objects['Canine']
rest = {b.name: b.head_local.copy() for b in rig.data.bones}
puppy = rig['canine_form'] == 'pup'
TAU = math.tau
RAD = math.radians
GAITS = {'walk': (.36, .63, [0, .5, .23, .73]),
         'trot': (.51, .48, [0, .5, .5, 0]),
         'run': (.64, .36, [.06, .16, .57, .66])}
LENGTH = {'idle': 60, 'walk': 27, 'trot': 20, 'run': 15, 'swim': 32, 'sit': 58,
          'alert': 24, 'sniff': 54, 'fetch': 32, 'carry': 39, 'pet': 48,
          'recover': 60, 'attack': 16, 'death': 28}


def rotate(point, angle):
    y, z = point
    c, s = math.cos(angle), math.sin(angle)
    return Vector((y * c - z * s, y * s + z * c))


def yz(point):
    return Vector((point.y, point.z))


def angle(v):
    return math.atan2(v[1], v[0])


def wrap(v):
    return (v + math.pi) % TAU - math.pi


def plant_leg(angles, shift, names, delta, foot_pitch):
    upper, lower, ankle = names
    chain = []
    b = rig.data.bones[upper]
    while b.parent is not None:
        chain.append((b.name, b.parent.name))
        b = b.parent
    origin = yz(rest[b.name]) + shift
    parent_pitch = 0.
    for child, parent in reversed(chain):
        parent_pitch += angles.get(parent, (0, 0, 0))[0]
        origin += rotate(yz(rest[child] - rest[parent]), parent_pitch)
    first, second = yz(rest[lower] - rest[upper]), yz(rest[ankle] - rest[lower])
    goal = yz(rest[ankle]) + delta - origin
    a, b, d = first.length, second.length, goal.length
    length = min(a + b - .00001, max(abs(a - b) + .00001, d))
    bend = math.acos(max(-1, min(1, (a*a + length*length - b*b) / (2*a*length))))
    side = 1 if first[0]*second[1] - first[1]*second[0] < 0 else -1
    first_angle = angle(goal) + side*bend
    second_angle = angle(goal.normalized()*length - Vector((math.cos(first_angle), math.sin(first_angle)))*a)
    q1 = wrap(first_angle - angle(first))
    q2 = wrap(second_angle - angle(second))
    angles[upper] = (q1 - parent_pitch, 0, 0)
    angles[lower] = (q2 - q1, 0, 0)
    angles[ankle] = (foot_pitch - q2, 0, 0)


def pose(name, t):
    wave = math.sin(TAU*t)
    beat = math.sin(math.pi*t)**2
    angles = {}
    # A positive pitch lowers the muzzle; the front of the animal is -Y.
    def turn(bone, pitch=0, roll=0, yaw=0):
        angles[bone] = tuple(RAD(x) for x in (pitch, roll, yaw))
    shift = Vector((0., 0.))
    hind, front = 0., 0.
    hip = neck = 0.
    jaw, wag, fold = 3, 8, 0
    tail = 3
    if name in GAITS:
        hip = (2 if name == 'run' else .8)*math.sin(TAU*t*2)
        shift[1] = (-.045 if name == 'run' else -.014) + .003*math.cos(TAU*t*2)
        neck = -hip + 1.4*wave
        wag = 5
        jaw = 6 if name == 'run' else 3
    elif name == 'idle':
        neck = 1.3*wave
        turn('b_Head', 0, 2*wave, 4*math.sin(TAU*t))
    elif name == 'sit':
        shift[:] = (.01, -.16)
        hip, neck, hind, front = -24, 20 + 1.5*wave, -.048, -.025
        tail = -12
    elif name in ('recover','death'):
        settled = 1 if name == 'recover' else 1 - (1 - t)**3
        shift[:] = (0, -.235*settled)
        hip, neck, front, hind = 2*settled, 18*settled + .75*wave, -.155*settled, .02*settled
        jaw, wag, fold, tail = 1, 1.5, 19*settled, -30*settled
        turn('b_Head', 4*settled, 8*settled, 12*settled)
    elif name == 'alert':
        bark = math.sin(math.pi*t*2)**4
        neck, jaw, fold, tail = -12*beat, 3 + 30*bark, -15*beat, 18*beat
        turn('b_Head', -5*bark, 0, 5*beat)
    elif name == 'sniff':
        neck = 25 + 4*math.sin(3*TAU*t)
        turn('b_Head', 12, 0, 14*wave)
    elif name == 'fetch':
        shift[1] = -.037*beat
        neck, hip = 41*beat, 9*beat
        jaw = 4 + 19*math.sin(math.pi*t/.74)**2 if t < .74 else 4
    elif name == 'carry':
        neck, jaw, wag = -3 + wave, 7, 14
    elif name == 'pet':
        hip, neck = 18*beat, -18*beat
        front, fold, tail, wag = -.065*beat, 20*beat, 14*beat, 25
        turn('b_Head', -4*beat, 11*beat, 5*beat)
        jaw = 4 + 11*beat
    elif name == 'attack':
        neck, jaw = -11*beat, 29*math.sin(math.pi*min(1,t*1.6))**2
        shift[0] = -.07*beat
    elif name == 'swim':
        hip, neck, jaw, wag = -5, -7+2*wave, 3, 5
    turn('b_Hip', hip)
    turn('b_Neck', neck)
    turn('b_Jaw', jaw)
    for i in range(1,5):
        turn(f'b_Tail0{i}', tail/(i+1), 0, wag*math.sin(TAU*t*(2 if name=='pet' else 1) - i*.33))
    for side,sign in [('Left',1),('Right',-1)]:
        turn(f'b_{side}Ear', fold*.5, sign*(fold + 3*math.sin(TAU*t+sign*.2)))
    for i,(side, fore) in enumerate([('Left',True),('Right',True),('Left',False),('Right',False)]):
        chain = ('UpperArm','ForeArm','Hand01') if fore else ('Leg01','Leg02','Foot01')
        delta = Vector((front if fore else hind, 0))
        foot_pitch = 0.
        if name in GAITS:
            stride, planted, phases = GAITS[name]
            stride *= .85 if puppy else 1
            u = (t - phases[i]) % 1
            span = stride*planted
            if u < planted:
                delta[0] = (u/planted - .5)*span
            else:
                swing = (u - planted)/(1-planted)
                ease = swing*swing*(3-2*swing)
                match_speed = swing*(1-swing)*(1-2*swing)*(1-planted)/planted
                delta[0] = (.5 - ease + match_speed)*span
                delta[1] = (.062 if name != 'run' else .101)*math.sin(math.pi*swing)
                foot_pitch = RAD(6)*math.sin(TAU*swing)*math.sin(math.pi*swing)**2
        elif name == 'swim':
            u = TAU*t + (math.pi if i in (1,2) else 0)
            delta[:] = (.075*math.cos(u), .125+.067*math.sin(u))
            foot_pitch = RAD(15)*math.cos(u)
        plant_leg(angles, shift, [f'b_{side}{part}' for part in chain], delta, foot_pitch)
    return angles, shift


rig.animation_data_create()
for name, frames in LENGTH.items():
    action = bpy.data.actions.new(name)
    action.use_fake_user = True
    rig.animation_data.action = action
    for frame in range(frames + 1):
        angles, shift = pose(name, frame/frames)
        for bone in rig.pose.bones:
            bone.rotation_mode = 'QUATERNION'
            bone.rotation_quaternion = Euler(angles.get(bone.name, (0, 0, 0))).to_quaternion()
            bone.keyframe_insert(data_path='rotation_quaternion', frame=frame)
        root = rig.pose.bones['b_Root']
        root.location = (0., shift[0], shift[1])
        root.keyframe_insert(data_path='location', frame=frame)
    rig.animation_data.action = None
for bone in rig.pose.bones:
    bone.matrix_basis.identity()
