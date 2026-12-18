"""The Argentavis's clips, keyed on the rig model.py binds. Runs after model.py.

Every clip is made from a few parts written in the body's frame (poses.py): the body's lean and lift, the neck and the
head, which holds its own level as a bird's does, the jaw, the tail's fan, each wing between spread and folded and
through its beat, and each leg, which reaches its ankle to a point by two-bone IK so a planted foot stays planted.
Ticks are 30 a second. CLIPS lists each with its ticks and whether it loops.
"""

import math

import bpy
from mathutils import Quaternion, Vector

from poses import FEATHERS, HEAD, IDENTITY, PARENT, TAIL, Pose, aim, apply, apply_layer, ease, folded, heads, mirror, turn

X, Y, Z = (1, 0, 0), (0, 1, 0), (0, 0, 1)
TAU = 2 * math.pi
FOLDED = folded()
WING = ['humerus', 'forearm', 'hand'] + [f['name'][:-2] for f in FEATHERS if f['name'].endswith('_l')]
TAIL_FAN = [27 - 54 * i / 9 for i in range(10)]
# Where each ankle stands, and the toes' way along the ground.
STANCE = Vector((.31, .08, .19))
SHIN = (HEAD['shin_l'] - TAIL['shin_l']).length
TARSUS = (HEAD['tarsus_l'] - TAIL['tarsus_l']).length


def pulse(t, a, b, c=None, d=None):
    """0 before a, up to 1 by b, held to c, back to 0 by d (or held when d is None)."""
    if t <= a:
        return 0.
    if t < b:
        return ease((t - a) / (b - a))
    if d is None or t <= c:
        return 1.
    return 1 - ease((t - c) / (d - c))


def mix(a, b, t):
    return a + (b - a) * t


