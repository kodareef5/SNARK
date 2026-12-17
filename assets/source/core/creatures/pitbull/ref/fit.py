"""Check the moving tack, tongue and dentition against the painted body."""
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils.bvhtree import BVHTree

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import clips
from load_body import load
from model import make


def face_colors(uv,role):
    path = Path(__file__).resolve().parents[1]/'tex'/('pitbull_'+role+'.png')
    image = bpy.data.images.load(str(path))
    image.colorspace_settings.name = 'Non-Color'
    width,height = image.size
    pixels = np.empty(width*height*4,dtype=np.float32)
    image.pixels.foreach_get(pixels)
    bpy.data.images.remove(image)
    x,y = np.clip((uv*[width,height]).astype(int),0,[width-1,height-1]).T
    return pixels.reshape(height,width,4)[y,x,:3]


def fittings(body):
    raw = load()
    xyz = np.array([v.co[:] for v in raw.data.vertices])
    faces = np.array([p.vertices[:] for p in body.data.polygons])
    groups = {}
    for group in raw.vertex_groups:
        vs = [v.index for v in raw.data.vertices if any(
            g.group==group.index and g.weight>.9 for g in v.groups)]
        groups[group.name] = np.isin(faces,vs).all(axis=1)
    uv = np.array([v.uv[:] for v in raw.data.uv_layers.active.data]).reshape(-1,3,2).mean(axis=1)
    mask = face_colors(uv,'mask')
    color = face_colors(uv,'base')
    centres = xyz[faces].mean(axis=1)
    forward = .743*(centres[:,0]-.109)-.669*(centres[:,1]+.323)
    mouth = (forward>.064)&(centres[:,2]>.385)&(centres[:,2]<.515)
    outer = faces[mouth & (mask.max(axis=1)>.7)]
    teeth = faces[mouth & (mask.max(axis=1)<.05) & (color[:,0]>.8) & (color[:,2]>.64)]
    if not len(outer) or not len(teeth):
        raise ValueError('The atlas has no lip or tooth samples')
    bpy.data.objects.remove(raw,do_unlink=True)
    pack = faces[groups['pack']]
    # Only the girth wraps under the belly.
    _,weld = np.unique(xyz.round(5),axis=0,return_inverse=True)
    band = xyz[pack,2].min(axis=1)<.32
    while True:
        grown = np.isin(weld[pack],weld[pack[band]]).any(axis=1)
        if np.array_equal(grown,band):
            break
        band = grown
    hide = faces[~(groups['collar']|groups['pack']|groups['eye_l']|
                   groups['eye_r']|groups['tongue_hint'])]
    bag = pack[~band]
    tree = BVHTree.FromPolygons(xyz,hide,all_triangles=True)
    pouch = BVHTree.FromPolygons(xyz,bag,all_triangles=True)
    # The low seam is sewn into the original coat; its other faces are exposed.
    seams = {i for i,_ in pouch.overlap(tree)}
    exterior = [f for i,f in enumerate(bag) if i not in seams]
    return (hide.tolist(),{'collar':faces[groups['collar']].tolist(),
                          'girth':pack[band].tolist(),'pouch':np.asarray(exterior).tolist()},
            outer.tolist(),teeth.tolist(),faces[groups['tongue_hint']].tolist())


def inspect(form):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    arm = make(form)
    body = next(o for o in bpy.context.scene.objects if o.type=='MESH')
    hide,pieces,outer,teeth,tongue = fittings(body)
    clips.make()
    scene = bpy.context.scene
    view = bpy.context.evaluated_depsgraph_get()
    xyz = np.empty((len(body.data.vertices),3),dtype=np.float32)
    hits = {key:[] for key in pieces}
    hits.update(teeth_to_lip=[],tongue_to_lip=[],tongue_to_teeth=[])
    samples = 0
    for action in bpy.data.actions:
        arm.animation_data.action = action
        first,last = map(round,action.frame_range)
        fast = action.name in ('walk_fast','canter','run','jump','land')
        step = .5 if fast or action.name.startswith('trick_') else 1
        for frame in np.arange(first,last+step,step):
            scene.frame_set(int(frame),subframe=float(frame % 1))
            body.evaluated_get(view).data.vertices.foreach_get('co',xyz.ravel())
            points = xyz.tolist()
            skin = BVHTree.FromPolygons(points,hide,all_triangles=True)
            for key,faces in pieces.items():
                tree = BVHTree.FromPolygons(points,faces,all_triangles=True)
                pairs = tree.overlap(skin)
                if pairs:
                    hits[key].append((action.name,frame,len(pairs)))
            lip,ivory,tip = (BVHTree.FromPolygons(points,faces,all_triangles=True)
                             for faces in (outer,teeth,tongue))
            for key,a,b in [('teeth_to_lip',ivory,lip),('tongue_to_lip',tip,lip),
                            ('tongue_to_teeth',tip,ivory)]:
                count = len(a.overlap(b))
                if count:
                    hits[key].append((action.name,frame,count))
            samples += 1
    print(form,samples,'source poses checked',flush=True)
    for key,contacts in hits.items():
        print(key,len(contacts),'poses touch',contacts[:16],flush=True)
    return not any(hits.values())


if __name__=='__main__':
    if not inspect(sys.argv[-1]):
        raise RuntimeError('The mouth or a moving fitting intersects')
