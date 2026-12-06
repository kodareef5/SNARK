"""Check the plate review cameras and face IDs on two overlapping triangles."""

from pathlib import Path
import sys
import unittest

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'assets/source/core/creatures/tek_stego'))
from plate_views import Camera, SIDE, SOCKETS, TOP, Surface, mapped_normal


class PlateViews(unittest.TestCase):
    def test_socket_crops_match_the_first_review_in_metres(self):
        projections = ((.705382, 1.281840), (2.464017, .459565), (-2.818005, 1.365582))
        for (_, centre, width), xy in zip(SOCKETS, projections):
            cam = Camera((-.75, 1.3, .15), [np.array([centre])], (740, 345), width_m=width)
            np.testing.assert_allclose(cam.centre, xy, atol=1e-6)
            self.assertAlmostEqual(cam.width / cam.scale, width)

    def test_green_follows_the_glb_preview_on_both_uv_handednesses(self):
        points = np.array([[[0, 0, 0], [1, 0, 0], [0, 1, 0]]], 'f4')
        normal = np.array([[0, 0, 1]], 'f4')
        green = np.array([[.5, 1, .5]], 'f4')
        uv = np.array([[[0, 0], [1, 0], [0, 1]]], 'f4')
        # Blender's imported UV (u, 1-v) gives Mikk bitangent (0, -1, 0).
        np.testing.assert_allclose(mapped_normal(points, uv, normal, green), [[0, -1, 0]])
        uv[:, :, 1] = 1 - uv[:, :, 1]
        np.testing.assert_allclose(mapped_normal(points, uv, normal, green), [[0, 1, 0]])

    def test_side_shows_the_nearest_face_and_keeps_the_head_at_the_right(self):
        points = np.array([[0, 0, 0], [0, 0, 1], [0, 1, 0],
                           [-1, 0, 0], [-1, 0, 1], [-1, 1, 0]], 'f4')
        mesh = Surface(dict(points=points, normals=np.tile(SIDE, (6, 1)), uv=np.zeros((6, 2)),
                            tri=np.arange(6, dtype='i4').reshape(2, 3),
                            face_plate=np.array([0, 1]), face_region=np.array([3, 4])))
        cam = Camera(SIDE, [points], (128, 128))
        self.assertGreater(cam.right[2], .99)
        self.assertGreater(Camera(TOP, [points], (128, 128)).up[0], .99)
        for focus, should_glow in [(0, False), (1, True)]:
            red, green, blue = cam.cast(mesh, {}, 'region', focus).getpixel((32, 90))
            self.assertEqual(red > green * 2 and blue > green, should_glow)


if __name__ == '__main__':
    unittest.main()
