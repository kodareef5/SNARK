"""Close the painted castings on the measured Parasaur armature."""
import os
from pathlib import Path
import runpy
import subprocess
from tempfile import TemporaryDirectory

folder = Path(__file__).resolve().parent
python = os.environ.get('SNARK_ART_PYTHON') or Path.home() / '.venvs/snark-art/bin/python'
with TemporaryDirectory() as work:
    subprocess.run([python, '-I', '-B', folder / 'cast_parasaur.py', work], check=True)
    runpy.run_path(str(folder.parent / 'scan_refit' / 'model.py'))['build'](folder, Path(work))
