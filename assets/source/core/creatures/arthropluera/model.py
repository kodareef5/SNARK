"""Lay out the overlapping tergites and fit a matched claw to every segment."""
from math import cos, sin, tau
from pathlib import Path

import bpy
from mathutils import Vector
import numpy as np

from frame import ramp
from rig import AT, B, PLATES, SIDES, build, center


def patterns():
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(Path(__file__).with_name('body.glb')), merge_vertices=False)
    loaded = set(bpy.data.objects)-before
    obj, = [o for o in loaded if o.type == 'MESH']
    mesh = obj.data
    mesh.transform(obj.matrix_world)
    pos, names = np.unique([v.co[:] for v in mesh.vertices], axis=0, return_inverse=True)
    tri = names.ravel()[np.array([f.vertices[:] for f in mesh.polygons])]
    uv = np.array([l.uv[:] for l in mesh.uv_layers.active.data]).reshape(-1,3,2)
    links = {i:set() for i in range(len(pos))}
    for face in tri:
        for i in face:
            links[i].update(face)
    parts = {}
    while links:
        todo = {next(iter(links))}
        seen = set()
        while todo:
            i = todo.pop()
            seen.add(i)
            todo.update(links.pop(i)-seen)
        chosen = np.isin(tri[:,0], list(seen))
        ids, local = np.unique(tri[chosen], return_inverse=True)
        points = pos[ids][:,(0,2,1)]*[1,1,-1]
        x, y, z = points.mean(0)
        if z>2.75:
            name = 'antenna_l' if x>0 else 'antenna_r'
        elif z>2:
            name = 'head'
        elif z< -2:
            name = 'tail'
        elif x>.32:
            name = 'foot'
        else:
            name = 'fore' if z>.7 else 'mid' if z>0 else 'rear'
        parts[name] = (points, local.reshape(-1,3), uv[chosen])
    for obj in loaded:
        bpy.data.objects.remove(obj, do_unlink=True)
    return parts


def make():
    src = patterns()
    arm = build()
    points, faces, coords, weights = [], [], [], []

    def copy(name, flip=False):
        xyz, tri, uv = src[name]
        for t, tex in zip(tri, uv):
            faces.append((t[::-1] if flip else t)+len(points))
            # Keep the needle tips drawable after the pack rounds their atlas coordinates.
            a, b = tex[1:] - tex[0]
            area = abs(a[0]*b[1]-b[0]*a[1])
            if area < .000001:
                tex = tex.mean(0) + (tex-tex.mean(0))*(.000001/area)**.5
            coords.extend(tex[::-1] if flip else tex)
        return xyz.copy()

    def vertex(p, joint, alt=None, blend=0):
        points.append(B(p))
        group = {joint:1-blend}
        if alt:
            group[alt] = blend
        weights.append(group)

    for side, sign in SIDES:
        name = 'antenna_'+side
        chain = [name, 'pedicel_'+side, 'flagellum_'+side, 'tip_'+side]
        axis = (AT[chain[-1]] - AT[name]).normalized()
        hinges = [axis.dot(AT[bone]) for bone in chain[1:]]
        for point in copy(name):
            distance = axis.dot(B(point))
            j = min(range(len(hinges)), key=lambda i: abs(distance-hinges[i]))
            blend = ramp(hinges[j]-.102, hinges[j]+.102, distance)
            vertex(point, chain[j], chain[j+1], blend)
    for x,y,z in copy('head'):
        hinge = ramp(.25,.133,y)*ramp(2.535,2.642,z)
        vertex((x,y,z), 'head', 'jaw_l' if x>0 else 'jaw_r', hinge)
    for p in copy('tail'):
        vertex(p, 'tail')

    pattern = ['fore', 'mid', 'rear', 'fore', 'rear', 'mid', 'fore', 'mid',
               'rear', 'mid', 'fore', 'rear', 'fore', 'mid', 'rear']
    for i, name in enumerate(PLATES):
        if 0<i<16:
            xyz = copy(pattern[i-1])
            z = xyz[:,2]
            z[:] = center(i) + .315*((z-z.min())/np.ptp(z)-.5)
            xyz[:,0] *= 1-.11*ramp(12,16,i)-.035*ramp(3,1,i)
            for p in xyz:
                vertex(p, name)
        for side, sign in SIDES:
            xyz = copy('foot', sign<0)
            xyz[:,2] += center(i)-.248
            xyz[:,1] -= xyz[:,1].min()*ramp(.18,.08,xyz[:,1])
            for x,y,z in xyz:
                strength = max(ramp(.284,.456,x), ramp(.18,.048,y))
                vertex((sign*x,y,z), name, f'foot_{i}_{side}', strength)

    def loft(rows, sides, eye=False):
        # The low edge of the atlas holds the eyes and the dark membrane.
        rings = []
        for pos, joint, u, v, radius in rows:
            ring = []
            for i in range(sides):
                theta = i*tau/sides
                x,y = cos(theta),sin(theta)
                px = 978+radius*x if eye else 939+3*x
                py = 46+radius*y if eye else 8+3*y
                ring.append((len(points),(px/1024,py/1024)))
                vertex(pos+x*u+y*v,joint)
            rings.append(ring)

        def tri(row):
            faces.append([v[0] for v in row])
            coords.extend(v[1] for v in row)

        for start,end in zip(rings,rings[1:]):
            for i in range(sides):
                j = (i+1)%sides
                a, b, c, e = start[i],start[j],end[j],end[i]
                if not eye:
                    a,b,c,e = [(q[0],((939+x)/1024,(9+y)/1024)) for q,(x,y) in
                               zip((a,b,c,e),[(0,0),(5,0),(5,4),(0,4)])]
                tri([a,b,c])
                tri([a,c,e])
        for cap in [rings[0][::-1],rings[-1]]:
            for i in range(2,sides):
                tri([cap[0],cap[i-1],cap[i]])

    loft([(Vector((0,.35,center(i))),PLATES[i],Vector((.211,0,0)),Vector((0,.182,0)),0)
          for i in range(16,-1,-1)], 8)
    for _,sign in SIDES:
        axis = Vector((sign*.844,.13,.55)).normalized()
        u = axis.cross(Vector((0,1,0))).normalized()
        v = axis.cross(u)
        origin = Vector((sign*.147,.309,2.603))
        loft([(origin+axis*z,'head',u*.038*r,v*.026*r,34*r)
              for z,r in [(-.015,1),(.006,.97),(.012,.82),(.016,.55),(.018,.24)]], 10, True)

    mesh = bpy.data.meshes.new('arthropluera_body')
    mesh.from_pydata(points, [], faces)
    mesh.update()
    mesh.materials.append(bpy.data.materials.get('arthropluera') or bpy.data.materials.new('arthropluera'))
    uv = mesh.uv_layers.new(name='UVMap')
    uv.data.foreach_set('uv', np.asarray(coords, 'f4').ravel())
    for f in mesh.polygons:
        f.use_smooth = True
    body = bpy.data.objects.new(mesh.name, mesh)
    bpy.context.collection.objects.link(body)
    groups = {name:body.vertex_groups.new(name=name) for name in AT}
    for i, row in enumerate(weights):
        for key, share in row.items():
            if share>0:
                groups[key].add([i], float(share), 'REPLACE')
    body.parent = arm
    body.modifiers.new('skin','ARMATURE').object = arm


if __name__ == '__main__':
    make()
