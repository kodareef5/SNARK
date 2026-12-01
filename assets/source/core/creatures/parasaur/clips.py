"""30 Hz original behaviour. Solve the supporting limbs in animal space."""
import math
import sys
import rise
import bpy
import numpy as np
from mathutils import Quaternion,Vector
from plan import BONES,HIND_JOINTS,FORE_JOINTS,blender

R=bpy.data.objects['parasaur']
REST={name:R.data.bones[name].matrix_local.to_quaternion() for name,*_ in BONES}
PARENT={n:p for n,p,*_ in BONES}
G={}
SHIFT=Vector()
TAU=math.tau
def vec(p):return Vector(blender(p))
def smooth(x):
    x=max(0,min(1,x));return x*x*(3-2*x)
def pulse(t,a,b,c):return smooth((t-a)/(b-a)) if t<=b else 1-smooth((t-b)/(c-b))
def rot(pitch=0,yaw=0,roll=0):
    def q(axis,angle):return Quaternion(vec(axis),math.radians(angle))
    return q((0,1,0),yaw)@q((1,0,0),pitch)@q((0,0,1),roll)
def absolute(name,target):
    parent=G.get(PARENT[name],Quaternion())
    R.pose.bones[name].rotation_quaternion=REST[name].inverted()@parent.inverted()@target@REST[name]
    G[name]=target
def turn(name,pitch=0,yaw=0,roll=0):
    absolute(name,G.get(PARENT[name],Quaternion())@rot(pitch,yaw,roll))
def reset():
    G.clear()
    for name in REST:
        R.pose.bones[name].rotation_quaternion=Quaternion()
        R.pose.bones[name].location=(0,0,0)
def root(drop=0,pitch=0,roll=0,sway=0,forward=0,yaw=0):
    global SHIFT
    SHIFT=vec((sway,-drop,forward))
    R.pose.bones['pelvis'].location=REST['pelvis'].inverted()@SHIFT
    absolute('pelvis',rot(pitch,yaw,roll))
def head(pitch=0,yaw=0,jaw=0,chest=0):
    turn('chest',chest,.07*yaw)
    turn('neck_1',.38*pitch,.27*yaw)
    turn('neck_2',.43*pitch,.37*yaw)
    turn('skull',.19*pitch,.29*yaw)
    turn('jaw',jaw)
def tail(t,amp=1,bend=0,lift=0):
    for i in range(1,6):
        turn(f'tail_{i}',lift+amp*.51*math.sin(TAU*t-i*.37),bend/(.84+i*.07)+amp*(1.1+.27*i)*math.sin(TAU*t-i*.57))
def origin(name):
    if name=='pelvis':
        return R.data.bones[name].head_local+SHIFT
    parent=PARENT[name]
    return origin(parent)+G.get(parent,Quaternion())@(R.data.bones[name].head_local-R.data.bones[parent].head_local)
def support(side,hind,step=0,lift=0,ankle_pitch=0,foot_pitch=0,across=0,foot_yaw=0):
    sg=1 if side=='l' else -1
    pivots=HIND_JOINTS if hind else FORE_JOINTS
    v=[vec((sg*x,h,z)) for x,h,z in pivots]
    names=(['thigh','shank','hock','toes'] if hind else ['upper_arm','forearm','manus'])
    names=[n+'_'+side for n in names]
    start=origin(names[0])
    target=v[-1]+vec((across,lift,step))
    q=rot(ankle_pitch,foot_yaw)
    joint=target-q@(v[3]-v[2]) if hind else target
    d=joint-start
    axis=d.normalized(); l1=(v[1]-v[0]).length; l2=(v[2]-v[1]).length
    length=max(abs(l1-l2)+.0001,min(l1+l2-.0001,d.length))
    pole=vec((.08*sg,0,1 if hind else -1))
    pole=(pole-axis*pole.dot(axis)).normalized()
    along=(l1*l1-l2*l2+length*length)/(2*length)
    mid=start+axis*along+pole*math.sqrt(max(0,l1*l1-along*along))
    for j,(a,b) in enumerate([(start,mid),(mid,joint)]):
        absolute(names[j],(v[j+1]-v[j]).normalized().rotation_difference((b-a).normalized()))
    if hind:absolute(names[2],q)
    absolute(names[-1],rot(foot_pitch,foot_yaw))
def planted():
    for side in ['l','r']:
        support(side,True);support(side,False)
