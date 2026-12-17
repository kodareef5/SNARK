"""Build ring and fan topology in the generator frame, then place it in metres."""

from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter1d

from frame import FLOOR, JAW, MID_X, TAIL, place
from surface import Sculpt

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[4]
TAU = 2*np.pi


class Mesh:
    def __init__(self):
        self.xyz = []
        self.faces = []
        self.uv = []
        self.parts = []
        self.charts = []
        self.jaw = []
        self.pairs = []
        self.transforms = []

    def points(self, p, jaw=0):
        first = len(self.xyz)
        p = np.asarray(p)
        self.xyz.extend(p)
        self.jaw.extend(np.broadcast_to(jaw, (len(p),)))
        return np.arange(first, first+len(p))

    def face(self, ids, uv, part, chart):
        self.faces.append(list(ids))
        self.uv.append(list(uv))
        self.parts.append(part)
        self.charts.append(chart)

    def bridge(self, low, high, v0, v1, part, chart):
        n, m = len(low), len(high)
        if n == 2*m and m>1:
            start = len(self.faces)
            self.bridge(high,low,v1,v0,part,chart)
            for i in range(start,len(self.faces)):
                self.faces[i].reverse()
                self.uv[i].reverse()
            return
        if m == 1:
            for j in range(n):
                self.face([low[j], low[(j+1)%n], high[0]],
                          [(j/n,v0), ((j+1)/n,v0), ((int(j*2/n)+.5)/2,v1)], part, chart)
            return
        if n == 1:
            for j in range(m):
                self.face([low[0], high[(j+1)%m], high[j]],
                          [((int(j*2/m)+.5)/2,v0), ((j+1)/m,v1), (j/m,v1)], part, chart)
            return
        for j in range(n):
            k = j*m//n
            mid = m == 2*n
            ids = [low[j], low[(j+1)%n], high[(k+1+mid)%m], high[(k+mid)%m]]
            tex = [(j/n,v0), ((j+1)/n,v0), ((j+1)/n,v1), ((k+mid)/m,v1)]
            self.face(ids, tex, part, chart)
            if mid:
                self.face([low[j], high[k+1], high[k]], [tex[0],tex[3],(j/n,v1)], part, chart)

    def disc(self, ring, center, part, chart, reverse=False, jaw=0):
        at = self.points([center],jaw)[0]
        a = np.arange(len(ring))*TAU/len(ring)
        uv = np.column_stack((np.sin(a),np.cos(a)))*.5+.5
        for i in range(len(ring)):
            j = (i+1)%len(ring)
            ids = [ring[i],ring[j],at]
            tex = [uv[i],uv[j],[.5,.5]]
            self.face(ids[::-1] if reverse else ids, tex[::-1] if reverse else tex, part, chart)


def jaw_weight(p):
    below = np.clip((.207-p[:,1])/.031, 0, 1)
    ahead = np.clip((p[:,2]-.075)/.101, 0, 1)
    return below*below*(3-2*below)*ahead*ahead*(3-2*ahead)