class Body:
    """One frame's pose, built parents first."""

    def __init__(self):
        self.p = Pose()

    def whole(self, name):
        while name not in self.p.turns and PARENT[name]:
            name = PARENT[name]
        return self.p.turns.get(name, IDENTITY)

    def bend(self, name, q):
        self.p.turns[name] = self.whole(PARENT[name]) @ q

    def lean(self, pitch=0., roll=0., yaw=0., lift=(0, 0, 0)):
        """The whole body about the hips: nose up by `pitch`, left side down by `roll`, nose to the left by `yaw`."""
        self.p.turns['pelvis'] = turn(Z, yaw) @ turn(X, -pitch) @ turn(Y, -roll)
        self.p.shifts['pelvis'] = Vector(lift)

    def spine(self, arch=0., twist=0.):
        self.bend('spine', turn(X, -arch * .5) @ turn(Z, twist * .5))
        self.bend('chest', turn(X, -arch * .5) @ turn(Z, twist * .5))

    def neck(self, lift=0., reach=0., yaw=0., head=0., tilt=0., level=True, gape=0.):
        """The neck up by `lift` and out by `reach` degrees, turned by `yaw`; the head `head` degrees nose up of level."""
        for name, share in (('neck_1', .45), ('neck_2', .35), ('neck_3', .2)):
            self.bend(name, turn(Z, yaw * share) @ turn(X, -(lift - reach) * share))
        if level:
            yaw_whole = self.whole('neck_3').to_euler('ZXY').z
            self.p.turns['head'] = turn(Z, math.degrees(yaw_whole) + yaw * .3) @ turn(X, -head) @ turn(Y, -tilt)
        else:
            self.bend('head', turn(Z, yaw * .3) @ turn(X, -head) @ turn(Y, -tilt))
        self.bend('jaw', turn(X, gape))

    def tail(self, lift=0., close=.75, sway=0.):
        self.bend('tail', turn(Z, sway) @ turn(X, lift))
        for i, angle in enumerate(TAIL_FAN):
            self.bend(f'tail_{i + 1:02d}', turn(Z, close * angle))

    def wing(self, side, fold=1., lift=0., sweep=0., twist=0., elbow=0., wrist=0., tip=0., fan=0.):
        """One wing: `fold` 0 spread to 1 folded; spread, its beat's lift, sweep back, leading edge down, elbow and
        wrist bent back, hand up and primaries fanned."""
        spread = Pose()
        h = turn(Z, sweep) @ turn(Y, -lift) @ turn(X, twist)
        f = h @ turn(Z, elbow)
        hand = f @ turn(Z, wrist) @ turn(Y, -tip)
        spread.set('humerus_l', h).set('forearm_l', f).set('hand_l', hand)
        for name in WING[3:]:
            i = int(name[-2:])
            if name.startswith('pri'):
                spread.set(f'{name}_l', hand @ turn(Z, fan * (i - 5.5)))
        mixed = spread.blend(FOLDED, fold) if fold > 0 else spread
        world = mixed.world()
        chest = self.whole('chest')
        for name in WING:
            q = world[f'{name}_l']
            s = mixed.shifts.get(f'{name}_l', Vector())
            if side == 'r':
                q, s = mirror(q), s * Vector((-1, 1, 1))
            self.p.turns[f'{name}_{side}'] = chest @ q
            self.p.shifts[f'{name}_{side}'] = chest @ s
            if f'{name}_l' in mixed.sizes:
                self.p.sizes[f'{name}_{side}'] = mixed.sizes[f'{name}_l']

    def leg(self, side, ankle, toe=(0, -1, -.12), curl=0.):
        """Reach the ankle to `ankle` and lay the toes along `toe`, curled by `curl`."""
        pelvis = self.whole('pelvis')
        at = heads(self.p)
        hip = at[f'shin_{side}']
        target = Vector(ankle)
        across = pelvis @ Vector(X)
        reach = target - hip
        length = min(max(reach.length, abs(SHIN - TARSUS) + .01), SHIN + TARSUS - .005)
        ahead = reach.normalized()
        # The ankle bends back, and up when the foot swings back behind the hip, where back alone gives no bend.
        back = pelvis @ Vector((0, 1, .6))
        pole = (back - ahead * ahead.dot(back)).normalized()
        cos = (SHIN ** 2 + length ** 2 - TARSUS ** 2) / (2 * SHIN * length)
        knee = hip + SHIN * (ahead * cos + pole * math.sqrt(max(0., 1 - cos * cos)))
        self.p.turns[f'shin_{side}'] = aim(f'shin_{side}', knee - hip, across, X)
        self.p.turns[f'tarsus_{side}'] = aim(f'tarsus_{side}', hip + ahead * length - knee, across, X)
        down = Vector((0, -.25, -1))
        toes = Vector(toe).normalized().lerp(down.normalized(), curl)
        self.p.turns[f'toes_{side}'] = aim(f'toes_{side}', toes, across, X)
        back_toe = (pelvis @ Vector((0, 1, -.3))).lerp(down, curl)
        self.p.turns[f'hallux_{side}'] = aim(f'hallux_{side}', back_toe, across, X)

    def legs(self, left, right, toe=(0, -1, -.12), curl=0.):
        self.leg('l', left, toe, curl)
        self.leg('r', right, toe, curl)

    def tuck(self, curl=.7, swing=0.):
        """Legs drawn back under the tail in flight, `swing` forward toward a grab."""
        pelvis = self.whole('pelvis')
        for side, sign in (('l', 1), ('r', -1)):
            rest = Vector((sign * .24, mix(.55, -.35, swing), mix(.62, .25, swing)))
            self.leg(side, self.at_pelvis(rest, pelvis), pelvis @ Vector((0, mix(1, -.4, swing), -.3)), curl)

    def at_pelvis(self, point, pelvis=None):
        """A point fixed to the hips, carried by their turn and shift."""
        pelvis = pelvis or self.whole('pelvis')
        joint = HEAD['pelvis'] + self.p.shifts.get('pelvis', Vector())
        return joint + pelvis @ (Vector(point) - HEAD['pelvis'])


def stand(b, pitch=8., lift=(0, 0, 0), roll=0., yaw=0.):
    b.lean(pitch, roll, yaw, lift)
    b.spine()