def swing(phase,stride,stance,clear):
    phase%=1
    if phase<=stance:return (stride*(stance*.5-phase),0,0,0)
    s=(phase-stance)/(1-stance)
    a=math.sin(math.pi*s)
    # The foot leaves and regains the ground at the body's travel speed.
    advance = s ** 3 * (10 - 15 * s + 6 * s * s)
    z = stride * (-stance * .5 + advance - (phase - stance))
    return (z,clear*a**1.40,14*math.sin(TAU*s)*a,12*math.sin(TAU*s)*a)
def gait_foot(side, hind, swing_pose, radius):
    step, lift, ankle, toe = swing_pose
    along, across, heading = step, 0, 0
    if radius:
        x, _, z = (HIND_JOINTS if hind else FORE_JOINTS)[-1]
        x = (x if side == 'l' else -x) - radius
        # The foot stays on the circle about the inside of the turn throughout stance.
        angle = step / radius
        across = x * (math.cos(angle) - 1) + z * math.sin(angle)
        along = z * (math.cos(angle) - 1) - x * math.sin(angle)
        heading = math.degrees(angle)
    support(side, hind, along, lift, ankle - 31 * step if hind else ankle, toe, across, heading)


def gait(t,run,corner=False):
    stride=4.16 if run else 2.6
    # The hip sinks on the loaded hind foot. The shoulder and head return against it.
    cycle = TAU * t
    load = math.cos(2 * cycle - .48)
    side_beat = math.sin(cycle)
    hip_yaw = (2.4 if run else 1.9) * side_beat
    pitch = (-8.3 if run else .35) + (1.7 if run else .8) * load
    inside = .5 + .5 * math.sin(cycle + .22)
    lean = (4.4 if run else 3.0) + 1.2 * inside
    outer_load = .5 + .5 * math.cos(2 * cycle - TAU * .70)
    lower = .063 if run else .115 + .104 * outer_load
    root((.208 if run else .156) + (.05 if run else .027) * load + lower * corner,
         pitch, 1.3 * side_beat - lean * corner, .023 * side_beat + .054 * corner, yaw=hip_yaw - 4 * corner)
    turn('chest', -.55 * load, -1.45 * hip_yaw + 12 * corner, -.6 * side_beat - 1.8 * corner)
    turn('neck_1', (3 if run else -1) - .9 * load, .28 * hip_yaw + 7.5 * corner)
    turn('neck_2', (2 if run else 0) + .9 * math.sin(2 * cycle - .5), 8.5 * corner)
    turn('skull', .72 * math.sin(2 * cycle - 1.1), .17 * hip_yaw + 4 * corner, 3.6 * corner)
    turn('jaw', .65)
    tail(t, 1.65 if run else 1, -5.4 * corner)
    radius = stride * (1.5 if run else 1) / math.radians(110) if corner else 0
    for side,offset in [('l',0),('r',.5)]:
        phase=t+offset
        gait_foot(side, True, swing(phase, stride, .36 if run else .57, .515 if run else .275), radius)
        if run:
            # Gather the manus under the brisket while the hind toes drive.
            beat=math.sin(phase*TAU)
            turn('upper_arm_'+side,19+8*beat)
            turn('forearm_'+side,-54-12*math.sin(phase*TAU-.5))
            turn('manus_'+side,37+6*beat)
        else:gait_foot(side, False, swing(phase + .67, stride, .53, .18), radius)
def swim(t,quiet):
    root(.12+.016*math.sin(t*TAU),-5)
    head(-8+1.8*math.sin(t*TAU),1.9*math.sin(t*TAU),2)
    tail(t,.65 if quiet else 2.45)
    for side,offset in [('l',0),('r',.5)]:
        v=math.sin(TAU*(t+offset));lag=math.sin(TAU*(t+offset)-.85)
        for name,a,b in [('thigh',12,20),('shank',-19,-25),('hock',26,16),('toes',16,12),
                          ('upper_arm',16,-16),('forearm',-33,23),('manus',6,-17)]:
            turn(name+'_'+side,a+b*(v if name in ('thigh','upper_arm') else lag)*(.28 if quiet else 1))
def crop_pose(reach, sweep, bite, jaw, bend):
    root(.018 + .065 * reach, 4 * reach, sway=.022 * reach)
    turn('chest', 8 * reach, -1.5 * reach)
    turn('neck_1', 27 * reach * bend, (-5 + 10 * sweep) * reach)
    turn('neck_2', 28 * reach * bend - 2.5 * bite, (-3 + 7 * sweep) * reach)
    turn('skull', -24 * reach * bend + 3.5 * bite, 2.5 * reach)
    turn('jaw', jaw)


