"""The four tricks share the dog's standing, seated and prone poses."""

from functools import cache
from math import asin, cos, radians, sin

import bpy
import numpy as np
from mathutils import Quaternion, Vector

from gaits import FEET, rotation


def poses(Take):
    paw = Take('trick_paw', 105)
    paw.keys([0, 9, 22, 31, 41, 50, 58, 66, 74, 82, 89, 97, 105],
             sit=[0, .32, 1, 1, 1, 1, 1, 1, 1, 1, 1, .45, 0],
             lean=[0, 0, .006, .021, .031, .032, .032, .031, .031, .026, .01, .003, 0],
             offer=[0, 0, 0, .52, 1, 1, 1, 1, 1, .72, 0, 0, 0],
             bob=[0, 0, 0, 0, 0, -.024, .017, -.025, .015, 0, 0, 0, 0],
             nod=[0, -7, -15, -19, -24, -18, -22, -18, -23, -18, -8, -3, 0],
             look=[0, -2, -5, -9, -12, -10, -8, -11, -8, -6, -3, -1, 0],
             wag=[0, 5, -18, 32, -35, 40, -37, 36, -31, 21, -12, 4, 0],
             jaw=[0, 3, 5, 8, 11, 7, 10, 7, 10, 6, 3, 1, 0],
             ear_r=[0, -3, -12, -17, -13, -8, -14, -9, -11, -7, -3, 0, 0])
    yield paw

    stand = Take('trick_stand', 120)
    stand.keys([0, 8, 16, 23, 35, 47, 60, 72, 84, 95, 105, 112, 120],
               rear=[0, .015, .16, .67, 1, .97, 1, .98, .93, .62, .20, .04, 0],
               squat=[0, .023, .081, .071, .035, .048, .035, .045, .04, .047, .041, .021, 0],
               balance=[0, 0, -1, 1, 3, -4, 5, -3, 2, -1, -.6, 0, 0],
               swivel=[0, 0, 0, 2, 5, 10, 20, 26, 19, 8, 0, 0, 0],
               nod=[0, -7, -16, -13, -5, -4, -6, -4, -8, -13, -8, 1, 0],
               wag=[0, -5, 8, -13, 20, -30, 26, -24, 20, -15, 10, -4, 0],
               jaw=[0, 3, 8, 12, 19, 21, 16, 22, 19, 13, 9, 3, 0],
               tongue=[0, 0, .15, .5, .77, .88, .6, .92, .8, .4, .1, 0, 0],
               ears=[0, -6, -10, 8, 12, 4, 11, 7, 10, 3, -2, -3, 0])
    stand.keys([0, 35, 41, 46, 55, 59, 64, 76, 82, 88, 120],
               step_r=[0, 0, .88, 0, 0, .80, 0, 0, .92, 0, 0],
               place_r=[0, 0, .60, 1, 1, 1, 1, 1, .45, 0, 0])
    stand.keys([0, 48, 52, 56, 64, 70, 76, 88, 95, 103, 120],
               step_l=[0, 0, .35, 0, 0, .83, 0, 0, .71, 0, 0],
               place_l=[0, 0, .22, .50, .50, .78, 1, 1, .45, 0, 0])
    stand.keys([0, 46, 48, 52, 56, 58, 60, 120],
               hop_up=[0, 0, -.017, .043, 0, -.014, 0, 0])
    yield stand

    dead = Take('trick_play_dead', 184)
    dead.keys([0, 5, 11, 17, 24, 31, 39, 48, 136, 145, 151, 157, 163, 171, 184],
              lie=[0, 0, .04, .30, .76, 1, 1, 1, 1, 1, 1, .88, .52, 0, 0],
              wheel=[0, 0, 0, 2, 34, 94, 155, 178, 178, 178, 170, 102, 18, 0, 0],
              tuck=[0, 0, 0, .03, .44, .89, 1, .80, .80, .80, .96, 1, .62, 0, 0],
              stagger=[0, .16, .76, 1, .25, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
              glance=[0, 3, -10, -13, 7, 2, 0, 0, 0, 17, 11, -2, 3, 0, 0],
              nod=[0, -5, 6, -2, -4, -12, -10, -8, -8, -8, -13, -10, -6, 0, 0],
              jaw=[0, 2, 5, 9, 13, 18, 25, 28, 28, 28, 19, 13, 8, 4, 0],
              tongue=[0, 0, .12, .26, .4, .65, .86, .96, .96, .96, .72, .62, .14, 0, 0],
              squint=[0, 0, .18, .30, .62, .88, .96, 1, 1, 1, .85, .46, .12, 0, 0],
              ears=[0, -8, 9, 16, 26, 27, 17, 10, 10, 10, 16, 17, 10, 0, 0])
    dead.keys([0, 6, 12, 17, 24, 31, 42, 48, 136, 146, 153, 160, 170, 184],
              look=[0, 13, -7, 14, 22, 12, 31, 42, 42, 42, 29, 7, -4, 0],
              skull_roll=[0, 4, -6, 10, 13, 9, 16, 21, 21, 21, 12, 4, 0, 0],
              left_step=[0, .68, .2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
              right_step=[0, 0, .32, .91, .3, 0, 0, 0, 0, 0, 0, 0, 0, 0],
              slack=[0, 0, 0, 0, 0, 0, .76, 1, 1, 1, .6, 0, 0, 0])
    dead.keys([0, 12, 19, 27, 44, 76, 107, 137, 143, 151, 184],
              breath=[0, .6, -.12, .27, 0, .44, -.05, .32, .27, .02, 0])
    dead.keys([0, 136, 141, 146, 150, 155, 184], peek=[0, 0, 1, .95, .92, 0, 0],
              thump=[0, 0, 1, 0, .26, 0, 0])
    dead.keys([0, 167, 170, 173, 176, 179, 181, 184], shake=[0, 0, 23, -28, 18, -10, 3, 0])
    yield dead

    roll = Take('trick_roll_over', 105)
    roll.keys([0, 9, 17, 23, 30, 37, 43, 49, 56, 62, 69, 77, 86, 96, 105],
              lie=[0, .18, .68, 1, 1, 1, 1, 1, 1, 1, 1, 1, .47, 0, 0],
              wheel=[0, 0, 0, 0, -3, -54, -119, -173, -239, -273, -336, -360, -360, -360, -360],
              shoulder=[0, 0, 0, 0, -29, -34, -24, -12, -12, -6, -10, 0, 0, 0, 0],
              tuck=[0, 0, 0, 0, .84, 1, 1, 1, 1, 1, .90, 0, 0, 0, 0],
              chin_lift=[0,0,0,0,4,9,14,10,19,12,5,0,0,0,0],
              nod=[0, 4, 6, 3, -4, -15, -16, -10, -13, -16, -6, 4, 1, -3, 0],
              look=[0, -2, -7, -16, -29, -24, -10, 8, 18, 12, 2, -4, 3, 0, 0],
              skull_roll=[0,0,0,-3,-9,-7,2,10,13,7,-3,-7,2,0,0],
              ears=[0,-3,4,5,10,19,11,-7,-12,13,21,8,-9,2,0],
              ear_r=[0,0,0,4,13,4,-7,-12,5,7,-6,-3,4,0,0],
              ear_l=[0,0,0,-4,-8,3,15,9,-6,-7,7,4,-3,0,0],
              tail_swing=[0,0,0,0,18,31,39,27,8,-25,-37,-15,0,0,0],
              jaw=[0, 3, 7, 8, 4, 3, 5, 7, 4, 3, 5, 8, 11, 6, 0])
    roll.keys([0, 17, 23, 29, 34, 105], spread=[0, 0, .012, .007, 0, 0])
    roll.keys([0, 48, 52, 57, 61, 65, 69, 77, 105],
              kick_r=[0, 0, .10, .92, 1, .30, 0, 0, 0],
              kick_l=[0, .10, 1, .48, 0, 0, 0, 0, 0])
    # Both directions share the floor height despite the off-centre pouch and hips.
    roll.keys([22, 25, 27, 30, 33, 35, 37, 39, 41, 43, 44, 45, 47, 50, 61, 63, 65, 68],
              pad_adult=[0,.003,.003,0,0,.003,.018,.009,.002,.003,.011,.012,.002,0,0,.004,.004,0],
              pad_pup=[0,.003,.003,0,0,.008,.014,.016,.003,.013,.018,.014,.002,0,0,.006,.005,0])
    roll.keys([0, 77, 84, 89, 94, 98, 102, 105], wag=[0, 0, 8, -24, 30, -21, 9, 0],
              hip_wag=[0, 0, 1, -4, 5, -4, 1.5, 0])
    yield roll


def tilt(legs, part, turn):
    bone = legs.arm.pose.bones['b_' + part]
    parent = legs.matrix(bone.parent).to_quaternion() @ legs.basis[bone.parent.name].inverted()
    basis = parent @ legs.basis[bone.name]
    bone.rotation_quaternion = basis.inverted() @ turn @ basis @ bone.rotation_quaternion


def lift_root(legs, offset):
    root = legs.arm.pose.bones['b_Root']
    root.location += legs.basis[root.name].inverted() @ Vector(offset)


def paw(legs, value, size):
    offer = value('offer')
    if offer:
        toe = legs.arm.pose.bones['b_ForeToes_r']
        present = legs.matrix(toe).translation - Vector((0,0,.014))
        hand = Vector((-.121, -.299, .298 + value('bob'))) * size
        legs.solve('Right', True, present.lerp(hand, offer), -16*offer, 29*offer,
                   pole_turn=-12*offer)


def stand(legs, value, size):
    rear = value('rear')
    if not rear:
        return
    twist = value('swivel')
    balance = value('balance')
    hop = value('hop_up') * size
    sway = balance*.002 + .040*(value('step_r')-value('step_l'))
    lift_root(legs, (sway*size, .070*size*rear, hop-value('squat')*size))
    tilt(legs, 'Pelvis', rotation(-76*rear, balance, twist))
    tilt(legs, 'Neck1', rotation(23*rear))
    tilt(legs, 'Neck2', rotation(17*rear))
    tilt(legs, 'Head', rotation(14*rear))
    for side, front in FEET:
        suffix = 'l' if side == 'Left' else 'r'
        sign = 1 if side == 'Left' else -1
        sole = legs.sole(side, front)
        if front:
            free = min(1, rear/.36)
            legs.solve(side, True, sole)
            for part, pitch in [('UpperArm', 61), ('Forearm', -34), ('Wrist', 46), ('ForePaw', 14)]:
                name = 'b_'+part+'_'+suffix
                bone = legs.arm.pose.bones[name]
                support = bone.rotation_quaternion.copy()
                legs.turn(name, pitch*rear, roll=-sign*6*rear if part=='UpperArm' else 0)
                bone.rotation_quaternion = support.slerp(bone.rotation_quaternion, free*free)
        else:
            place = value('place_'+suffix)
            sole.x += (.014 if sign==1 else -.024)*size*place
            sole.y += (.058 if sign==1 else -.014)*size*place
            sole.z += .045*size*value('step_'+suffix) + max(0,hop)
            legs.solve(side, False, sole, pole_turn=-10*rear)
    for i in range(1,7):
        tilt(legs, 'Tail'+str(i), rotation((70 if i==1 else 4)*rear))


@cache
def body_contacts(body):
    tail = {g.index for g in body.vertex_groups if g.name.startswith('b_Tail')}
    return np.array([not any(g.group in tail and g.weight>.45 for g in v.groups)
                     for v in body.data.vertices])


def support(arm):
    body = next(o for o in arm.children if o.type=='MESH')
    mesh = body.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
    xyz = np.empty(len(mesh.vertices)*3, dtype=np.float32)
    mesh.vertices.foreach_get('co',xyz)
    return float(xyz[2::3][body_contacts(body)].min())


def roll(arm, legs, value, size, traveling):
    tuck = value('tuck')
    angle = value('wheel')
    shoulder = value('shoulder')
    if traveling:
        distance = .2397 if arm['canine_form']=='pup' else .2363
        lift_root(legs, (distance*(angle+.63*shoulder)/360, 0, 0))
    if not tuck and angle in (-360,0,360) and not (traveling and value('lie')):
        return
    slack = value('slack')
    for side, front in FEET:
        sign = 1 if side == 'Left' else -1
        suffix = 'l' if sign==1 else 'r'
        if tuck:
            chain = (('UpperArm','Forearm','Wrist','ForePaw','ForeToes') if front else
                     ('Thigh','Shin','Hock','HindPaw','HindToes'))
            bones = [arm.pose.bones['b_'+part+'_'+suffix] for part in chain]
            initial = [bone.rotation_quaternion.copy() for bone in bones]
            if traveling:
                loaded = max(0, sign*sin(radians(angle + (shoulder if front else 0))))
                if front:
                    tucked = (-sign*.026*loaded, .060, -.196 + .024*loaded)
                else:
                    tucked = (sign*(.021-.067*loaded), -.125, -.161+.044*loaded)
            else:
                tucked = (sign*.085, -.120, -.146) if front else (sign*.061, -.085, -.133)
            target = legs.matrix(bones[0]).translation + Vector(tucked)*size
            if front:
                target += Vector((sign*.025, -.045 if sign==-1 else .018,
                                  .055 if sign==-1 else -.025))*slack*size
            else:
                target += Vector((sign*.040, .056 if sign==1 else -.036,
                                  .026 if sign==1 else -.035))*slack*size
                kick = value('kick_'+suffix)
                target += Vector((sign*.135, .223, -.095))*kick*size
            legs.solve(side, front, target, -16 + (39 if sign==1 else -10)*slack, -24+12*sign*slack,
                       pole_turn=(0 if traveling else 10) if front else -9)
            for bone, pose in zip(bones,initial):
                bone.rotation_quaternion = pose.slerp(bone.rotation_quaternion, tuck)
    if slack:
        tongue = arm.pose.bones['b_Tongue2']
        basis = legs.basis[tongue.name]
        droop = slack*(.65 if arm['canine_form']=='pup' else 1)
        tongue.rotation_quaternion @= basis.inverted() @ rotation(-7*droop, 0, -12*droop) @ basis
    if shoulder:
        for part, share in [('Lumbar1',.20),('Lumbar2',.30),('Thoracic',.35),('Withers',.15)]:
            tilt(legs, part, rotation(roll=shoulder*share))
    if angle:
        turn = rotation(roll=angle)
        tilt(legs, 'Pelvis', turn)
        if not traveling:
            lift_root(legs, (.102*size*sin(radians(angle)), 0, 0))
    if traveling:
        tilt(legs, 'Neck1', rotation(-value('chin_lift')))
    if value('peek'):
        lid = arm.pose.bones['b_Brow_l']
        lid.rotation_quaternion = lid.rotation_quaternion.slerp(Quaternion(), .94*value('peek'))
    # Use the loaded coat, ears and pouch as the rolling contact surface.
    bpy.context.view_layer.update()
    floor = support(arm)
    contact = min(1,tuck*4+abs(sin(radians(angle))))
    if traveling and floor < .001:
        contact = 1
    clearance = value('pad_' + arm['canine_form']) if traveling else 0
    lift_root(legs, (0, 0, (.001-floor)*contact + clearance))
    drape = sin(radians(angle/2))**2
    if drape:
        # The tail falls to the mat as the back turns underneath the dog.
        for i in range(1,7):
            bone = arm.pose.bones['b_Tail'+str(i)]
            matrix = legs.matrix(bone)
            height = .035-.003*i + .065*value('thump')*i/6
            length = bone.bone.length
            down = max(-.88,min(.65,(height-matrix.translation.z)/length))
            yaw = radians(-13-4*i+value('tail_swing'))
            target = Vector((sin(yaw)*cos(asin(down)),cos(yaw)*cos(asin(down)),down))
            rest = matrix.to_quaternion()
            old = rest @ Vector((0,1,0))
            direction = Quaternion().slerp(old.rotation_difference(target), drape) @ old
            if matrix.translation.z + length*direction.z < height:
                horizontal = Vector((direction.x,direction.y,0)).normalized()
                direction = horizontal*cos(asin(down)) + Vector((0,0,down))
            bone.rotation_quaternion @= rest.inverted() @ old.rotation_difference(direction) @ rest


def finish(arm, legs, take, t):
    value = lambda name: take.value(name,t)
    size = legs.rest['b_Thigh_l'].z/.43
    if take.name == 'trick_paw':
        paw(legs,value,size)
    elif take.name == 'trick_stand':
        stand(legs,value,size)
    else:
        roll(arm,legs,value,size,take.name=='trick_roll_over')
