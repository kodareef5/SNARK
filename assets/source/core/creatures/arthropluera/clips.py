"""A metachronal wave runs along the legs while the armour rocks on a slower travelling curve."""
import json
from math import atan2, cos, degrees, pi, radians, sin, tau
from pathlib import Path

import bpy
from mathutils import Quaternion, Vector

from rig import AT, B, PARENT, PLATES, SIDES, center

GAITS = json.loads(Path(__file__).with_name('gaits.json').read_text())
LOOPS = {'idle': 76, 'swim': 30, 'swim_idle': 61, 'fall': 33, 'carried': 51, 'torpor_idle': 73,
         **{k: v['frames']*v['steps'] for k, v in GAITS.items()}}
ONCE = {'idle_look': 82, 'idle_groom': 72, 'attack': 24, 'spit': 30, 'land': 15, 'turn': 24, 'call': 40,
        'startled': 27, 'flinch': 13, 'torpor_in': 32, 'torpor_eat': 34, 'torpor_out': 41, 'death': 48}


def ease(x):
    x = min(1, max(0, x))
    return x*x*(3-2*x)


def pulse(t, a, b, c):
    return ease((t-a)/(b-a)) * ease((c-t)/(c-b))


def turn(pitch=0, yaw=0, roll=0):
    return (Quaternion((0, 0, 1), radians(yaw)) @ Quaternion((1, 0, 0), radians(-pitch))
            @ Quaternion((0, 1, 0), radians(roll)))


class Pose:
    def __init__(self):
        self.rot = {name: Quaternion() for name in AT}
        self.shift = {name: Vector() for name in AT}

    def apply(self, arm, frame):
        for name in AT:
            bone = arm.pose.bones[name]
            bone.rotation_quaternion = self.rot[name]
            bone.location = self.shift[name]
            if frame is not None:
                bone.keyframe_insert('rotation_quaternion', frame=frame)
                bone.keyframe_insert('location', frame=frame)


def stride(gait, phase, index, right):
    # A row of front claws recovers before the ones just behind it lift.
    offset = (index*2 + (5 if right else 0)) % 10
    p = (phase*gait['steps']-round(gait['frames']*offset/10)/gait['frames']) % 1
    duty = gait['duty']
    swing = max(0,(p-duty)/(1-duty))
    return (duty*.5-p+ease(swing))*gait['stride'], sin(pi*swing), swing


