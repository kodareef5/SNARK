"""Pose the Miami dog's body, face and paws at its contacts and changes of intent."""
from bisect import bisect_right
from math import asin, atan2, cos, degrees, radians, sin, sqrt
from pathlib import Path
import sys

import bpy
from mathutils import Matrix, Quaternion, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import gaits
import tricks


class Curve:
    """A cubic Bézier through the poses, with a level tangent at each reversal."""

    def __init__(self, keys):
        self.times, self.values = zip(*keys)
        slopes = [(b - a) / (y - x) for a, b, x, y in
                  zip(self.values, self.values[1:], self.times, self.times[1:])]
        self.tangents = [0.] + [2 * a * b / (a + b) if a * b > 0 else 0.
                                for a, b in zip(slopes, slopes[1:])] + [0.]

    def at(self, t):
        i = bisect_right(self.times, t) - 1
        if i < 0:
            return self.values[0]
        if i + 1 == len(self.times):
            return self.values[i]
        width = self.times[i + 1] - self.times[i]
        u = (t - self.times[i]) / width
        v = 1 - u
        a, d = self.values[i:i + 2]
        b = a + width * self.tangents[i] / 3
        c = d - width * self.tangents[i + 1] / 3
        return v**3 * a + 3 * v*v*u * b + 3 * v*u*u * c + u**3 * d


class Take:
    def __init__(self, name, length, loop=False, layer=False):
        self.name = name
        self.length = length
        self.loop = loop
        self.layer = layer
        self.curves = {}
        self.pose_times = {0, length}

    def keys(self, times, **channels):
        self.pose_times.update(times)
        for name, values in channels.items():
            assert len(values) == len(times), (self.name, name)
            self.curves[name] = Curve(list(zip(times, values)))
        return self

    def value(self, name, t):
        curve = self.curves.get(name)
        if curve is None:
            return 0.
        return curve.at(t % self.length if self.loop else t)


