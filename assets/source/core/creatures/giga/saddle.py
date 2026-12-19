"""The rider sits in the dip behind the neck with both boots braced wide."""
from math import sin, cos
from trail_tack import Trail

s = Trail('giga_body', 'chest', 'tack', (0, 6.928, 3.04), 5.1)
s.skirt(.612, .711, sweep=-.104, slope=.029, follow_rise=True)
s.belt(2.653, .173, .462, rake=-.25, clearance=.018)
s.bow((.179, 7.134, 3.331), 6.843, .019, (-.075, .08))
s.irons((.681, 6.584, 3.321), (.264, 6.849, 3.143), (.605, 6.794, 3.196))


def cantle(u, v, depth):
    a = 2*u-1
    return (.332*a, 6.837+.205*v-.127*a*a, 2.675+.118*a*a-.039*v+depth)


def welt(row, angle):
    x, y, z = cantle(row, 1, .024)
    return x, y+.024*cos(angle), z+.024*sin(angle)


s.panel('tree', cantle, 10, 4, .049)
s.loft('welt', [i/12 for i in range(13)], 8, welt)
s.finish()