def pose(name, f, t):
    p = Pose()
    phase = tau*t
    swim = name in ('swim','swim_idle')
    down = {'torpor_in':ease(t), 'torpor_idle':1, 'torpor_out':ease(1-t), 'death':ease(1.4*t)}.get(name,0)
    bite = pulse(f, 7, 12, 23) if name=='attack' else 0
    brace = pulse(f, 0, 6, 11) if name=='attack' else 0
    spit = pulse(f, 0, 11, 29) if name=='spit' else 0
    recoil = pulse(f, 13, 16, 29) if name=='spit' else 0
    alert = pulse(t, 0, .32, 1) if name in ('startled','call','flinch') else 0
    glance = sin(phase)*ease(6*t)*ease(6*(1-t)) if name in ('idle_look','turn') else 0
    clean = pulse(t, 0, .5, 1) if name=='idle_groom' else 0
    arch = .102 if name in GAITS else .534 + .29*spit-.13*recoil+.185*alert-.235*bite-.29*clean
    arch = (.052 if swim else arch)*(1-down)
    beat = phase if name not in ONCE else .47*sin(phase)
    reach = .382*bite - .17*recoil
    sway = .178 if name=='swim' else .097 if name in GAITS else .041
    flick = 1.2 if name in GAITS else 2.6
    level = .022 if swim else -.069*down
    level -= .058*pulse(t, 0, .3, 1) if name=='land' else 0

    def axis(i):
        lead = ease((4.2-i)/4.72)
        free = ease((abs(i-5.6)-.42)/3)
        x = sway*(.12+.88*free)*sin(beat-.69*i)*(1-down)
        x += lead*(.398*glance+.27*clean)
        x += down*.41*sin(.58*i)
        y = .36+level+lead*(arch+.018*sin(beat-.6*i))
        y += (.086 if swim else .009)*sin(beat-.56*i)
        z = center(i) + reach*(1-i/16) - (.133*arch+.097*abs(glance))*lead
        # The chest stays under the rider as the first five plates curl back.
        y += brace*.807*ease((5-i)/5.8)
        z -= brace*.71*ease((4.6-i)/4.9)
        return B((x,y,z))

    world, at = {}, {}
    for i, bone in enumerate(PLATES):
        at[bone] = axis(i)
        front = axis(max(0,i-.49))-axis(min(16,i+.49))
        pitch = degrees(atan2(front.z,-front.y))
        yaw = degrees(atan2(front.x,-front.y))
        roll = flick*sin(beat-.74*i)+down*(121+17*sin(.6*i))
        if i==0:
            pitch = 19+5*sin(beat)+16*brace-17*bite+7*spit-14*recoil-28*clean+11*alert
            if swim or name in GAITS:
                pitch = 9+3*sin(beat)
            yaw += 17*glance+11*clean
        world[bone] = turn(pitch, yaw, roll)

    for i,bone in enumerate(PLATES):
        parent = PARENT[bone]
        if parent:
            inverse = world[parent].inverted()
            p.shift[bone] = inverse @ (at[bone]-at[parent]) - (AT[bone]-AT[parent])
            p.rot[bone] = inverse @ world[bone]
        else:
            p.shift[bone] = at[bone]-AT[bone]
            p.rot[bone] = world[bone]
        for side, sign in SIDES:
            foot = f'foot_{i}_{side}'
            wave = beat-i*1.16+sign*pi/2
            if swim or down or (i<4 and name not in GAITS) or name in ('fall','carried'):
                stroke = (27 if swim else 15)*sin(wave)
                lift = .072+.042*sin(wave) if swim else .026*sin(wave)+.065*brace
                forward = .081*cos(wave)+.122*brace
                if down:
                    lift, forward = .106*down, -.053*down
                p.shift[foot] = B((sign*.025*sin(wave), lift, forward))
                p.rot[foot] = turn(stroke+down*45, sign*stroke*.46, sign*13*down)
                continue
            travel = step = swing = 0
            if name in GAITS:
                travel, step, swing = stride(GAITS[name],t,i,sign<0)
            elif name=='turn':
                step = max(0, sin(wave)) * abs(glance)
            elif name=='attack' and i<12:
                # Alternate the front pairs into the lunge while the hind claws stay anchored.
                delay = (i+(sign<0))%2
                plant = ease((f-6-2*delay)/4)
                recover = ease((f-13-3*delay)/6)
                travel = .35*(plant-recover)*(1-i/16)
                step = sin(pi*(plant-recover))
            lift = .084*step
            goal = AT[foot]+B((sign*.031*step, lift, travel))
            inv = world[bone].inverted()
            p.shift[foot] = inv @ (goal-at[bone]) - (AT[foot]-AT[bone])
            p.rot[foot] = inv @ turn(-34*step*cos(pi*swing), sign*step*5)

    for side,sign in SIDES:
        search = phase+sign*.91
        sweep = 11*cos(search)+5*cos(3*search)+12*alert
        p.rot['antenna_'+side] = turn(-14+8*sin(search)-20*clean-9*bite+12*spit, sign*sweep)
        # Each joint follows the last with a delay, then snaps back after the strike.
        for j, joint in enumerate(('pedicel_', 'flagellum_', 'tip_')):
            lag = search-.46*(j+1)
            snap = pulse(f, 9+j, 12+j, 18+j) if name=='attack' else 0
            curl = -7 + 9*sin(lag) + (3+j)*sin(2*lag) + 13*snap - 5*brace
            p.rot[joint+side] = turn(curl, sign*(8*cos(lag)+5*sin(3*lag)))
        spread = 5+4*sin(beat*2)+38*brace+24*spit+17*alert-12*bite
        if name=='torpor_eat':
            spread = 13*sin(phase*3)
        p.rot['jaw_'+side] = turn(5+17*bite+9*spit, sign*spread, -sign*spread*.46)
    return p


def animate():
    arm = bpy.data.objects['arthropluera']
    body = bpy.data.objects['arthropluera_body']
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
                p.shift['chest'].z -= min(v.co.z for v in skin.data.vertices)
            p.apply(arm, frame)
        arm.animation_data.action = None
    Pose().apply(arm, None)
    bpy.context.scene.frame_set(0)


if __name__ == '__main__':
    animate()
