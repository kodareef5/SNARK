"""A mantle pulse drives the shell and sends a curling wave to each arm tip."""
from math import cos, radians, sin, tau

import bpy
from mathutils import Quaternion

from frame import ARMS
from rig import B

LOOPS = {'idle': 116, 'swim_idle': 134, 'swim': 63, 'swim_sprint': 39,
         'swim_turn': 63, 'swim_ascend': 63, 'swim_descend': 63, 'fall': 51}
ONCE = {'attack': 35, 'flinch': 24, 'startled_swim': 36, 'death': 65, 'land_swim': 32}


def ease(t):
    t = max(0, min(1, t))
    return t*t*(3-2*t)


def pulse(t, a, b, c):
    return ease((t-a)/(b-a))*ease((c-t)/(c-b))


def turn(pitch, yaw, roll):
    return (Quaternion((0, 0, 1), radians(yaw)) @ Quaternion((1, 0, 0), radians(-pitch))
            @ Quaternion((0, 1, 0), radians(roll)))


def pose(arm, name, f, t, frame):
    phi = t*tau
    dead = ease((f-3)/56) if name == 'death' else 0
    panic = pulse(t, 0, .25, 1) if name in ('flinch', 'startled_swim') else 0
    recoil = pulse(t, .23, .415, .92) if name == 'attack' else 0
    draw = pulse(t, 0, .21, .42) if name == 'attack' else 0
    land = pulse(t, 0, .32, 1) if name == 'land_swim' else 0
    bank = float(name == 'swim_turn')
    trim = int(name == 'swim_ascend')-int(name == 'swim_descend')
    drift = name in ('idle', 'swim_idle', 'fall')
    drive = (1.42 if name == 'swim_sprint' else .24 if drift else 1)*(1-dead)
    beat = sin(phi)*(1-dead)
    jet = (.77*sin(phi-.46)+.23*sin(2*phi-.46))*drive
    heave = (.045 if drift else .024)*beat+.056-.04*land+.022*(trim < 0)+.08*(name == 'fall')
    heave += (.60*(1-dead)-.415)*dead
    pitch = 2.6*beat+4.4*trim-8*(name == 'fall')+6*panic+3*recoil
    roll = 2.6*cos(phi)*(1-dead)+12*bank+8*panic-88*dead
    thrust = .051*jet-.058*panic-.093*recoil
    rot = {'shell': turn(pitch, 1.45*beat+3*bank, roll),
           'head': turn(-1.4*beat+2*trim+7*draw-4*recoil, 2.2*jet+6*bank-5*panic+25*dead, -3*bank)}
    shift = {'shell': B((.008*beat, heave, thrust)),
             'head': B((.085*dead, .005*beat, -.023*jet-.028*panic+.032*dead+.044*draw-.025*recoil))}
    for i, key in enumerate(ARMS):
        side = key[-1]
        s = 1 if side == 'l' else -1
        outer = key.startswith(('sail', 'fan', 'probe'))
        for j in range(3):
            # Lateral arms lift about the roll axis, forward arms about the pitch axis.
            wave = phi-.94*j-.57*i
            curl = (1-dead)*(sin(wave)+.38*sin(2*phi-.85*j-1.32*i))
            lift = (3.1+3.6*j)*curl+1.7*trim
            fan = (3.5+2.7*j)*(1-dead)*cos(wave+.67)
            fan += (1-.28*j)*(4.6*jet+3.8*drive+7*panic-8*draw+12*recoil)
            fan -= (16 if outer else 9)*dead
            if s > 0:
                fan -= (19 if outer else 15)*j*dead
            yaw = s*fan-2.2*bank
            if outer:
                q = turn(.28*lift, yaw, -s*lift)
            else:
                q = turn(lift, yaw, -s*.4*lift)
            rot[f'{key[:-2]}_{j+1}_{side}'] = q
    for key, q in rot.items():
        bone = arm.pose.bones[key]
        bone.rotation_quaternion = q
        if key in shift:
            bone.location = shift[key]
        if frame is not None:
            bone.keyframe_insert('rotation_quaternion', frame=frame)
            if key in shift:
                bone.keyframe_insert('location', frame=frame)


def animate():
    arm = bpy.data.objects['ammonite']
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
