"""Ground hunters. The river hunter drives a travelling wave down its tail."""
import json
from math import cos, pi, radians, sin, sqrt, tau

import bpy
from mathutils import Quaternion, Vector

from rig import AT, B, HERE, PARENT, SPECIES

ALLO = SPECIES == 'allosaur'
BARY = SPECIES == 'baryonyx'
CARNO = SPECIES == 'carno'
LIGHT = SPECIES == 'deinonychus'
SCALE = .44 if LIGHT else .9 if CARNO else 1
CLOSE = 37.5 if CARNO else 33 if LIGHT else 13 if BARY else 32 if ALLO else 22
GAITS = json.loads((HERE/'gaits.json').read_text())
LOOPS = {'idle': 92, 'swim': 26 if BARY else 38, 'swim_idle': 62, 'fall': 33, 'carried': 51,
         'torpor_idle': 99, **{k: v['frames'] for k, v in GAITS.items()}}
ONCE = {'idle_look': 82, 'idle_scent': 73, 'attack': 22 if BARY else 24, 'land': 16, 'turn': 26,
        'call': 46, 'startled': 27, 'flinch': 13, 'torpor_in': 40, 'torpor_eat': 34,
        'torpor_out': 47, 'death': 52}
if CARNO:
    ONCE.update(attack=22, charge_windup=31, charge_stop=19)
if LIGHT:
    ONCE.update(attack=33, bite=17, call=41)
if ALLO:
    ONCE.update(attack=22, gash=31)
if BARY:
    LOOPS.update(swim_sprint=21, swim_turn=26, swim_ascend=26, swim_descend=26)
    ONCE['tailspin'] = 31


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
        self.shift = Vector()

    def plant(self, side, travel=0, lift=0, toe=0):
        thigh, shank, hock, toes = [name+'_'+side for name in ('thigh', 'shank', 'hock', 'toes')]
        hip = AT['pelvis'] + self.shift + self.rot['pelvis'] @ (AT[thigh]-AT['pelvis'])
        upper, lower = AT[shank]-AT[thigh], AT[hock]-AT[shank]
        sole = AT[toes]+B((0, lift, travel))
        # Swing the ankle with the step, then solve the knee against that moving target.
        line = sole-hip
        metatarsal = AT[toes]-AT[hock]
        aim = metatarsal.rotation_difference(line)
        share = min(1, (abs(travel)*1.3+.3*lift)/SCALE)
        if CARNO or LIGHT:
            share = ease(share)
        ankle = Quaternion().slerp(aim, share)
        reach = line-ankle @ metatarsal
        axis = reach.normalized()
        length = min(reach.length, upper.length+lower.length-.001)
        along = (upper.length_squared-lower.length_squared+length**2)/(2*length)
        pole = B((.13 if side == 'l' else -.13, 0, 1))
        bend = (pole-axis*pole.dot(axis)).normalized()*sqrt(max(0, upper.length_squared-along**2))
        knee = axis*along + bend
        a = upper.rotation_difference(knee)
        b = lower.rotation_difference(axis*length-knee)
        self.rot[thigh] = self.rot['pelvis'].inverted() @ a
        self.rot[shank] = a.inverted() @ b
        self.rot[hock] = b.inverted() @ ankle
        self.rot[toes] = ankle.inverted() @ turn(toe)

    def apply(self, arm, frame):
        for name, q in self.rot.items():
            bone = arm.pose.bones[name]
            bone.rotation_quaternion = q
            if name == 'pelvis':
                bone.location = self.shift
                if frame is not None:
                    bone.keyframe_insert('location', frame=frame)
            if frame is not None:
                bone.keyframe_insert('rotation_quaternion', frame=frame)


def stride(gait, t, i):
    phase = (t-gait['plant'][i]) % 1
    duty, span = gait['duty'], gait['stride']
    travel = (duty*.5-phase)*span
    if phase <= duty:
        return travel, 0, 0
    swing = (phase-duty)/(1-duty)
    arc = sin(pi*swing)
    if CARNO or LIGHT:
        # The toes curl on release and level off just before the sole takes weight.
        height = (.14*SCALE+.062*span)*arc**1.24
        tuck = -19*pulse(swing, 0, .31, .62)+11*pulse(swing, .54, .79, 1)
        return travel+span*ease(swing), height, tuck
    return travel+span*ease(swing), (.158*SCALE+.061*span)*arc, -36*arc*cos(pi*swing)


