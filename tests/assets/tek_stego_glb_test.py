"""Verify the reusable high surface with the same reader that opened the scan."""

from io import BytesIO
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2] / 'assets/source/core/creatures'
sys.path[:0] = [str(ROOT / 'scan_refit'), str(ROOT / 'tek_stego')]
from source import read_glb
from plate_glb import write_glb


class PlateGlb(unittest.TestCase):
    def test_editable_triangles_and_embedded_maps_round_trip_byte_for_byte(self):
        mesh = dict(points=np.array([[0, 0, 0], [1, 0, 0], [0, 2, 0]], 'f4'),
                    normals=np.array([[0, 0, 1]] * 3, 'f4'),
                    uv=np.array([[.25, 1], [.5, .25], [.75, 0]], 'f4'),
                    tri=np.array([[0, 1, 2]], 'i4'))
        images = {}
        for role, colour in [('base', '#123456'), ('packed', '#ffffff'), ('normal', '#8080ff')]:
            encoded = BytesIO()
            Image.new('RGB', (3, 5), colour).save(encoded, 'JPEG' if role == 'base' else 'PNG')
            images[role] = encoded.getvalue()
        with TemporaryDirectory() as folder:
            path = Path(folder, 'plates.glb')
            write_glb(path, mesh, images)
            before = path.read_bytes()
            self.assertEqual(len(before), int.from_bytes(before[8:12], 'little'))
            result = read_glb(path)
            for key, value in mesh.items():
                np.testing.assert_array_equal(value, result[key])
            self.assertEqual(result['images'], images)
            write_glb(path, mesh, images)
            self.assertEqual(path.read_bytes(), before)


if __name__ == '__main__':
    unittest.main()
