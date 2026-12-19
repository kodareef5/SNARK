from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from trail_tack import Trail

s = Trail('spino_body', 'neck_1', 'spino_tack', (0,3.32,3.47), 2.54)
s.skirt(.242,1.243, sweep=-.285, slope=.122, peak=.047)
s.belt(3.432,.081,.83,-.057)
s.bow((.17,3.59,3.697),3.235)
s.irons((.563,2.699,3.711), (.13,3.279,3.591), (.456,3.09,3.667))
s.finish()
