"""A pair of glassy amber eyes sharing one empty circle on the hide atlas."""
from math import cos, sin, tau

import numpy as np

U, V, R = 996, 132, 119


def sculpt(body):
    import bpy
    from mathutils.bvhtree import BVHTree

    hide = BVHTree.FromPolygons([v.co for v in body.data.vertices], [f.vertices[:] for f in body.data.polygons])
    points, uv, faces = [], [], []
    segments = 24
    for sign in [-1, 1]:
        def vertex(r, angle, lift, blend):
            u, v = r*cos(angle), r*sin(angle)
            z = 7.167+.229*u
            y = 7.148+.159*v*(1-.64*u*u)-.043*u-.019*max(v, 0)
            x = (.575 if sign < 0 else .569)-.56*(z-7.167)+.07*(y-7.148)
            if blend:
                p = hide.ray_cast((sign*2, -z, y), (-sign, 0, 0))[0]
                x += blend*(abs(p.x)-x)
            points.append((sign*(x+lift), -z, y))
            uv.append(((U+u*R)/2048, 1-(V-v*R)/2048))
            return len(points)-1

        def face(a, b, c):
            faces.append((a, c, b) if sign > 0 else (a, b, c))

        centre = vertex(0, 0, .089, 0)
        # The cornea sinks behind a raised wet lid before the rim meets the orbital ridge.
        last = None
        for radius, lift, blend in [(.3, .078, 0), (.51, .057, .14), (.66, .036, .41),
                                    (.71, .021, .78), (.76, .044, .89), (.85, .039, 1),
                                    (.96, .002, 1), (1, -.039, 1)]:
            ring = [vertex(radius, tau*j/segments, lift, blend) for j in range(segments)]
            for j, b in enumerate(ring):
                a = ring[j-1]
                if last is None:
                    face(centre, a, b)
                else:
                    face(last[j-1], a, b)
                    face(last[j-1], b, last[j])
            last = ring
        back = vertex(0, 0, -.11, 0)
        for j, b in enumerate(last):
            face(back, b, last[j-1])

    mesh = bpy.data.meshes.new('eyes')
    mesh.from_pydata(points, [], faces)
    mesh.materials.append(body.data.materials[0])
    layer = mesh.uv_layers.new(name=body.data.uv_layers.active.name)
    for loop in mesh.loops:
        layer.data[loop.index].uv = uv[loop.vertex_index]
    for polygon in mesh.polygons:
        polygon.use_smooth = True
    eyes = bpy.data.objects.new('eyes', mesh)
    bpy.context.collection.objects.link(eyes)
    eyes.vertex_groups.new(name='head').add(list(range(len(points))), 1, 'REPLACE')
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = body
    body.select_set(True)
    eyes.select_set(True)
    bpy.ops.object.join()


def orbit(arr, folder, painter):
    from frame import ramp

    # Darken the original painted glare under the lid where the new cornea casts a shadow.
    source = painter.Source(folder/'body.glb')
    prim = source.doc['meshes'][0]['primitives'][0]
    points = source.accessor(prim['attributes']['POSITION'])
    uv = source.accessor(prim['attributes']['TEXCOORD_0'])
    tri = source.accessor(prim['indices']).reshape(-1, 3)
    face, bary = painter.raster(uv[tri], len(arr))
    in_use = face[V-132:V+132, U-132:U+132] >= 0
    y, x = np.ogrid[-132:132, -132:132]
    if (in_use & (x*x+y*y < 130**2)).any():
        raise ValueError('An eye overlaps the body UV')
    near = np.linalg.norm(abs(points)-[.57, 7.15, 7.17], axis=1) < .5
    at = np.nonzero((face >= 0) & near[tri].any(axis=1)[face])
    weights = np.column_stack([1-bary[at].sum(1), bary[at]])
    _, y, z = painter.interp(points, tri[face[at]], weights).T
    r = np.hypot((y-7.148+.17*(z-7.167))/.17, (z-7.167)/.234)
    a = ramp(1.4, .92, r)
    shade = np.minimum(arr[at], [78, 32, 26])
    arr[at] = arr[at]*(1-a[:, None])+shade*a[:, None]


