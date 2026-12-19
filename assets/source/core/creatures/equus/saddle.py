"""A close-cut riding saddle with a sculpted cantle, fitted girth and brass stirrups."""
from pathlib import Path
import sys
from math import sin,cos,pi
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from trail_tack import Trail

s = Trail('equus_body','chest','tack',(0,2.015,-.16),1.466,compact=True)
s.skirt(.447,1.215,sweep=-.039,slope=-.025,follow_rise=True)
s.belt(.024,.122,.906,rake=.029,clearance=.01)
s.bow((.168,2.224,.133),1.964,.017,(-.075,.08))
s.irons((.558,1.409,.196),(.245,1.917,.057),(.515,1.827,.104),(.083,.106))


def cantle(u,v,depth):
    a = 2*u-1
    width = .307-.012*cos(pi*v)
    return (width*a,1.939+.176*v-.112*a*a+.016*cos(2*pi*u),
            -.502+.09*a*a-.032*v+depth)


s.panel('tree',cantle,10,4,.047)


def welt(row,a):
    u,r = row
    x,y,z = cantle(u,1,.022)
    return (x,y+r*cos(a),z+r*sin(a))


s.loft('welt',[(i/12,.021) for i in range(13)],8,welt)
s.finish()
