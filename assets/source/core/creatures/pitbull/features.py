"""Sculpt a folded rose ear and a broad, soft-edged nose on the canine head."""
import math

import bpy
from mathutils import Vector


def shell(name, rings, bone, rig, band):
    n = len(rings[0])
    points = [point for ring in rings for point in ring]
    faces = [tuple(reversed(range(n)))]
    for row in range(len(rings)-1):
        for i in range(n):
            j = (i+1) % n
            faces.append((row*n+i, row*n+j, (row+1)*n+j, (row+1)*n+i))
    end = (len(rings)-1)*n
    faces.append(tuple(range(end,end+n)))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(points, [], faces)
    mesh.update()
    mesh.calc_loop_triangles()
    volume = sum(mesh.vertices[a].co.dot(mesh.vertices[b].co.cross(mesh.vertices[c].co))
                 for tri in mesh.loop_triangles for a,b,c in [tri.vertices])
    if volume < 0:
        mesh.flip_normals()
    uv = mesh.uv_layers.new()
    for poly in mesh.polygons:
        poly.use_smooth = True
        seam = 0 in [i % n for i in poly.vertices] and n-1 in [i % n for i in poly.vertices]
        for loop in poly.loop_indices:
            vertex = mesh.loops[loop].vertex_index
            row, col = divmod(vertex,n)
            # The nose and ears have separate bands on the same little atlas.
            if len(poly.vertices) == n:
                uv.data[loop].uv = (band+.2+.12*math.cos(math.tau*col/n), .5+.2*math.sin(math.tau*col/n))
            else:
                uv.data[loop].uv = (band + .45*row/(len(rings)-1), 1 if seam and col == 0 else col/n)
    obj = bpy.data.objects.new(name,mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = rig
    obj.vertex_groups.new(name=bone).add(list(range(len(points))),1,'REPLACE')
    obj.modifiers.new('Triangles','TRIANGULATE')
    obj.modifiers.new('Skin','ARMATURE').object = rig
    mesh.materials.append(bpy.data.materials.get('canine_leather') or bpy.data.materials.new('canine_leather'))
    return obj


def sculpt(rig, form, shape):
    if form == 'wolf':
        return
    size = 1.15 if form == 'pup' else 1
    for side, sign in [('Left',1),('Right',-1)]:
        base = shape(Vector((sign*.29,-1.27,2.81)), form)
        rings = []
        # Each ring measures the fold from its buried base over the rim to its tip.
        for x,y,z,wide,thick in [
            (-.018,.004,-.024,.019,.010),(.007,.002,.004,.036,.014),
            (.027,.001,.024,.044,.015),(.047,-.002,.012,.040,.011),
            (.062,-.012,-.022,.029,.010),(.066,-.022,-.053,.011,.006),
            (.063,-.024,-.059,.002,.002),
        ]:
            ring = []
            for i in range(12):
                c,s = math.cos(math.tau*i/12),math.sin(math.tau*i/12)
                ring.append(base+Vector((sign*(x+thick*c)*size,(y+wide*s)*size,(z+.55*thick*c)*size)))
            rings.append(ring)
        shell(side+' folded ear', rings, 'b_'+side+'Ear', rig, .02)
    front = shape(Vector((0,-1.90,2.435)), form)
    rings = []
    for height, width, depth in [(-.020,.010,.007),(-.013,.025,.014),(.000,.039,.018),
                                (.013,.040,.019),(.021,.027,.013),(.024,.012,.006)]:
        rings.append([front + Vector((width*math.cos(math.tau*i/18)*size,
                                      depth*math.sin(math.tau*i/18)*size-.012,
                                      height*size)) for i in range(18)])
    shell('Nose leather',rings,'b_Head',rig,.52)
