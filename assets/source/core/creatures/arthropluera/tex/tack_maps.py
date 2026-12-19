"""Fit the leather atlas to the brass-edged chest plates."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))
from castoroides.tex import tack_maps as leather

leather.COLORS.update({
    'quilt': (67, 38, 30),
    'seat': (93, 45, 27), 'fender': (103, 48, 23),
    'bronze': (213, 153, 76), 'iron': (64, 68, 72),
})

if __name__ == '__main__':
    leather.HERE = HERE
    leather.make(fitted=True)