def grazing_bend():
    # Fit the lowest reach to the bill so both passes skim the grass.
    low, high = .05, 1.32
    jaw = R.data.bones['jaw']
    for _ in range(14):
        bend = (low + high) / 2
        crop_pose(1, .5, 0, 1, bend)
        tip = origin('jaw') + G['jaw'] @ (jaw.tail_local - jaw.head_local)
        if tip.z > .20:
            low = bend
        else:
            high = bend
    reset()
    return (low + high) / 2


GRAZING_BEND = grazing_bend()


def graze(t):
    reach = smooth(t / .26) * (1 - smooth((t - .70) / .30))
    sweep = smooth((t - .27) / .33)
    first_bite = pulse(t, .27, .34, .40)
    second_bite = pulse(t, .50, .56, .64)
    chew = first_bite + second_bite
    jaw = 1 + 5.5 * chew + 3 * pulse(t, .72, .79, .88)
    crop_pose(reach, sweep, chew, jaw, GRAZING_BEND)
    tail(t, .42, 1.6 * reach)
    planted()


def quiet(t):
    breath = pulse(t, 0, .19, .50) + .78 * pulse(t, .51, .73, 1)
    weight = math.sin(TAU * t)
    root(.024 - .015 * breath, -.30 * breath, .72 * weight, .020 * weight)
    turn('chest', -1.55 * breath, -.8 * weight, -.52 * weight)
    turn('neck_1', .65 * breath, 1.5 * weight)
    turn('neck_2', -.72 * breath, 1.2 * math.sin(TAU * t - .32))
    turn('skull', 1.05 * breath - .40 * math.sin(2 * TAU * t), -.58 * weight)
    turn('jaw', .65 + .35 * breath)
    tail(t, .38, -.36 * weight)


def listen(t):
    notice = smooth(t / .16) * (1 - smooth((t - .74) / .26))
    locate = smooth((t - .08) / .23) * (1 - smooth((t - .72) / .27))
    second = pulse(t, .45, .56, .72)
    root(.024 + .018 * notice, -.8 * notice, sway=-.032 * locate)
    turn('chest', -1.6 * notice, 2.4 * locate)
    turn('neck_1', -8 * notice, 9 * locate)
    turn('neck_2', -9 * notice, 13 * locate - 5 * second)
    turn('skull', -3 * notice + 2 * second, 9 * locate - 4 * second, 12 * locate - 5 * second)
    turn('jaw', .65 * (1 - notice))
    tail(t, .35 * (1 - notice), -1.1 * locate)


def chew(t):
    lower = smooth(t / .18) * (1 - smooth((t - .78) / .22))
    stroke = 0
    shear = 0
    for start, duration, gape, side in [(.10, .17, 6.8, 1), (.29, .20, 8.8, -1),
                                        (.50, .18, 7.6, 1), (.68, .14, 4.8, -1)]:
        end = start + duration
        stroke += gape * pulse(t, start, start + .40 * duration, end)
        shear += side * 2.0 * pulse(t, start + .23 * duration, start + .68 * duration, end)
    swallow = pulse(t, .80, .86, .97)
    root(.024 + .013 * lower, sway=.018 * lower)
    turn('chest', .8 * lower)
    turn('neck_1', 3 * lower - 2 * swallow, -3.5 * lower)
    turn('neck_2', 3.6 * lower - 1.9 * swallow)
    turn('skull', 1.8 * lower - .13 * stroke, 1.6 * lower)
    turn('jaw', .65 + stroke, shear)
    tail(t, .38)


def tail_flick(t):
    brace = pulse(t, .06, .25, .55)
    root(.024 + .025 * brace, roll=.9 * brace, sway=.042 * brace)
    head(1.2 * brace, -4.3 * brace, .65)
    for i, peak in enumerate([1.4, 3.2, 6.8, 11.6, 16.0]):
        later = t - i * .033
        sweep = pulse(later, .10, .31, .52) - .55 * pulse(later, .36, .51, .74)
        turn(f'tail_{i + 1}', .12 * peak * sweep, peak * sweep)


