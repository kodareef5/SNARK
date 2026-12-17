"""Roll the web over a four-millimetre rim, with one seam around its back."""

import numpy as np
from scipy.spatial import Delaunay

from frame import SCALE


def finish(mesh, name, mid, normal, thickness, stride):
    rows,cols = thickness.shape
    u,v = np.linspace(0,1,cols),np.linspace(0,1,rows)
    loop = ([(0,i) for i in range(0,cols-1,stride[0])] +
            [(j,cols-1) for j in range(rows-1)] +
            [(rows-1,i) for i in range(cols-1,0,-1)] +
            [(j,0) for j in range(rows-1,0,-1)])
    border = set(loop)
    pairs,uv = {},{}
    inset = .012
    def pair(key, p, n, half, st):
        n = n/np.linalg.norm(n)
        a,b = mesh.points([p+half*n,p-half*n])
        pairs[key] = [a,b]
        mesh.pairs.append((a,b))
        uv[key] = np.asarray(st)

    for j in range(rows):
        for i in range(0,cols,stride[j]):
            half = .002/SCALE if (j,i) in border else thickness[j,i]
            pair((j,i),mid[j,i],normal[j,i],half,[u[i],v[j]])

    edges = {}
    for a,b in zip(loop,loop[1:]+loop[:1]):
        length = np.linalg.norm(mid[a]-mid[b])
        n = max(1,int(np.ceil(length*SCALE/.028)))
        keys = [a]
        for i in range(1,n):
            t = i/n
            key = (a,b,i)
            pair(key,mid[a]*(1-t)+mid[b]*t,normal[a]*(1-t)+normal[b]*t,.002/SCALE,uv[a]*(1-t)+uv[b]*t)
            keys.append(key)
        keys.append(b)
        edges[a,b] = keys
        edges[b,a] = keys[::-1]

    for j in range(rows-1):
        for i in range(0,cols-1,stride[j]):
            k = i+stride[j]
            a,b,c,d = (j,i),(j,k),(j+1,k),(j+1,i)
            faces = [[a,b,c,d]]
            if stride[j] != stride[j+1]:
                m = (j+1,i+stride[j+1])
                faces = [[a,b,c,m],[a,m,d]]
            for corners in faces:
                ids = []
                for a,b in zip(corners,corners[1:]+corners[:1]):
                    ids.extend(edges.get((a,b),[a,b])[:-1])
                if len(ids) > len(corners):
                    tex = np.array([uv[x] for x in ids])
                    tris = []
                    for f in Delaunay(tex).simplices:
                        pt = tex[f]
                        cross = (pt[1,0]-pt[0,0])*(pt[2,1]-pt[0,1])-(pt[1,1]-pt[0,1])*(pt[2,0]-pt[0,0])
                        if abs(cross)>1e-12:
                            tris.append([ids[k] for k in f])
                else:
                    tris = [ids]
                for face in tris:
                    for side,suffix in enumerate(['front','back']):
                        tex = [uv[x]*(1-2*inset)+inset if side==0 else uv[x] for x in face]
                        mesh.face([pairs[x][side] for x in face],tex,name,name+'_'+suffix)

    for a,b in zip(loop,loop[1:]+loop[:1]):
        seg = edges[a,b]
        for c,d in zip(seg,seg[1:]):
            tex = [uv[c]*(1-2*inset)+inset,uv[d]*(1-2*inset)+inset,uv[d],uv[c]]
            mesh.face([pairs[c][0],pairs[d][0],pairs[d][1],pairs[c][1]],tex,name,name+'_front')
