"""Stitch the shell leather and press a scute into each skirt."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))
from castoroides.tex import tack_maps as leather

leather.HERE = HERE
leather.COLORS.update({
    'quilt': (42, 93, 78), 'skirt': (96, 48, 29), 'seat': (137, 71, 38),
    'fender': (81, 42, 27), 'bronze': (187, 142, 85), 'iron': (52, 63, 68),
})

if __name__ == '__main__':
    leather.make(fitted=True, prefix='turtle_saddle')