def swim(name, f, a):
    p = Pose()
    spin = name == 'tailspin'
    idle = name == 'swim_idle' or spin
    fast = name == 'swim_sprint'
    thrust = (.19 if idle else 1.22 if fast else 1) if BARY else .14
    steer = 1 if name == 'swim_turn' else 0
    trim = (name == 'swim_ascend') - (name == 'swim_descend')
    yaw, bank, coil = 4.4*thrust*sin(a), 4.8*thrust*cos(a), 0
    if spin:
        # Wind into a tight arc, drive through contact, unwind into a scull.
        coil = pulse(f, 0, 5, 11)-.6*pulse(f, 18, 24, 30)
        yaw = 360*ease((f-3)/24)-23*coil
        bank = 19*pulse(f, 2, 11, 29)
    p.shift = B((0, .045*sin(a*2) if idle else .024*sin(a*2), 0))
    p.rot['pelvis'] = turn((2.2 if idle else -.6)+trim*31, yaw, bank-19*steer)
    p.rot['chest'] = turn(.72*cos(2*a), -2*thrust*sin(a)+8*steer-11*coil)
    p.rot['neck_1'] = turn(2 if idle else -4, -1.7*thrust*sin(a)+10*steer-12*coil)
    p.rot['neck_2'] = turn(2*trim+sin(2*a-1), 5*steer-8*coil)
    p.rot['head'] = turn(-2.5 if idle else 2.1, -.7*thrust*sin(a), -bank*.74+13*steer)
    p.rot['jaw'] = turn(CLOSE-.45*sin(a)**2 if CARNO or LIGHT else CLOSE+1.4*sin(a))
    for i in range(6):
        # Increase the lateral excursion as the wave passes the narrow tail tip.
        wave = sin(a-.89*(i+1))
        p.rot[f'tail_{i+1}'] = turn(.88*cos(a-.73*i)-.65*trim,
                (9.5+2.45*i)*thrust*wave + (6-i)*(.97*steer+2.6*coil))
    for side, sign in [('l', 1), ('r', -1)]:
        sweep, fold = sign*sin(a-.86), sign*cos(a-.86)
        kick = 22 if not BARY else 12 if idle else 17 if fast else 21
        trail = 9 if idle or not BARY else 48 if fast else 38
        p.rot['thigh_'+side] = turn(-trail+kick*sweep, sign*4, sign*(-11+4*fold))
        p.rot['shank_'+side] = turn(-23+12*fold)
        p.rot['hock_'+side] = turn(5-11*fold-5*sweep)
        p.rot['toes_'+side] = turn(-47+22*fold, sign*6)
        p.rot['arm_'+side] = turn((-6 if idle else -31)-9*sweep, sign*(10+7*fold), -sign*(17+8*sweep))
        p.rot['forearm_'+side] = turn(-16-9*fold)
        p.rot['hand_'+side] = turn(-11+10*sweep, sign*(9+8*fold))
    return p


