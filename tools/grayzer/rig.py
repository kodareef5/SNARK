"""Hydraulic suspension, rigid plates and serial neck/tail pivots. All distances are metres."""
from source import *
from scipy.spatial.transform import Rotation
dest=Path(sys.argv[1])
names=[];parents=[];rest=[];sockets=[];zones=[];legs=[];clips=[]
def joint(name,p,at):
    parents.append(names.index(p) if p else -1)
    rest.append(np.array(at,dtype=float));names.append(name)
    return name
def zone(name,r,end,region='torso',a=(0,0,0)):
    if any(previous['on']==name for previous in zones):
        name=joint(name+'_guard_'+str(len(zones)),name,rest[names.index(name)])
    zones.append(dict(on=name,zone=region,a=list(a),b=list(end),radius=r))
def socket(name,bone,xyz):sockets.append(dict(name=name,bone=bone,offset=list(xyz)))
joint('root',None,[0,0,0])
joint('hull','root',[0,6.76,0])
zone('hull',2.43,[0,.08,5.1],a=[0,.15,-8.8])
zone('hull',1.42,[0,.22,-9.3],a=[0,.4,-12.05])
for side,s in [('l',1),('r',-1)]:
    zone('hull',.57,[2.49*s,2.61,4.64],a=[2.49*s,2.61,-12.24])
    zone('hull',.74,[1.35*s,2.43,4.98],a=[1.35*s,2.43,-12.29])
    # The ankle has a self-levelling wrist. Swing only moves the hydraulic legs.
    for fore in [False,True]:
        part='fore' if fore else 'hind'
        a,b,c=([2.76,6.50,5.64],[2.76,3.86,5.35],[2.76,1.16,5.93]) if fore else ([2.76,6.31,-5.52],[2.76,3.72,-6.83],[2.76,1.32,-7.26])
        for p in [a,b,c]:p[0]*=s
        u=joint(part+'_upper_'+side,'hull',a)
        l=joint(part+'_lower_'+side,u,b)
        e=joint(part+'_ankle_'+side,l,c)
        foot=joint(part+'_foot_'+side,e,[c[0],.64,c[2]+.33])
        toe=joint(part+'_toe_'+side,foot,[c[0],.49,c[2]+.79])
        legs.append([u,l,e,foot,toe])
        zone(u,.84,np.subtract(b,a),('arm' if fore else 'leg')+side.upper())
        zone(l,.78,np.subtract(c,b),('arm' if fore else 'leg')+side.upper())
        zone(foot,.73,[0,-.06,1.03],('hand' if fore else 'foot')+side.upper(),[0,0,-.48])
        socket(foot,foot,[0,-.64,0])
joint('chair','hull',[0,10.50,4.26])
socket('seat','chair',[0,0,0])
socket('deck','hull',[0,3.24,0])
for side,s in [('l',1),('r',-1)]:
    for name,x,y,z in [('grip',.18,.23,.41),('rest',.40,-.49,.24),('knee',.42,-.13,.28)]:
        socket(name+'_'+side,'chair',[x*s,y,z])
socket('overhead','hull',[0,10.8,0])
socket('vent','hull',[0,-1.95,-8.7])
socket('stomp','fore_foot_l',[0,-.3,.66])
p='hull'
neck=[[0,8.94,7.12],[0,10.55,8.45],[0,12.5,9.74],[0,14.17,10.59],[0,15.38,11.78],[0,15.82,12.84]]
for i,at in enumerate(neck[:-1]):
    p=joint('neck_'+str(i+1),p,at)
    zone(p,[1.1,.97,.73,.61,.59][i],np.subtract(neck[i+1],at))
joint('skull',p,neck[-1])
joint('jaw','skull',[0,15.46,13.69])
zone('skull',.61,[0,-.52,2.12],'head')
socket('head','skull',[0,-.1,1.27])
socket('mouth','jaw',[0,-.38,1.74])
socket('collector','jaw',[0,-.48,1.71])
tail=[(-10.4,7.16),(-13.15,6.79),(-15.74,6.32),(-17.46,6.25),(-20.04,6.15),(-23.08,6.),(-25.86,5.8),(-28.79,5.48),(-30.52,4.72)]
p='hull'
for i,(z,y) in enumerate(tail[:-1]):
    p=joint('tail_'+str(i),p,[0,y,z])
    zone(p,[1.38,1.17,1,.91,.82,.68,.46,.26][i],[0,tail[i+1][1]-y,tail[i+1][0]-z])
