"""Retarget to identity bind axes, strip simulation travel, compose original SNARK performances."""
from bind import *
from scipy.spatial.transform import Rotation as Rot
from scipy.interpolate import PchipInterpolator
from functools import lru_cache

C=np.array([[1.,0,0],[0,0,1],[0,-1,0]])
rest=axes(bind[:,:3,3])
# A level seat in the hollow just behind the wing roots. A child's frame cancels
# the authored stoop of the upright bind, keeping all the spine's subsequent motion.
seat=np.array([0.,2.065,.74])
p=np.r_[parents,2]
r=np.vstack((rest,seat))
def motion(m):
    R=rails(m)
    pos=axes((R@bind)[:,:,:3,3])
    rot=C@R[:,:,:3,:3]@C.T
    pos-=pos[:,0:1].copy()
    spine=C@(actions['Idle.Breathe'][0,2]@inv[2])[:3,:3]@C.T
    seatrot=rot[:,2]@spine.T
    offset=seat-axes(actions['Idle.Breathe'][0,2,:3,3])
    seatpos=pos[:,2]+seatrot@offset
    pos=np.concatenate((pos,seatpos[:,None]),1)
    rot=np.concatenate((rot,seatrot[:,None]),1)
    invp=rot[:,p].transpose(0,1,3,2)
    invp[:,0]=np.eye(3)
    local=invp@rot
    xyz=(invp@(pos-pos[:,p])[...,None])[...,0]-(r-r[p])
    xyz[:,0]=0
    quat=Rot.from_matrix(local.reshape(-1,3,3)).as_quat().reshape(len(m),-1,4)
    return np.concatenate((quat,xyz),2)
@lru_cache(None)
def source(name):return motion(actions[name])
def smooth(x):
    y=np.clip(x,0,1)
    return y*y*(3-2*y)
def mix(a,b,x):
    t=np.broadcast_to(x,(len(a),))[:,None,None]
    out=a*(1-t)+b*t
    out[:,:,:4]=a[:,:,:4]*(1-t)+b[:,:,:4]*np.where(np.sum(a[:,:,:4]*b[:,:,:4],2,keepdims=True)<0,-t,t)
    out[:,:,:4]/=np.linalg.norm(out[:,:,:4],axis=2,keepdims=True)
    return out
def sample(name,u):
    a=source(name)
    time=np.clip(u,0,1)*(len(a)-1)
    i=time.astype(int)
    return mix(a[i],a[np.minimum(i+1,len(a)-1)],time-i)
def turn(a,k,axis,angle):
    a[:,k,:4]=(Rot.from_euler(axis,np.broadcast_to(angle,(len(a),))[:,None],degrees=True)*Rot.from_quat(a[:,k,:4])).as_quat()
def curve(x,knots):
    t,v=np.array(knots).T
    i=np.clip(np.searchsorted(t,x)-1,0,len(t)-2)
    return v[i]+(v[i+1]-v[i])*smooth((x-t[i])/(t[i+1]-t[i]))

clips=[]
def save(name,a,loop=False):
    q=a[:,:,:4].copy()
    q[1:]*=np.cumprod(np.where((q[1:]*q[:-1]).sum(-1,keepdims=True)<0,-1,1),0)
    assert np.isfinite(a).all() and np.abs(a[:,:,4:]).max()<8
    np.r_[q.ravel(),a[:,:,4:].ravel()].astype('f').tofile(work/(name+'.track'))
    clips.append(dict(name=name,frames=len(a),loop=loop))

def phase(n):return np.arange(n)/n
def once(n):return np.linspace(0,1,n)
def tail(a,t,amount):
    for i in range(10):turn(a,71+i,'y',amount*(.48+.055*i)*np.sin(t*np.pi*2-.52*i))
for key,orig,n in [('idle','Idle.Breathe',120),('walk','Ground.Walk',45),('run','Ground.Run',28),('strut','Ground.Strut',55),('fly','Air.Fly',40),('glide','Air.Glide',110),('carry','Carry.Fly',50)]:
    a=sample(orig,phase(n))
    if key=='glide':tail(a,phase(n),2.8)
    save(key,a,True)