def pose(name, f, t):
    phase = tau*t
    if name.startswith('swim') or name == 'tailspin':
        return swim(name, f, phase)
    p = Pose()
    beat, sway = sin(phase), cos(phase)
    pitch = yaw = roll = dx = lift = forward = nod = look = wave = arm = 0
    close = CLOSE
    gape = 0
    feet = [(0, 0, 0)]*2
    if name in GAITS:
        gait = GAITS[name]
        power = {'walk': .26, 'trot': .65, 'run': 1, 'charge': 1}[name]
        lift = (.036+.068*power)*cos(2*phase+1.29)-(.065+.154*power)
        pitch = 1.43*sin(2*phase)-2*power
        roll, dx, yaw = (2.6-power)*beat, .047*beat, (2.9+power)*sway
        nod = -pitch*.86+power*1.7*cos(2*phase-.33)
        wave, arm = 3.6, (7+power*9)*beat
        feet = [stride(gait, t, i) for i in range(2)]
        if CARNO or LIGHT:
            # Shift toward the planted foot, countering the hip swivel with the shoulders.
            load = sin(phase+.38)
            dx = (.063-.032*power)*load
            roll = (2.9-1.7*power)*load
            yaw = (3.8+power)*cos(phase-.24)
            heave = sin(phase*2-.51)
            chest_turn = -yaw*.47
            p.rot['chest'] = turn(.66*heave, chest_turn, -.38*roll)
            nod += -.79*heave
            look = -chest_turn
            wave, arm = (2.35 if CARNO else 3.2), (5+power*7)*sin(phase-.48)
        if name == 'charge':
            pitch -= 6
            nod -= 53
            lift -= .052
            arm *= .6
    elif name == 'charge_windup':
        brace = ease(t*2.7)
        paw = pulse(t, .18, .48, .81)
        push = pulse(t, .4, .69, 1)
        lift, forward = -.235*brace-.065*paw, -.19*push
        dx, roll = -.113*paw, -4*paw
        pitch, nod = -7*brace, -53*brace+4*sin(phase*2)*paw
        look, wave, arm = 6*beat*brace, 4*brace, -12*paw
        feet = [(.16*paw-.28*push, .18*paw, -15*paw), (0, 0, 0)]
    elif name == 'charge_stop':
        low = ease((1-t)*1.65)
        catch = pulse(t, 0, .28, 1)
        settle = pulse(t, .42, .68, 1)
        lift, forward = -.21*low-.064*catch-.07*settle, .245*catch-.08*settle
        pitch, nod = -7*low+3*settle, -54*low+19*catch-5*settle
        wave, arm = 5*low, -14*catch
        feet = [(0, 0, 0), (.19*catch, .1*catch, 8*catch)]
    elif LIGHT and name == 'attack':
        draw, strike = pulse(f, 0, 4, 9), ease((f-5)/6)*ease((23-f)/7)
        land = pulse(f, 19, 24, 32)
        tuck = pulse(f, 4, 7, 11)
        follow = pulse(f, 10, 14, 20)
        lift, forward = -.29*draw-.27*land, -.102*draw+.112*land
        roll, yaw = 6*tuck-5*follow, -8*strike+4*land
        pitch, nod = -7*draw+9*strike-6*land, -20*strike-11*land
        arm, wave = -27*draw+24*strike-15*follow, 6*strike
        look = 7*strike
        gape = 41*pulse(f, 3, 11, 17)
        feet = [(.69*strike-.09*follow, .29*strike+.085*tuck, 21*strike-23*follow),
                (.43*strike+.12*follow, .19*strike+.031*tuck, 16*strike+7*follow)]
    elif LIGHT and name == 'bite':
        hit = pulse(f, 2, 7, 16)
        close = 0
        nod, look = -43*hit, 12*pulse(f, 0, 3, 7)-6*hit
        gape = 42*pulse(f, 0, 4.5, 7)+6*pulse(f, 9, 11, 15)
    elif (ALLO or CARNO) and name == 'attack':
        # The snap layers over a running pose, so the jaw starts at zero.
        draw, hit = pulse(f, 0, 5, 10), pulse(f, 5, 10, 21)
        close = 0
        nod, look = 9*draw-(49 if CARNO else 46)*hit, -9*draw+3*hit
        if CARNO:
            gape = 43*pulse(f, 0, 6, 10)+5*pulse(f, 13, 15, 20)
            look += 7*pulse(f, 10, 13, 19)
        else:
            gape = (CLOSE+6)*pulse(f, 0, 8, 10)-2*hit
    elif name == 'gash':
        # Brace to one side, catch the prey and wrench the head back across the body.
        draw = pulse(f, 0, 7, 13)
        catch = ease((f-6)/7)*ease((24-f)/8)
        pull = pulse(f, 13, 20, 30)
        lift, forward = -.105*draw-.22*catch-.067*pull, -.17*draw+.33*catch-.11*pull
        pitch, roll = 4*draw-7*catch+3*pull, 6*draw-9*pull
        yaw, dx = -7*draw+6*pull, -.065*draw+.094*pull
        nod, look = 11*draw-28*catch+13*pull, -23*draw-8*catch+29*pull
        gape = (CLOSE+10)*pulse(f, 1, 10, 13)-2*catch+8*pulse(f, 18, 22, 28)
        arm, wave = 21*draw-17*catch+9*pull, 5*draw+7*pull
    elif name == 'attack':
        wind, hit = pulse(f, 0, 5, 10), pulse(f, 5, 10, 21)
        lift, forward = -.146*hit, -.065*wind+.26*hit
        pitch, nod = 2*wind-6*hit, 6*wind-16*hit
        gape = (close+8)*pulse(f, 0, 8, 10)-3*hit
        if BARY:
            close = 0
            nod -= 9*hit
        wave, arm = 4*hit, 12*wind-11*hit
    elif name in ('torpor_in', 'torpor_idle', 'torpor_out', 'death'):
        down = {'death': ease(t*1.51), 'torpor_in': ease(t), 'torpor_idle': 1, 'torpor_out': ease(1-t)}[name]
        p.rot['pelvis'] = turn(-4*down, 0, 84*down)
        p.rot['neck_1'] = turn(-8*down, -5*down)
        p.rot['neck_2'] = turn(-9*down, -4*down)
        p.rot['jaw'] = turn(close*(1-.68*down))
        if name == 'torpor_idle':
            p.rot['chest'] = turn(1.2*beat)
        for side, sign in [('l', 1), ('r', -1)]:
            p.rot['thigh_'+side] = turn((38+sign*8)*down)
            p.rot['shank_'+side] = turn(-59*down)
            p.rot['toes_'+side] = turn(-42*down)
            p.rot['arm_'+side] = turn(-22*down)
        return p
    elif name in ('torpor_eat', 'flinch'):
        if name == 'torpor_eat':
            p.rot['jaw'] = turn(-11*beat*beat)
            p.rot['head'] = turn(2.5*beat)
        else:
            p.rot['neck_1'] = turn(6*pulse(t, 0, .25, 1), -9*pulse(t, 0, .3, 1))
        return p
    elif name in ('fall', 'carried'):
        pitch = -3+beat*2
        feet = [(.19*sign, .39+.05*beat, -35+6*beat) for sign in (1, -1)]
    elif name == 'land':
        lift = -.23*pulse(t, 0, .28, 1)
        pitch, nod = 14*lift, 9*lift
    elif name == 'turn':
        look, yaw = 18*beat, 4*beat
        feet = [(0, .135*max(0, sign*beat), 0) for sign in (1, -1)]
    elif name == 'idle_scent':
        curl = pulse(t, 0, .38, 1)
        pitch, nod, look = -4*curl, (-35+3*sin(phase*4))*curl, 16*curl
        lift = -.095*curl
    elif name == 'idle_look':
        look, nod = 44*beat*ease(t*5)*ease((1-t)*5), 9*(1-sway)/2
    elif (ALLO or LIGHT) and name == 'call':
        breath = pulse(f, 0, 7, 14)
        howl = ease((f-7)/8)*ease((40-f)/15 if LIGHT else (45-f)/17)
        pitch, nod = -4*breath+5*howl, -9*breath+(32+2.7*sin(5*phase))*howl
        gape = (CLOSE+7+3*cos(5*phase))*howl
        look, arm, wave = 15*beat*howl, 16*howl-7*breath, 5*howl
        lift, forward = -.14*breath-.038*howl, -.09*howl
    elif name in ('call', 'startled'):
        alert = pulse(t, 0, .24, 1)
        pitch, nod, gape = 4*alert, (21+3*sin(4*phase))*alert, (close+8+3*sin(4*phase))*alert
        lift, arm, wave = -.048*alert, 15*alert, 7*alert
        look = 9*alert*sin(phase)
    elif CARNO or LIGHT:
        breath = sin(phase-.29)*beat
        p.rot['chest'] = turn(.69*beat, -.52*beat)
        dx, lift, roll = .022*beat, -.012*breath, .8*beat
        nod = .97*beat-.56*breath
        look = 3.4*pulse(t, .08, .24, .57)-1.96*pulse(t, .63, .78, .96)
        gape = .52*breath
        wave = 1.71 if CARNO else 2.59
    else:
        p.rot['chest'] = turn(.82*beat)
        nod, gape, wave = 1.3*beat, 2.8+2.4*sin(phase*2), 2.4
    if name in ('fall', 'carried', 'turn'):
        feet = [(z*SCALE, h*SCALE, toe) for z, h, toe in feet]
    p.shift = B((dx, lift, forward))*SCALE
    p.rot['pelvis'] = turn(pitch, yaw, roll)
    p.rot['neck_1'] = turn(nod*.4, look*.34-yaw*.64)
    p.rot['neck_2'] = turn(nod*.25, look*.34-yaw*.36)
    p.rot['head'] = turn(nod*.35, look*.32, -.72*roll)
    if name == 'gash':
        p.rot['head'] @= turn(0, 0, -14*draw+19*catch-8*pull)
    p.rot['jaw'] = turn(close-gape)
    for i in range(6):
        p.rot[f'tail_{i+1}'] = turn(-pitch*.27+.67*sin(phase-.67*i), wave*sin(phase-.82*i))
    for i, side in enumerate(('l', 'r')):
        swing = -arm if name in GAITS and i == 0 else arm
        p.rot['arm_'+side] = turn(swing+1.61*beat)
        p.rot['forearm_'+side] = turn(-.52*swing+1.65*sway)
        p.rot['hand_'+side] = turn(.29*swing-3.1*beat)
        if LIGHT:
            spread = -32*strike if name == 'attack' else 8*beat if name in GAITS else 2*beat
            p.rot['arm_'+side] @= turn(0, 0, spread*(1-2*i))
        p.plant(side, *feet[i])
    return p


def animate():
    arm = bpy.data.objects[SPECIES]
    body = bpy.data.objects[SPECIES+'_body']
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
