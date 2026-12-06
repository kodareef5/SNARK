"""Build the fitted Trike on the native armature."""
from pathlib import Path
import runpy

folder = Path(__file__).resolve().parent
runpy.run_path(str(folder.parent / 'scan_refit' / 'model.py'))['build'](folder)
