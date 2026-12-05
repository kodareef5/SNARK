"""Draw the far shells through the same mechanical pivots as the close assembly."""
import json
from math import cos, pi, sin
from pathlib import Path
import numpy as np
from geometry import Assembly, COPPER, CREST, DARK, ENAMEL, FRAME, IVORY, BELLY, LENS, JOINTS, STEEL, saddle_recess, spindle

# Joint name, fore-aft station, centre height, half breadth and half depth.
SPINE = [
    ('tail_5',-4.72,2.24,.018,.030),('tail_5',-4.25,2.32,.071,.126),('tail_4',-3.79,2.40,.10,.197),
    ('tail_4',-3.32,2.45,.135,.249),('tail_3',-2.94,2.48,.166,.305),('tail_3',-2.50,2.47,.207,.38),
    ('tail_2',-2.12,2.43,.269,.50),('tail_2',-1.78,2.37,.316,.57),('tail_1',-1.52,2.31,.355,.633),
    ('tail_1',-1.27,2.244,.47,.76),('pelvis',-.99,2.20,.58,.84),('pelvis',-.59,2.16,.63,.85),
    ('pelvis',-.18,2.10,.60,.84),('chest',.24,2.00,.56,.86),('chest',.61,1.95,.49,.80),
    ('chest',.92,1.89,.43,.66),('neck_1',1.22,1.88,.31,.45),('neck_1',1.43,1.955,.234,.34),
    ('neck_2',1.64,2.125,.205,.30),('neck_2',1.87,2.35,.188,.285),('skull',2.06,2.68,.19,.26),
    ('skull',2.32,2.85,.228,.252),('skull',2.55,2.80,.152,.185),('skull',2.75,2.71,.116,.104),
    ('skull',2.92,2.662,.142,.073),('skull',3.068,2.607,.087,.030)]


def head(a,level):
    crest=[(2.47,3.008,.102,.104),(2.27,3.134,.126,.117),(2.01,3.26,.120,.103),
           (1.76,3.286,.105,.08),(1.46,3.29,.079,.066),(1.22,3.249,.059,.051),(.997,3.152,.044,.032)]
    select=[[0,1,2,3,4,5,6],[0,2,4,6],[0,3,6]][level]
    spine=[crest[i] for i in select]
    bones=['crest_root' if i<=2 else 'crest_tip' for i in select]
    n=[6,4,3][level]
    spindle(a,bones,spine,CREST,n,trim=lambda j,i: LENS if ((i==1 or i==n-2) and j%2==0) else CREST,smooth=False)
    if level==0:
        spindle(a,['crest_root','crest_root','crest_tip','crest_tip'],
                [(2.32,3.036,.09,.051),(1.97,3.109,.087,.044),(1.48,3.150,.064,.033),(1.018,3.146,.041,.025)],DARK,4)
    jaw=[(2.10,2.58,.09,.082),(2.32,2.526,.153,.066),(2.72,2.51,.105,.05),(2.996,2.55,.095,.028)]
    use=[[0,1,2,3],[0,1,3],[0,3]][level]
    spindle(a,'jaw',[jaw[i] for i in use],BELLY,[6,4,3][level],
            trim=lambda j,i: FRAME if i<=1 else BELLY)
    if level<2:
        for s in (-1,1):
            poly=[(2.23,2.89),(2.32,2.953),(2.473,2.925),(2.405,2.87)]
            rings=[[(s*x,y,z) for z,y in poly] for x in [.201,.234]]
            a.loft(rings,'skull',LENS)


