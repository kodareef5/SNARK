"""A dipped skirt follows the shell between the forward legs and the eyes."""
from math import sin, cos
from trail_tack import Trail

s = Trail('karkinos_body', 'shell', 'tack', (0, 4.346, .646), 3.762)
s.skirt(.475, 1.14, sweep=-.072, slope=-.221, follow_rise=True)
s.belt(.43, .119, .887, rake=.033, clearance=.017)
s.bow((.172, 4.53, .939), 4.135, .019, (-.075, .08))
s.irons((.642, 4.009, 1.032), (.218, 4.289, .791), (.557, 4.236, .879))


def cantle(u, v, depth):
    a = 2*u-1
    return (.32*a, 4.331+.155*v-.051*a*a, .31+.072*a*a-.054*v+depth)


def welt(row, angle):
    x, y, z = cantle(row, 1, .024)
    return x, y+.021*cos(angle), z+.021*sin(angle)


s.panel('tree', cantle, 10, 4, .049)
s.loft('welt', [i/12 for i in range(13)], 8, welt)
s.finish()
