"""Check glass, inlaid circuits and untouched body faces in a two-row glTF texture."""

from io import BytesIO
from pathlib import Path
import sys
import unittest

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'assets/source/core/creatures/tek_stego'))
from plate_regions import plate_regions


class PlateRegions(unittest.TestCase):
    def test_glass_and_its_bevel_share_a_region_beside_the_frame_and_circuit(self):
        pixels = np.array([[(0, 65, 95), (8, 195, 252)], [(64, 65, 74), (22, 23, 22)]], 'u1')
        encoded = BytesIO()
        Image.fromarray(pixels).save(encoded, format='PNG')
        centers = np.array([[0, .47], [0, .47], [.067, .39], [0, .47], [0, .47], [-.046, .391]])
        xy = centers[:, None, :] + [[0, 0], [.0001, 0], [0, .0001]]
        points = np.column_stack([xy.reshape(-1, 2), np.zeros(18)]).astype('f4')
        texture_points = [[.25, .25], [.75, .25], [.75, .25], [.25, .75], [.25, .25], [.75, .25]]
        scan = dict(tri=np.arange(18).reshape(-1, 3), points=points,
                    images={'base': encoded.getvalue()}, uv=np.repeat(texture_points, 3, axis=0))
        labels = plate_regions(scan, [1, 1, 1, 1, -1, 1])
        self.assertEqual(labels.tolist(), [3, 3, 4, 0, 255, 0])


if __name__ == '__main__':
    unittest.main()
