"""An axial wave drives the shark. The snout holds a line and the caudal fin pitches into each reversal."""
import math

import bpy
from mathutils import Quaternion, Vector

from plan import BONES, blender


RIG = bpy.data.objects['great_white_shark']
BIND = {name: RIG.data.bones[name].matrix_local.to_quaternion() for name, *_ in BONES}
AX = Vector(blender((1, 0, 0)))
UP = Vector(blender((0, 1, 0)))
FWD = Vector(blender((0, 0, 1)))
TAU = math.tau

DURATIONS = {
    'idle': 112, 'swim_idle': 86, 'swim': 40, 'swim_sprint': 24, 'swim_turn': 40,
    'swim_ascend': 40, 'swim_descend': 40, 'attack': 36, 'flinch': 20, 'death': 74,
    'torpor_in': 58, 'torpor_idle': 98, 'torpor_eat': 33, 'torpor_out_swim': 68,
    'swim_surge': 18, 'jump': 17, 'fall': 62, 'land_swim': 32, 'land': 31,
}


def smooth(t):
    t = min(1, max(0, t))
    return t*t*(3-2*t)


def rise(t, start, end):
    return smooth((t-start)/(end-start))


def pulse(t, start, peak, end):
    return rise(t, start, peak) * (1-rise(t, peak, end))


def rotation(pitch=0, yaw=0, roll=0):
    return (Quaternion(UP, math.radians(yaw)) @ Quaternion(AX, math.radians(pitch))
            @ Quaternion(FWD, math.radians(roll)))


def joint(name, pitch=0, yaw=0, roll=0):
    # The original pivots point in different directions. Author every bend in body axes.
    basis = BIND[name]
    RIG.pose.bones[name].rotation_quaternion = basis.inverted() @ rotation(pitch, yaw, roll) @ basis


def translate(x=0, y=0, z=0):
    RIG.pose.bones['body'].location = BIND['body'].inverted() @ Vector(blender((x, y, z)))


def caudal(phase, power, bend=0, sag=0):
    # Tangent angles increase astern and arrive later at the keel. Derivatives stay continuous at reversal.
    previous = 0
    for name, angle, lag, steer, sag_share in [
        ('tail_1', 5.8, .12, -8, .12), ('tail_2', 14, .70, -23, .31),
        ('tail_3', 28, 1.34, -35, .52), ('caudal', 37, 1.93, -42, .75),
    ]:
        yaw = power*angle*math.sin(phase-lag) + steer*bend
        joint(name, pitch=sag*sag_share, yaw=yaw-previous)
        previous = yaw
    pressure = power*math.sin(phase-2.24)
    joint('caudal_upper', pitch=1.1*power*math.cos(phase-2.1), yaw=4.8*pressure, roll=-1.3*pressure)
    joint('caudal_lower', pitch=-1.6*power*math.cos(phase-2.1), yaw=6.5*pressure, roll=1.6*pressure)


def fins(phase, power, trim=0, turn=0, tuck=0, fold=0):
    # `fold`, 0 to 1, lays the right pectoral fin level and sweeps it back along the flank: the side a dying shark rolls onto.
    for side, sign in [('l', 1), ('r', -1)]:
        load = math.sin(phase-.55)*power
        folded = fold if side == 'r' else 0
        joint('pectoral_'+side, pitch=-1.5*trim,
              yaw=sign*(1.6*power + 8.5*tuck - 1.0*trim) + .7*load - 3.2*turn - 75*folded,
              roll=sign*(.8*power + 6.8*trim + .4*power*math.cos(2*phase)) + .8*load - 5.4*turn - 44*folded)
        joint('pelvic_'+side, yaw=sign*(1.3*power+4*tuck) + 1.25*load,
              roll=sign*(2.3*trim+.6*power) + .9*load - 2.1*turn)
    joint('dorsal', roll=-1.6*power*math.sin(phase-.35) + 3*turn)