for key,orig,n in [('idle_sentinel','Idle.Sentinel',159),('idle_scent','Idle.Scent',126),('idle_mantle','Idle.Threat',99),
    ('idle_barb','Idle.TailDisplay',110),('idle_shift','Idle.WeightShift',103),('idle_scratch','Groom.WingScratch.L',105),
    ('attack','Attack.Bite.Medium',31),('bite_low','Attack.Bite.Low',31),('bite_high','Attack.Bite',31),
    ('attack_air','Attack.AirRake',47),('tail_spin','Attack.TailSpin.FromWalk',55),('grab','Carry.Pickup',66),
    ('release','Carry.Release',51),('take_off','Air.Takeoff.RM',69),('whip','Attack.OverheadWhip.FromFlight',57)]:
    a=sample(orig,once(n))
    if key=='whip':
        # This action rotates the root about the floor. Removing all of its
        # travel makes the hips describe a circle below the flight path.
        # Keep the launch and catch, removing only net forward travel.
        tick=np.arange(n)
        u=PchipInterpolator([0,6,13,22,27,30,34,38,42,48,56],
                            [0,6,11,21,26.5,29.4,31.8,34.1,37.5,45.5,56])(tick)/56
        a=sample(orig,u)
        path=axes(actions[orig][:,0,:3,3])
        arc=PchipInterpolator(once(len(path)),path)(u)-path[0]
        arc[:,2]=.65*(arc[:,2]-u*path[-1,2])
        envelope=np.sin(once(n)*np.pi)**2
        # Slightly off-axis lead, then the outside wing catches the roll.
        bank=envelope*np.interp(tick,[0,14,25,36,47,56],[0,8,12,-6,-9,0])
        turn(a,0,'z',bank)
        tilt=np.deg2rad(bank)
        arc[:,0]+=1.8*np.sin(tilt)+.31*envelope
        arc[:,1]+=1.8*(1-np.cos(tilt))
        a[:,0,4:]=arc
        for i in range(10):
            turn(a,71+i,'y',1.45*envelope*np.sin(.19*tick-.33*i))
        for k,sign in [(9,1),(40,-1)]:
            turn(a,k,'z',sign*3.5*envelope*np.sin(.22*tick+sign*.7))
    if key=='tail_spin':
        a=mix(a,sample('Idle.Breathe',once(n)),1-smooth(np.minimum(np.arange(n),np.arange(n)[::-1])/9))
    save(key,a)
for name,n in [('hover',48),('fly_fast',29),('fall',42),('bank_l',90),('bank_r',90),('strafe_l',80),('strafe_r',80)]:
    u=phase(n); beat=np.cos(2*np.pi*u)
    a=sample('Air.Fly',(u*(2 if name.startswith('strafe') else 1))%1)
    glide=sample('Air.Glide',u)
    if name=='hover' or name.startswith('strafe'):
        turn(a,1,'x',-10+2*beat)
        turn(a,6,'x',8)
        for k in (81,93):turn(a,k,'x',-21)
        tail(a,u,3.2)
    if name=='fly_fast':
        a=mix(a,glide,.26)
        turn(a,3,'x',5-1.5*beat)
        turn(a,7,'x',-5)
    if name=='fall':
        a=mix(glide,a,.18)
        turn(a,1,'x',-13)
        turn(a,7,'x',11)
        for k in (81,93):turn(a,k,'x',-32)
    if name.startswith(('bank','strafe')):
        sign=1 if name.endswith('_l') else -1
        if name.startswith('bank'):a=glide
        for k in (9,40):turn(a,k,'z',-sign*(7+2*beat))
        for k in (4,5,6):turn(a,k,'y',sign*4)
        for k in range(71,79):turn(a,k,'y',-4*sign)
    save(name,a,True)