def feet(b, left=(0, 0, 0), right=(0, 0, 0), curl=0., yaw=0.):
    """Both feet on the ground at their stance, moved by (side, ahead, up)."""
    toe = turn(Z, yaw) @ Vector((0, -1, -.12))
    for side, sign, (sx, sy, sz) in (('l', 1, left), ('r', -1, right)):
        b.leg(side, Vector((sign * (STANCE.x + sx), STANCE.y - sy, STANCE.z + sz)), toe, curl)


def beat(phase, amp=38., base=4.):
    """A wingbeat's parts at `phase` (0 the top of the upstroke): lift, sweep, twist, elbow and wrist."""
    s, c = math.sin(TAU * phase), math.cos(TAU * phase)
    up = max(0., -s)
    return dict(lift=base + amp * c, sweep=-6 * s + 10 * up, twist=9 * s, elbow=22 * up, wrist=34 * up,
                tip=-6 * c, fan=.6 * max(0., s))


def wings(b, **kw):
    b.wing('l', **kw)
    b.wing('r', **kw)


# The clips. Each takes the Body and the tick and its clip's ticks.

def idle(b, t, n):
    breath = math.sin(TAU * t / n)
    stand(b, lift=(0, 0, .012 * breath))
    b.neck(lift=4 * breath, yaw=6 * math.sin(TAU * t / n * 2 + 1), head=2)
    b.tail(lift=2 * breath)
    wings(b, fold=1)
    feet(b)


def idle_look(b, t, n):
    look = 70 * (pulse(t, 8, 20, 32, 40) - pulse(t, 38, 48, 60, 72))
    stand(b)
    b.neck(lift=10 * pulse(t, 4, 16, 60, 74), yaw=look, tilt=-.25 * look)
    b.tail()
    wings(b, fold=1)
    feet(b)


def idle_stretch(b, t, n):
    # The eagle's stretch: one wing spread down and back over the leg on its side, stretched back with it.
    k = pulse(t, 8, 30, 56, 82)
    stand(b, pitch=8 - 6 * k, roll=-5 * k, lift=(-.05 * k, 0, 0))
    b.neck(lift=-8 * k, head=-4 * k, yaw=10 * k)
    b.tail(close=.75 - .7 * k, sway=10 * k)
    b.wing('l', fold=1 - .9 * k, lift=-30 * k, sweep=35 * k, wrist=10 * k, fan=.8 * k)
    b.wing('r', fold=1)
    b.leg('l', Vector((STANCE.x + .05 * k, STANCE.y + .5 * k, STANCE.z + .25 * k)), (0, -.2 - .8 * (1 - k), -1 + .9 * (1 - k)), curl=.5 * k)
    b.leg('r', Vector((-STANCE.x, STANCE.y, STANCE.z)))


def idle_rouse(b, t, n):
    # A rousing shake: the plumage lifted and shaken out from the head back.
    k = pulse(t, 4, 12, 44, 56)
    shake = math.sin(TAU * t / 5) * k
    stand(b, roll=5 * shake, lift=(0, 0, .02 * k))
    b.neck(lift=6 * k, yaw=14 * math.sin(TAU * t / 5 + 1.2) * k, tilt=8 * shake)
    b.tail(close=.75 - .5 * k, sway=8 * shake)
    wings(b, fold=1 - .12 * k, lift=8 * k + 4 * shake)
    feet(b)


def walk(b, t, n, stride=1.3, lift=.16, wingspread=0.):
    phase = t / n
    stance = .6
    lean = 12 if wingspread else 10
    bob = .03 * math.cos(TAU * phase * 2)
    stand(b, pitch=lean - 2 * math.cos(TAU * phase * 2), roll=5 * math.sin(TAU * phase), lift=(.04 * math.sin(TAU * phase), 0, -.02 + bob))
    b.spine(twist=4 * math.sin(TAU * phase))
    b.neck(lift=-4, reach=8 + 6 * math.cos(TAU * phase * 2), head=0)
    b.tail(lift=3 * math.sin(TAU * phase * 2), sway=-4 * math.sin(TAU * phase))
    if wingspread:
        wings(b, fold=1 - wingspread, lift=14 + 8 * math.sin(TAU * phase * 2), sweep=8, elbow=10, wrist=25)
    else:
        wings(b, fold=1)
    travel = stride * stance
    for side, sign, offset in (('l', 1, 0.), ('r', -1, .5)):
        p = (phase + offset) % 1
        if p < stance:
            ahead = travel / 2 - travel * p / stance
            up, curl = 0., 0.
        else:
            q = (p - stance) / (1 - stance)
            ahead = -travel / 2 + travel * ease(q)
            up, curl = lift * math.sin(math.pi * q), .55 * math.sin(math.pi * q)
        b.leg(side, Vector((sign * STANCE.x, STANCE.y - ahead, STANCE.z + up)), (0, -1, -.12), curl)


