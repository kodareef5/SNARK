"""Read the supplied Motion Library without executing embedded scripts or saving the scene."""
import sys, bpy, json
import numpy as np
from pathlib import Path

source, dest = map(Path, sys.argv[1:3])
dest.mkdir(exist_ok=True,parents=True)
bpy.ops.wm.open_mainfile(filepath=str(source.resolve()), load_ui=False, use_scripts=False)
s = bpy.context.scene
a = s.objects['WYVERN | Armature']
o = s.objects['Wyvern • Hide']
m = o.data
assert np.allclose(o.matrix_world,np.eye(4)) and np.allclose(a.matrix_world,np.eye(4))
for img in bpy.data.images:
    if img.packed_file:
        (dest/Path(img.name).name).write_bytes(img.packed_file.data)
bones = [b for b in a.data.bones if b.use_deform or b.name in ('Root','Carry.Socket')]
names = [b.name for b in bones]
print('Runtime',len(bones), names[71:])
parents = [names.index(b.parent.name) if b.parent else -1 for b in bones]
assert all(p<i for i,p in enumerate(parents))
(dest/'rig.json').write_text(json.dumps(dict(names=names,parent=parents)))
def array(el,field,d,width):
    values = np.empty(len(el)*width,d)
    el.foreach_get(field, values)
    return values.reshape((-1,width))

mapping = {g.index:names.index(g.name) for g in o.vertex_groups if g.name in names}
w = np.zeros((len(m.vertices),len(names)),'f')
for v in m.vertices:
    for g in v.groups:
        if g.group in mapping:
            w[v.index,mapping[g.group]]=g.weight
idx = np.argsort(-w,axis=1,kind='stable')[:,:4]
top = np.take_along_axis(w,idx,axis=1)
print('Min retained',top.sum(1).min(), 'mean',top.sum(1).mean())
assert top.sum(1).min() > 0
top /= top.sum(1,keepdims=True)
m.calc_loop_triangles()
uv = array(m.uv_layers.active.data,'uv','f',2)
uv[:,1] = 1-uv[:,1]
v = array(m.loops,'vertex_index','i',1)
key, first, inverse = np.unique(np.c_[v,uv],axis=0,return_inverse=True,return_index=True)
v = v[first,0]
faces = inverse.reshape(-1)[array(m.loop_triangles,'loops','i',3)]
np.savez(dest/'source.npz',pos=array(m.vertices,'co','f',3)[v],normal=array(m.vertices,'normal','f',3)[v],
         uv=uv[first],joints=idx[v],weights=top[v],faces=faces,bind=[np.array(b.matrix_local) for b in bones],
         ends=[list(b.tail_local) for b in bones])
print(len(v),len(faces))
o.hide_viewport=True
motion = {}
for act in bpy.data.actions:
    if not act.asset_data or 'Upright' in act.name: continue
    a.animation_data.action = act
    a.animation_data.action_slot=act.slots[0]
    start,end=map(int,act.frame_range)
    poses=[]
    for frame in range(start,end+1):
        s.frame_set(frame)
        poses.append([np.array(a.pose.bones[n].matrix) for n in names])
    motion[act.name]=np.array(poses)
np.savez(dest/'motion.npz',**motion)