R=np.array(rest)
def ease(t):
    a=np.clip(t,0.,1.)
    return a*a*(3-2*a)
def mov(a,b,v):a[:,names.index(b),4:]+=v
def angles(a,b,ax,deg):
    i=names.index(b)
    a[:,i,:4]=(Rotation.from_euler(ax,np.broadcast_to(deg,len(a))[:,None],degrees=True)*Rotation.from_quat(a[:,i,:4])).as_quat()
def emit(name,n,loop=False):
    f=np.arange(n);u=f/(n if loop else n-1);t=u*2*np.pi
    a=np.zeros((n,len(R),7));a[:,:,3]=1
    travel=name in ['walk','run','turn','swim']
    folded=ease((u-.03)/.87) if name in ['death','torpor_in'] else 1-ease(u/.9) if name=='torpor_out' else 1. if name=='torpor_idle' else 0.
    pulse=np.sin(t*.5)**2
    # The chassis has one rigid suspension frame. Solve each foot back to its
    # ground contact after rolling and pitching the four bearing positions.
    run=name=='run'
    bob=.048*np.sin(t)*(1-folded)
    pitch=.24*np.sin(t-.45)*(1-folded)
    roll=.23*np.sin(t+.85)*(1-folded)
    sway=0.
    if travel:
        bob=(.117 if run else .077)*np.cos(t*2+.62)-(.14 if run else .09)
        roll=(1.92 if run else 1.52)*np.sin(t-.55)
        pitch=(1.12 if run else .76)*np.cos(t*2-.46)
        sway=(.145 if run else .114)*np.sin(t-.13)
    anticipation=ease(u/.32)*(1-ease((u-.46)/.16))
    impact=np.exp(-((u-.64)/.081)**2)
    brace=ease(u*4)*(1-ease((u-.74)*4))
    bow={'attack':-10*anticipation+15*impact,'call':-20*pulse,'beam':27*brace,'land':12*pulse,'flinch':-12*pulse,'idle_look':9*pulse,'startled':-14*pulse}.get(name,0.)
    if name=='attack':
        bob+=.09*anticipation-.33*impact
        pitch+=-2.9*anticipation+2.35*impact
        roll+=3.6*anticipation-2.45*impact
        sway=-.22*anticipation
    if name=='beam':
        bob-=.19*brace
        pitch+=1.6*brace
    if name=='land':
        shock=np.exp(-((u-.26)/.17)**2)
        bob+=-.56*shock+.095*np.exp(-((u-.62)/.19)**2)
        pitch+=3.1*shock-1.15*pulse
    if name=='jump':
        pitch+=-3.4*np.sin(t)*np.sin(np.pi*u)
        roll+=1.25*pulse
    pitch+=.88*folded
    heave=bob-2.22*folded
    shell=Rotation.from_euler('xz',np.c_[pitch,roll],degrees=True)
    a[:,1,:4]=shell.as_quat()
    a[:,1,4]=sway
    a[:,1,5]=heave
    for i,b in enumerate(neck[:-1]):
        bone='neck_'+str(i+1)
        angles(a,bone,'x',(.43 if travel else .28)*np.sin(t*(2 if travel else 1)-i*.28)+bow*[.15,.24,.05,.43,.13][i]+folded*[11,16,3,22,10][i])
        angles(a,bone,'y',.65*np.sin(t-.3*i)+(6.4*pulse if name=='idle_look' else 0))
    angles(a,'skull','x',1.8*np.sin(t-1.9)+bow*.34+folded*10)
    angles(a,'jaw','x',9*brace if name=='beam' else (16 if name=='call' else 1.2)*pulse)
    for i in range(len(tail)-1):
        b='tail_'+str(i)
        angles(a,b,'y',(1.85 if travel else 1.04)*np.sin(t-i*.51)+(.12*i*np.sin(2*t-.4*i)))
        angles(a,b,'x',(.74 if travel else .42)*np.cos(t-.56*i)-bow*.046-.49*folded)
    for i,(upper,lower,end,foot,toe) in enumerate(legs):
        # Travel is derived from the very same stance length as the game clip.
        A,B,C=R[[names.index(k) for k in (upper,lower,end)]]
        stride={'walk':4.8,'run':5.6,'swim':4.4,'turn':2.4}.get(name,0.)
        contact=.59 if name=='run' else .68
        phase=(u-[0,.25,.5,.75][i])%1
        swing=np.clip((phase-contact)/(1-contact),0,1)
        # Raise the sole before sweeping it forward. Horizontal travel starts after
        # toe-off and finishes before load returns to the stance leg.
        sweep=ease((swing-.125)/.75)
        dz=stride*(contact*.5-phase+sweep)
        lift=(.87 if name=='run' else .66)*np.sin(np.pi*swing)**1.6 if travel else np.zeros(n)
        if name=='turn' and i>=2:dz=-dz
        if name=='swim':lift=.45+.32*np.cos(t+i*1.57)
        if name=='attack' and i==1:
            lift=1.9*ease(u/.34)*(1-ease((u-.46)/.153))
            dz+=ease(u/.43)*(1-ease((u-.74)/.26))*.92
        if name=='fall':lift+=.45
        if name=='jump':
            lift+=pulse*(.71 if i%2 else .52)
            dz+=pulse*(-.81 if i%2 else .47)
        shoulder=R[1]+shell.apply(A-R[1])+a[:,1,4:]
        dx=A[0]-shoulder[:,0]
        down=shoulder[:,1]-C[1]-lift
        bank=np.arctan2(dx,down)
        dy=-np.hypot(dx,down)
        fwd=C[2]-shoulder[:,2]+dz
        dist=np.hypot(dy,fwd)
        la,lb=np.linalg.norm(B-A),np.linalg.norm(C-B)
        extend=np.maximum(1.,(dist+.025)/(la+lb))
        k=np.arccos(np.clip((dist**2+extend**2*(la**2-lb**2))/(2*dist*extend*la),-1,1))
        angle=np.arctan2(-fwd,-dy)+k
        rem=np.arctan2(-(fwd+np.sin(angle)*la*extend),-(dy+np.cos(angle)*la*extend))
        def restAngle(v):return np.arctan2(-v[2],-v[1])
        pitch=angle-restAngle(B-A)
        shin=rem-restAngle(C-B)
        upright=Rotation.from_euler('xz',np.c_[pitch,bank])
        a[:,names.index(upper),:4]=(shell.inv()*upright).as_quat()
        angles(a,lower,'x',np.rad2deg(shin-pitch))
        a[:,names.index(end),:4]=Rotation.from_euler('xz',np.c_[shin,bank]).inv().as_quat()
        mov(a,lower,(extend-1)[:,None]*(B-A))
        mov(a,end,(extend-1)[:,None]*(C-B))
        if travel:
            angles(a,foot,'x',13*np.sin(swing*np.pi*2)*np.sin(swing*np.pi))
            angles(a,toe,'x',-9*np.sin(swing*np.pi)**2)
    q=a[:,:,:4].copy()
    q[1:]*=np.cumprod(np.where((q[1:]*q[:-1]).sum(-1,keepdims=True)<0,-1,1),0)
    assert np.isfinite(a).all()
    np.r_[q.ravel(),a[:,:,4:].ravel()].astype('f').tofile(work/(name+'.track'))
    clips.append(dict(name=name,frames=n,loop=loop))
for key,n in [('idle',151),('walk',60),('run',42),('swim',66),('swim_idle',102),('fall',51),('torpor_idle',120)]:emit(key,n,True)
for key,n in [('jump',26),('attack',59),('turn',48),('idle_look',144),('call',63),('flinch',21),('startled',41),('land',31),('torpor_in',92),('torpor_out',95),('death',103),('beam',71)]:emit(key,n)
meta=dict(names=names,parent=parents,rest=R.flatten().tolist(),clips=clips,sockets=sockets,zones=zones)
(dest/'rig.json').write_text(json.dumps(meta,default=float,indent=2)+'\n')
