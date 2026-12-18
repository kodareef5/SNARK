"""Keep the seat fittings on the trail saddle pattern. Cut a second strip for the medical kit."""
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from castoroides.tack import CUT as TRAIL, SIZE, BORDER

CUT = {**TRAIL, 'bronze': (512, 800, 144, 112), 'iron': (656, 800, 112, 112),
       'linen': (512, 912, 154, 112), 'bottle': (666, 912, 102, 112)}


def uv(piece, u, v):
    x, y, w, h = CUT[piece]
    return ((x+BORDER+u*(w-2*BORDER))/SIZE, 1-(y+BORDER+v*(h-2*BORDER))/SIZE)