def limb(a,side,hind,level):
    s=1 if side=='l' else -1
    if hind:
        rings=[('thigh',2.19,-.59,.235,.263),('thigh',1.90,-.58,.210,.264),('thigh',1.45,-.48,.150,.22),
               ('shank',1.25,-.51,.13,.150),('shank',.99,-.67,.119,.153),('hock',.59,-.87,.099,.115),
               ('hock',.39,-.82,.084,.095),('toes',.105,-.686,.184,.08),('toes',.074,-.60,.19,.061),
               ('toes',.052,-.343,.070,.038)]
        select=[[0,1,3,4,5,6,7,8,9],[0,2,3,5,7,8,9],[0,3,5,7,9]][level]
    else:
        rings=[('upper_arm',1.84,.95,.181,.208),('upper_arm',1.60,.89,.167,.183),
               ('upper_arm',1.05,.77,.096,.117),('forearm',.86,.76,.098,.114),('forearm',.56,.83,.092,.105),
               ('manus',.196,.941,.087,.079),('manus',.090,1.02,.101,.070),('manus',.049,1.17,.062,.034)]
        select=[[0,1,3,4,5,6,7],[0,2,3,5,6,7],[0,3,5,7]][level]
    selected=[rings[i] for i in select]
    n=[6,4,3][level]
    centers=[]
    for name,y,z,w,h in selected:
        x=abs(JOINTS[name+'_'+side][0][0])
        if 'thigh' in name and y>1.95: x+=.045
        if hind and name=='toes' and z<-.4: x+=.102
        centers.append(np.array([s*x,y,z]))
    loops=[]
    for j,(name,y,z,w,h) in enumerate(selected):
        axis=centers[min(j+1,len(centers)-1)]-centers[max(0,j-1)]
        axis/=np.linalg.norm(axis)
        side_axis=np.array([1.,0.,0.])-axis*axis[0]
        side_axis/=np.linalg.norm(side_axis)
        up=np.cross(axis,side_axis)
        loops.append([centers[j]+side_axis*w*cos(t*2*pi/n)+up*h*sin(t*2*pi/n) for t in range(n)])
    def skin(j,k):
        if j==len(loops)-2: return STEEL if k<n/2 else BELLY
        return FRAME if k in (2,3) or (j>0 and j%3==0 and level==0) else IVORY
    a.loft(loops,[name+'_'+side for name,*_ in selected],IVORY,trim=skin)


def make(level):
    a=Assembly()
    use=[[i for i in range(len(SPINE)) if i!=1],[0,2,4,6,8,10,11,12,13,15,16,17,19,20,21,23,25],
         [0,2,4,6,8,10,11,12,13,15,17,19,21,25]][level]
    rows=[SPINE[i] for i in use]
    n=[7,5,4][level]
    def tile(j,i):
        z=rows[j][1]
        if z>2.65: return DARK if i in [0,n-1] else STEEL
        if z>2.05 and i in (1,n-2) and level==2: return LENS
        if z < -1.5 and i in (1,n-2): return IVORY if j%3==0 else STEEL
        if 1.0 < z < 2.05 and i in (1,n-2): return STEEL
        if -.85 < z < -.18 and i in (1,n-2): return FRAME
        if i in (0,n-1): return ENAMEL
        if n*.3 < i < n*.65: return BELLY if z>-.8 else FRAME
        return IVORY
    spindle(a,[r[0] for r in rows],[r[1:] for r in rows],IVORY,n,trim=tile,smooth=False)
    saddle_recess(a)
    head(a,level)
    for side in ['l','r']:
        for hind in [True,False]: limb(a,side,hind,level)
    return a


def save():
    result=[]
    for level in [0,1,2]:
        body=make(level)
        vertices=[[*(round(n,5) for n in v),b] for v,b in zip(body.xyz,body.bones)]
        faces=[[face[0],face[i],face[i+1],ink] for face,ink in zip(body.faces,body.tiles) for i in range(1,len(face)-1)]
        result.append({'vertices':vertices,'faces':faces})
        print('Flat level',level+4, len(vertices),'vertices,',len(faces),'triangles')
    Path(__file__).with_name('distance.json').write_text(json.dumps(result,separators=(',',':'))+'\n')


if __name__=='__main__':
    save()