def calling(t):
    intake = pulse(t, 0, .13, .29)
    note = smooth((t - .10) / .21) * (1 - smooth((t - .58) / .22))
    release = pulse(t, .62, .80, 1)
    root(.024 + .045 * intake + .020 * note, forward=.022 * note)
    turn('chest', -2.3 * intake - 1.8 * note)
    turn('neck_1', -5.5 * note + 1.8 * release, 2.3 * note)
    turn('neck_2', -8.5 * note + 2.2 * release, 1.4 * note)
    turn('skull', -3.5 * note + .85 * note * math.sin(3 * TAU * t))
    turn('jaw', .65 + 14.5 * note + 1.3 * note * math.sin(3 * TAU * t))
    tail(t, .4, -.7 * note)


# World headings at footfall, in degrees from the start of the quarter turn.
PIVOT_STEPS = [
    ('l', False, [(.040, .190, 15), (.365, .525, 56), (.695, .835, 90)]),
    ('r', True,  [(.085, .232, 19), (.405, .558, 61), (.735, .875, 90)]),
    ('r', False, [(.205, .360, 35), (.555, .704, 79), (.890, .982, 90)]),
    ('l', True,  [(.252, .399, 40), (.600, .751, 84), (.920, .995, 90)]),
]


def pivot_step(t, side, hind, steps, heavy):
    x, _, z = (HIND_JOINTS if hind else FORE_JOINTS)[-1]
    x *= 1 if side == 'l' else -1
    heading, arc = 0, 0
    for start, end, landing in steps:
        if t < start:
            break
        if t < end:
            progress = (t - start) / (end - start)
            # A short final correction needs less clearance than a driven step.
            arc = math.sin(math.pi * progress) ** 1.7 * min(1, (landing - heading) / 23)
            heading += (landing - heading) * smooth(progress)
            break
        heading = landing
    relative = heading - 90 * smooth(t)
    a = math.radians(relative)
    out = (1 if side == 'l' else -1) * arc * (.059 if heavy else .023)
    across = x * (math.cos(a) - 1) + z * math.sin(a) + out
    along = z * (math.cos(a) - 1) - x * math.sin(a)
    lift = arc * ((.20 if hind else .24) if heavy else (.105 if hind else .14))
    support(side, hind, along, lift, -6 * arc, 5 * arc, across, relative)


def pivot(t, heavy):
    strength = 1 if heavy else .44
    look = pulse(t, 0, .20, .85)
    carry = pulse(t, .10, .47, .95)
    catch = pulse(t, .48, .73, 1)
    transfer = (pulse(t, 0, .15, .30) - pulse(t, .19, .31, .46)
                + pulse(t, .34, .47, .62) - pulse(t, .53, .65, .79)
                + .58 * pulse(t, .67, .80, .94))
    root(.024 + strength * (.086 * carry + .021 * abs(transfer)), 1.4 * carry,
         -2.8 * strength * transfer, -.069 * strength * transfer,
         forward=-.034 * carry, yaw=strength * (-9 * carry + 4 * catch))
    turn('chest', -.8 * carry, strength * (15 * carry - 3 * catch), strength * 2.0 * transfer)
    turn('neck_1', -2.8 * look, strength * (9 * look + 4 * carry))
    turn('neck_2', -4 * look + 1.5 * catch, strength * (13 * look + 5 * carry))
    turn('skull', 2.1 * look, strength * (12 * look - 4.5 * catch), -3.5 * strength * look)
    turn('jaw', .65)
    for i, angle in enumerate([4.1, 5.4, 7.2, 7.6, 8.6]):
        delay = .032 * i
        lag = pulse(t, .05 + delay, .37 + delay, .76 + delay)
        rebound = pulse(t, .51 + delay, .74 + delay, .857 + delay)
        turn(f'tail_{i + 1}', strength * (.6 * lag - .7 * rebound),
             strength * angle * (-lag + .48 * rebound))
    for side, hind, steps in PIVOT_STEPS:
        pivot_step(t, side, hind, steps, heavy)


