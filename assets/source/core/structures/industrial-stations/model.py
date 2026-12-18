"""Industrial stations centred in their existing placement boxes."""

from pathlib import Path
import sys

parent = Path(__file__).resolve().parent
sys.path[:0] = [str(parent), str(parent.parent.parent / "items")]

from hand_geometry import Prop
from furnace import build_forge
from heat import cooker_industrial, grinder
from secure import chemistry_bench
from vault import vault
from utilities import air_conditioner, generator, refrigerator

SWATCHES = {
    "blued": (0.46, (53, 66, 75)),
    "steel": (0.24, (150, 152, 156)),
    "iron": (0.16, (92, 98, 110)),
    "satin": (0.32, (136, 135, 129)),
    "lockwork": (1, (57, 64, 66)),
    "enamel": (0.38, (101, 117, 104)),
    "cream": (0.38, (200, 200, 196)),
    "polymer": (0.16, (46, 36, 32)),
    "glass": (0.18, (60, 110, 170)),
}

for build in (generator, refrigerator, air_conditioner, grinder, vault, chemistry_bench, cooker_industrial):
    for level in range(4):
        prop = Prop(level, SWATCHES)
        build(prop)
        prop.build(build.__name__)

build_forge()