def paint(folder, painter):
    from PIL import Image
    from frame import ramp

    v, u = np.mgrid[-132:132, -132:132]
    u, v = (u+.5)/R, -(v+.5)/R
    r = np.hypot(u, v)
    x, y = 1.966*(u-.13), 1.224*v-.32*u
    rho, a = np.hypot(x, y), np.arctan2(y, x)

    def mix(rgb, tone, amount):
        return rgb+(tone-rgb)*np.asarray(amount)[..., None]

    def bell(d, width):
        return np.exp(-np.square(d/width))

    def spot(x0, y0, w, h):
        return np.hypot((x-x0)/w, (y-y0)/h)

    # Irregular radial fibres meet two scalloped rings around the pupil.
    rng = np.random.default_rng(62)
    rays = a+.024*np.sin(9*a+rho*5)+.04*np.cos(5*a-rho*3)
    fibre = sum(np.sin(rays*i+rng.uniform(-4, 4)) for i in range(11, 153, 4))/13
    grain = rng.normal(0, .037, r.shape)
    edge = rho+.027*np.sin(21*rays)+.034*fibre
    warm = .33+.48*bell(edge-.626, .188)+.22*bell(edge-.51, .038)
    warm += grain+fibre*.57+.12*np.sin(17*a+4*rho)-.23*y
    iris = mix(np.array([85., 25, 7]), [255, 174, 49], np.clip(warm, 0, 1))
    iris = mix(iris, [255, 232, 129], ramp(.93, 1.32, warm))
    iris = mix(iris, [39, 14, 9], ramp(.73, 1.045, edge))
    iris = mix(iris, [14, 7, 8], ramp(.954, 1.04, rho))
    pupil = np.hypot(x*1.31, y*.87)
    iris = mix(iris, [255, 195, 81], .6*bell(pupil-.467-.019*fibre, .025))
    iris = mix(iris, [4, 5, 8], ramp(.47, .421, pupil+.008*fibre))
    iris *= (1-.72*ramp(.38, .695, v))[..., None]

    # Sky, a narrow reflected horizon and a broken catchlight on the convex lens.
    sky = y+.32*x*x+.09*x
    iris = mix(iris, [114, 147, 170], .34*bell(sky-.32, .25)*ramp(.07, .18, sky))
    iris = mix(iris, [165, 196, 211], .28*bell(sky-.174, .032)*bell(x, .63))
    flare = spot(.33, .31, .161, .107)
    iris = mix(iris, [185, 232, 255], .65*bell(flare, 1.57))
    iris = mix(iris, [255, 255, 248], ramp(1.1, .62, flare))
    iris = mix(iris, [233, 251, 255], ramp(1.21, .64, spot(.116, .422, .045, .044)))
    iris = mix(iris, [149, 182, 206], .47*bell(spot(-.49, -.44, .17, .045), 1))

    fold = .31+.53*bell(r-.831, .075)-.28*v+.09*np.cos(27*np.arctan2(v, u))+grain
    lid = mix(np.array([34., 11, 10]), [157, 71, 45], fold)
    lid = mix(lid, [25, 11, 14], .94*bell(r-.727, .036))
    lid = mix(lid, [245, 180, 131], .61*bell(r-.764, .019)*ramp(.54, -.4, v))
    base = mix(iris, lid, ramp(.661, .699, r))
    packed = np.stack((255+0*r, 62+126*ramp(.711, .804, r), r*0), axis=-1)
    for name, rgb in [('base', base), ('packed', packed), ('normal', [128, 128, 255]),
                      ('mask', [0, 0, 0]), ('mask2', [0, 0, 0])]:
        path = painter.OUT/(name+'.png')
        arr = np.array(Image.open(path))
        if name == 'base':
            orbit(arr, folder, painter)
        scale = 2048//len(arr)
        top, left = (V-132)//scale, (U-132)//scale
        j, i = np.nonzero(r[scale//2::scale, scale//2::scale] < 1.068)
        if isinstance(rgb, np.ndarray):
            rgb = np.clip(rgb[j*scale+scale//2, i*scale+scale//2], 0, 255)
        arr[top+j, left+i] = rgb
        Image.fromarray(arr).save(path)