def swim(t, name):
    phase = TAU*t
    turn = 1 if name == 'swim_turn' else 0
    trim = 1 if name == 'swim_ascend' else -1 if name == 'swim_descend' else 0
    power = 1.38 if name == 'swim_sprint' else 1
    if name == 'swim_surge':
        power = 1.65
    if name == 'swim_idle':
        coast = .5+.5*math.cos(phase-.5)
        power = .17+.36*coast
    sway = power*math.sin(phase)
    roll = power*math.sin(phase-.75)
    pitch = -26*trim + .35*power*math.cos(2*phase)
    translate(x=-.012*sway, y=.005*power*math.sin(2*phase))
    joint('body', pitch=pitch, yaw=1.37*sway+4.5*turn, roll=.78*roll-19*turn)
    joint('chest', pitch=-.15*power*math.cos(2*phase)-2.5*trim, yaw=-1.18*sway+9*turn,
          roll=-.33*roll+2*turn)
    joint('skull', pitch=-.14*power*math.cos(2*phase)+2.9*trim, yaw=.43*sway+7*turn,
          roll=-.19*roll+3*turn)
    joint('jaw', pitch=1.2+.72*power+.58*math.sin(2*phase-.2)+2*trim,
          yaw=.18*sway+6.8*turn, roll=3*turn)
    caudal(phase, power, turn, sag=1.2*trim)
    tuck = 2.2 if name == 'swim_surge' else .65 if name == 'swim_sprint' else 0
    fins(phase, power, trim, turn, tuck=tuck)


def leap(t, launch):
    # The tail finishes its last stroke while the pectorals open to steady the glide.
    effort = 1-rise(t, 0, .85) if launch else 0
    phase = TAU*(t*.83+.18) if launch else TAU*t
    arch = pulse(t, 0, .36, 1) if launch else 0
    sway = math.sin(phase)
    joint('body', yaw=.7*sway, roll=.45*math.cos(phase))
    joint('chest', pitch=-3.4*arch, yaw=1.05*sway)
    joint('skull', pitch=1.7*arch, yaw=-1.2*sway)
    joint('jaw', pitch=4.3+3.4*arch+.45*sway, yaw=-1.2*sway)
    power = .22+1.12*effort
    caudal(phase, power, bend=.09*math.sin(phase-.6), sag=2.8*arch)
    fins(phase, power, trim=.74, tuck=-.60+2.4*effort)


def enter_water(t):
    phase = TAU*(2*t+.2)
    gather = 1-rise(t, .22, .94)
    power = .66+.82*pulse(t, 0, .19, .96)
    joint('body', pitch=2.3*pulse(t, 0, .23, .72), yaw=power*math.sin(phase))
    joint('chest', pitch=-1.3*gather, yaw=-power*math.sin(phase))
    joint('skull', pitch=1.1*gather)
    joint('jaw', pitch=1.8+2.1*gather)
    caudal(phase, power)
    fins(phase, power, tuck=2.5*gather)


def beach(t, landing):
    # Fins sweep back and lift level with the belly as the shark settles ashore.
    recoil = pulse(t, 0, .22, .64) if landing else 0
    slap = pulse(t, .13, .47, .95) if landing else 0
    breath = math.sin(TAU*t)
    joint('body', roll=7*recoil-3*slap+.38*breath)
    joint('chest', pitch=-2.7*recoil, yaw=2.3*slap)
    joint('skull', pitch=-1.2+.65*breath)
    joint('jaw', pitch=7.5+2.4*breath+4*recoil)
    caudal(TAU*(t+.13), .13+.92*slap, bend=.45*recoil, sag=12+8*recoil)
    for side, sign in [('l', 1), ('r', -1)]:
        joint('pectoral_'+side, yaw=sign*(40+5*slap), roll=sign*(46+4*recoil))
        joint('pelvic_'+side, yaw=sign*26, roll=sign*44)


def bite(t):
    load = pulse(t, 0, 7/36, 13/36)
    thrust = pulse(t, 4/36, 15/36, 1)
    gape = rise(t, 1/36, 9/36)*(1-rise(t, 11/36, 16/36))
    braking = pulse(t, 16/36, 22/36, 1)
    phase = TAU*(t+.12)
    translate(x=.023*load, y=.028*thrust, z=-.105*load+.40*thrust)
    joint('body', pitch=-3*load+2*thrust, yaw=-4*load+2.8*thrust, roll=3.8*load-3*thrust)
    joint('chest', pitch=-5.5*gape+2.5*thrust, yaw=-3*load+2*thrust)
    joint('skull', pitch=-8*gape+2*braking, yaw=1.4*braking)
    joint('jaw', pitch=27*gape+1.1*braking, yaw=1.2*braking)
    caudal(phase, .32+.70*thrust, bend=-.48*load+.32*thrust)
    fins(phase, .35, trim=.22*braking, tuck=thrust-.48*braking)