def rear_sweep(t):
    wind = pulse(t, .015, .285, .53)
    drive = pulse(t, .27, .535, .82)
    follow = pulse(t, .45, .68, .95)
    low = smooth(t / .27) * (1 - smooth((t - .68) / .32))
    root(.024 + .092 * low, -1.5 * wind + 1.6 * drive, -2.4 * wind + 3.8 * drive,
         .068 * wind - .078 * drive, forward=.044 * drive, yaw=7 * wind - 11 * drive)
    turn('chest', 2.4 * low, -14 * wind + 17 * drive, 1.8 * wind - 3.0 * drive)
    turn('neck_1', 2 * wind, -11 * wind + 5.5 * follow)
    turn('neck_2', -2 * low, -15 * wind + 6 * follow)
    turn('skull', 2 * low, -9 * wind + 3.5 * follow, 3.5 * wind)
    turn('jaw', .65 + 3.2 * wind)
    for i, (load, lash, down) in enumerate([(15, 19, 11), (12, 16, 4), (13, 17, 3),
                                             (13, 18, 2), (11, 20, 1)]):
        beat = t - .022 * i
        coil = pulse(beat, .018, .265, .52)
        sweep = pulse(beat, .273, .542, .86)
        recoil = pulse(beat, .64, .785, .905)
        turn(f'tail_{i + 1}', -down * low + 1.2 * recoil, load * coil - lash * sweep + .15 * lash * recoil)
    planted()


def airborne(t, jump):
    tuck = math.sin(math.pi * t) if jump else 1
    drift = math.sin(TAU * t)
    root(.08 * tuck, -2.8 * tuck, .75 * drift * tuck)
    head((-2 + 1.7 * math.sin(TAU * t - .7)) * tuck, 1.5 * drift * tuck)
    tail(t, 1.65)
    for side, sign in [('l', 1), ('r', -1)]:
        reach = sign * drift
        for bone, angle in [('thigh', -22 + 7 * reach), ('shank', 51 - 12 * reach),
                            ('hock', -25 + 8 * reach), ('toes', 11 - 8 * reach),
                            ('upper_arm', -17 + 4 * reach), ('forearm', -10 - 7 * reach),
                            ('manus', 14 + 7 * reach)]:
            turn(bone + '_' + side, angle * tuck)


def landing(t):
    hind_load = pulse(t, 0, .21, .83)
    fore_load = pulse(t, .07, .33, .90)
    root(.018 + .19 * hind_load + .07 * fore_load, 3 * fore_load - 1.8 * hind_load)
    head(7 * fore_load - 2 * pulse(t, .42, .64, 1), jaw=2.5 * fore_load)
    tail(t, .58)
    for side in ('l', 'r'):
        support(side, True)
        support(side, False, lift=.16 * (1 - smooth(t / .21)))


def water_reaction(t, landing):
    swim(t, True)
    catch = pulse(t, 0, .24, 1)
    root(.12 + (.24 if landing else -.05) * catch, -5 + (5 if landing else -4) * catch)
    head(-8 - 9 * catch, (2 if landing else -16) * catch, 3 + 5 * catch)
    tail(t, .65 + 1.4 * catch)
    for side in ('l', 'r'):
        turn('upper_arm_' + side, 16 - 19 * catch)
        turn('forearm_' + side, -33 + 18 * catch)


def recumbent(t,amount,breath):
    root(1.15*amount,pitch=2.4*amount,roll=76*amount)
    head(14*amount+breath*1.05,-17*amount,amount*1.8)
    tail(t,0.23,4.4*amount)
    for side,sg in [('l',1),('r',-1)]:
        for name,a in [('thigh',-39 if sg>0 else -29),('shank',69),('hock',-38),('toes',12),
                       ('upper_arm',25),('forearm',-62 if sg>0 else -45),('manus',19)]:
            turn(name+'_'+side,a*amount,0,(-8*sg if name in ('upper_arm','thigh') else 0)*amount)
    ground_skin()


def collapse(t):
    knees = smooth(t / .37)
    roll = smooth((t - .18) / .55)
    neck = smooth((t - .34) / .43)
    impact = pulse(t, .55, .68, .86)
    root(pitch=4 * knees - 2 * roll, roll=82 * roll, sway=-.23 * roll)
    head(12 * neck + 3 * impact, -18 * neck, 3 * knees - neck)
    tail(t, .2 * knees, 4.3 * smooth((t - .37) / .48))
    for side in ('r', 'l'):
        lower = side == 'r'
        fold = smooth((t - (.02 if lower else .08)) / .45)
        turn('thigh_' + side, (-32 if lower else -46) * fold, 0, (7 if lower else -8) * roll)
        turn('shank_' + side, (74 if lower else 68) * fold)
        turn('hock_' + side, -39 * fold)
        turn('toes_' + side, 12 * roll)
        turn('upper_arm_' + side, (32 if lower else 20) * knees, 0, (8 if lower else -7) * roll)
        turn('forearm_' + side, (-64 if lower else -48) * knees)
        turn('manus_' + side, 18 * roll)
    ground_skin()


