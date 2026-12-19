from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from trail_tack import Trail

s = Trail('brachio_body', 'spine', 'brachio_tack', (0,5.57,-.58), 3.79)
s.skirt(.662,.712, sweep=.166, slope=.336, reach=.726, follow_rise=True)
s.belt(-.812,.141,.526,.068)
s.bow((.16,5.865,-.29),5.621)
s.irons((.68,5.34,-.53), (.135,5.612,-.493), (.384,5.611,-.409), (.108,.112))
s.finish()
