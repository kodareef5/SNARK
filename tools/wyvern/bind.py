"""Fit Blender's one-axis membrane compression to SNARK's four rigid influences."""
from pathlib import Path
import sys, json
import numpy as np
from numba import njit

work=Path(sys.argv[1])
raw=np.load(work/'source.npz')
actions=np.load(work/'motion.npz')
rig=json.loads((work/'rig.json').read_text())
names=rig['names']
parents=np.array(rig['parent'])
bind=raw['bind'].astype(float)
inv=np.linalg.inv(bind)
pos=raw['pos']
web=[i for i,n in enumerate(names) if n.startswith('Web.')]
# A membrane point at x can be expressed as a mix of two parallel rigid
# transforms shifted by (scale - 1) * xmin and (scale - 1) * xmax.
# Use the otherwise unweighted spar and web as these two rails.
mate=np.arange(len(bind))
edge=np.zeros((len(bind),2))
j=raw['joints']
w=raw['weights'].astype(float)
for i in web:
    k=names.index(names[i].replace('Web.','Wing'))
    assert not np.any((j==k)&(w>0))
    mate[i]=k
    parents[k]=parents[i]=names.index('WingPalm.'+names[i][-1])
    x=(pos[np.any((j==i)&(w>0),1)]-bind[i,:3,3])@bind[i,:3,0]
    edge[i]=x.min(),x.max()

def rails(m):
    r=m.astype(float)@inv
    for i in web:
        a=m[:,i,:3,0]
        delta=a-a/np.linalg.norm(a,axis=1)[:,None]
        rot=r[:,i,:3,:3]-delta[:,:,None]*bind[i,:3,0]
        shift=m[:,i,:3,3]-rot@bind[i,:3,3]
        for k,x in zip((i,mate[i]),edge[i]):
            r[:,k,:3,:3]=rot
            r[:,k,:3,3]=shift+delta*x
    return r

@njit(cache=True)
def fit(xyz,indices,weights,point,axis,mate,edge,mats):
    # Remove the least costly influence at each step, redistributing its
    # weight over the remaining rails by constrained least squares.
    js=indices.copy()
    ws=weights.copy()
    for v in range(len(js)):
        ids=np.zeros(8,np.int64)
        beta=np.zeros(8)
        n=0
        for i in range(4):
            k=indices[v,i]
            b=weights[v,i]
            if b<1e-9:continue
            if mate[k]!=k:
                x=np.sum((xyz[v]-point[k])*axis[k])
                t=(x-edge[k,0])/(edge[k,1]-edge[k,0])
                beta[n]=b*t
                ids[n]=mate[k]
                n+=1
                b*=1-t
            ids[n]=k
            beta[n]=b
            n+=1
        if n>4:
            A=np.empty((3*len(mats),n))
            for f in range(len(mats)):
                for a in range(3):
                    for k in range(n):
                        t=mats[f,ids[k],a]
                        A[3*f+a,k]=t[3]+xyz[v,0]*t[0]+xyz[v,1]*t[1]+xyz[v,2]*t[2]
            target=A@beta[:n]
            A-=target.reshape(-1,1)
            G=A.T@A+np.eye(n)*1e-7
            while n>4:
                # Find the unconstrained optimum in each smaller simplex.
                best=1e16
                for drop in range(n):
                    use=np.array([k for k in range(n) if k!=drop])
                    part=G[use,:][:,use]
                    b=np.linalg.solve(part,np.ones(n-1))
                    b=np.maximum(b/b.sum(),0.)
                    b/=b.sum()
                    cost=np.sum((part@b)*b)
                    if cost<best:
                        best=cost
                        sub=part
                        keep=use
                        choice=b
                ids=ids[keep]
                beta=choice
                G=sub
                n-=1
        order=np.argsort(-beta[:n])
        ws[v]=0
        for k in range(n):
            js[v,k]=ids[order[k]]
            ws[v,k]=beta[order[k]]
    return js,ws

def skin(m,js,ws):
    return np.einsum('nk,nkij,nj->ni',ws,m[js,:3],np.c_[pos,np.ones(len(pos))])
def axes(p):return p[..., [0,2,1]]*[1,1,-1]

if __name__=='__main__':
    samples=np.concatenate([actions[name][::step] for name,step in [('Idle.Breathe',60),('Ground.Run',6),('Air.Takeoff.RM',5),('Air.Fly',6),('Air.Dive',7),('Groom.WingScratch.L',20),('Idle.Threat',20)]])
    joints,weights=fit(pos.astype(float),j,w,bind[:,:3,3],bind[:,:3,0],mate,edge,rails(samples))
    print('Mean, p99 and worst vertex error in millimetres')
    for name,f in [('Ground.Walk',20),('Idle.Breathe',0),('Air.Fly',11),('Air.Takeoff.RM',22),('Air.Dive',21)]:
        m=actions[name][f:f+1]
        err=np.linalg.norm(skin(rails(m)[0],joints,weights)-skin(m[0]@inv,j,w),axis=1)*1000
        print(name,err.mean(),np.percentile(err,99),err.max())
    np.savez(work/'skin.npz',joints=joints,weights=weights)
