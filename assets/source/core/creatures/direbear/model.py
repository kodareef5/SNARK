"""Bind the fitted skin to its woodland skeleton."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'woodland'))
from model import make

make()
