"""Relax short triangle altitudes while moving the two sides of a fin together."""

import numpy as np


def split(p, faces):
    q = faces[faces[:,3] >= 0]
    def cost(tri):
        v = p[tri]
        sides = v-np.roll(v,1,axis=1)
        area = np.linalg.norm(np.cross(sides[:,0],sides[:,1]),axis=1)
        return np.sum(sides**2,axis=-1).max(axis=-1)/np.maximum(area,1e-16)
    a,b = q[:,[0,1,2]],q[:,[0,2,3]]
    c,d = q[:,[0,1,3]],q[:,[1,2,3]]
    flip = np.maximum(cost(c),cost(d)) < np.maximum(cost(a),cost(b))
    a[flip],b[flip] = c[flip],d[flip]
    return np.concatenate((faces[faces[:,3]<0,:3],a,b))


def relax(p,faces,pairs,charts):
    # The altitude projection follows the pit bull's quality pass on a fixed diagonal.
    shared = np.arange(len(p))
    for a,b in pairs:
        shared[b] = a
    protected = []
    signs = []
    for chart in set(charts):
        if not chart.endswith('_front'):
            continue
        f = faces[np.array(charts)==chart]
        q = f[f[:,3]>=0]
        tris = np.concatenate((f[:,:3],q[:,[0,2,3]],q[:,[1,2,3]],q[:,[1,3,0]]))
        tris = tris[np.all(shared[tris]!=np.roll(shared[tris],1,axis=1),axis=1)]
        yz = p[tris,1:3]
        a,b = yz[:,1]-yz[:,0],yz[:,2]-yz[:,0]
        sign = np.sign(np.median(a[:,0]*b[:,1]-a[:,1]*b[:,0]))
        protected.extend(tris)
        signs.extend(np.full(len(tris),sign))
    protected, signs = np.array(protected), np.array(signs)
    for iteration in range(400):
        if iteration%8 == 0:
            tri = split(p,faces)
        xyz = p[tri]
        span = np.linalg.norm(xyz[:,[1,2,0]]-xyz[:,[2,0,1]],axis=2)
        long = span.max(1)
        area = np.linalg.norm(np.cross(xyz[:,1]-xyz[:,0],xyz[:,2]-xyz[:,0]),axis=1)
        bad = long**2 > 7.88*area

        j = span[bad].argmax(1)
        f = tri[bad]
        i = np.arange(len(f))
        tip,a,b = (f[i,(j+k)%3] for k in range(3))
        length = long[bad]
        axis = (p[b]-p[a])/length[:,None]
        along = np.sum((p[tip]-p[a])*axis,axis=1)
        altitude = p[tip]-p[a]-axis*along[:,None]
        height = np.linalg.norm(altitude,axis=1)
        direction = altitude/np.maximum(height[:,None],1e-14)
        t = np.clip(along/length,0,1)[:,None]
        gradients = [direction,axis/7.3-(1-t)*direction,-axis/7.3-t*direction]
        strength = np.maximum(0,length/7.3-height)/sum((g*g).sum(1) for g in gradients)
        delta = np.zeros_like(p)
        weight = np.zeros(len(p))
        for vertex,g in zip((tip,a,b),gradients):
            np.add.at(delta,shared[vertex],g*strength[:,None])
            np.add.at(weight,shared[vertex],1)
        # Both sides stay graphs over the same plane as short altitudes relax.
        yz = p[protected,1:3]
        span = np.linalg.norm(yz[:,[1,2,0]]-yz[:,[2,0,1]],axis=2)
        j = span.argmax(1)
        i = np.arange(len(j))
        tip,a,b = (protected[i,(j+k)%3] for k in range(3))
        axis = p[b,1:3]-p[a,1:3]
        length = np.maximum(span.max(1),1.e-16)
        axis /= length[:,None]
        normal = np.column_stack((-axis[:,1],axis[:,0]))*signs[:,None]
        height = np.sum((p[tip,1:3]-p[a,1:3])*normal,axis=1)
        thin = height < length/22
        if not bad.any() and not thin.any():
            return
        t = np.clip(np.sum((p[tip,1:3]-p[a,1:3])*axis,axis=1)/length,0,1)[:,None]
        gradients = [normal,axis/20-(1-t)*normal,-axis/20-t*normal]
        strength = np.maximum(0,length/20-height)/sum((g*g).sum(1) for g in gradients)
        for vertex,g in zip((tip,a,b),gradients):
            np.add.at(delta[:,1:3],shared[vertex[thin]],g[thin]*strength[thin,None]*2)
            np.add.at(weight,shared[vertex[thin]],2)
        p += .88*(delta/np.maximum(1,weight[:,None]))[shared]