def run(b, t, n):
    walk(b, t, n, stride=2.4, lift=.26, wingspread=.45)


def turn_clip(b, t, n):
    stand(b, yaw=0)
    b.neck(yaw=12 * math.sin(math.pi * t / n), reach=4)
    b.tail(sway=-6 * math.sin(math.pi * t / n))
    wings(b, fold=1)
    lift_l = .14 * pulse(t, 0, 6, 6, 13)
    lift_r = .14 * pulse(t, 14, 20, 20, 27)
    feet(b, left=(0, 0, lift_l), right=(0, 0, lift_r), curl=0)


def attack(b, t, n):
    wind, strike = pulse(t, 0, 7, 7, 10), pulse(t, 7, 11, 13, 22)
    stand(b, pitch=8 + 6 * wind - 16 * strike, lift=(0, -.05 * strike, -.04 * strike))
    b.neck(lift=18 * wind - 26 * strike, reach=-8 * wind + 40 * strike, head=8 * wind - 22 * strike, gape=26 * wind + 12 * pulse(t, 9, 10, 10, 11))
    b.tail(lift=-8 * strike, close=.4)
    wings(b, fold=1 - .3 * wind - .2 * strike, lift=15 * wind)
    feet(b)


def call(b, t, n):
    k = pulse(t, 4, 14, 38, 52)
    cry = pulse(t, 12, 16, 34, 40)
    stand(b, pitch=8 + 14 * k)
    b.neck(lift=28 * k, reach=6 * k, head=25 * k + 3 * math.sin(t * 1.3) * cry, gape=34 * cry)
    b.tail(close=.75 - .6 * k, lift=-4 * k)
    wings(b, fold=1 - .35 * k, lift=26 * k, elbow=8 * k)
    feet(b)


def startled(b, t, n):
    k = pulse(t, 0, 5, 12, 28)
    stand(b, pitch=8 + 18 * k, lift=(0, .06 * k, .04 * k))
    b.neck(lift=20 * k, reach=-14 * k, head=10 * k, gape=14 * pulse(t, 1, 4, 8, 14))
    b.tail(close=.75 - .7 * k, lift=10 * k)
    wings(b, fold=1 - .65 * k, lift=34 * k, elbow=12 * k, wrist=20 * k)
    feet(b, curl=0)


def flinch(b, t, n):
    k = pulse(t, 0, 3, 5, 17)
    stand(b, pitch=8 + 8 * k, roll=-6 * k, lift=(0, .05 * k, -.02 * k))
    b.neck(lift=-12 * k, reach=-10 * k, yaw=-14 * k, gape=10 * k)
    b.tail(lift=8 * k)
    wings(b, fold=1 - .15 * k, lift=10 * k)
    feet(b)


def land(b, t, n):
    k = 1 - ease(min(1., max(0., (t - 2) / 20)))  # wings open as it lands, folded by tick 22
    absorb = pulse(t, 0, 4, 6, 18)
    stand(b, pitch=8 + 10 * k - 6 * absorb, lift=(0, 0, -.16 * absorb))
    b.neck(lift=-10 * absorb, reach=8 * absorb)
    b.tail(close=.75 - .7 * k, lift=10 * k)
    wings(b, fold=1 - .7 * k, lift=30 * k, elbow=10 * k, wrist=20 * k)
    feet(b)