# The source dive pitches nearly 55 degrees. Retain 15 in the clip,
# leaving the rest to the path-dependent pitch in shared/anim/soared.
u=once(57)
a=sample('Air.Dive',u)
rot=C@(actions['Air.Dive'][:,1]@inv[1])[:,:3,:3]@C.T
angles=np.degrees(np.arctan2(rot[:,2,1],rot[:,1,1]))
turn(a,1,'x',-np.maximum(0,np.interp(u,once(len(angles)),angles)-30))
save('dive',a)
# Landing has its own braking stroke, feet presentation, shock and delayed tail settle.
t=np.arange(73)
idle=sample('Idle.Breathe',np.zeros(len(t)))
a=sample('Air.Fly',curve(t,[(0,.28),(17,0),(36,.48),(72,.52)]))
wing=sample('Air.Takeoff.RM',curve(t,[(0,1),(19,.67),(34,.45),(47,.27),(60,.20),(72,0)]))
a=mix(a,wing,smooth((t-10)/24))
reach=curve(t,[(0,0),(23,1),(40,0)])
turn(a,1,'x',-12*reach)
turn(a,6,'x',11*reach)
for k in (81,93):turn(a,k,'x',-36*reach)
for k in range(10):
    turn(a,71+k,'x',-3.4*np.sin((t-3*k)*.185)*np.sin(np.pi*t/72)**2)
a=mix(a,idle,smooth((t-55)/17))
save('alight',a)
save('land',a[40:])
# Additive cast layers. Each pattern returns to identity, leaving feet and wingbeat free.
for element,n,open_at,end in [('fire',50,11,35),('fireball',50,11,15),('ice',47,12,34),('lightning',53,14,39),('poison',48,18,26)]:
    t=np.arange(n)
    a=np.zeros((n,len(p),7));a[:,:,3]=1
    charge=curve(t,[(0,0),(open_at-4,1),(open_at+2,0)])
    hold=curve(t,[(open_at-6,0),(open_at,1),(end,1),(n-1,0)])
    pulse=(t-open_at)
    recoil={'fire':np.sin(pulse*1.05)*1.9,'ice':np.sin(pulse*.45)*2.6,'fireball':13*np.exp(-((pulse-2)/2.8)**2),'poison':9*np.exp(-((pulse-2)/3)**2),'lightning':np.sin(pulse*2.5)*1.4}[element]*hold
    for i in range(3):
        turn(a,4+i,'x',(-7+i)*charge+(6-i*2)*hold-recoil*.36)
        turn(a,4+i,'y',hold*np.sin(pulse*.22+i*.4)*(.45 if element!='fire' else 1.4))
    turn(a,7,'x',8*charge-17*hold+recoil*.7)
    turn(a,8,'x',(36 if element in ('poison','fireball') else 29)*hold+recoil+charge*5)
    for i in range(10):
        turn(a,71+i,'y',np.sin((t-i)*.24)*hold*(2+i*.32))
    save('breath_'+element,a)
for name,n in [('swim',63),('swim_idle',110)]:
    u=phase(n)
    a=sample('Ground.Walk' if name=='swim' else 'Idle.Breathe',u)
    tail(a,u,7 if name=='swim' else 3)
    a[:,1,5]+=.095*np.sin(2*np.pi*u)
    save(name,a,True)
for name,n in [('flinch',15),('call',64),('startled',39)]:
    u=once(n)
    a=sample('Idle.Threat',u)
    if name!='call':
        a=mix(sample('Idle.Breathe',u*.25),a,.25)
        turn(a,5,'x',-13*np.sin(u*np.pi))
        turn(a,6,'y',12*np.sin(u*2*np.pi))
    save(name,a)
# A two-link solve keeps the palms and hocks planted while the torso falls.
# Rotate in model space around the original bend plane. Restore the distal
# orientation so neither hooked wrist nor toes roll under the ground.
def crouch(a,first,drop):
    stance=actions['Idle.Breathe'][0]
    R=C@(stance@inv)[:,:3,:3]@C.T
    start,hinge,end=axes(stance[first:first+3,:3,3])
    A=start-drop[:,None]*np.array([0,1,0])
    l=np.linalg.norm(hinge-start)
    m=np.linalg.norm(end-hinge)
    def norm(v):return np.linalg.norm(v,axis=1)[:,None]
    def unit(v):return v/norm(v)
    forward=unit(end-A)
    d=norm(end-A)
    along=(l*l-m*m+d*d)/(2*d)
    pole=hinge-start
    side=unit(pole-(forward@pole)[:,None]*forward)
    B=A+along*forward+np.sqrt(np.maximum(0,l*l-along*along))*side
    def align(v,u):
        axis=np.cross(v,u)
        angle=np.arctan2(norm(axis),(u@v)[:,None])
        return Rot.from_rotvec(axis*angle/np.maximum(1e-9,norm(axis))).as_matrix()
    r0=align(hinge-start,B-A)@R[first]
    r1=align(end-hinge,end-B)@R[first+1]
    for i,local in enumerate([R[p[first]].T@r0,r0.transpose(0,2,1)@r1,r1.transpose(0,2,1)@R[first+2]]):
        a[:,first+i,:4]=Rot.from_matrix(local).as_quat()
