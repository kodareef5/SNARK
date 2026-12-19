"""Aim a sprawled foreleg and a jointed hind leg at their planted contacts."""
from math import cos, pi, radians, sin, sqrt
from rig import AT, B
from theropod_clips import ease, pulse, turn


def step(gait, t, i, height):
    phase = (t-gait['plant'][i]) % 1
    duty, span = gait['duty'], gait['stride']
    u = max(0, (phase-duty)/(1-duty))
    arc = sin(pi*u)
    # Limit the backswing on short legs after the foot breaks contact.
    k = min(1, .35/(span*(1-duty)))
    z = span*(.5*duty-phase+ease(u))+(1-k)*span*(1-duty)*sin(2*pi*u)/(2*pi)
    lift = height*arc**1.17
    toe = -24*pulse(u, 0, .37, .68)+14*pulse(u, .53, .83, 1)
    return z, lift, toe


def plant(p, side, s, fore, flare, travel=0, lift=0, toe=0):
    chain = ['arm', 'forearm', 'hand'] if fore else ['thigh', 'shank', 'hock', 'toes']
    upper, lower, end, *toes = [name+'_'+side for name in chain]
    root = p.rot['pelvis']
    joint = AT['pelvis']+p.shift
    if fore:
        joint += root @ (AT['chest']-AT['pelvis'])
        root = root @ p.rot['chest']
    joint += root @ (AT[upper]-AT['chest' if fore else 'pelvis'])
    a, b = AT[lower]-AT[upper], AT[end]-AT[lower]
    line = AT[toes[0] if toes else end]+B((0, lift, travel))-joint
    pole = B((s*flare, 0, -1 if fore else 1))
    if toes:
        c = AT[toes[0]]-AT[end]
        axis = line.normalized()
        hinge = B((0, 0, 1))
        forward = (hinge-axis*axis.dot(hinge)).normalized()
        limit = (line.length_squared+c.length_squared-(a.length+b.length-.001)**2)/(2*line.length*c.length)
        k = min(1, max(cos(radians(16+50*lift)), limit))
        shin = (axis*k+forward*sqrt(max(0, 1-k*k)))*c.length
        ankle = c.rotation_difference(shin)
        p.rot[toes[0]] = ankle.inverted() @ turn(toe)
        line -= shin
    else:
        ankle = turn(toe)
    axis = line.normalized()
    length = min(line.length, a.length+b.length-.001)
    along = (a.length_squared-b.length_squared+length**2)/(2*length)
    knee = axis*along+(pole-axis*pole.dot(axis)).normalized()*sqrt(max(0, a.length_squared-along**2))
    first, second = a.rotation_difference(knee), b.rotation_difference(axis*length-knee)
    p.rot[upper] = root.inverted() @ first
    p.rot[lower] = first.inverted() @ second
    p.rot[end] = second.inverted() @ ankle
