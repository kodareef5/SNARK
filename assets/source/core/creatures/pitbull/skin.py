"""Blend heat weights with joint landmarks and bake the sculpt into a square bind."""
import bpy
import numpy as np
from mathutils import Matrix
from mathutils.bvhtree import BVHTree


def ramp(a,b,x):
    t = np.clip((x-a)/(b-a),0,1)
    return t*t*(3-2*t)


def smooth_weights(obj, field, passes):
    edges = np.array([e.vertices[:] for e in obj.data.edges])
    a,b = np.concatenate((edges,edges[:,::-1])).T
    degree = np.maximum(1,np.bincount(a,minlength=len(field)))[:,None]
    for _ in range(passes):
        acc = np.zeros_like(field)
        np.add.at(acc,a,field[b])
        field = .42*field + .58*acc/degree
    return field


def read_hints(obj):
    count = len(obj.data.vertices)
    hints = {}
    for group in obj.vertex_groups:
        values = np.zeros(count)
        for v in obj.data.vertices:
            for w in v.groups:
                if w.group==group.index:
                    values[v.index] = w.weight
        hints[group.name.lower()] = values
    obj.vertex_groups.clear()
    return hints


def flank_fold(p,points,key):
    hip,knee,_ = points[key]
    depth = np.clip((p[:,2]-knee[2])/(hip[2]-knee[2]),0,1)
    fold = knee[1]+depth*(hip[1]-knee[1])
    caudal = ramp(-.022,.027,p[:,1]-fold)
    below = 1-ramp(knee[2]-.018,knee[2]+.035,p[:,2])
    return (below+(1-below)*caudal)*(1-ramp(hip[2]-.025,hip[2]+.028,p[:,2]))


def tail_surface(obj, p, points):
    # The loose tail and the ham nearly touch below the first tail joint.
    base = points['b_Tail1'][1]
    eligible = (p[:,2]<base[2]) & (p[:,1]>base[1]-.045)
    _, weld = np.unique(p.round(5),axis=0,return_inverse=True)
    adjacent = {}
    for edge in obj.data.edges:
        a,b = edge.vertices
        if eligible[a] and eligible[b]:
            adjacent.setdefault(weld[a],[]).append(weld[b])
            adjacent.setdefault(weld[b],[]).append(weld[a])
    tip = points['b_Tail6'][1]
    start = weld[np.argmin(np.linalg.norm(p-tip,axis=1))]
    tail = {start}
    stack = [start]
    while stack:
        for nxt in adjacent.get(stack.pop(),[]):
            if nxt not in tail:
                stack.append(nxt)
                tail.add(nxt)
    return np.isin(weld,list(tail)),1-ramp(base[2]-.015,base[2]+.002,p[:,2])


