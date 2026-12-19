"""Keep the stippled shell, ivory fluting and dark hooked tips under the dyes."""
from pathlib import Path
import sys
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from giga.bake import transfer


def pigment(p, rgb, ramp):
    x, y, z = p.T
    r = abs(x)
    red, green, blue = rgb.T
    light = .31*red+.56*green+.13*blue
    edge = ramp(.076, .151, red-blue)*ramp(.306, .461, light)
    arm = ramp(1.1, 1.61, z)*ramp(2.89, 2.33, r)
    fingers = ramp(5.12, 5.78, z)*ramp(.41, .21, light)
    legs = ramp(1.27, 1.72, r)
    belly = ramp(3.93, 3.52, y)*ramp(1.61, 1.22, r)
    eye = ramp(.186, .061, np.hypot(r-.43, y-3.72))*ramp(.89, 1.28, z)
    return 1-eye, [(3, fingers, .65), (1, edge, .71), (2, arm, .72), (5, belly, .69),
                   (4, legs, .63), (0, 1, .76)]


if __name__ == '__main__':
    transfer(HERE, pigment, lambda p: (p-[0, 2.9, 0])/[1.45, .81, 1.55])
