from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from trail_tack import Trail


def build():
    s = Trail('parasaur_model', 'pelvis', 'parasaur_tack', (0,3.038,-.06), 2.085)
    s.skirt(.498,1.162, sweep=-.095, slope=-.132)
    s.belt(-.32,.086,.921)
    s.belt(.21,.086,.921)
    s.bow((.185,3.338,.21),2.903,.019,(-.06,.08))
    s.irons((.432,2.363,.06), (.109,3.018,.02), (.483,2.92,.094), (.08,.09), right=(.431,2.363,.06))
    s.finish()


if __name__ == '__main__':
    build()