def lying(b, t, depth, head=1., wings_open=.45, droop=-22, breath=0., gape=0.):
    """Down on its belly: legs folded under, wings drooped to the ground, the head on the ground."""
    stand(b, pitch=8 - 14 * depth, lift=(0, 0, -.42 * depth + .01 * breath))
    b.neck(lift=-30 * head * depth + 2 * breath, reach=10 * depth, head=-10 * head * depth, gape=gape, level=False)
    b.tail(close=.75 - .3 * depth, lift=-6 * depth)
    wings(b, fold=1 - (1 - wings_open) * depth, lift=droop * depth, elbow=6 * depth)
    pelvis = b.whole('pelvis')
    for side, sign in (('l', 1), ('r', -1)):
        folded_ankle = Vector((sign * .32, .25, .06))
        stance = Vector((sign * STANCE.x, STANCE.y, STANCE.z))
        b.leg(side, stance.lerp(folded_ankle, depth), (0, -1, -.12), .6 * depth)


def torpor_in(b, t, n):
    lying(b, t, pulse(t, 2, 40, 45))


def torpor_idle(b, t, n):
    lying(b, t, 1., breath=math.sin(TAU * t / n))


def torpor_eat(b, t, n):
    chew = pulse(t, 6, 14, 30, 40)
    lying(b, t, 1., head=1 - .7 * chew, gape=22 * chew * (.5 + .5 * math.sin(t * .9)))


def torpor_out(b, t, n):
    lying(b, t, 1 - pulse(t, 4, 50, 60), wings_open=.45 + .3 * pulse(t, 10, 30, 40, 55))


def death(b, t, n):
    # It sinks as torpor does, then rolls onto its left side, the right wing thrown up and over.
    k = pulse(t, 0, 28)
    roll = 38 * pulse(t, 18, 44)
    lying(b, t, k, wings_open=.4)
    b.lean(8 - 14 * k, roll, 0, (0, 0, -.42 * k))
    b.spine()
    b.neck(lift=-34 * k, reach=10 * k, yaw=-25 * k, level=False, gape=14 * k)
    b.tail(close=.4, lift=-6 * k)
    b.wing('l', fold=1 - .55 * k, lift=-18 * k)
    b.wing('r', fold=1 - .7 * k, lift=-10 * k + 30 * roll / 38, elbow=10 * k)
    pelvis = b.whole('pelvis')
    b.leg('l', b.at_pelvis((.3, .25, .45), pelvis), pelvis @ Vector((0, -1, -.4)), .8 * k)
    b.leg('r', b.at_pelvis((-.3, .2, .55), pelvis), pelvis @ Vector((0, -1, -.2)), .8 * k)


def carried(b, t, n):
    sway = math.sin(TAU * t / n)
    b.lean(-25, 6 * sway, 0, (0, 0, 0))
    b.spine(arch=-8)
    b.neck(lift=-45, reach=-10, head=-40, level=False, gape=8)
    b.tail(close=.2, lift=-14)
    wings(b, fold=.35, lift=-45 + 5 * sway, elbow=12, wrist=10)
    b.tuck(curl=.2, swing=.9)


def flight_body(b, phase, pitch=2., bob=.05, roll=0.):
    b.lean(pitch, roll, 0, (0, 0, -bob * math.cos(TAU * phase)))
    b.spine()
    b.neck(lift=-14, reach=4 * math.cos(TAU * phase), head=-pitch)


def fly(b, t, n, amp=38., base=4., pitch=2.):
    phase = t / n
    flight_body(b, phase, pitch)
    b.tail(close=-.05, lift=2 * math.sin(TAU * phase))
    wings(b, fold=0, **beat(phase, amp, base))
    b.tuck()


def fly_fast(b, t, n):
    phase = t / n
    flight_body(b, phase, -2, bob=.07)
    b.tail(close=.3)
    w = beat(phase, 46, 2)
    w['sweep'] += 8
    wings(b, fold=0, **w)
    b.tuck()


