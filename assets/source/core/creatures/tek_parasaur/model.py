"""Build the fitted Tek Parasaur on the measured armature."""
from pathlib import Path
import runpy

folder = Path(__file__).resolve().parent
runpy.run_path(str(folder.parent / 'scan_refit' / 'model.py'))['build'](folder)
