"""Check the shoulder seam on small closed, textured surfaces."""

from pathlib import Path
import sys
import unittest

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'assets/source/core/creatures/tek_stego'))
from plate_back import carry_shingles, conform_corners, split_surface, stitch_paths


class BackRepair(unittest.TestCase):
    def test_a_cut_keeps_both_sides_of_the_original_texture_edge(self):
        attr = np.zeros((3, 8), 'f4')
        attr[:, :3] = [[-1, 0, 0], [1, 0, 0], [1, 1, 0]]
        attr[:, 5] = 1
        attr[:, 6:] = [[0, 0], [1, 0], [1, 1]]
        result, inside, left, outside, right = split_surface(
            attr, np.array([[0, 1, 2]]), np.array([18]), attr[:, 0], (0, 0))
        self.assertEqual(len(inside) + len(outside), 3)
        self.assertTrue(np.all(np.r_[left, right] == 18))
        np.testing.assert_array_equal(result[3:, 6:], [[.5, 0], [.5, .5]])
        self.assertEqual(len(np.intersect1d(inside, outside)), 2)

    def test_shingles_keep_their_texture_and_surface_normals_across_the_crown(self):
        centre = -.00654
        tangent = np.array([0, .5, 1.])
        origin = np.array([.354, .238, -.032])
        data = np.zeros((4, 8), 'f4')
        data[:3, :3] = [origin, origin + tangent*.00001, origin - tangent*.00001]
        data[:3, 3:6] = np.array([0, 1, -.5])/np.sqrt(1.25)
        data[3, :6] = [-.48, .21, -.008, 0, 1, 0]
        data[:, 6:] = [[.11, .18], [.12, .19], [.10, .17], [.44, .52]]
        original = data.copy()
        carry_shingles(data, centre)
        self.assertGreater(data[0, 2], original[0, 2])
        np.testing.assert_array_equal(data[:, 6:], original[:, 6:])
        np.testing.assert_array_equal(data[3], original[3])
        transformed = data[1, :3] - data[2, :3]
        self.assertLess(abs(np.dot(data[0, 3:6], transformed/np.linalg.norm(transformed))), .001)

    def test_a_split_edge_closes_against_the_neighbour_and_keeps_its_chart(self):
        data = np.zeros((5, 8), 'f4')
        data[:, :3] = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [.5, 0, 0]]
        data[:, 6:] = [[0, 0], [1, 0], [0, 1], [0, 1], [.9, .8]]
        faces = np.array([[0, 2, 4], [4, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]], 'i4')
        data, faces, sources = conform_corners(data, faces, np.arange(5))
        self.assertEqual(len(faces), 6)
        self.assertEqual(sources[-1], 2)
        np.testing.assert_array_equal(data[-1, 6:], [.5, 0])
        _, welded = np.unique(data[:, :3], axis=0, return_inverse=True)
        triangles = welded[faces]
        edges = np.stack([triangles, np.roll(triangles, -1, axis=1)], axis=2).reshape(-1, 2)
        _, count = np.unique(np.sort(edges, axis=1), axis=0, return_counts=True)
        self.assertTrue(np.all(count == 2))

    def test_unequal_rims_join_in_order_without_turning_a_face_over(self):
        data = np.array([[0, 0, 0], [1, 0, 0], [2, 0, 0], [0, 1, 0],
                         [.6, 1, 0], [1.2, 1, 0], [2, 1, 0]], 'f4')
        faces = stitch_paths(data, np.arange(3), np.arange(3, 7))
        xyz = data[faces]
        normal = np.cross(xyz[:, 1] - xyz[:, 0], xyz[:, 2] - xyz[:, 0])
        self.assertEqual(len(faces), 5)
        self.assertTrue(np.all(normal[:, 2] > 0))


if __name__ == '__main__':
    unittest.main()