def poses():
    idle = Take('idle', 120, True)
    idle.keys([0, 13, 32, 45, 62, 79, 98, 114, 120],
              breath=[0, .88, -.22, 1, -.18, .76, -.25, 0, 0])
    idle.keys([0, 10, 19, 27, 35, 42, 54, 66, 91, 106, 120],
              jaw=[0, 22, 11, 26, 12, 22, 5, 0, 0, 0, 0],
              tongue=[0, .8, .55, .98, .58, .9, .26, 0, 0, 0, 0])
    idle.keys([0, 31, 56, 83, 109, 120],
              lean=[0, -.009, -.003, .008, .002, 0], roll=[0, -1, 0, 1.4, .4, 0],
              look=[0, 3, 6, -4, -1, 0], wag=[0, 11, -6, 9, 0, 0])
    idle.keys([0, 42, 45, 49, 55, 81, 84, 88, 94, 120],
              ear_l=[0, 0, -17, 5, 0, 0, 0, 0, 0, 0],
              ear_r=[0, 0, 0, 0, 0, 0, -11, 3, 0, 0])
    idle.keys([0, 86, 89, 90, 94, 120], squint=[0, 0, 1, 1, 0, 0])
    yield idle

    look = Take('idle_look', 72)
    look.keys([0, 7, 15, 26, 35, 46, 60, 72],
              glance=[0, 16, 19, 6, 9, 12, -8, 0],
              look=[0, 0, 24, 49, 64, 56, 16, 0],
              skull_roll=[0, 0, -3, -9, -13, -7, 2, 0],
              nod=[0, 1, -1, -3, -6, -5, 1, 0],
              ear_l=[0, -15, -18, -11, -6, -7, 5, 0],
              ear_r=[0, 1, 13, 9, 8, 6, -2, 0])
    yield look


    shake = Take('idle_shake', 51)
    shake.keys([0, 4, 8, 12, 16, 19, 23, 27, 31, 34, 38, 45, 51],
               shake=[0, -14, 49, -59, 61, -61, 60, -57, 51, -32, 11, 0, 0],
               drop=[0, .022, .038, .039, .041, .04, .039, .038, .034, .03, .018, 0, 0],
               spread=[0, .012, .024, .024, .024, .024, .024, .024, .024, .024, .018, .007, 0])
    shake.keys([0, 37, 40, 43, 46, 48, 51],
               ear_l=[0, 0, -17, 12, -4, 1, 0], ear_r=[0, 0, 2, -18, 9, -3, 0])
    yield shake

    scratch = Take('idle_scratch', 82)
    scratch.keys([0, 8, 18, 25, 55, 65, 72, 82],
                 sit=[0, .28, 1, 1, 1, 1, .39, 0],
                 lean=[0, -.008, -.026, -.036, -.036, -.024, -.007, 0],
                 glance=[0, 0, 4, 11, 9, 4, -3, 0],
                 scratch_curl=[0, 0, .4, 1, 1, .57, .05, 0])
    scratch.keys([0, 12, 20, 24, 27, 29, 32, 34, 37, 39, 42, 44, 47, 49, 52, 55, 65, 82],
                 scratch=[0, 0, .58, .8, 1, .76, 1, .74, 1, .73, 1, .76, 1, .75, 1, .79, 0, 0],
                 ear_l=[0, 0, 3, 7, 33, 11, 29, 8, 32, 8, 29, 9, 28, 6, 25, 8, 0, 0])
    yield scratch

    stretch = Take('idle_stretch', 118)
    stretch.keys([0, 11, 23, 37, 48, 58, 68, 79, 88, 99, 108, 118],
                 bow=[0, .22, .91, 1, .94, .21, 0, 0, 0, 0, 0, 0],
                 brace=[0, 0, 0, 0, .04, .68, 1, .4, .68, 1, .68, 0],
                 extend_l=[0, 0, 0, 0, .03, .62, 1, .20, 0, 0, 0, 0],
                 extend_r=[0, 0, 0, 0, 0, 0, 0, 0, .64, 1, .57, 0],
                 lean=[0, 0, .003, 0, 0, -.012, -.023, -.006, .014, .023, .013, 0],
                 nod=[0, 4, 5, 9, 6, -5, -10, -4, -5, -8, -4, 0],
                 tail_up=[0, 5, 28, 38, 31, 12, 3, 0, 3, 6, 3, 0],
                 wag=[0, 0, 7, -8, 6, -3, 2, 0, 2, -2, 1, 0])
    yield stretch

    yawn = Take('idle_yawn', 80)
    yawn.keys([0, 9, 20, 31, 39, 46, 54, 60, 69, 80],
              jaw=[0, 1, 10, 30, 40, 38, 26, 4, 0, 0],
              tongue=[0, 0, .1, .65, 1, .95, .61, .12, 0, 0],
              nod=[0, 0, -4, -9, -13, -14, -7, 5, 2, 0],
              squint=[0, .08, .35, .85, 1, .94, .6, .3, 0, 0],
              breath=[0, .2, .85, 1.3, 1.6, 1, 0, -.45, -.15, 0])
    yield yawn

    lie = Take('idle_lie', 120)
    lie.keys([0, 10, 24, 38, 55, 68, 86, 102, 120],
             bow=[0, .3, .55, .15, 0, 0, 0, .16, 0],
             lie=[0, .06, .45, .92, 1, 1, 1, .45, 0],
             nod=[0, 2, -2, 4, 4, 5, 4, -7, 0],
             squint=[0, 0, 0, .15, .9, .87, .63, 0, 0])
    yield lie

    sit = Take('sit', 72, True)
    sit.keys([0, 18, 37, 56, 72], sit=[1]*5,
             breath=[0, .85, -.12, .75, 0], wag=[0, 8, -5, 7, 0],
             look=[-2, 1, 3, 0, -2], jaw=[4, 8, 5, 7, 4])
    yield sit

    sniff = Take('sniff', 76, True)
    sniff.keys([0, 12, 21, 28, 35, 43, 51, 57, 65, 73, 76],
               sniff=[0, .75, 1, .91, .98, .94, 1, .87, .67, 0, 0],
               look=[0, -14, -17, -11, 0, 15, 19, 12, 4, 0, 0],
               left_step=[0, .5, 1, .6, 0, 0, 0, 0, 0, 0, 0],
               right_step=[0, 0, 0, 0, 0, .4, 1, .65, 0, 0, 0])
    yield sniff

    pet = Take('pet', 65)
    pet.keys([0, 9, 17, 29, 38, 47, 57, 65],
             lean=[0, .014, .036, .054, .05, .041, .014, 0],
             skull_roll=[0, 4, 12, 19, 15, 18, 6, 0], look=[0, 4, 11, 17, 12, 7, 2, 0],
             nod=[0, -8, -20, -28, -22, -14, -5, 0], squint=[0, .12, .37, .54, .46, .50, .2, 0],
             ears=[0, 11, 26, 40, 33, 25, 9, 0], jaw=[0, 4, 10, 15, 10, 13, 4, 0])

    pet.keys([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65],
             wag=[0, 16, -26, 34, -36, 36, -35, 36, -35, 34, -28, 20, -9, 0],
             hip_wag=[0, 1, -3, 5, -6, 6, -6, 6, -6, 5, -4, 3, -1, 0],
             tail_up=[0, 8, 21, 30, 36, 39, 40, 40, 39, 37, 32, 23, 9, 0])
    yield pet

    alert = Take('alert', 44)
    alert.keys([0, 5, 11, 18, 29, 35, 44],
               ears=[0, -16, -30, -32, -32, -22, 0], nod=[0, -7, -24, -31, -31, -17, 0],
               advance=[0, .008, .025, .045, .045, .031, 0], lean=[0, -.006, -.022, -.027, -.027, -.012, 0],
               point=[0, 0, .75, 1, 1, .68, 0], tail_up=[0, 0, 12, 25, 25, 18, 0])
    yield alert

    bark = Take('call', 48)
    bark.keys([0, 4, 7, 10, 14, 18, 21, 24, 28, 32, 35, 38, 43, 48],
              jaw=[0, 3, 25, 7, 0, 3, 25, 6, 0, 2, 25, 9, 1, 0],
              breath=[0, 1, -.8, -.3, .15, 1.4, -1, -.4, .1, 1.6, -1, -.5, .15, 0],
              nod=[0, 3, -21, -7, 1, 4, -19, -5, 1, 4, -23, -7, 0, 0],
              bark_lift=[0, -.4, 1, .17, 0, -.35, .9, .14, 0, -.5, 1, .11, 0, 0],
              bounce=[0, 0, 1, .17, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
              snarl=[0, .1, .72, .2, 0, .1, .85, .2, 0, .2, 1, .3, 0, 0],
              ears=[0, -12, 14, 8, -8, -12, 18, 7, -8, -12, 23, 6, -3, 0])
    yield bark

    fetch = Take('fetch', 34)
    fetch.keys([0, 5, 12, 16, 20, 25, 31, 34],
               reach=[0, .18, .82, 1, 1, .72, .16, 0], jaw=[0, 3, 21, 25, 3, 4, 3, 0],
               ears=[0, -4, 8, 12, 11, 4, 0, 0])
    yield fetch

    recover = Take('recover', 84, True)
    recover.keys([0, 21, 45, 67, 84], lie=[1]*5, nod=[4, 2, 5, 6, 4],
                 breath=[0, .67, -.1, .63, 0], ear_r=[0, 0, -6, 1, 0])
    yield recover


    attack = Take('attack', 27)
    attack.keys([0, 4, 7, 9, 11, 13, 16, 18, 21, 23, 27],
                advance=[0, -.012, -.018, .084, .249, .237, .217, .191, .151, .095, 0],
                drop=[0, .026, .065, .043, .054, .057, .058, .053, .038, .02, 0],
                nod=[0, 4, -8, -9, 3, -1, 2, -2, 2, 1, 0],
                jaw=[0, 8, 29, 40, 1, 3, 2, 4, 2, .5, 0],
                snarl=[0, .5, 1, 1, 1, 1, 1, 1, .82, .4, 0],
                look=[0, 0, -2, 0, 0, -25, 25, -25, 25, -12, 0],
                skull_roll=[0, 0, -2, 0, 2, -9, 11, -12, 9, -4, 0],
                ears=[0, 9, 22, 36, 36, 33, 33, 28, 19, 9, 0])
    attack.keys([0, 6, 8, 10, 11, 15, 18, 21, 24, 27],
                bite_step=[0, 0, .28, .86, 1, 1, 1, .85, .45, 0],
                bite_lift=[0, 0, .72, .85, .1, 0, 0, .4, .46, 0])
    yield attack

    recoil = Take('jump_back', 42)
    recoil.keys([0, 4, 7, 11, 15, 19, 24, 31, 36, 42],
                advance=[0, .005, -.03, -.105, -.161, -.164, -.142, -.075, -.031, 0],
                drop=[0, .035, -.018, -.082, -.04, .042, .021, .008, .004, 0],
                hop=[0, 0, .58, 1, .66, 0, 0, 0, 0, 0],
                nod=[0, -7, -21, -24, -14, 5, 4, -4, -2, 0],
                ears=[0, 22, 41, 39, 32, 19, 8, -9, -3, 0],
                tail_up=[0, -8, -17, -24, -19, -8, 3, 5, 2, 0])
    recoil.keys([0, 5, 9, 15, 19, 22, 27, 31, 36, 42],
                recoil_l=[0, 0, .38, 1, 1, 1, .62, 0, 0, 0],
                recoil_r=[0, 0, .23, .9, 1, 1, 1, .89, .42, 0],
                lift_l=[0, 0, 0, 0, 0, .08, 1, 0, 0, 0],
                lift_r=[0, 0, 0, 0, 0, 0, 0, .12, 1, 0])
    yield recoil

    jump = Take('jump', 11)
    jump.keys([0, 1, 2, 3, 4, 5, 7, 9],
              drop=[0, .066, .055, -.008, -.030, -.028, -.015, -.010],
              advance=[0, -.026, -.018, .046, .056, .034, .014, .008],
              air_pitch=[0, -4, -10, -13, -10, -3, 4, 7],
              loin=[0, 13, 9, -9, -10, -4, 3, 4],
              blade=[0, 2, -8, 9, 16, 19, -4, -15],
              fore_y=[0, 0, .003, .052, .085, .089, .003, -.083],
              fore_z=[0, 0, .031, .170, .225, .200, .123, .052],
              carpus=[0, 2, 12, 35, 57, 55, 15, -7],
              fore_toe=[0, 0, 6, 35, 52, 47, 15, -4],
              hind_y=[0, 0, 0, .004, .089, .143, .110, .074],
              hind_z=[0, 0, 0, .004, .042, .097, .115, .099],
              hock=[0, -9, -7, 4, 12, 20, 5, -6],
              hind_toe=[0, 0, 0, 18, 39, 49, 29, 17],
              nod=[0, 0, -2, 2, 1, -3, -8, -12],
              ears=[0, -5, 4, 32, 47, 40, 23, 18],
              tail_up=[0, -3, 4, 25, 48, 53, 38, 27])
    yield jump

    fall = Take('fall', 24, True)
    fall.keys([0, 5, 12, 18, 24],
              drop=[-.010]*5, advance=[.008]*5,
              air_pitch=[7, 7, 8, 7.5, 7], loin=[4, 4, 5, 4, 4],
              blade=[-15, -15, -16, -15.5, -15], fore_y=[-.083]*5, fore_z=[.052]*5,
              carpus=[-7]*5, fore_toe=[-4]*5, hind_y=[.074, .076, .081, .075, .074],
              hind_z=[.099, .10, .107, .101, .099], hock=[-6, -5, -7, -7, -6],
              hind_toe=[17, 17, 20, 18, 17], nod=[-12, -12, -14, -13, -12],
              ears=[18, 18, 25, 18, 18], tail_up=[27, 27, 34, 27, 27])
    yield fall

    land = Take('land', 18)
    land.keys([0, 2, 4, 6, 8, 11, 14, 18],
              drop=[-.010, .004, .033, .060, .069, .037, .009, 0],
              advance=[.008, .014, .026, .034, .031, .024, .011, 0],
              air_pitch=[7, 8, 8, 6, 2, -1, -1.5, 0], loin=[4, 5, 7, 9, 9, 4, 1, 0],
              blade=[-15, -13, -8, 0, 5, 5, 2, 0],
              fore_y=[-.083, -.041, 0, 0, 0, 0, 0, 0],
              fore_z=[.052, .022, 0, 0, 0, 0, 0, 0],
              carpus=[-7, -5, -2, 6, 9, 7, 2, 0], fore_toe=[-4, -2, 0, 0, 0, 0, 0, 0],
              hind_y=[.074, .066, .045, .021, 0, 0, 0, 0],
              hind_z=[.099, .088, .070, .037, 0, 0, 0, 0],
              hock=[-6, -9, -15, -20, -14, -6, -2, 0], hind_toe=[17, 15, 8, -4, 0, 0, 0, 0],
              nod=[-12, -12, -10, 0, 8, 6, -3, 0],
              ears=[18, 20, 9, -6, -12, 11, 4, 0], tail_up=[27, 29, 31, 29, 18, 9, 3, 0])
    yield land

    flinch = Take('flinch', 15, layer=True)
    flinch.keys([0, 2, 4, 7, 11, 15], nod=[0, -7, -14, -8, 2, 0],
                skull_roll=[0, -9, -19, -12, 3, 0], look=[0, 6, 12, 5, -2, 0],
                ears=[0, 16, 34, 24, 5, 0], squint=[0, .6, 1, .7, .1, 0])
    yield flinch

    gulp = Take('torpor_eat', 30, layer=True)
    gulp.keys([0, 6, 11, 15, 20, 25, 30], jaw=[0, 9, 3, .5, 2, .5, 0],
              tongue=[0, .32, .15, 0, 0, 0, 0], nod=[0, 4, 6, -5, -9, -3, 0],
              swallow=[0, .1, .3, 1, .35, 0, 0])
    yield gulp


    faint = Take('torpor_in', 56)
    faint.keys([0, 6, 12, 19, 26, 35, 44, 56],
               sit=[0, .08, .55, .76, .58, .20, 0, 0],
               flank=[0, 0, 0, .08, .37, .82, 1, 1],
               stagger=[0, .04, .30, 1, .68, .22, 0, 0],
               nod=[0, 6, 12, 7, 5, 9, 11, 11],
               look=[0, -4, -15, -17, -13, -4, 0, 0],
               ears=[0, 5, 12, 17, 23, 24, 22, 22], squint=[0, .3, .5, .66, .8, .91, 1, 1])
    yield faint

    unconscious = Take('torpor_idle', 90, True)
    unconscious.keys([0, 22, 48, 72, 84, 90], flank=[1]*6, nod=[11]*6,
                     ears=[22]*6, squint=[1]*6, breath=[0, .43, -.06, .35, 0, 0])
    yield unconscious

    wake = Take('torpor_out', 72)
    wake.keys([0, 9, 16, 23, 31, 42, 53, 64, 72],
              flank=[1, 1, .9, .62, .24, 0, 0, 0, 0],
              sit=[0, 0, .07, .33, .68, 1, 1, .39, 0],
              nod=[11, 9, 2, -7, -12, -4, -2, 4, 0],
              look=[0, -2, -9, -13, -8, 4, 6, 1, 0], ears=[22, 22, 12, 18, 9, 4, -2, 0, 0],
              squint=[1, .9, .55, .7, .24, 0, .3, 0, 0])
    yield wake

    death = Take('death', 38)
    death.keys([0, 4, 8, 12, 17, 22, 27, 32, 38],
               sit=[0, .12, .55, .61, .34, .08, 0, 0, 0],
               flank=[0, 0, .02, .19, .57, .90, 1, 1, 1], nod=[0, -3, 6, 9, 12, 16, 13, 13, 13],
               ears=[0, 5, 15, 23, 32, 37, 32, 33, 33], jaw=[0, 2, 4, 5, 8, 10, 8, 8, 8])
    yield death
    yield from tricks.poses(Take)

def rest_cheek(arm, legs, weight):
    bones = [arm.pose.bones['b_' + part] for part in ('Neck1', 'Neck2', 'Head')]
    first, second = [legs.rest[b.name] - legs.rest[a.name] for a, b in zip(bones, bones[1:])]
    base = legs.matrix(bones[0]).translation
    head_width = (legs.rest['b_Ear_l'] - legs.rest['b_Ear_r']).length
    # The cheek meets the floor with room for the soft ear to fold behind it.
    target_height = head_width*.65 + .055*(1-weight)
    forward = first.length + second.length
    goal = Vector((-.024, -.87*forward, target_height-base.z))
    axis = goal.normalized()
    reach = min(first.length + second.length - .001, goal.length)
    along = (reach*reach + first.length_squared - second.length_squared)/(2*reach)
    up = Vector((0,0,1))
    middle = axis*along + (up-axis*up.dot(axis)).normalized()*sqrt(max(0,first.length_squared-along*along))
    desired = [first.rotation_difference(middle), second.rotation_difference(reach*axis-middle),
               gaits.rotation(4,0,7) @ gaits.rotation(0,76,0)]
    for bone, rotation in zip(bones, desired):
        parent_rotation = legs.matrix(bone.parent).to_quaternion() @ legs.basis[bone.parent.name].inverted()
        basis = legs.basis[bone.name]
        local = basis.inverted() @ parent_rotation.inverted() @ rotation @ basis
        bone.rotation_quaternion = bone.rotation_quaternion.slerp(local,weight)


def perform(arm, legs, take, t):
    value = lambda name: take.value(name, t)

    def delayed(name, lag):
        delay = lag if take.loop else lag * min(1, t / 5, (take.length - t) / 7)
        return take.value(name, t - delay)

    def turn(bone, pitch=0, roll=0, yaw=0):
        legs.turn('b_' + bone, pitch, roll, yaw)

    def shift(bone, x=0, y=0, z=0):
        legs.shift('b_' + bone, (x, y, z))

    stature = legs.rest['b_Thigh_l'].z / .425
    sit, lie, bow, brace = (value(k) for k in ('sit', 'lie', 'bow', 'brace'))
    bow *= (1 - lie)**2
    reach, sniff = value('reach'), value('sniff')
    air_pitch, loin = value('air_pitch'), value('loin')
    flank, breath = value('flank'), value('breath')
    bark = value('bark_lift')
    hip_wag = value('hip_wag')
    wave = [amp * delayed('shake', lag) for lag, amp in
            [(5.6,.32),(4.8,.32),(4,.34),(3,.36),(2,.49),(1.4,.70),(.65,.86),(0,1)]]
    puppy = arm['canine_form'] == 'pup'
    if puppy:
        wave[:5] = [r*.53 for r in wave[:5]]
    advance = value('advance') + .055*brace + .018*reach
    if take.name == 'attack':
        advance /= stature
    drop = value('drop') + (.298 - .17*(1-stature))*sit + .255*lie + .017*bow + .040*brace + .028*reach + .047*sniff + (.243 - .49*(1-stature))*flank - .010*bark
    bank = value('roll') + 64*flank
    curl = value('scratch_curl')
    # A pup's body is short: the adult's extra hip tilt and full neck swing toward the scratching foot took its head behind its hips.
    pup_curl = .7 if puppy else 1
    pivot = .040*flank*(1-flank) + (.0072*sit if puppy else .0044*flank)
    if puppy and take.name == 'trick_paw':
        pivot += .0014*sit
    if not take.layer:
        shift('Root', value('lean') - .048*flank,
              (.040*sit - advance)*stature, pivot + .012*curl - drop*stature + (1-stature)*(.35*lie + .24*bow))
        turn('Pelvis', -48*sit - (0 if puppy else 11)*curl - 8.7*lie + 16*bow + 5*sniff - 5*brace + air_pitch - .32*loin, bank + wave[0] - 15.6*curl, hip_wag + 11*flank - 6*curl)
        turn('Lumbar1', -2*sit + 3*bow + 2*lie + 2*sniff + .40*loin, wave[1]-wave[0] - 22*flank - .45*curl, 5.2*curl)
        turn('Lumbar2', 4*sit + 4*bow - 5*brace + .40*loin, wave[2]-wave[1] - 15*flank - .45*curl, 5.5*curl)
        turn('Thoracic', 7*sit + 14.5*curl + 5*bow - 4*brace + 9*reach + 9*sniff - 4*bark - .22*loin, wave[3]-wave[2] - 6*flank - .5*curl, 5.5*curl-.65*hip_wag)
        turn('Withers', 2*bow + 6*reach + 6*sniff - 2*bark, wave[4]-wave[3], -.35*hip_wag)
        for side, sign in [('l', 1), ('r', -1)]:
            scapula = 'Scapula_' + side
            turn(scapula, 11*sit - 12*lie - 14*bow - 6*reach - 5*sniff + value('blade'), -3*lie*sign)
            withers = arm.pose.bones['b_Withers']
            back = legs.matrix(withers).to_quaternion() @ legs.basis[withers.name].inverted()
            load = (.052 if sign == 1 else .046)*curl + .036*brace
            spread = sign*.009*lie - (.004*flank if side == 'r' and not puppy else 0)
            shift(scapula, *(back.inverted() @ Vector((spread, 0, -load))))
        shift('Chest', y=-.008*breath, z=-.007*breath)
        shift('Belly', z=-.0045*delayed('breath', 2))
        arm.pose.bones['b_Chest'].scale = (1 + .025*breath,)*3
        arm.pose.bones['b_Belly'].scale = (1 + .019*delayed('breath', 2),)*3
        for i in range(1, 7):
            wag = delayed('wag', i * .65)
            lift = delayed('tail_up', i * .66) + 37*lie
            twist = .38*(delayed('shake', 5.6+i*.7) - delayed('shake', 5.6+(i-1)*.7))
            name = 'Tail' + str(i)
            turn(name, lift * (.65 if i == 1 else .10), twist,
                 wag * (.88 if i == 1 else .09))
            if sit or lie or flank:
                # Each tapering link settles onto the floor beside the haunch.
                pb = arm.pose.bones['b_' + name]
                matrix = legs.matrix(pb)
                length = pb.bone.length
                floor = .041 - .0034*i
                down = max(-.68, min(.25, (floor-matrix.translation.z) / length))
                yaw = radians(-16 - i*7 + .3*wag)
                direction = Vector((sin(yaw)*cos(asin(down)), cos(yaw)*cos(asin(down)), down))
                aim = matrix.to_quaternion() @ Vector((0, 1, 0))
                swing = aim.rotation_difference(direction)
                local = matrix.to_quaternion().inverted() @ swing @ matrix.to_quaternion()
                pb.rotation_quaternion = pb.rotation_quaternion @ Quaternion().slerp(local, min(1, sit+lie+flank))

    look = value('look')
    nod = value('nod') + 38*sit - 21*bow + 43*reach + 48*sniff
    turn('Neck1', nod*.41 + (42.3-100*(1-stature))*lie - 9*curl, wave[5]-wave[4] + 14*flank + 19.5*curl, look*.27 + 38*pup_curl*curl + 15*flank)
    turn('Neck2', nod*.39 + 16*lie - 15*curl, wave[6]-wave[5] + 13*flank + 5*curl, look*.30 + 45*pup_curl*curl + 19*flank)
    turn('Head', nod*.20 - 51*lie + 18*reach + 10*sniff, value('skull_roll') + wave[7]-wave[6] + 29*flank, look*.43 + 10*curl + 13*flank)
    if flank:
        rest_cheek(arm, legs, flank)
    jaw = value('jaw')
    turn('Jaw', jaw)
    tongue = delayed('tongue', 1)
    # Lift over the lower incisors before the tongue rolls past the lip.
    lift = min(1,4*tongue)*min(1,jaw/12)
    reach = tongue*tongue * min(1,max(0,(jaw-8)/20))
    shift('Tongue1', y=-(.021 if puppy else .027)*reach, z=.0025*lift)
    turn('Tongue1', -(12 if puppy else 10)*lift)
    turn('Tongue2', 13*delayed('tongue', 2))
    throat = value('swallow')
    if take.layer:
        arm.pose.bones['b_Neck2'].scale = (1 + .026*throat,)*3
    for side, sign in [('l', 1), ('r', -1)]:
        ear = delayed('ears', 1) + value('ear_' + side)
        flap = delayed('ears', 3) + delayed('ear_' + side, 2)
        ear_part = 'b_Ear_' + side
        tip_part = 'b_EarFlap_' + side
        root_direction = arm.data.bones[ear_part].tail_local - legs.rest[ear_part]
        flap_direction = arm.data.bones[tip_part].tail_local - legs.rest[tip_part]
        root_goal = Vector((sign*.14, -.22, .97) if ear < 0 else (sign*.37, .92, -.14))
        tip_goal = Vector((sign*.34, -.10, .94) if flap < 0 else (sign*.44, .81, -.38))
        if flank and sign == 1:
            root_goal = root_goal.lerp(Vector((-.10, .97, .20)),flank)
            tip_goal = tip_goal.lerp(Vector((-.25, .96, .12)),flank)
        root_rotation = Quaternion().slerp(root_direction.rotation_difference(root_goal), min(1, abs(ear)/32))
        tip_rotation = Quaternion().slerp(flap_direction.rotation_difference(tip_goal), min(1, abs(flap)/32))
        shake_flap = gaits.rotation(0, sign*.62*delayed('shake', 2), 0)
        root_axes, tip_axes = legs.basis[ear_part], legs.basis[tip_part]
        arm.pose.bones[ear_part].rotation_quaternion = root_axes.inverted() @ root_rotation @ root_axes
        arm.pose.bones[tip_part].rotation_quaternion = tip_axes.inverted() @ root_rotation.inverted() @ tip_rotation @ shake_flap @ tip_axes
        turn('Eye_' + side, yaw=value('glance'))
        blink = value('squint')
        lid = 'b_Brow_' + side
        axis = Vector((1, (.45 if puppy else .70) if sign == 1 else 0, 0)).normalized()
        sweep = (70 if puppy else 63) if sign == 1 else (78 if puppy else 74)
        # The upper lid sweeps over the visible globe from its own orbital axis.
        rotation = Quaternion(axis, radians(55*blink + (sweep-55)*blink**3))
        axes = legs.basis[lid]
        arm.pose.bones[lid].rotation_quaternion = axes.inverted() @ rotation @ axes
        shift('Brow_' + side, sign*.0012*blink**4, -.0013*blink**4, .003*value('point'))
        snarl = delayed('snarl', .6)
        shift('Lip_' + side, sign*.001*snarl, .007*snarl, .009*snarl-.0006*delayed('jaw', 1)/10)

    if curl:
        # Keep the muzzle lifted while the ear tips toward the scratching side.
        head = arm.pose.bones['b_Head']
        goal = gaits.rotation(-9, 24, 36)
        parent = legs.matrix(head.parent).to_quaternion() @ legs.basis[head.parent.name].inverted()
        basis = legs.basis[head.name]
        local = basis.inverted() @ parent.inverted() @ goal @ basis
        head.rotation_quaternion = head.rotation_quaternion.slerp(local, curl)
    if take.layer:
        return
    for side, front in gaits.FEET:
        sign = 1 if side == 'Left' else -1
        sole = legs.sole(side, front)
        step = value('left_step' if side == 'Left' else 'right_step')
        hop = value('hop')
        bend = pitch = fold = pole_turn = 0.
        sole.x += sign*value('spread')
        diagonal = 'l' if (side == 'Left') == front else 'r'
        sole.y += .153 * stature * value('recoil_' + diagonal)
        sole.z += .033 * stature * value('lift_' + diagonal)
        if front:
            seat_step = .155 if puppy else .185
            sole.y -= stature * (-seat_step*sit - .048*curl + .152*lie + .139*bow + .085*brace + .04*step + .026*sniff)
            lead = 1 if sign == 1 else .67
            sole.y -= stature * (.255*lead*value('bite_step') + .062*lead*value('stagger'))
            sole.z += stature * (.065*lead*value('bite_lift') + .033*value('bounce') + .035*lead*value('stagger'))
            sole.z += stature * (.022*step + .067*hop + value('fore_z'))
            sole.y += stature * (.036*hop + value('fore_y'))
            sole.x += sign*(.050*lie + .005*bow)
            bend = -24*lie - 18*bow + value('carpus')
            pitch = value('fore_toe')
            if sign == 1:
                sole.y += .048*value('point')
                sole.z += .093*value('point')*stature
                bend += 28*value('point')
                pitch += 29*value('point')
        else:
            sole.y -= stature * (.126*sit + .09*lie - value('hind_y'))
            sole.y += stature * (.015*brace + .185*value('extend_l' if sign == 1 else 'extend_r') + .054*hop)
            sole.z += stature * (.055*hop + value('hind_z'))
            sole.x += sign*(.012*sit + .009*lie)
            fold = min(1, sit + lie)
            bend = -45*sit - 39*lie - 8*brace + value('hock')
            pitch = value('hind_toe')
            if sign == 1:
                scratch = value('scratch')
                ear = legs.matrix(arm.pose.bones['b_Ear_l']).translation
                target = ear.copy()
                target.x += .006 + .024*(1-scratch)
                target.y += .034
                target.z -= .031
                sole = sole.lerp(target, scratch)
                fold *= 1-scratch
                hip = legs.matrix(arm.pose.bones['b_Thigh_l']).translation
                lean = degrees(atan2(sole.y-hip.y, max(.05, hip.z-sole.z)))
                bend += scratch * (-155 - lean*1.02 - bend)
                pitch -= 100*scratch
                pole_turn = -25*scratch*(2-scratch)
                sole.x += .31*scratch*(1-scratch)
        if flank:
            # The folded supporting legs slide out along the floor as the dog rolls.
            if front:
                flank_sole = Vector((-.355+.045*sign, -.30+.081*sign, .044+.17*(1-stature)+.016*(1-sign)))
            else:
                flank_sole = Vector((-.335+.045*sign, .207+.103*sign, .044+.17*(1-stature)+.016*(1-sign)))
            sole = sole.lerp(flank_sole * stature, flank)
            sole.z += .026*flank*(1-flank)
        sole.z += fold * (.019 + .10*(1-stature))
        folded_heel = -72 - (7 if puppy else 11)*sit
        legs.solve(side, front, sole, pitch, bend, sole_fold=fold, side_roll=82*flank,
                   pole_lift=min(1,flank*4.2), folded_heel=folded_heel, pole_turn=pole_turn)
    if take.name.startswith('trick_'):
        tricks.finish(arm, legs, take, t)


def record(arm, legs, take):
    action = bpy.data.actions.new(take.name)
    action.use_fake_user = True
    arm.animation_data.action = action
    bones = list(arm.pose.bones)
    for bone in bones:
        bone.rotation_mode = 'QUATERNION'
        bone.matrix_basis = Matrix.Identity(4)
    # Bake the load-bearing chains. The face and tail keep editable Bézier pose keys.
    body = ('b_Root', 'b_Pelvis', 'b_Lumbar', 'b_Thoracic', 'b_Withers', 'b_Scapula',
            'b_UpperArm', 'b_Forearm', 'b_Wrist', 'b_ForePaw', 'b_ForeToes',
            'b_Thigh', 'b_Shin', 'b_Hock', 'b_HindPaw', 'b_HindToes')
    times = {}
    for bone in bones:
        if bone.name.startswith('b_Tongue') and 'tongue' in take.curves:
            continue
        if bone.name.startswith('b_Tail') and any(k in take.curves for k in ('sit', 'lie', 'flank')):
            continue
        if bone.name in ('b_Neck1', 'b_Neck2', 'b_Head') and 'flank' in take.curves:
            continue
        if not take.layer and bone.name.startswith(body):
            continue
        lag = 0
        if bone.name.startswith('b_Tail'):
            lag = round(.84 * int(bone.name[-1]))
        elif bone.name.startswith('b_EarFlap'):
            lag = 3
        elif bone.name.startswith(('b_Tongue', 'b_Ear', 'b_Belly', 'b_Lip')):
            lag = 2
        follow = {(t + lag) % take.length if take.loop else min(t + lag, take.length)
                  for t in take.pose_times}
        times[bone.name] = take.pose_times | follow
    if take.name == 'trick_roll_over':
        # Bind the empty action before the first floor probe evaluates the skinned pose.
        bpy.context.view_layer.update()
    previous = {}
    for t in range(take.length + 1):
        perform(arm, legs, take, t)
        for bone in bones:
            rotation = bone.rotation_quaternion
            if t:
                rotation.make_compatible(previous[bone.name])
            previous[bone.name] = rotation.copy()
            if bone.name in times and t not in times[bone.name]:
                continue
            bone.keyframe_insert(data_path='rotation_quaternion', frame=t, group=bone.name)
            if bone.name in ('b_Root', 'b_Scapula_l', 'b_Scapula_r', 'b_Tongue1', 'b_Brow_l', 'b_Brow_r',
                             'b_Lip_l', 'b_Lip_r', 'b_Chest', 'b_Belly'):
                bone.keyframe_insert(data_path='location', frame=t, group=bone.name)
            if bone.name in ('b_Chest', 'b_Belly', 'b_Neck2'):
                bone.keyframe_insert(data_path='scale', frame=t, group=bone.name)
    arm.animation_data.action = None
    for bone in bones:
        bone.matrix_basis = Matrix.Identity(4)


def make():
    arm = next(obj for obj in bpy.context.scene.objects if obj.type == 'ARMATURE')
    arm.animation_data_create()
    gaits.make(arm, arm['canine_form'] == 'pup')
    legs = gaits.LegSolver(arm)
    for take in poses():
        record(arm, legs, take)


if __name__ == '__main__':
    make()
