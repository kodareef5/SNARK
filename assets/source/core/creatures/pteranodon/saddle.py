from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from trail_tack import Trail

s = Trail('pteranodon_model', 'chest', 'pteranodon_saddle', (0,1.,-.2), .777, light=True)
s.skirt(.295,1.14, sweep=.24, slope=.134)
s.belt(.062,.059,.626, ellipse=(.142,.207,.768))
s.bow((.17,1.232,.109),.91)
s.irons((.31,.456,.347), (.089,1.,-.046), (.235,.93,.252))
s.finish()
