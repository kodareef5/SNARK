"""Russet racing hide, blue-black wool and a chased feather in the skirt."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))
from field_leather import leather, tooling

leather.COLORS.update({
    'quilt': (29, 52, 65), 'skirt': (91, 45, 28), 'seat': (122, 69, 39),
    'tree': (62, 31, 21), 'fender': (119, 58, 34), 'iron': (55, 63, 68),
    'bronze': (186, 135, 78),
})
leather.HERE = HERE
cut = leather.pattern


def emboss(name, w, h, rng):
    maps = cut(name, w, h, rng)
    return tooling(maps, True) if name == 'skirt' else maps


leather.pattern = emboss
leather.make()
