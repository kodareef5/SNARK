from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from trail_tack import Trail

s = Trail('stego_body', 'chest', 'stego_riding', (0,2.33,1.17), 1.51, name='stego_saddle')
s.skirt(.416,.956, sweep=.13, slope=-.412)
s.belt(1.081,.098,.592,-.031, clearance=.009)
s.bow((.17,2.64,1.44),2.097,.018,(-.11,.11))
s.irons((.29,1.765,1.6005), (.145,2.227,1.312), (.373,2.162,1.513), (.115,.10))
s.finish()
