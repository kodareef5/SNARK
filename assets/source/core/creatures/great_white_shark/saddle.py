from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from trail_tack import Trail

s = Trail('great_white_body', 'chest', 'shark_tack', (0,1.7473,.995), 1.15)
s.skirt(.362,1.248, sweep=.19, slope=-.115)
s.belt(1.183,.112,.863,.107)


# The folded rider rests on a sprung hide bridge between the seat and the fork.
# Forward position, crown height and half-width at each rib.
bridge = [
    (1.066, 1.734, .076), (1.124, 1.765, .107), (1.198, 1.802, .128),
    (1.25, 1.831, .146), (1.3, 1.854, .164), (1.353, 1.861, .176),
    (1.414, 1.865, .169), (1.508, 1.819, .142), (1.632, 1.723, .113),
    (1.743, 1.654, .145), (1.815, 1.637, .194),
]


def fairing(u, v, depth):
    z, y, width = bridge[round(u*(len(bridge)-1))]
    a = 2*v-1
    return (a*width, y-depth-(.027+.024*(1-u))*a*a, z)


s.panel('fender', fairing, len(bridge)-1, 6, .044, 'tree')
s.bow((.265,1.825,1.795),1.387,.019,(-.089,.085))
s.irons((.525,1.33,.638), (.146,1.702,.887), (.455,1.648,.66), (.08,.12))
s.finish()
