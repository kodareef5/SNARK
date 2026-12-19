from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from trail_tack import Trail

s = Trail('Plumage', 'Torso', 'raptor_saddle', (0,1.233,.326), .91, scale=.28, light=True)
s.skirt(.304,1.30, sweep=-.05, slope=.054)
s.belt(.436,.069,.99)
s.bow((.17,1.435,.573),1.129)
s.irons((.554,.779,.721), (.116,1.19,.468), (.472,1.143,.64))
s.finish()
