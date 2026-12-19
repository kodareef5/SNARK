from pathlib import Path
import sys
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
SPECIES = HERE.name
from theropod_rig import B, joints
PARENT = {name: parent for name, parent, _ in joints(SPECIES)}
AT = {name: B(point) for name, _, point in joints(SPECIES)}
