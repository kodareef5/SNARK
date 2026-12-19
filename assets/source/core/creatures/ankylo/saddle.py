"""Seat the miner over the shell between the two channels in the spike rows."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from field_skirts import escutcheon, make

make(HERE, escutcheon)
