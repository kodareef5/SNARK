"""Restore the armature-free GLB's scalar rig hints as Blender vertex groups."""

import importlib.util
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('pitbull_body_io', HERE.parent / 'pitbull/load_body.py')
body_io = importlib.util.module_from_spec(spec)
spec.loader.exec_module(body_io)


def load(path=None):
    return body_io.load(path or HERE / 'body.glb')
