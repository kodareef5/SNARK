"""Joint landmarks in the posed sculpt and square bind, in Blender metres."""
import math


def landmarks(square=False):
    bones = {}

    def chain(parent, names, points):
        for name, head, tip in zip(names, points, points[1:]):
            bones['b_' + name] = (head, tip, 'b_' + parent if parent else None)
            parent = name

    def at(raw, bind):
        return bind if square else raw

    spine = [(0,.205,.427), (0,.137,.438), (0,.066,.427), (0,-.015,.412),
             (0,-.112,.429), (0,-.160,.369)]
    raw = [(x+dx,y,z) for (x,y,z),dx in zip(spine,[.022,.012,.001,-.004,.003,.025])]
    chain(None, ['Root'], [(0,0,0), (0,.028,0)])
    chain('Root', ['Pelvis','Lumbar1','Lumbar2','Thoracic','Withers'], at(raw,spine))
    # Side and forward coordinates are relative to the skull base.
    base = at((.109,-.323,.518), (0,-.335,.518))
    yaw = math.radians(48 if not square else 0)
    def skull(side, forward, z):
        return (base[0]+side*math.cos(yaw)+forward*math.sin(yaw),
                base[1]+side*math.sin(yaw)-forward*math.cos(yaw), z)
    chain('Withers',['Neck1','Neck2','Head'],
          [at(raw[-1],spine[-1]), at((.058,-.255,.404),(0,-.255,.405)), base, skull(0,.16,.511)])
    chain('Head',['Jaw'],[at((.168,-.393,.470),skull(0,.091,.470)), skull(0,.174,.451)])
    chain('Jaw',['Tongue1','Tongue2'],[skull(0,.085,.467),skull(0,.126,.466),skull(0,.159,.462)])
    chain('Withers',['Chest'],[at((.021,-.157,.366),(0,-.157,.366)),at((.023,-.203,.288),(0,-.203,.288))])
    chain('Lumbar2',['Belly'],[(0,.012,.351),(0,-.018,.299)])
    chain('Pelvis',['Tail'+str(i) for i in range(1,7)], at([
        (.022,.273,.468),(.041,.319,.447),(.068,.345,.403),(.090,.351,.347),
        (.116,.359,.290),(.148,.375,.270),(.182,.406,.278)],[
        (0,.269,.467),(0,.309,.430),(0,.333,.377),(0,.346,.318),
        (0,.360,.254),(0,.379,.213),(0,.402,.177)]))
    for side,sign in [('l',1),('r',-1)]:
        def names(words):
            return [word+'_'+side for word in words.split()]
        def pair(left,right,bind):
            return [(sign*x,y,z) for x,y,z in bind] if square else (left if sign==1 else right)
        fore = pair([
            (.079,-.128,.456),(.115,-.244,.359),(.114,-.178,.240),(.111,-.19,.089),
            (.130,-.214,.045),(.147,-.238,.014),(.153,-.259,.011)],[
            (-.049,-.146,.454),(-.056,-.280,.357),(-.051,-.241,.239),(-.065,-.242,.089),
            (-.052,-.274,.045),(-.050,-.298,.014),(-.051,-.318,.011)],[
            (.066,-.136,.457),(.087,-.246,.360),(.089,-.190,.229),(.089,-.220,.088),
            (.090,-.228,.045),(.093,-.254,.014),(.093,-.280,.011)])
        chain('Withers', names('Scapula UpperArm Forearm Wrist ForePaw ForeToes'),fore)
        hind = pair([
            (.087,.254,.430),(.122,.204,.286),(.145,.334,.140),(.150,.332,.061),
            (.180,.307,.014),(.186,.280,.011)],[
            (-.052,.212,.430),(-.067,.162,.286),(-.060,.258,.138),(-.069,.245,.060),
            (-.083,.214,.014),(-.084,.19,.011)],[
            (.073,.220,.430),(.082,.165,.274),(.090,.221,.132),(.089,.216,.057),
            (.091,.193,.014),(.091,.163,.011)])
        chain('Pelvis',names('Thigh Shin Hock HindPaw HindToes'),hind)
        chain('Head',names('Ear EarFlap'),[skull(sign*.063,.015,.594),
              skull(sign*.082,.012,.618),at((.202,-.290,.574) if sign==1 else (.060,-.437,.587),skull(sign*.101,.027,.578))])
        eye = at((.21368,-.37672,.53663) if sign==1 else (.16444,-.43677,.54358),skull(sign*.039,.115,.540))
        chain('Head',names('Brow'),[eye,skull(sign*.054,.121,.558)])
        chain('Head',names('Eye'),[eye,skull(sign*.039,.13,.540)])
        corner = (.20754,-.35760,.46435) if sign==1 else (.14000,-.44174,.47029)
        chain('Head',names('Lip'),[at(corner,skull(sign*.055,.097,.468)),skull(sign*.052,.121,.465)])
    return bones


def square_face(raw, square):
    # The cut lip and the eyeball must share the exact skull transform with their rims.
    origin = raw['b_Head'][0]
    target = square['b_Head'][0]
    angle = math.radians(-48)
    c,s = math.cos(angle),math.sin(angle)

    def place(p):
        x,y = p[0]-origin[0],p[1]-origin[1]
        return target[0]+c*x-s*y,target[1]+s*x+c*y,target[2]+p[2]-origin[2]

    face = {'b_Head'}
    for name,(head,tip,parent) in raw.items():
        if name=='b_Head' or parent in face:
            face.add(name)
            square[name] = place(head),place(tip),parent


def armature(points, name, turned=False):
    import bpy
    data = bpy.data.armatures.new(name)
    arm = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(arm)
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    for key,(a,b,parent) in points.items():
        bone = data.edit_bones.new(key)
        bone.head, bone.tail = a,b
        face = key in ('b_Head','b_Jaw') or key.startswith(('b_Tongue','b_Ear','b_Brow','b_Lip','b_Eye'))
        angle = math.radians(48 if face and turned else 0)
        bone.align_roll((math.cos(angle),math.sin(angle),0))
        if parent:
            bone.parent = data.edit_bones[parent]
        bone.use_deform = key != 'b_Root'
    bpy.ops.object.mode_set(mode='OBJECT')
    return arm