def flinch(t):
    recoil = pulse(t, 0, .21, .69)
    recover = pulse(t, .27, .57, 1)
    joint('chest', pitch=-2.2*recoil, yaw=-5.9*recoil+2*recover)
    joint('skull', pitch=-2.8*recoil, yaw=-6.7*recoil+1.4*recover)
    joint('jaw', pitch=6.7*recoil, yaw=-3*recoil)
    joint('tail_2', yaw=4.3*recoil-2*recover)
    joint('tail_3', yaw=6*recover)
    joint('pectoral_l', roll=-8.5*recoil+2.4*recover)
    joint('pectoral_r', roll=-4.3*recoil+2*recover)


def torpor(t, name):
    if name == 'torpor_eat':
        gulp = pulse(t, .08, .36, .82)
        joint('jaw', pitch=12*gulp)
        joint('skull', pitch=-2*gulp)
        return
    down = rise(t, 0, 1) if name == 'torpor_in' else 1-rise(t, .08, .96) if name == 'torpor_out_swim' else 1
    waking = pulse(t, .16, .54, 1) if name == 'torpor_out_swim' else 0
    breath = math.sin(TAU*t) if name == 'torpor_idle' else 0
    phase = TAU*t
    translate(y=-.10*down)
    joint('body', pitch=8*down-3*waking, roll=24*down-6*waking)
    joint('chest', pitch=3*down, yaw=4.8*down)
    joint('skull', pitch=3.7*down, yaw=2*down)
    joint('jaw', pitch=6.4*down+1.1*breath)
    caudal(phase, .10*(1-down)+.64*waking, bend=-.24*down, sag=3.3*down)
    fins(phase, .1*(1-down)+.5*waking, trim=-.57*down, tuck=.70*down)


def death(t):
    fall = rise(t, .05, .84)
    last_beat = (1-rise(t, .12, .70))*(.58+.30*pulse(t, 0, .16, .43))
    phase = TAU*(1.18*t+.11)
    translate(x=.045*fall, y=-.16*fall)
    joint('body', pitch=12*fall-3*pulse(t, 0, .15, .38), yaw=3*fall, roll=76*fall)
    joint('chest', pitch=5.4*fall, yaw=-3.4*fall)
    joint('skull', pitch=3.7*fall, roll=-5.4*fall)
    joint('jaw', pitch=10*fall+8*pulse(t, 0, .17, .58))
    caudal(phase, last_beat, bend=-.42*fall, sag=4.2*fall)
    # The fin on the side it rolls onto folds back along the flank as it rolls, or it would point 0.7 m below the body.
    fins(phase, last_beat, trim=-.63*fall, turn=-.23*fall, tuck=.66*fall, fold=rise(t, .03, .55))
    joint('pectoral_l', pitch=5*fall, yaw=8*fall, roll=-11*fall+12*pulse(t, .05, .22, .55))


def build():
    RIG.animation_data_create()
    for name, frames in DURATIONS.items():
        RIG.animation_data.action = bpy.data.actions.new(name)
        for frame in range(frames+1):
            for bone in RIG.pose.bones:
                bone.rotation_quaternion = Quaternion()
            translate()
            t = frame/frames
            if name == 'attack':
                bite(t)
            elif name == 'flinch':
                flinch(t)
            elif name == 'death':
                death(t)
            elif name.startswith('torpor'):
                torpor(t, name)
            elif name in ('jump', 'fall'):
                leap(t, name == 'jump')
            elif name == 'land_swim':
                enter_water(t)
            elif name in ('land', 'idle'):
                beach(t, name == 'land')
            else:
                swim(t, name)
            for bone in RIG.pose.bones:
                bone.keyframe_insert(data_path='rotation_quaternion', frame=frame, group=bone.name)
            RIG.pose.bones['body'].keyframe_insert(data_path='location', frame=frame, group='body')
        RIG.animation_data.action = None
    for bone in RIG.pose.bones:
        bone.rotation_quaternion = Quaternion()
    translate()
    bpy.context.scene.frame_set(0)


if __name__ == '__main__':
    build()