def settle(u):
    a=sample('Idle.Breathe',np.zeros_like(u))
    k=smooth(u)
    a[:,1,5]-=.91*k
    for first in (9,40,81,93):crouch(a,first,.91*k)
    for i in (4,5,6):turn(a,i,'x',24*smooth((u-.18)/.82))
    turn(a,7,'x',-52*k)
    turn(a,71,'x',-8*k)
    return a
a=settle(once(52))
save('torpor_in',a)
save('torpor_out',a[::-1])
save('death',a)
a=settle(np.ones(105))
turn(a,5,'x',1.1*np.sin(phase(105)*2*np.pi))
save('torpor_idle',a,True)
a=settle(np.ones(29))
turn(a,8,'x',12*np.sin(once(29)*np.pi)**2)
save('torpor_eat',a)

# Fit capsules along the anatomical segments and name the contact sockets.
bones=[n.lower().replace('.','_') for n in names]+['withers']
zones=[]
for i,name in enumerate(names):
    side=name[-1]
    zone='torso'
    radius=0
    if i in range(1,9):
        radius=[0,.42,.48,.51,.34,.26,.23,.235,.125][i]
        if i>=7:zone='head'
    if 71<=i<=80:radius=.235-.018*(i-71);zone='tail'
    if name.startswith(('WingArm','WingFore','WingPalm','WingLead','WingOuter','WingMiddle','WingInner')):
        zone='arm'+side
        radius=.17 if name.startswith(('WingArm','WingFore','WingPalm')) else .052
    if name.startswith(('Thigh','Shin','Hock','Foot')):
        zone=('foot' if 'Foot' in name else 'leg')+side
        radius={'Thigh':.226,'Shin':.156,'Hock':.114,'Foot':.125}[name.split('.')[0]]
    if radius:
        delta=axes(raw['ends'][i])-rest[i]
        zones.append(dict(on=bones[i],zone=zone,a=[0,0,0],b=np.round(delta,4).tolist(),radius=round(radius,4)))
sockets=[]
def socket(name,i,offset):
    sockets.append(dict(name=name,bone=bones[i],offset=np.round(offset,4).tolist()))
socket('seat',106,[0,0,0])
socket('overhead',106,[0,1.65,0])
socket('mouth',7,[0,-.19,.85])
socket('fang',7,[0,-.115,.80])
socket('head',7,[0,.06,.43])
socket('barb',80,[0,.26,-.53])
socket('carry',105,[0,0,0])
socket('vent',1,[0,-.31,-.45])
for side,s in [('l',1),('r',-1)]:
    for name,x,y,z in [('grip',.17,.24,.38),('rest',.56,-.51,.075),('sole',.56,-.59,.145),('knee',.45,-.12,.23)]:
        socket(name+'_'+side,106,[s*x,y,z])
    socket('nose_'+side,7,[s*.075,.005,.78])
    for part,i in [('fore',11 if s==1 else 42),('hind',84 if s==1 else 96)]:
        m=actions['Idle.Breathe'][0,i]@inv[i]
        offset=C@m[:3,:3].T@C.T@np.array([0,-axes(actions['Idle.Breathe'][0,i,:3,3])[1],.06])
        socket(part+'_sole_'+side,i,offset)
    socket('claw_'+side,88 if s==1 else 100,[0,-.04,.15])
meta=dict(names=bones,parent=p.tolist(),rest=r.round(6).flatten().tolist(),clips=clips,zones=zones,sockets=sockets)
Path(sys.argv[2],'rig.json').write_text(json.dumps(meta,indent=1)+'\n')
print(len(bones),'bones',len(clips),'performances')