def ground_skin():
    bpy.context.view_layer.update()
    mesh=bpy.data.objects['parasaur_model'].evaluated_get(bpy.context.evaluated_depsgraph_get())
    vertices=np.empty(len(mesh.data.vertices)*3,np.float32)
    mesh.data.vertices.foreach_get('co',vertices)
    R.pose.bones['pelvis'].location+=REST['pelvis'].inverted()@Vector((0,0,-float(vertices[2::3].min())))
def animate(name,t):
    if name in ('walk', 'run', 'walk_turn', 'run_turn'):
        gait(t, name.startswith('run'), name.endswith('_turn'))
        return
    if name in ('swim','swim_idle'):swim(t,name=='swim_idle');return
    if name == 'death':
        collapse(t)
        return
    if name == 'torpor_out':
        rise.wake(t, sys.modules[__name__])
        return
    if name in ('torpor_in','torpor_idle'):
        amount=smooth(t/.83) if name=='torpor_in' else 1
        recumbent(t,amount,math.sin(TAU*t) if name=='torpor_idle' else 0);return
    if name=='torpor_eat':
        turn('jaw',8.2*math.sin(2*math.pi*t)**2)
        turn('skull',1.8*math.sin(2*math.pi*t));return
    if name=='flinch':
        recoil=pulse(t,0,.22,1);head(-5.5*recoil,-11.4*recoil,6*recoil);return
    if name in RESTING_ACTIONS:
        RESTING_ACTIONS[name](t)
        planted()
        return
    root(.012+.009*math.sin(TAU*t))
    head(.64*math.sin(TAU*t),1.0*math.sin(TAU*t+.3),.75+.63*math.sin(TAU*t))
    tail(t,.52)
    if name=='attack':
        open_beak=pulse(t,0,6/27,11/27)
        lunge=pulse(t,3/27,11/27,1)
        root(.11*lunge,2*lunge,forward=.125*lunge)
        head(-10*open_beak+16*lunge,2.4*open_beak,16*open_beak+1.3*lunge)
    if name=='idle_look':
        a=pulse(t,.05,.45,.94)
        head(-7*a,-29*a,2*a)
    if name=='startled':
        a=pulse(t,0,.21,1)
        head(-15*a,-17*a,8*a)
        root(.065*a,-1.4*a)
    if name == 'idle_graze':
        graze(t)
        return
    if name == 'idle_browse':
        rise.browse(t, sys.modules[__name__])
        return
    if name == 'land':
        landing(t)
        return
    if name in ('jump', 'fall'):
        airborne(t, name == 'jump')
        return
    if name in ('land_swim', 'startled_swim'):
        water_reaction(t, name == 'land_swim')
        return
    if name in ('turn', 'turn_heavy'):
        pivot(t, name == 'turn_heavy')
        return
    if name == 'attack_tail':
        rear_sweep(t)
        return
    planted()
RESTING_ACTIONS = {
    'idle': quiet, 'idle_listen': listen, 'idle_chew': chew, 'idle_tail_flick': tail_flick, 'call': calling,
}


def build():
    durations={'idle':170,'idle_look':76,'walk':30,'run':20,'swim':35,'swim_idle':79,'turn':44,'attack':27,'call':76,
               'startled':33,'flinch':15,'jump':26,'fall':38,'land':24,'torpor_in':55,'torpor_idle':82,'torpor_eat':34,'torpor_out':112,'death':62}
    durations.update(idle_graze=134, idle_browse=150, turn_heavy=44, attack_tail=48, walk_turn=30, run_turn=20, idle_listen=102, idle_chew=131,
                     idle_tail_flick=85, land_swim=36, startled_swim=32)
    R.animation_data_create()
    for name,frames in durations.items():
        R.animation_data.action=bpy.data.actions.new(name)
        for f in range(frames+1):
            bpy.context.scene.frame_set(f);reset()
            animate(name,f/frames)
            for bone in R.pose.bones:
                bone.keyframe_insert(data_path='rotation_quaternion',frame=f,group=bone.name)
                if bone.name=='pelvis':bone.keyframe_insert(data_path='location',frame=f,group=bone.name)
    R.animation_data.action=None
    reset();bpy.context.scene.frame_set(0)
if __name__=='__main__':
    build()
