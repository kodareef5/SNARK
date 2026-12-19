from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from trail_tack import Trail

s = Trail('Triceratops', 'chest', 'trike_saddle', (0,3.135,-.25), 2.05, compact=True)
s.skirt(.621,1.06, sweep=-.075, slope=-.146)
s.belt(-.433,.135,.76)
s.bow((.19,3.445,.02),2.979,.017,(-.12,.13))
s.irons((.468,2.805,.26), (.14,3.092,-.065), (.409,3.018,.191), (.15,.13))
s.finish()
