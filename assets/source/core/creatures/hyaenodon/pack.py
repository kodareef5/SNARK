"""Pair of lined leather panniers with brass press studs."""
from math import cos, sin, copysign
from pathlib import Path
import sys

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from trail_tack import Trail

s = Trail('hyaenodon_body','chest','tack',(0,.769,-.018),.505,name='pack',light=True)
s.skirt(.20,1.35,slope=.15,follow_rise=True)
for centre in (-.117,.078):
    s.belt(centre,.053,1.02,clearance=.012)


def rounded(v):
    return copysign(abs(v)**.38,v)


for side in (1,-1):
    def bag(row,a):
        y,w,h = row
        return side*(.253+w*rounded(cos(a))), y, -.022+h*rounded(sin(a))
    s.loft('tree',[(.389,.042,.126),(.411,.073,.152),(.55,.078,.157),(.607,.058,.140)],12,bag)

    def flap(u,v,d):
        a = 2*u-1
        x = .232+.107*min(1,2.25*v)-.018*a*a-d
        y = .628-.099*max(0,(v-.37)/.63)**2+.026*a*a*v-d*(1-v)
        return side*x,y,-.022+.154*a*(1-.14*v**4)
    s.panel('fender',flap,6,5,.014)

    for z in (-.105,.061):
        def strap(u,v,d):
            return side*(.346-d-.014*(v-.5)**2), .482+.093*v, z+.038*(u-.5)
        s.panel('girth',strap,1,3,.014)
        def stud(row,a):
            x,r = row
            return side*x,.521+r*cos(a),z+r*sin(a)
        s.loft('bronze',[(.342,.012),(.351,.014),(.358,.008)],8,stud)
s.finish()
