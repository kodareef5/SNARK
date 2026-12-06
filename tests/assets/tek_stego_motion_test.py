"""Run with the art Python in isolated mode."""
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
from scipy.spatial.transform import Rotation

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'assets/source/core/creatures/tek_stego'))
from motion_check import Back, IDENTITY, Mesh, cap_samples, certify_crest, distance_library, intervals, motion_levers, rim_samples, swept_body_faces


from plate_socket import finish_lift


class PlateMotionTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.scratch = tempfile.TemporaryDirectory()
        cls.lib = distance_library(Path(cls.scratch.name))

    @classmethod
    def tearDownClass(cls):
        cls.scratch.cleanup()

    def mesh(self, points):
        return Mesh(self.lib, np.array(points), np.array([[0, 1, 2]]))

    def test_edges_can_cross_a_face_without_a_vertex_touching(self):
        back = self.mesh([[-1,0,-1], [1,0,-1], [0,0,1]])
        plate = self.mesh([[0,-1,0], [0,1,0], [.1,1,0]])
        self.assertEqual(back.distance(plate), 0)
        turn = IDENTITY.copy()
        turn[1,3] = 1.05
        plate.pose(turn)
        self.assertAlmostEqual(back.distance(plate), .05)
        back.deform(back.points + [0,.06,0])
        self.assertEqual(back.distance(plate), 0)

    def test_coplanar_edges_and_an_interior_edge_pair_set_the_gap(self):
        a = self.mesh([[-1,0,0],[1,0,0],[0,-1,0]])
        b = self.mesh([[0,-.1,.2],[0,1,.2],[0,.5,.4]])
        self.assertAlmostEqual(a.distance(b), .2)
        c = self.mesh([[.8,.8,0],[0,1,0],[1,0,0]])
        t = self.mesh([[0,0,0],[.4,0,0],[0,.4,0]])
        self.assertAlmostEqual(t.distance(c), .6 / np.sqrt(2))

    def test_back_triangles_follow_the_parents_on_either_side_of_a_socket(self):
        skin = self.mesh([[0.,0,0],[1.,0,1.],[0.,1,2.]])
        bases = np.array([[0,0,2.],[0,0,0.]])
        back = Back(skin, bases, np.array([1,0]))
        matrices = np.tile(IDENTITY, (2,1,1))
        matrices[1,1,3] = .4
        back.pose(matrices)
        np.testing.assert_allclose(skin.posed[:,1], [0., .2, 1.4])

    def test_depth_samples_a_rim_edge_between_two_seated_vertices(self):
        armour = self.mesh([[-1,0,-1], [1,0,-1], [0,0,1]])
        samples = rim_samples(np.array([[-.1,-.02,0], [.1,.02,0], [0,-.02,.1]]), np.array([[0,1,2]]))
        self.assertGreater(len(samples), 3)
        depth = armour.depth(samples, np.array([0.,1,0]))
        np.testing.assert_allclose(depth, -samples[:,1], atol=1e-12)
        self.assertLess(depth.min(), 0)

    def test_cap_interiors_stay_above_the_ventral_surface(self):
        armour = self.mesh([[-1,0,-1], [1,0,-1], [0,0,1]])
        pts = np.array([[-.1,.15,0], [.1,.14,0], [0,.15,.1]])
        samples = cap_samples(pts, np.array([[0,1,2]]))
        self.assertGreater(len(samples), 3)
        below = armour.depth(samples, np.array([0.,-1,0]), reach=8.)
        np.testing.assert_allclose(below, samples[:,1], atol=1e-12)

    def test_a_remote_armour_tile_can_swing_within_reach_of_a_foot(self):
        low = np.array([[1.,0.,0.],[3.,0.,0.]])
        high = low + .05
        stations = np.array([[0.,0.,.25],[0.,0.,-.25]])
        poses = np.tile(IDENTITY,(2,2,1,1))
        poses[1,1,0,3] = -.9
        pad = np.array([[.1,.01,.01]])
        selected = swept_body_faces(low,high,stations,np.array([1,1]),[0],poses,[pad],.2)
        np.testing.assert_array_equal(selected[0],[True,False])

    def test_shortening_stops_at_three_centimetres_in_the_limiting_pose(self):
        armour = self.mesh([[-1.,-.3,-1.], [0.,.2,1.], [1.,.7,-1.]])
        skin = Back(armour,np.array([[0.,0.,1.],[0.,0.,-1.]]),np.array([0,0]))
        cap = np.array([[-.05,.045,-.05], [0.,.07,.05], [.05,.095,-.05]],'f4')
        adjust = np.tile(IDENTITY,(2,1,1,1))
        adjust[1,0,1,3] = -.04
        fitted, result = finish_lift(cap,np.array([[0,1,2]]),skin,[0],adjust,[0,1],
                                     IDENTITY[None].copy(),.03)
        expected = .16-.03*np.sqrt(1.25)
        self.assertAlmostEqual(fitted[1,1],expected,delta=.0004)
        self.assertGreaterEqual(result['minimumCapClearanceM'],.03)
        self.assertLess(result['minimumCapClearanceM'],.0304)

    def test_a_sloping_shingle_limits_actual_three_dimensional_foot_clearance(self):
        back = self.mesh([[-1.,-1.,-1.], [0.,0.,1.], [1.,1.,-1.]])
        p = np.array([[-.1,-.14,0.], [0.,-.04,.1], [.1,.06,0.]])
        pad = self.mesh(p)
        up = np.array([0.,1.,0.])
        np.testing.assert_allclose(back.depth(p,up),.04)
        self.assertAlmostEqual(pad.distance(back),.04/np.sqrt(2))
        self.assertEqual(self.lib.inside_witness(back.ptr,np.ascontiguousarray(p[0]),up),1)

    def test_an_air_pocket_below_an_armour_scale_has_an_exterior_witness(self):
        # The lower and upper face of the overhang have opposite winding.
        verts = np.array([[-1.,.04,-1.], [1.,.04,-1.], [0.,.04,1.]])
        shell = Mesh(self.lib,np.vstack([verts,verts+[0,.05,0]]),np.array([[0,1,2],[5,4,3]]))
        up = np.array([0.,1.,0.])
        self.assertAlmostEqual(shell.depth(np.array([[0.,0.,0.]]),up)[0],.09)
        self.assertEqual(self.lib.inside_witness(shell.ptr,np.array([0.,0.,0.]),up),0)
        self.assertEqual(self.lib.inside_witness(shell.ptr,np.array([0.,.06,0.]),up),1)

    def test_fast_rigid_swing_finds_a_crest_between_two_clear_keys(self):
        plate = self.mesh([[.72,-.10,.01],[.75,.10,-.015],[.80,-.02,.10]])
        skin = self.mesh([[.45,0,-.30], [1.1,0,-.30], [.7,0,.50]])
        crest = Back(skin, np.array([[0.,0,1.],[0,0,-1.]]), np.array([0,0]))
        keys = np.tile([0.,0,0,1.], (2,2,1))
        keys[:,1] = Rotation.from_rotvec([[0,0,-40.],[0,0,40.]], degrees=True).as_quat()
        clip = dict(frames=2, loop=False, rot=keys)
        parents, rest = np.array([-1,0]), np.zeros((2,3))
        _, matrices, _ = intervals(clip, rest, parents, 1)
        sampled = []
        for m in matrices:
            plate.pose(m[1])
            sampled.append(plate.distance(skin))
        self.assertGreater(min(sampled), .3)
        result = dict(stepsPerFrame=1, closestCrest=dict(metres=min(sampled)))
        certify_crest(clip, [plate], [1], crest, parents, rest, result)
        self.assertGreater(result['extraCrestPoses'], 0)
        self.assertEqual(result['crestIntervalLowerBoundM'], 0)
        self.assertEqual(result['closestCrest']['metres'], 0)


    def test_rotations_carry_a_plate_around_the_moving_parent(self):
        turns = Rotation.from_rotvec([[0,0,0], [0,0,np.pi/2]]).as_quat()
        keys = np.tile([0.,0,0,1.], (2,4,1))
        keys[:,1] = turns
        clip = dict(frames=2, loop=False, rot=keys.ravel())
        parents = np.array([-1,0,1,1])
        rest = np.array([[0.,0,0],[0,1,0],[1,1,0],[-1,1,0]])
        frames, m, speeds = intervals(clip, rest, parents, 2)
        np.testing.assert_allclose(frames, [0,.5,1])
        np.testing.assert_allclose(m[2,2,:,:3] @ rest[2] + m[2,2,:,3], [0,2,0], atol=1e-12)
        arms = motion_levers([2,3], parents, rest, [.1,.1], [(0,1)])
        self.assertAlmostEqual((speeds @ arms.T).max(), 0)
        self.assertGreater(speeds[:,1].max(), np.pi/2)


if __name__ == '__main__':
    unittest.main()