def glide(b, t, n, roll=0., side=0.):
    phase = t / n
    sway = math.sin(TAU * phase)
    flight_body(b, phase, 1, bob=.015, roll=roll + 2 * sway)
    b.tail(close=-.15, sway=3 * sway)
    for s, sign in (('l', 1), ('r', -1)):
        b.wing(s, fold=0, lift=6 + 2 * sway * sign + side * sign, tip=10, twist=1, fan=.4, sweep=2)
    b.tuck()


def bank(b, t, n, left):
    sign = 1 if left else -1
    glide(b, t, n, roll=28 * sign, side=-6 * sign)


def hover(b, t, n, roll=0.):
    phase = t / n
    b.lean(38, roll, 0, (0, 0, -.06 * math.cos(TAU * phase)))
    b.spine(arch=-6)
    b.neck(lift=-30, reach=10, head=-30)
    b.tail(close=-.3, lift=-22)
    w = beat(phase, 52, 10)
    w['sweep'] -= 18 * math.sin(TAU * phase)
    wings(b, fold=0, **w)
    b.tuck(curl=.3, swing=.55)


def strafe(b, t, n, left):
    hover(b, t % 45, 45, roll=14 if left else -14)


def stoop(b, t, n, fold=.62):
    phase = t / n
    b.lean(-8, 2 * math.sin(TAU * phase), 0, (0, 0, 0))
    b.spine()
    b.neck(lift=-20, reach=10, head=8)
    b.tail(close=.6)
    wings(b, fold=fold, lift=12 + 2 * math.sin(TAU * phase * 2), sweep=30, wrist=20)
    b.tuck(curl=.8)


def dive(b, t, n):
    # The stoop as the flight code plays it: folding by tick 18, held folded to 42, open again by 60.
    k = pulse(t, 0, 18, 42, 60)
    flight_body(b, t / 30 % 1, -8 * k, bob=0)
    b.tail(close=-.1 + .7 * k)
    w = beat(.5, 10, 4)
    w = {key: v * (1 - k) for key, v in w.items()}
    wings(b, fold=.75 * k, lift=w['lift'] + 12 * k + 2 * math.sin(t * .8) * k, sweep=30 * k, wrist=20 * k)
    b.tuck(curl=.7 + .1 * k)


def take_off(b, t, n):
    # Crouch and open the wings, spring as the first downstroke falls on tick 22, then climb on quick beats.
    crouch = pulse(t, 0, 12, 16, 22)
    opened = pulse(t, 4, 16)
    spring = pulse(t, 16, 22, 24, 34)
    air = pulse(t, 20, 40)
    b.lean(8 + 14 * crouch - 6 * spring + 4 * air, 0, 0, (0, 0, -.18 * crouch + .12 * spring))
    b.spine()
    b.neck(lift=12 * crouch - 14 * air, reach=4 + 6 * air)
    b.tail(close=.75 - .9 * opened, lift=-6 * air)
    if t < 18:
        w = dict(lift=4 + 48 * opened, sweep=-4 * opened, elbow=6 * opened, wrist=8 * opened)
    else:
        w = beat((t - 18) / 14 % 1, 50, 8)
    wings(b, fold=1 - opened, **w)
    if t < 24:
        feet(b, curl=.2 * spring)
    else:
        b.tuck(curl=.7 * air)


