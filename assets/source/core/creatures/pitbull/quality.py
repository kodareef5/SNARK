"""Close residual ear pinholes and relax only triangles with a short altitude."""

import bmesh
import numpy as np


def tune(body):
    mesh = body.data
    bm = bmesh.new()
    bm.from_mesh(mesh)
    # A collapsed ear fold can leave a valence-two spur on an otherwise closed quad.
    spurs = [v for v in bm.verts if len(v.link_faces)==1 and len(v.link_faces[0].verts)==4]
    for v in spurs:
        adj = [e.other_vert(v) for e in v.link_edges]
        if len(adj)==2 and bm.edges.get(adj) is not None:
            bmesh.ops.dissolve_verts(bm,verts=[v])
    boundary = [e for e in bm.edges if e.is_boundary]
    if boundary:
        fills = bmesh.ops.holes_fill(bm, edges=boundary)['faces']
        for f in fills:
            f.smooth = True
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    pos = np.array([v.co[:] for v in mesh.vertices])
    initial = pos.copy()
    # The closed upper and lower lips must keep coincident corners through relaxation.
    unique, inv = np.unique(pos,axis=0,return_inverse=True)
    inv = inv.ravel()
    for block in range(12):
        mesh.calc_loop_triangles()
        tri = np.array([f.vertices[:] for f in mesh.loop_triangles])
        for step in range(80):
            p = pos[tri]
            lengths = np.linalg.norm(p[:,[1,2,0]]-p[:,[2,0,1]],axis=2)
            long = lengths.argmax(1)
            base = lengths.max(1)
            area = np.linalg.norm(np.cross(p[:,1]-p[:,0],p[:,2]-p[:,0]),axis=1)
            bad = base*base > 7.8*area
            if not np.any(bad):
                break
            face = tri[bad]
            j = long[bad]
            i = np.arange(len(face))
            tip, a, b = (face[i,(j+k)%3] for k in (0,1,2))
            axis = pos[b]-pos[a]
            length = base[bad]
            axis /= np.maximum(length[:,None],1e-12)
            alpha = np.sum((pos[tip]-pos[a])*axis,axis=1)/length
            altitude = pos[tip]-pos[a]-axis*(length*alpha)[:,None]
            height = np.linalg.norm(altitude,axis=1)
            normal = altitude/np.maximum(height[:,None],1e-12)
            alpha = np.clip(alpha,0,1)[:,None]
            grad = [normal, axis/7.45-(1-alpha)*normal, -axis/7.45-alpha*normal]
            violation = np.maximum(0,length/7.45-height) / sum(np.sum(g*g,axis=1) for g in grad)
            delta = np.zeros_like(unique)
            count = np.zeros(len(delta),dtype=int)
            for v,g in zip((tip,a,b),grad):
                np.add.at(delta,inv[v],g*violation[:,None])
                np.add.at(count,inv[v],1)
            pos += .84*(delta/np.maximum(1,count[:,None]))[inv]
        mesh.vertices.foreach_set('co',pos.astype('f4').ravel())
        mesh.update()
        if step == 0 and not bad.any():
            break
    print('Thin triangles after relaxation:',sum(bad),'largest vertex movement:',
          np.linalg.norm(pos-initial,axis=1).max(),flush=True)