def torso(mesh, sculpt):
    stations = np.r_[[-.519,-.498,-.481], np.linspace(-.464,-.246,8), np.linspace(-.223,.07,11)]
    rings = []
    for i,z in enumerate(stations):
        n = 10 if i < 2 else 20 if i < 11 else 40
        a = np.arange(n)*TAU/n
        p = sculpt.ring(z, a)
        if z < -.464:
            q = np.clip((z+.521)/.057,0,1)
            p[:,0] = (.002+.015*q)*np.sin(a)
            p[:,1] = .238-(.006+.022*q)*np.cos(a)
        y = (p[:,1]+p[(-np.arange(n))%n,1])*.5
        x = (p[:,0]-p[(-np.arange(n))%n,0])*.5
        p[:,0] = x
        p[:,1] = y
        ring = mesh.points(p,jaw_weight(p))
        if i:
            mesh.bridge(rings[-1],ring,(stations[i-1]-stations[0])/.534,(z-stations[0])/.534,'body','trunk')
        else:
            mid = p.mean(0)
            mid[2] -= .012
            mesh.disc(ring,mid,'body','tail_plug',reverse=True)
        rings.append(ring)

    a = np.arange(40)*TAU/40
    steps = np.linspace(0,1,16)
    sections = np.stack([sculpt.cheek(min(th,TAU-th),steps) for th in a])
    sections = gaussian_filter1d(sections,.54,axis=0,mode='wrap')
    for i,t in enumerate(steps[1:],1):
        radius,z = sections[:,i].T
        p = np.column_stack((radius*np.sin(a), .19-radius*np.cos(a), z))
        # Sink the skin under the amber globe inside the exposed socket.
        eye_center = np.array([.0447,.3055,.2301])
        delta = p-eye_center
        delta[:,0] = abs(p[:,0])-eye_center[0]
        eye_axis = np.array([.78,-.13,.61])
        depth = delta @ eye_axis
        local = np.linalg.norm(delta-depth[:,None]*eye_axis,axis=1)
        hollow = .009*np.clip(1-(local/.029)**2,0,1)*np.clip((depth-.01)/.018,0,1)
        p[:,0] -= np.sign(p[:,0])*hollow*eye_axis[0]
        p[:,1:] -= hollow[:,None]*eye_axis[1:]
        ring = mesh.points(p,jaw_weight(p))
        mesh.bridge(rings[-1],ring,steps[i-1],t,'head','face')
        rings.append(ring)

    rim = p.copy()
    center = np.array([0,.19,.126])
    last = 0
    for scale,count in [(.89,40),(.75,40),(.57,20),(.40,20),(.25,20),(.12,10)]:
        u = 1-scale
        sub = np.arange(count)*40//count
        p = center+(rim[sub]-center)*scale
        oval = np.column_stack((.089*np.sin(a[sub]),-.079*np.cos(a[sub])))
        p[:,:2] = center[:2] + scale*((rim[sub,:2]-center[:2])*scale+oval*u)
        p[:,2] = center[2]+(rim[sub,2]-center[2])*scale**2.2
        ring = mesh.points(p,jaw_weight(p))
        mesh.bridge(rings[-1],ring,last,u,'mouth','mouth_bag')
        rings.append(ring)
        last = u
    mesh.bridge(ring,mesh.points([center],jaw_weight(center[None])),last,1,'mouth','mouth_bag')


def revolved(mesh, center, radii, basis, n, part, chart, jaw=0):
    a = np.arange(n)*TAU/n
    rings = []
    for i,(p,r,axes) in enumerate(zip(center,radii,basis)):
        if max(r) == 0:
            points = [p]
        else:
            points = p+np.sin(a)[:,None]*axes[0]*r[0]+np.cos(a)[:,None]*axes[1]*r[1]
        rings.append(mesh.points(points,jaw))
        if i:
            mesh.bridge(rings[-2],rings[-1],(i-1)/(len(center)-1),i/(len(center)-1),part,chart)
    return rings


def sphere(mesh, center, radius, axis, n, bands, part):
    cz = np.array(axis)/np.linalg.norm(axis)
    cx = np.cross(cz,[0,1.,0])
    cx /= np.linalg.norm(cx)
    cy = np.cross(cx,cz)
    angles = np.linspace(-np.pi/2,np.pi/2,bands+1)
    centers = center + np.sin(angles)[:,None]*radius[2]*cz
    rr = np.cos(angles)[:,None]*np.array(radius[:2])
    rr[[0,-1]]=0
    revolved(mesh,centers,rr,[(cx,cy)]*len(rr),n,part,part)


