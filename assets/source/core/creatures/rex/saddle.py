from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from trail_tack import Trail

s = Trail('rex_body', 'spine', 'rex_saddle', (0,5.025,1.), 3.776)
s.skirt(.675,.72, sweep=.212, slope=.147, reach=.664)
s.belt(1.47,.156,.492,.125, clearance=.035)
s.bow((.23,5.203,1.37),4.89,.027,(-.12,.13), right=(.23,5.192,1.37))
s.irons((.711,4.773,1.27), (.135,5.003,1.162), (.47,4.971,1.371), (.115,.115))
s.finish()
