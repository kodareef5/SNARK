"""Fit the broad western skirt behind the shoulders."""
from pathlib import Path
import sys

here = Path(__file__).resolve().parent
sys.path.insert(0, str(here.parent))
from field_tack import make

make(here)