def teeth(mesh, sculpt):
    from scipy.spatial import cKDTree
    from scipy.sparse.csgraph import connected_components

    tree = cKDTree(sculpt.teeth)
    n, labels = connected_components(tree.sparse_distance_matrix(tree,.004,output_type='coo_matrix'))
    for i in range(n):
        p = sculpt.teeth[labels == i]
        if len(p)<50 or p[:,0].mean() < 0:
            continue
        lower = p[:,1].mean() < .19
        y = p[:,1] if lower else -p[:,1]
        lo,hi = y.min(),y.max()
        if hi-lo < .014:
            continue
        base = p[y < lo+(hi-lo)*.20]
        tip = p[y > hi-(hi-lo)*.12].mean(0)
        mean = base.mean(0)
        mean[1] = (lo-.004)*(1 if lower else -1)
        # The hidden collar seats the fang inside the lip at either gape.
        rim = p[y<lo+(hi-lo)*.28]
        cov = np.cov(rim[:,[0,2]].T)
        val, axes = np.linalg.eigh(cov)
        short,long = np.maximum(.005,np.sqrt(val)*1.86)
        for sign in [-1,1]:
            part = 'fangs_lower' if lower else 'fangs_upper'
            chart = f'{part}_{i}_{sign}'
            centers = []
            for t in [0,.26,.59,.83,1]:
                at = mean*(1-t)+tip*t
                at[2] += .003*np.sin(np.pi*t)
                at[0] *= sign
                centers.append(at)
            u,v = [np.array([sign*axis[0],0,axis[1]]) for axis in axes.T]
            rr = np.array([[short,long]])*np.array([[1],[.92],[.6],[.30],[0]])
            ring = revolved(mesh,np.array(centers),rr,[(u,v)]*5,6,part,chart,lower)[0]
            mesh.disc(ring,centers[0]+np.array([0,-.002 if lower else .002,0]),part,chart+'_root',True,lower)


def lure(mesh):
    from scipy.interpolate import PchipInterpolator
    # Stalk centre and half-width follow the side section from skull to lamp.
    yz = np.array([[.350,.184],[.407,.203],[.443,.224],[.470,.249],[.489,.288],
                   [.495,.332],[.490,.378],[.475,.415],[.449,.445],[.416,.464],[.378,.470]])
    width = np.array([.072,.042,.032,.019,.009,.0058,.0047,.0045,.0048,.0065,.010])
    s = np.r_[0,np.linalg.norm(np.diff(yz,axis=0),axis=1).cumsum()]
    t = np.linspace(0,s[-1],35)
    path = PchipInterpolator(s,yz)(t)
    radius = PchipInterpolator(s,width)(t)
    center = np.column_stack((np.zeros(len(t)),path))
    dy,dz = np.gradient(path,axis=0).T
    length = np.hypot(dy,dz)
    axes = [(np.array([1,0,0]), np.array([0,z,-y])/l) for y,z,l in zip(dy,dz,length)]
    rr = np.column_stack((np.minimum(radius,np.interp(t,[0,.048,.085],[.041,.022,.013])),radius))
    ids = revolved(mesh,center,rr,axes,8,'stalk','stalk')
    mesh.disc(ids[0],center[0]-[0,.005,0],'stalk','stalk_root',True)
    mesh.disc(ids[-1],center[-1]-[0,.005,0],'stalk','stalk_tip')
    # The bulb widens below the neck and flattens across its lower pole.
    yy = [.301,.302,.308,.32,.336,.35,.362,.373,.381,.385]
    rr = [0,.015,.025,.029,.028,.025,.021,.018,.010,0]
    centers = np.array([[0,y,.471] for y in yy])
    revolved(mesh,centers,np.column_stack((rr,rr)),[(np.array([1,0,0]),np.array([0,0,1]))]*len(rr),14,'lure','bulb')


