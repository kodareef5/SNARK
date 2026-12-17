"""Replace joint patches with stitched rings sampled on the full sculpt."""

from math import cos, pi, sin
import bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree


def rims(faces):
    border = {edge for face in faces for edge in face.edges
              if sum(f in faces for f in edge.link_faces) == 1}
    loops = []
    while border:
        edge = border.pop()
        loop = list(edge.verts)
        while loop[-1] != loop[0]:
            next_edges = [edge for edge in loop[-1].link_edges if edge in border]
            if len(next_edges) != 1:
                return []
            edge = next_edges[0]
            border.remove(edge)
            loop.append(edge.other_vert(loop[-1]))
        loops.append(loop[:-1])
    return loops


def angles(loop, coords):
    uv = np.array([coords(v.co) for v in loop])
    uv -= (uv.max(0) + uv.min(0)) / 2
    theta = np.unwrap(np.arctan2(uv[:,1], uv[:,0]))
    if theta[-1] < theta[0]:
        loop = loop[::-1]
        theta = theta[::-1]
    start = int(np.argmin(theta % (2*pi)))
    return loop[start:] + loop[:start]


def stitch(bm, a, b):
    # The two rims can carry different numbers of vertices at a field singularity.
    pa = np.array([v.co[:] for v in a])
    pb = np.array([v.co[:] for v in b])
    sample = np.floor(np.arange(len(a))*len(b)/len(a)+.5).astype(int)
    shift = min(range(len(b)), key=lambda k:np.sum((pa-pb[(sample+k)%len(b)])**2))
    b = b[shift:] + b[:shift]
    i = j = 0
    while i < len(a) or j < len(b):
        left = (i+1) * len(b)
        right = (j+1) * len(a)
        move_a = left <= right or j == len(b)
        move_b = right <= left or i == len(a)
        if abs(left-right) <= min(len(a),len(b))*.47 and i < len(a) and j < len(b):
            move_a = move_b = True
        face = [a[i%len(a)]]
        if move_a:
            i += 1
            face.append(a[i%len(a)])
        if move_b:
            face.append(b[(j+1)%len(b)])
        face.append(b[j%len(b)])
        j += move_b
        bm.faces.new(face)


def patch(bm, label, select, height, coords, levels, section, sides=None):
    faces = {f for f in bm.faces if select(f.calc_center_median())}
    loops = rims(faces)
    if len(loops) != 2:
        raise RuntimeError(f'{label} has {len(loops)} rims, expected two')
    low, high = sorted(loops, key=lambda r: np.mean([height(v.co) for v in r]))
    sides = sides or round((len(low)+len(high))/2)
    low, high = angles(low,coords), angles(high,coords)
    rings = []
    for value in levels:
        ring = section(value, np.arange(sides)*2*pi/sides)
        rings.append([bm.verts.new(p) for p in ring])
    bmesh.ops.delete(bm, geom=list(faces), context='FACES')
    for a,b in zip([low]+rings,rings+[high]):
        stitch(bm,a,b)
    print(f'{label}: {len(levels)} rings, {sides} around, rims {len(low)}/{len(high)}', flush=True)


