"""Cut two tapered, skin-on fillets with the same grain running down the loin."""
import bpy

# Distance, half breadth, thickness and the curve at the belly edge in millimetres.
SECTIONS = [(-175, 53, 43, 0), (-162, 74, 56, -4), (-127, 82, 63, -6), (-76, 80, 65, -3),
            (-25, 74, 59, 0), (28, 65, 53, 3), (73, 54, 44, 7), (126, 39, 32, 12),
            (168, 24, 23, 19), (179, 14, 17, 21)]
PROFILE = [(-.96, .09), (-1, .3), (-.94, .72), (-.69, .93), (-.27, .99), (0, .94),
           (.38, .95), (.82, .68), (1, .24), (.96, .06), (.67, 0), (-.62, 0)]


def fillet(name, scale):
    verts, faces, uvs = [], [], []
    n = len(PROFILE)
    for i, (x, w, h, offset) in enumerate(SECTIONS):
        for j, (side, up) in enumerate(PROFILE):
            verts.append(((x+side*side*7)*scale, (offset+side*w)*scale, up*h*scale))
            if not i:
                continue
            a = n*(i-1)
            b, c = a+j, a+(j+1)%n
            faces.append((b, b+n, c+n, c))
            u, v = (i-1)/(len(SECTIONS)-1), j/n
            uvs.extend([(u, v), (i/(len(SECTIONS)-1), v), (i/(len(SECTIONS)-1), v+1/n), (u, v+1/n)])
    for start, step in [(0, 1), (len(verts)-1, -1)]:
        ids = [start+step*i for i in range(n)]
        faces.append(ids)
        for k in ids:
            side, up = PROFILE[k % n]
            uvs.append((.5+side*.28, .045+up*.56))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    mesh.materials.append(bpy.data.materials.new(name))
    uv = mesh.uv_layers.new(name='Cut')
    for loop, coord in zip(uv.data, uvs):
        loop.uv = coord
    for f in mesh.polygons:
        f.use_smooth = len(f.vertices) == 4


fillet('meat_fish', .001)
fillet('meat_fish_cooked', .0009)