def orient(mesh):
    from collections import defaultdict
    edges = defaultdict(list)
    for i,face in enumerate(mesh.faces):
        for a,b in zip(face,face[1:]+face[:1]):
            edges[min(a,b),max(a,b)].append((i, a<b))
    neighbors = defaultdict(list)
    for edge,sides in edges.items():
        if len(sides)!=2:
            raise ValueError(f'Open or branched edge {edge} has {len(sides)} sides')
        (i,first),(j,second) = sides
        neighbors[i].append((j,first==second))
        neighbors[j].append((i,first==second))
    seen = {}
    xyz = np.array(mesh.xyz)
    for i in range(len(mesh.faces)):
        if i in seen:
            continue
        queue = [i]
        seen[i] = False
        patch = []
        while queue:
            f = queue.pop()
            patch.append(f)
            for g,flip in neighbors[f]:
                if g not in seen:
                    seen[g] = seen[f] ^ flip
                    queue.append(g)
        volume = 0
        for f in patch:
            p = xyz[mesh.faces[f]]
            for k in range(1,len(p)-1):
                volume += np.dot(p[0],np.cross(p[k],p[k+1]))*(-1 if seen[f] else 1)
        for f in patch:
            if seen[f] ^ (volume<0):
                mesh.faces[f][1:] = mesh.faces[f][:0:-1]
                mesh.uv[f][1:] = mesh.uv[f][:0:-1]


def build(output=None):
    from fins import fins
    sculpt = Sculpt(ROOT/'assets/raw/generated/anglerfish.glb')
    mesh = Mesh()
    torso(mesh,sculpt)
    teeth(mesh,sculpt)
    for side,name in [(1,'eye_l'),(-1,'eye_r')]:
        sphere(mesh,np.array([.0447*side,.3055,.2301]),[.039,.038,.0395],[.78*side,-.13,.61],12,7,name)
    lure(mesh)
    fins(mesh,sculpt)
    orient(mesh)
    uv = [u if len(u)==4 else u+[u[-1]] for u in mesh.uv]
    faces = [f if len(f)==4 else f+[-1] for f in mesh.faces]
    p = np.array(mesh.xyz)
    from quality import relax
    relax(p,np.array(faces),mesh.pairs,mesh.charts)
    for start,end,rotation,name in mesh.transforms:
        p[start:end] = p[start:end] @ rotation
        if np.linalg.det(rotation)<0:
            for i in np.flatnonzero(np.array(mesh.parts)==name):
                width = len(mesh.faces[i])
                faces[i][1:width] = faces[i][width-1:0:-1]
                uv[i][1:width] = uv[i][width-1:0:-1]
    head_verts = np.unique(np.asarray(faces)[np.array(mesh.parts)=='head'])
    head_verts = head_verts[head_verts>=0]
    chin = p[head_verts,1].min()
    jaw_tip = p[head_verts,2].max()
    # Fit the chin and leading lip without shifting the sockets or tooth collars.
    below = np.clip((.115-p[:,1])/(.115-chin),0,1)
    p[:,1] -= (chin-FLOOR)*below**2*np.clip((p[:,2]-.13)/.13,0,1)
    ahead = np.clip((p[:,2]-.335)/(jaw_tip-.335),0,1)
    p[:,2] += (JAW-jaw_tip)*ahead**2*np.clip((.19-p[:,1])/.07,0,1)
    tip = p[:,2].min()
    p[:,2] += (TAIL-tip)*np.clip((-.59-p[:,2])/(-.59-tip),0,1)**2
    p[:,0] += MID_X
    out = ROOT/'var/anglerfish'
    out.mkdir(parents=True,exist_ok=True)
    np.savez(output or out/'geometry.npz',positions=place(p),faces=faces,uv=uv,parts=mesh.parts,charts=mesh.charts,
             jaw=mesh.jaw,hinge=place([MID_X,.192,.151]),rest_gape=42.)
    print(len(p),'vertices',sum(len(f)-2 for f in mesh.faces),'triangles')


if __name__ == '__main__':
    build()
