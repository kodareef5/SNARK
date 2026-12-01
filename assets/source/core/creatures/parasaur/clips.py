"""30 Hz original behaviour. Solve the supporting limbs in animal space."""
import math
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
def support(side,hind,step=0,lift=0,ankle_pitch=0,foot_pitch=0,across=0):
    sg=1 if side=='l' else -1
    pivots=HIND_JOINTS if hind else FORE_JOINTS
    v=[vec((sg*x,h,z)) for x,h,z in pivots]
    names=(['thigh','shank','hock','toes'] if hind else ['upper_arm','forearm','manus'])
    names=[n+'_'+side for n in names]
    start=origin(names[0])
    target=v[-1]+vec((across,lift,step))
    q=rot(ankle_pitch)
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
    absolute(names[-1],rot(foot_pitch))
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
def gait(t,run):
    stride=4.16 if run else 2.6
    # The hip sinks on the loaded hind foot. The shoulder and head return against it.
    cycle = TAU * t
    load = math.cos(2 * cycle - .48)
    side_beat = math.sin(cycle)
    hip_yaw = (2.4 if run else 1.9) * side_beat
    pitch = (-8.3 if run else .35) + (1.7 if run else .8) * load
    root((.208 if run else .156) + (.05 if run else .027) * load,
         pitch, 1.3 * side_beat, .023 * side_beat, yaw=hip_yaw)
    turn('chest', -.55 * load, -1.45 * hip_yaw, -.6 * side_beat)
    turn('neck_1', (3 if run else -1) - .9 * load, .28 * hip_yaw)
    turn('neck_2', (2 if run else 0) + .9 * math.sin(2 * cycle - .5))
    turn('skull', .72 * math.sin(2 * cycle - 1.1), .17 * hip_yaw)
    turn('jaw', .65)
    tail(t, 1.65 if run else 1)
    for side,offset in [('l',0),('r',.5)]:
        phase=t+offset
        step, lift, ankle, toe = swing(phase, stride, .36 if run else .57, .515 if run else .275)
        support(side, True, step, lift, ankle - 31 * step, toe)
        if run:
            # Gather the manus under the brisket while the hind toes drive.
            beat=math.sin(phase*TAU)
            turn('upper_arm_'+side,19+8*beat)
            turn('forearm_'+side,-54-12*math.sin(phase*TAU-.5))
            turn('manus_'+side,37+6*beat)
        else:support(side,False,*swing(phase+.67,stride,.53,.18))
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


def browse(t):
    gather = pulse(t, 0, .18, .42)
    rise = smooth((t - .12) / .26) * (1 - smooth((t - .65) / .30))
    settle = pulse(t, .70, .89, 1)
    root(.018 + .14 * gather + .055 * rise + .08 * settle, -22 * rise,
         forward=-.13 * rise)
    turn('chest', -7 * rise)
    turn('neck_1', -11 * rise, 6 * rise)
    turn('neck_2', 2 * rise, 3 * rise)
    turn('skull', 16 * rise - 3 * pulse(t, .46, .53, .64))
    turn('jaw', 1 + 8 * pulse(t, .40, .48, .55) + 4 * pulse(t, .60, .66, .74))
    tail(t, .58, -1.8 * rise, 3.8 * rise)
    for side in ('l', 'r'):
        support(side, True)
        # The hand leaves its mark as the shoulder rises, then returns to it.
        support(side, False)
        for name, angle in [('upper_arm', 22), ('forearm', -28), ('manus', 39)]:
            bone = name + '_' + side
            folded = G[PARENT[bone]] @ rot(angle)
            absolute(bone, G[bone].slerp(folded, rise))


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
    if name in ('walk','run'):gait(t,name=='run');return
    if name in ('swim','swim_idle'):swim(t,name=='swim_idle');return
    if name == 'death':
        collapse(t)
        return
    if name in ('torpor_in','torpor_out','torpor_idle'):
        amount=smooth(t/.83) if name=='torpor_in' else 1-smooth(t) if name=='torpor_out' else 1
        recumbent(t,amount,math.sin(TAU*t) if name=='torpor_idle' else 0);return
    if name=='torpor_eat':
        turn('jaw',8.2*math.sin(2*math.pi*t)**2)
        turn('skull',1.8*math.sin(2*math.pi*t));return
    if name=='flinch':
        recoil=pulse(t,0,.22,1);head(-5.5*recoil,-11.4*recoil,6*recoil);return
    root(.012+.009*math.sin(TAU*t))
    head(.64*math.sin(TAU*t),1.0*math.sin(TAU*t+.3),.75+.63*math.sin(TAU*t))
    tail(t,.52)
    if name=='attack':
        open_beak=pulse(t,0,6/27,11/27)
        lunge=pulse(t,3/27,11/27,1)
        root(.11*lunge,2*lunge,forward=.125*lunge)
        head(-10*open_beak+16*lunge,2.4*open_beak,16*open_beak+1.3*lunge)
    if name=='call':
        a=pulse(t,0,.27,1)
        head(-18*a+1.3*a*math.sin(TAU*t*3),4.3*a,15*a+1.2*a*math.sin(TAU*t*4))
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
        browse(t)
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
    if name=='turn':
        root(.13,0,1.4*math.sin(TAU*t))
        head(-1,-9*math.sin(math.pi*t))
        for side,o in [('l',0),('r',.5)]:
            for hind,k in [(True,0),(False,.25)]:
                s=math.sin(TAU*(t+o+k));support(side,hind,.16*s,.16*max(0,s),across=.08*s)
        return
    planted()
def build():
    durations={'idle':86,'idle_look':76,'walk':30,'run':20,'swim':35,'swim_idle':79,'turn':44,'attack':27,'call':76,
               'startled':33,'flinch':15,'jump':26,'fall':38,'land':24,'torpor_in':55,'torpor_idle':82,'torpor_eat':34,'torpor_out':69,'death':62}
    durations.update(idle_graze=134, idle_browse=112, land_swim=36, startled_swim=32)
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