def bind(obj,arm,points,puppy):
    hints = read_hints(obj)
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    p = np.array([v.co[:] for v in obj.data.vertices])
    names = [n for n in points if n!='b_Root']
    weights = np.zeros((len(p),len(names)))
    auto = weights.copy()
    for v in obj.data.vertices:
        for w in v.groups:
            n = obj.vertex_groups[w.group].name
            if n in names:
                auto[v.index,names.index(n)] = w.weight
    obj.vertex_groups.clear()
    mids = p-np.array([.109,-.323,0])
    forward = .743*mids[:,0]-.669*mids[:,1]
    side = .669*mids[:,0]+.743*mids[:,1]
    z = p[:,2]
    face = ramp(-.01,.048,forward)*ramp(.395,.455,z)
    for j,key in enumerate(names):
        a,b,_ = points[key]
        vec = np.subtract(b,a)
        along = np.clip(np.sum((p-a)*vec,axis=1)/np.dot(vec,vec),.08,.92)
        dist = np.linalg.norm(p-(a+along[:,None]*vec),axis=1)
        part = key[2:].split('_')[0]
        # The muzzle and cheek move as one skull above the mobile lip.
        if part in ('Jaw','Tongue1','Tongue2','Eye'):
            continue
        width = {'Head':.043,'Pelvis':.047,'Thoracic':.049,'Withers':.048,'Lumbar1':.039,
                 'Lumbar2':.043,'Neck1':.047,'Neck2':.045,'Chest':.047,'Belly':.048,
                 'Scapula':.037,'UpperArm':.034,'Thigh':.044}.get(part,.019)
        gain = np.ones(len(p))
        if part=='Head':
            gain += 8*face
        elif part in ('Lip','Brow'):
            gain = .40*face*np.exp(-(dist/.022)**2)
        elif part in ('Ear','EarFlap'):
            gain = ramp(.559,.584,z)*ramp(.051,.079,abs(side))
        elif part=='Chest':
            gain *= 1.2
        elif part=='Belly':
            gain *= 2*ramp(-.096,-.027,p[:,1])*(1-ramp(.112,.19,p[:,1]))
        elif part.startswith('Tail'):
            gain = ramp(.25,.316,p[:,1])*ramp(.215,.272,z)
        else:
            gain *= 1-face
        if part in ('UpperArm','Forearm','Scapula','Thigh','Shin'):
            lateral = (1 if key.endswith('_l') else -1)*(p[:,0]-(.025 if part in ('Thigh','Shin') else .024))
            gain *= 1-ramp(.213,.305,z)*(1-ramp(.026,.082,lateral))
            if part in ('Forearm','Shin'):
                gain *= 1-ramp(a[2]-.022,a[2]+.037,z)
            if part=='UpperArm':
                gain *= 1-ramp(-.19,-.10,p[:,1])
            if part=='Thigh':
                gain *= ramp(.083,.182,p[:,1])
        weights[:,j] = gain/((dist**2+width**2)**2.8)
    weights /= np.maximum(1.e-12,weights.sum(axis=1,keepdims=True))
    # Heat captures the folds where neighbouring bones share the rib wall.
    auto *= (weights>.018)
    auto /= np.maximum(1.e-12,auto.sum(axis=1,keepdims=True))
    weights += auto*.35
    weights /= weights.sum(axis=1,keepdims=True)
    weights = smooth_weights(obj,weights,5)
    on_tail,cut = tail_surface(obj,p,points)
    tail_cols = np.array([name.startswith('b_Tail') for name in names])
    filtered = weights.copy()
    filtered[:,tail_cols] *= (1-cut*~on_tail)[:,None]
    filtered[:,~tail_cols] *= (1-cut*on_tail)[:,None]
    total = filtered.sum(axis=1,keepdims=True)
    np.divide(filtered,total,out=weights,where=total>1.e-12)
    # Keep the loose flank and abdominal wall on the trunk as the femur folds up.
    y = p[:,1]
    belly = ramp(-.08,.04,y) * (1-ramp(.40,.46,z))
    lumbar = ramp(.04,.14,y)
    for suffix in ('l','r'):
        thigh = 'b_Thigh_'+suffix
        limit = flank_fold(p,points,thigh)
        for segment in ('Thigh','Shin','Hock','HindPaw','HindToes'):
            col = names.index('b_'+segment+'_'+suffix)
            freed = weights[:,col]*(1-limit)
            weights[:,col] -= freed
            weights[:,names.index('b_Belly')] += freed*.60*belly*(1-lumbar)
            weights[:,names.index('b_Lumbar1')] += freed*(1-.60*belly)*(1-lumbar)
            weights[:,names.index('b_Pelvis')] += freed*lumbar

    def assign(fractions,names_and_shares):
        weights[:] *= (1-fractions[:,None])
        for key,share in names_and_shares:
            weights[:,names.index('b_'+key)] += fractions*share
    triangles = np.array([face.vertices[:] for face in obj.data.polygons])
    for hint,bone in [('collar','Neck1'),('pack','Withers')]:
        faces = triangles[np.all(hints[hint][triangles]>.9,axis=1)]
        leather = BVHTree.FromPolygons(p,faces,all_triangles=True)
        gap = np.array([leather.find_nearest(v)[3] for v in p])
        # Keep the whole face underneath a fitting with its rigid attachment.
        inside,edge = (.044,.130) if hint=='collar' else (.029,.055)
        if puppy and hint=='pack':
            # The pup's rounder belly folds forward under the rear edge of the girth.
            under = (1-ramp(.326,.370,z))*ramp(.005,.053,y)
            inside += .035*under
            edge += .050*under
        assign(1-ramp(inside,edge,gap),[(bone,1)])
    # The two sides of the closed lip need the same skull transform in the bind.
    assign(ramp(.040,.087,forward)*ramp(.389,.420,z),[('Head',1)])
    for suffix in ('l','r'):
        corner = points['b_Lip_'+suffix][0]
        gap = np.linalg.norm(p-corner,axis=1)
        assign(.85*(1-ramp(.006,.027,gap)),[('Lip_'+suffix,1)])
        eye = np.asarray(points['b_Eye_'+suffix][0])
        distance = np.linalg.norm(p-eye,axis=1)
        upper_lid = ramp(-.002,.0035,z-eye[2])
        assign(1-ramp(.016,.028,distance),
               [('Head',1-upper_lid),('Brow_'+suffix,upper_lid)])
    for hint,bone in [('eye_l','Eye_l'),('eye_r','Eye_r'),('collar','Neck1'),('pack','Withers')]:
        if hint in hints:
            assign(hints[hint],[(bone,1)])
    for suffix in ('l','r'):
        hint = 'ear_'+suffix
        if hint in hints:
            fold = np.array(points['b_EarFlap_'+suffix][0])
            tip = np.array(points['b_EarFlap_'+suffix][1])
            flap = ramp(.03,.86,np.sum((p-fold)*(tip-fold),axis=1)/np.sum((tip-fold)**2))
            assign(hints[hint],[('Ear_'+suffix,1-flap),('EarFlap_'+suffix,flap)])
    if 'jaw_hint' in hints:
        assign(hints['jaw_hint'],[('Jaw',1)])
    if 'tongue_hint' in hints:
        tip = ramp(.107,.143,forward)
        assign(hints['tongue_hint'],[('Tongue1',1-tip),('Tongue2',tip)])
    groups = [obj.vertex_groups.new(name=n) for n in names]
    best = np.argsort(weights,axis=1)[:,-4:]
    for i,row in enumerate(best):
        total = sum(weights[i,k] for k in row)
        for k in row:
            if weights[i,k]>1.e-9:
                groups[k].add([i],float(weights[i,k]/total),'REPLACE')
    if not obj.modifiers:
        obj.modifiers.new('Sculpt skin','ARMATURE').object = arm


def straighten(obj,sculpt,adult):
    # Each edit bone supplies the matching roll as the square pose uncurls the head.
    for src in sculpt.pose.bones:
        target = adult.data.bones[src.name]
        scale = target.length/src.bone.length
        src.matrix = target.matrix_local @ Matrix.Diagonal((1,scale,1,1))
        bpy.context.view_layer.update()
    bpy.context.view_layer.objects.active = obj
    for mod in list(obj.modifiers):
        if mod.type=='ARMATURE':
            mod.use_deform_preserve_volume = True
            bpy.ops.object.modifier_apply(modifier=mod.name)
    obj.parent = None
    bpy.data.objects.remove(sculpt,do_unlink=True)