def alight(b, t, n):
    # Flare on spread wings swept forward, legs reaching, touch on tick 36, take the weight and fold.
    flare = pulse(t, 0, 16, 36, 44)
    touch = pulse(t, 34, 38, 40, 50)
    fold = pulse(t, 40, 58)
    b.lean(4 + 34 * flare - 8 * touch + 4 * (1 - flare) * fold, 0, 0, (0, 0, -.16 * touch))
    b.spine()
    b.neck(lift=-14 * (1 - flare) + 6 * flare, reach=6, head=-10 * flare)
    b.tail(close=-.35 * flare + .75 * fold, lift=-20 * flare)
    if t < 36:
        w = beat((t / 18) % 1, 36 + 14 * flare, 8)
        w['sweep'] -= 22 * flare
    else:
        # Out of the last beat, at the top of its upstroke on tick 36, into the folding wings.
        last, held = beat(0, 50, 8), dict(lift=30 * (1 - fold), elbow=10 * (1 - fold), wrist=20 * (1 - fold))
        last['sweep'] -= 22
        k = ease(min(1., (t - 36) / 6))
        w = {key: mix(last[key], held.get(key, 0.), k) for key in last}
    wings(b, fold=fold, **w)
    if t < 30:
        b.tuck(curl=.2 * (1 - flare), swing=.7 * flare)
    elif t < 36:
        # The feet reach from the tuck down to where they land, so touching down is no snap.
        reach, pelvis, swing = ease((t - 30) / 6), b.whole('pelvis'), .7 * flare
        for side, sign in (('l', 1), ('r', -1)):
            tucked = b.at_pelvis(Vector((sign * .24, mix(.55, -.35, swing), mix(.62, .25, swing))), pelvis)
            toe = (pelvis @ Vector((0, mix(1, -.4, swing), -.3))).normalized()
            stand = Vector((sign * STANCE.x, STANCE.y, STANCE.z))
            b.leg(side, tucked.lerp(stand, reach), toe.lerp(Vector((0, -1, -.12)).normalized(), reach))
    else:
        feet(b)


def attack_air(b, t, n):
    # The rake: both feet swing forward under the body and close on tick 18.
    phase = t / 20 % 1
    swing = pulse(t, 6, 16, 20, 34)
    closed = pulse(t, 17, 19)
    flight_body(b, phase, 2 + 24 * swing)
    b.tail(close=-.3 * swing, lift=-14 * swing)
    w = beat(phase, 40, 6)
    w['sweep'] -= 12 * swing
    wings(b, fold=0, **w)
    b.tuck(curl=.7 * (1 - swing) + .9 * closed * swing, swing=swing)


def grab(b, t, n):
    phase = t / 18 % 1
    swing = pulse(t, 2, 12)
    closed = pulse(t, 12, 15)
    flight_body(b, phase, 2 + 18 * swing * (1 - closed * .5))
    b.tail(close=-.3)
    wings(b, fold=0, **beat(phase, 44, 8))
    b.tuck(curl=.1 + .8 * closed, swing=swing * .85)


def carry(b, t, n):
    phase = t / n
    flight_body(b, phase, 6)
    b.tail(close=-.2)
    wings(b, fold=0, **beat(phase, 46, 8))
    b.tuck(curl=.9, swing=.85)


def release(b, t, n):
    phase = t / 20 % 1
    k = pulse(t, 2, 18)
    flight_body(b, phase, 6 - 4 * k)
    b.tail(close=-.2)
    wings(b, fold=0, **beat(phase, 42, 6))
    b.tuck(curl=.9 * (1 - pulse(t, 0, 4)) + .7 * k, swing=.85 * (1 - k))


def limp_air(b, t, n, spin=0.):
    phase = t / n
    b.lean(-12 + 6 * math.sin(TAU * phase), spin * 360 * phase, 0, (0, 0, 0))
    b.spine(arch=6)
    b.neck(lift=20 + 10 * math.sin(TAU * phase), reach=-12, head=10, level=False, gape=10)
    b.tail(close=.2, lift=14)
    wings(b, fold=.3, lift=38 + 12 * math.sin(TAU * phase * 2), elbow=14, wrist=20)
    b.tuck(curl=.2, swing=.5)


def swim(b, t, n, idle=False):
    phase = t / n
    s = math.sin(TAU * phase)
    b.lean(4, 2 * s, 0, (0, 0, -.55 + .015 * s))
    b.spine()
    b.neck(lift=10, reach=6, head=4)
    b.tail(close=.4, lift=8)
    if idle:
        wings(b, fold=.5, lift=-6 + 2 * s, elbow=8)
    else:
        wings(b, fold=.55, lift=-6 + 5 * s, sweep=-12 * math.cos(TAU * phase), elbow=6, wrist=4)
    for side, sign, offset in (('l', 1, 0.), ('r', -1, .5)):
        k = math.sin(TAU * (phase + offset))
        b.leg(side, b.at_pelvis((sign * .3, .2 + .18 * k, .3)), (0, -1 * k - .2, -.6), curl=.3 + .3 * k)


