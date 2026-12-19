from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from trail_tack import Trail

s = Trail('argentavis_body', 'chest', 'argentavis_tack', (0,1.50,.25), 1.12, light=True)
s.skirt(.425,.95, sweep=.16, slope=.101)
s.belt(.641,.097,.58, ellipse=(.484,.49,.99))
s.bow((.16,1.739,.55),1.418)
s.irons((.546,1.101,.806), (.126,1.491,.47), (.485,1.429,.731))
s.finish()