def fit(body, sculpt):
    bm = bmesh.new()
    bm.from_mesh(body.data)
    high = BVHTree.FromPolygons([v.co for v in sculpt.data.vertices],
                                [p.vertices[:] for p in sculpt.data.polygons], all_triangles=True)
    # Each centre follows that limb's own stance as the foot turns out.
    heights = [.028,.055,.08,.13,.165,.20,.23,.255]
    tracks = [
        [[.128,-.232],[.114,-.207],[.108,-.183],[.115,-.192],[.116,-.186],[.116,-.180],[.118,-.178],[.120,-.176]],
        [[-.055,-.275],[-.058,-.252],[-.070,-.239],[-.060,-.249],[-.058,-.252],[-.055,-.252],[-.055,-.256],[-.055,-.254]],
        [[.167,.32],[.157,.333],[.148,.335],[.141,.328],[.138,.317],[.135,.288],[.131,.263],[.13,.245]],
        [[-.074,.219],[-.074,.249],[-.068,.261],[-.062,.260],[-.060,.254],[-.068,.225],[-.068,.210],[-.067,.205]],
    ]
    for i, track in enumerate(np.array(tracks)):
        fore = i<2
        top = .221 if fore else .239
        def select(p):
            return .028 < p.z < top and (p.x>.035) == (i%2==0) and (p.y<0) == fore

        def section(z, theta):
            centre = Vector([np.interp(z, heights, track[:,0]), np.interp(z, heights, track[:,1]), z])
            ring = []
            for a in theta:
                hit = high.ray_cast(centre, Vector([cos(a),sin(a),0]), .12)[0]
                if hit is None:
                    raise ValueError(f'Leg {i}, z={z}: centre outside leg')
                ring.append(hit)
            return ring
        steps = [.043,.052,.061,.070,.080,.095,.114,.134,.152,.167,.179,.190,.201,.210]
        if not fore:
            steps += [.222,.229]
        patch(bm, ('Fore' if fore else 'Hind')+str(i%2), select, lambda p:p.z,
              lambda p:(p.x,p.y), steps, section, sides=14)
    # Broad rib and loin surfaces need fewer columns than the moving limbs.
    def barrel(y, theta):
        origin = Vector([0,float(y),.387])
        result = []
        for a in theta:
            hit = high.ray_cast(origin,Vector([cos(a),0,sin(a)]),.22)[0]
            if hit is None:
                raise ValueError(f'Missing rib section at y={y}')
            result.append(hit)
        return result
    patch(bm,'Rib cage',lambda p:-.087<p.y<.113,lambda p:p.y,
          lambda p:(p.x,p.z),np.linspace(-.074,.100,9),barrel,30)
    # The neck axis crosses the folds between the sternum and the base of the skull.
    for label, start, direction, lower, upper, side_count in [
        ('Neck', (.035,-.19,.418), (.17,-.78,.605), .01, .082, 36),
        ('Tail base', (.041,.316,.455), (.32,.56,-.76), .018, .084, 10),
    ]:
        origin = Vector(start)
        axis = Vector(direction).normalized()
        u = (Vector((1,0,0)) - axis * axis.x).normalized()
        v = axis.cross(u)
        def axial(p):
            return (p-origin).dot(axis)
        def coords(p):
            d = p-origin
            return (d.dot(u),d.dot(v))
        def select(p):
            return lower < axial(p) < upper and (label == 'Neck' or p.y > .32)
        def section(value, theta):
            centre = origin + axis*float(value)
            if label == 'Tail base':
                nearby = [vtx.co.copy() for vtx in bm.verts if vtx.co.y>.321 and abs(axial(vtx.co)-value)<.009]
                avg = sum(nearby,Vector((0,0,0)))/len(nearby)
                centre = avg + axis * (float(value)-axial(avg))
            # Centre the cast between opposite skins before sampling the whole ring.
            for d in (u,v):
                near = high.ray_cast(centre,d,.24)[0]
                far = high.ray_cast(centre,-d,.24)[0]
                if near is None or far is None:
                    raise ValueError(f'{label} axis outside the skin at {value}')
                centre += d * ((near+far)*.5-centre).dot(d)
            points = []
            for a in theta:
                hit = high.ray_cast(centre, cos(a)*u+sin(a)*v, .28)[0]
                if hit is None:
                    raise ValueError(f'Missing {label} at {value}')
                points.append(hit)
            return points
        patch(bm,label,select,axial,coords,np.linspace(lower+.011,upper-.011,6),section,side_count)
    bm.normal_update()
    for name,cy,cz,ry,rz,side in [
        ('Left elbow',-.177,.239,.032,.031,1), ('Right elbow',-.245,.244,.030,.029,-1),
        ('Left shoulder',-.169,.335,.066,.079,1), ('Right shoulder',-.227,.335,.058,.075,-1),
        ('Left stifle',.248,.300,.044,.054,1), ('Right stifle',.203,.299,.039,.048,-1),
    ]:
        def radius(p):
            return np.hypot((p.y-cy)/ry, (p.z-cz)/rz)
        faces = {f for f in bm.faces if radius(f.calc_center_median()) < 1
                 and side*(f.calc_center_median().x-.028) > .024 and ('shoulder' in name or side*f.normal.x > .12)}
        seed = max(faces, key=lambda f:side*f.calc_center_median().x)
        connected, todo = {seed}, [seed]
        while todo:
            for e in todo.pop().edges:
                for f in e.link_faces:
                    if f in faces and f not in connected:
                        connected.add(f)
                        todo.append(f)
        faces = connected
        rim = rims(faces)
        if len(rim) != 1:
            raise ValueError(f'{name} has {len(rim)} rims')
        edge = angles(rim[0],lambda p:(p.y,p.z))
        def point(a,r):
            return high.ray_cast(Vector([side*.45,cy+ry*r*cos(a),cz+rz*r*sin(a)]),
                                 Vector([-side,0,0]),.70)[0]
        bmesh.ops.delete(bm, geom=list(faces), context='FACES')
        centre = bm.verts.new(point(0,0))
        last = []
        for r, n in [(.16,6),(.32,9),(.48,12),(.64,15),(.80,18)]:
            ring = [bm.verts.new(point(a,r)) for a in np.arange(n)*2*pi/n]
            if last:
                stitch(bm,last,ring)
            else:
                for j in range(n):
                    bm.faces.new([centre,ring[j-1],ring[j]])
            last = ring
        stitch(bm,last,edge)
        print(f'{name}: five rings around the joint',flush=True)
    # Tangential relaxation evens the stitched rims while the sculpt holds the silhouette.
    bm.verts.index_update()
    vertices = list(bm.verts)
    xyz = np.array([v.co[:] for v in vertices])
    adjust = ((xyz[:,2] > .032) & (xyz[:,1] > -.32) &
              ~((xyz[:,1]>.295) & (xyz[:,2]>.252)) &
              (.17*xyz[:,0] - .78*xyz[:,1] + .605*xyz[:,2] < .509))
    a, b = np.array([[e.verts[0].index,e.verts[1].index] for e in bm.edges]).T
    source, target = np.r_[a,b], np.r_[b,a]
    degree = np.bincount(target)
    for _ in range(28):
        mean = np.zeros_like(xyz)
        np.add.at(mean,target,xyz[source])
        mean /= degree[:,None]
        for i in np.flatnonzero(adjust):
            q = xyz[i] + .53*(mean[i]-xyz[i])
            nearest = high.find_nearest(Vector(q))[0]
            xyz[i] = nearest
    for v,co in zip(vertices,xyz):
        v.co = co
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(body.data)
    bm.free()
    body.data.update()