CLIPS = {
    'idle': (90, True, idle), 'idle_look': (75, False, idle_look), 'idle_stretch': (90, False, idle_stretch),
    'idle_rouse': (60, False, idle_rouse),
    'walk': (24, True, walk), 'run': (16, True, run), 'turn': (28, False, turn_clip),
    'attack': (24, False, attack), 'call': (54, False, call), 'startled': (30, False, startled),
    'flinch': (18, False, flinch), 'land': (24, False, land),
    'torpor_in': (45, False, torpor_in), 'torpor_idle': (90, True, torpor_idle), 'torpor_eat': (45, False, torpor_eat),
    'torpor_out': (60, False, torpor_out), 'death': (60, False, death), 'carried': (40, True, carried),
    'swim': (36, True, swim), 'swim_idle': (60, True, lambda b, t, n: swim(b, t, n, idle=True)),
    'fly': (36, True, fly), 'fly_fast': (24, True, fly_fast), 'glide': (90, True, glide),
    'hover': (45, True, hover), 'dive': (60, False, dive), 'fall': (30, True, stoop),
    'bank_l': (90, True, lambda b, t, n: bank(b, t, n, True)), 'bank_r': (90, True, lambda b, t, n: bank(b, t, n, False)),
    'strafe_l': (90, True, lambda b, t, n: strafe(b, t, n, True)),
    'strafe_r': (90, True, lambda b, t, n: strafe(b, t, n, False)),
    'take_off': (60, False, take_off), 'alight': (60, False, alight),
    'attack_air': (40, False, attack_air), 'grab': (30, False, grab), 'carry': (36, True, carry),
    'release': (20, False, release),
    'torpor_fall': (40, True, limp_air), 'death_air': (40, True, lambda b, t, n: limp_air(b, t, n, spin=1)),
}
# Clips the game lays over another, adding each bone's turn to the turn it has: each is keyed as its change from the
# pose it plays over, and only on the bones it moves. The wings are left out: a folded or beating wing beneath them
# turned again folded twice, the tips crossing over the head.
NECK = {'spine', 'chest', 'neck_1', 'neck_2', 'neck_3', 'head', 'jaw', 'tail'}
LEGS = {f'{b}_{s}' for b in ('thigh', 'shin', 'tarsus', 'toes', 'hallux') for s in 'lr'}
LAYERS = {'flinch': ('idle', NECK), 'torpor_eat': ('torpor_idle', NECK - {'spine', 'chest', 'tail'}),
          'attack_air': ('fly', NECK | LEGS), 'grab': ('fly', NECK | LEGS)}
# Clips that lie on the ground: each frame is lowered or raised until the skin's lowest point meets it.
GROUNDED = {'torpor_in', 'torpor_idle', 'torpor_eat', 'torpor_out', 'death'}


def pose_at(name, t):
    n, _, make = CLIPS[name]
    b = Body()
    make(b, t, n)
    return b.p


def floor(arm, body):
    bpy.context.view_layer.update()
    posed = body.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = posed.to_mesh()
    low = min(v.co.z for v in mesh.vertices)
    posed.to_mesh_clear()
    return low


def build():
    arm = bpy.data.objects['argentavis']
    body = next(c for c in arm.children if c.type == 'MESH')
    arm.animation_data_create()
    for name, (n, loop, _) in CLIPS.items():
        arm.animation_data.action = bpy.data.actions.new(name)
        arm.animation_data.action.use_fake_user = True
        last = n if loop else n - 1
        for t in range(last + 1):
            p = pose_at(name, t % n if loop else t)
            if name in LAYERS:
                under, bones = LAYERS[name]
                apply_layer(arm, p, pose_at(under, 0), bones, t)
                continue
            if name in GROUNDED:
                apply(arm, p)
                drop = floor(arm, body)
                p.shifts['pelvis'] = p.shifts.get('pelvis', Vector()) - Vector((0, 0, drop))
            apply(arm, p, frame=t)
        arm.animation_data.action = None
    apply(arm, Pose())
    bpy.context.scene.frame_set(0)


if __name__ == '__main__':
    build()
