"""Rebuild from the installed voices and the footfall recipe."""

from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]/'baryonyx/sound'))
from remix import remix

if __name__ == '__main__':
    remix(HERE)
