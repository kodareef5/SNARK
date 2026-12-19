"""A vertical stroke travels along the spine and the flukes feather at each reversal."""
from math import asin, cos, degrees, radians, sin, tau

import bpy
from mathutils import Quaternion

from rig import AT, B, TAIL

LOOPS = {'idle': 120, 'swim_idle': 107, 'swim': 79, 'swim_sprint': 58, 'swim_surge': 38,
         'swim_turn': 79, 'swim_ascend': 79, 'swim_descend': 79, 'fall': 41, 'torpor_idle': 116}
ONCE = {'attack': 27, 'call': 54, 'flinch': 18, 'death': 67, 'land': 27, 'land_swim': 27,
        'torpor_in': 48, 'torpor_eat': 42, 'torpor_out_swim': 56, 'torpor_out': 56}


def ease(x):
    x = min(1, max(0, x))
    return x*x*(3-2*x)


def pulse(t, a, b, c):
    return ease((t-a)/(b-a)) * ease((c-t)/(c-b))


def turn(pitch=0, yaw=0, roll=0):
    return (Quaternion((0, 0, 1), radians(yaw)) @ Quaternion((1, 0, 0), radians(-pitch))
            @ Quaternion((0, 1, 0), radians(roll)))


def pose(arm, name, f, t, keyframe):
    phi = t*tau
    beat = sin(phi)
    drive = {'swim_surge': 1.35, 'swim_sprint': 1.08, 'idle': .19, 'swim_idle': .28}.get(name, .84)
    bank = float(name == 'swim_turn')
    slope = int(name == 'swim_ascend')-int(name == 'swim_descend')
    struck = pulse(t, 0, .23, 1) if name == 'flinch' else 0
    cry = pulse(t, 0, .36, 1) if name == 'call' else 0
    landing = pulse(t, 0, .29, 1) if name.startswith('land') else 0
    dive = float(name == 'fall')
    attack = name == 'attack'
    draw = pulse(f, 0, 6, 12) if attack else 0
    rush = pulse(f, 6, 13, 26) if attack else 0
    gape = pulse(f, 0, 9, 13) if attack else 0
    eat = pulse(t, 0, .44, 1) if name == 'torpor_eat' else 0
    dead = ease((f-3)/48) if name == 'death' else 0
    rest = dead
    if name.startswith('torpor'):
        rest = 1-ease((f-4)/46) if 'out' in name else ease((f-2)/43) if name == 'torpor_in' else 1
    drive *= (1-.93*rest)
    heave = (.057+.036*drive)*beat*(1-rest)-.093*landing+.048*draw
    drift = .363*rush-.177*draw
    roll = 1.9*beat+15*bank+8*struck+53*rest+95*dead
    pitch = -1.37*beat*drive+1.7*draw-1.2*rush+2.2*slope-4*dive
    chest = turn(pitch, 1.18*cos(phi)*drive+3.7*bank, roll)
    neck = turn(.96*beat+.9*draw-1.1*rush+2.5*cry+3.4*struck, 3*bank-7*struck)
    rot = {'chest': chest, 'neck': neck, 'skull': turn(.77*beat+1.7*draw-.7*rush+5*cry-4*eat, 2*bank),
           'jaw': turn(18.16-.75*beat-19.7*gape+2.5*rush-12*cry-9.5*eat-8*dead)}
    parent = chest
    # Adjacent positions determine the pitch of each link, keeping length through the bend.
    def depth(u):
        return (1.08*drive*sin(phi-4.4*u)*u**1.72 + .35*slope*u**2
                + (.43*struck-.43*rush-.71*landing)*u**2)

    for i, name in enumerate(TAIL):
        z = AT[name].y
        after = AT[TAIL[i+1]].y if i+1 < len(TAIL) else AT['flukes'].y
        axis = degrees(asin((depth(z/10.385)-depth(after/10.385))/(after-z)))
        u = z/10.385
        yaw = (3.5*sin(phi-3.48*u)+21*bank+9.1*struck)*u-35*rest*u**1.6
        q = turn(0, 0, roll) @ turn(axis, yaw, -4.7*u*beat)
        rot[name] = parent.inverted() @ q
        parent = q
    rot['flukes'] = turn(22*drive*cos(phi-4.4)+6*slope, 4*bank)
    for s, side in [(1, 'l'), (-1, 'r')]:
        rot['fluke_'+side] = turn(-7*drive*sin(phi-4.4), 0, s*9*drive*cos(phi-4.6))
        stream = min(1., drive*.78)
        fan = 18*(1-stream)*sin(phi+.64)+9*stream*beat+13*cry+13*landing-15*rest
        rot['pectoral_'+side] = turn(8*beat-12*slope, s*(11*stream+7*draw-14*rush), -s*(18+fan)-18*bank)
        rot['fin_'+side] = turn(5*cos(phi)-6*slope, s*(6*stream-7*rush), -s*8*sin(phi-.56)-9*bank)
        rot['tip_'+side] = turn(4*cos(phi-.44), s*3*beat, -s*7*sin(phi-1.11))
    for key, q in rot.items():
        bone = arm.pose.bones[key]
        bone.rotation_quaternion = q
        if key == 'chest':
            bone.location = B((0, heave, drift))
        if keyframe is not None:
            bone.keyframe_insert('rotation_quaternion', frame=keyframe)
            if key == 'chest':
                bone.keyframe_insert('location', frame=keyframe)


def animate():
    arm = bpy.data.objects['basilosaurus']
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
