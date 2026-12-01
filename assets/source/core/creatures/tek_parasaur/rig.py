"""Use the Parasaur's exact joint rest transforms for both variants."""
from pathlib import Path
import runpy
import sys

parent = Path(__file__).resolve().parent.parent / 'parasaur'
sys.path.append(str(parent))
runpy.run_path(str(parent / 'rig.py'), run_name='__main__')
