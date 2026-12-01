"""Weight shifts and planted contacts for the Parasaur's two standing movements."""
from functools import lru_cache
from math import pi, sin, sqrt
import bpy


def phase(t, start, end):
    f = max(0, min(1, (t - start) / (end - start)))
    return f * f * (3 - 2 * f)


def hold(t, a, b, c, d):
    return phase(t, a, b) * (1 - phase(t, c, d))


@lru_cache(maxsize=1)
def lying_pose(p):
    p.recumbent(0, 1, 0)
    local = {name: p.G[p.PARENT[name]].inverted() @ value for name, value in p.G.items() if p.PARENT[name]}
    drop = -(p.REST['pelvis'] @ p.R.pose.bones['pelvis'].location).z
    bpy.context.view_layer.update()
    posed = {bone.name: bone.head.copy() for bone in p.R.pose.bones}
    return drop, local, p.G.copy(), posed


def wake(t, p):
    drop, lying, initial, posed = lying_pose(p)
    right = phase(t, .13, .49)
    brace = hold(t, .24, .49, .64, .89)
    push = phase(t, .48, .87)
    steady = hold(t, .66, .81, .84, 1)
    alert = hold(t, 0, .18, .55, .93)
    p.root((drop - .075 * right) * (1 - push) + .024 * push - .13 * hold(t, .19, .40, .52, .67),
           2.4 * (1 - right) - 9.5 * brace + 3.5 * steady,
           76 * (1 - right) - 3.6 * brace + 1.6 * steady,
           sway=.21 * right * (1 - push) - .036 * steady,
           forward=.10 * brace - .10 * steady)
    # The head turns toward the horizon while the ribcage is still on its side.
    for name, pitch, roll in [('chest', 1.5, 0), ('neck_1', 8.5, 12), ('neck_2', 9, 19), ('skull', 6.5, 10)]:
        resting = lying[name].slerp(p.rot(), right)
        world = p.G[p.PARENT[name]] @ resting
        p.absolute(name, p.rot(-pitch * alert, roll=-roll * (1 - right) * alert) @ world)
    p.turn('jaw', 1.8 * (1 - right) + .65 * right)
    p.tail(t, .23 + .15 * push, 4.4 * (1 - right), 1.6 * brace)
    # The upper hand reaches across first. The lower leg comes free as the animal rolls onto its breast.
    for side, hind, start, plant, step in [
        ('l', False, .10, .38, .64), ('r', False, .22, .50, .73),
        ('l', True, .25, .53, .76), ('r', True, .32, .62, .85),
    ]:
        wake_limb(p, side, hind, initial, posed, phase(t, start, plant), phase(t, step, step + .13),
                  p.pulse(t, step, step + .065, step + .13), -19 * (1 - push))


def wake_limb(p, side, hind, initial, posed, reach, settle, pick, ankle):
    sign = 1 if side == 'l' else -1
    offset = .21 if hind else .24
    across = .06 * sign
    names = ['thigh', 'shank', 'hock', 'toes'] if hind else ['upper_arm', 'forearm', 'manus']
    bones = [name + '_' + side for name in names]
    foot = bones[-1]
    rest = [p.R.data.bones[name].head_local for name in bones]
    pad = p.vec((0, -.118, .193) if hind else (0, -.184, .102))
    foot_q = initial[foot].slerp(p.rot(), reach)
    start_pad = posed[foot] + initial[foot] @ pad
    stand_pad = rest[-1] + pad + p.vec((across * (1 - settle), .105 * pick, offset * (1 - settle)))
    target = start_pad.lerp(stand_pad, reach) - foot_q @ pad
    target += p.vec((0, .085 * sin(pi * reach) ** 2, 0))
    if hind:
        ankle_q = initial[bones[2]].slerp(p.rot(ankle), reach)
        target -= ankle_q @ (rest[3] - rest[2])
    # The folded limb supplies its bend plane and twist while the foot crosses to its mark.
    start = p.origin(bones[0])
    axis = (target - start).normalized()
    pole = (posed[bones[1]] - posed[bones[0]]).lerp(p.vec((.08 * sign, 0, 1 if hind else -1)), reach)
    pole = (pole - axis * pole.dot(axis)).normalized()
    first = (rest[1] - rest[0]).length
    second = (rest[2] - rest[1]).length
    length = min(first + second - .0001, max(abs(first - second) + .0001, (target - start).length))
    along = (first * first - second * second + length * length) / (2 * length)
    mid = start + axis * along + pole * sqrt(max(0, first * first - along * along))
    for j, direction in enumerate([mid - start, target - mid]):
        guide = initial[bones[j]].slerp(p.rot(), reach)
        align = (guide @ (rest[j + 1] - rest[j])).normalized().rotation_difference(direction.normalized())
        p.absolute(bones[j], align @ guide)
    if hind:
        p.absolute(bones[2], ankle_q)
    p.absolute(foot, foot_q)


def browse(t, p):
    weight = hold(t, .02, .27, .76, .97)
    rise = hold(t, .16, .45, .66, .88)
    gather = p.pulse(t, .02, .15, .36)
    catch = p.pulse(t, .76, .89, .99)
    mouth = p.pulse(t, .46, .51, .56) + .70 * p.pulse(t, .56, .60, .66)
    p.root(.024 + .15 * gather + .115 * rise + .10 * catch, -31 * rise + 2.2 * gather,
           roll=1.5 * gather - .9 * catch, sway=-.040 * gather + .042 * catch,
           forward=-.36 * weight)
    p.turn('chest', -3.5 * rise + 1.2 * catch)
    p.turn('neck_1', -6.2 * weight, 2.1 * rise)
    p.turn('neck_2', -7 * weight - 1.4 * mouth, 5.2 * rise)
    p.turn('skull', 13.5 * rise + 4.2 * mouth, 2.4 * rise)
    p.turn('jaw', .65 + 9.4 * mouth)
    # The tail counter-rotates as the chest pitches up over the hind feet.
    for i, counter in enumerate([12, 6, 4, 3, 2]):
        p.turn('tail_' + str(i + 1), counter * rise - .8 * gather, -.45 * rise)
    for side, lag in [('l', 0), ('r', .026)]:
        p.support(side, True, ankle_pitch=-10 * weight)
        hand = hold(t, .146 + lag, .405 + lag, .665 + lag, .905 + lag)
        p.support(side, False, step=-.38 * hand, lift=1.18 * hand, foot_pitch=33 * hand)
