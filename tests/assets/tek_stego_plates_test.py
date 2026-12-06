"""Exercise the cut, UV transfer and socket without the private scan."""
import sys
import unittest
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parents[2] / 'assets/source/core/creatures/tek_stego'
sys.path.insert(0, str(HERE))
from plate_cuts import isolate, split_surface
from build_plates import DorsalSurface, measure_axis, pad_geometry, place_casting, record_pad, unit
from plate_socket import tapered_pad, trim_casting


class PlateCutsTest(unittest.TestCase):
    def test_a_swept_crown_stands_outward_from_a_sloping_armour_footprint(self):
        class Armour(DorsalSurface):
            def __init__(self):
                pass

            def height(self, points, allow_miss=False):
                x, z = points[:, 0], points[:, 2]
                return 1 - .6*x + .45*z + np.where((x > .015) & (x < .025), .06, 0)

        rim = np.array([[-.02, 0., -.18], [.02, 0., -.18], [.02, 0., .18], [-.02, 0., .18]])
        cap = np.array([[0, 1, 2], [0, 2, 3]])
        donor = dict(points=np.vstack([rim, rim*.3+[.05, .2, -.4]]), tri=np.vstack([cap, cap+4]))
        target = dict(base=[0., .965, 0.], scale=[.9, 1.2, .85], mirror=True, turn=4,
                      lean=12, side='left', normalRadius=[.08, .15])
        armour = Armour()
        points, seated, _, crown = place_casting(donor, rim, cap, target, armour)
        normal = armour.socket_normal(np.array(target['base']), target['normalRadius'])
        observed = measure_axis(points, crown, np.array(target['base']), normal, 'left')
        np.testing.assert_allclose(normal, unit(np.array([.6, 1., -.45])), atol=.003)
        np.testing.assert_allclose((seated-target['base']) @ normal, 0., atol=1.e-6)
        self.assertAlmostEqual(observed['measuredLeanDegrees'], 12, places=3)
        self.assertAlmostEqual(np.linalg.norm(observed['crownM']-np.array(target['base'])),
                               1.2*np.linalg.norm([.05, .2, -.4]), places=5)

    def test_the_plan_replays_a_tapered_displaced_foot_on_its_socket_plane(self):
        ring = np.array([[-.07, 1.0, 2.0], [.07, .93, 2.0], [.07, 1.03, 2.2], [-.07, 1.1, 2.2]], 'f4')
        foot = dict(taper=.35, centre=[.025, .98, 2.075])
        bottom = pad_geometry(ring, foot)
        stored = record_pad(ring, bottom)
        np.testing.assert_allclose(pad_geometry(ring, stored), bottom, atol=3.e-7)
        np.testing.assert_allclose(bottom.mean(0), foot['centre'], atol=2.e-7)
        np.testing.assert_allclose(np.ptp(bottom, axis=0), .35*np.ptp(ring, axis=0), atol=3.e-7)

    def test_an_oblique_cut_crosses_uv_seams_and_preserves_both_charts(self):
        vertices = np.array([[-.4, 0, -.07], [.4, 0, -.07], [.4, 0, .07],
                             [-.4, 0, .07], [0, 1, 0]], 'f4')
        winding = [[0, 4, 1], [1, 4, 2], [2, 4, 3], [3, 4, 0], [0, 1, 2], [0, 2, 3]]
        points = vertices[winding].reshape(-1, 3)
        tri = np.arange(len(points), dtype='i4').reshape(-1, 3)
        uv = np.arange(2*len(points), dtype='f4').reshape(-1, 2) / (2*len(points))
        scan = dict(points=points, tri=tri, normals=np.tile([0,1,0], (len(points),1)), uv=uv)
        owner, cuts = isolate(scan, [dict(tip=0, search=[-1, 1], plane=[0,.2,.1,.03])])
        attr, body, ancestry, parts, rims = split_surface(scan, cuts, owner)
        ring, cap = rims[0]
        self.assertEqual((len(ring), len(cap)), (4, 2))
        np.testing.assert_allclose(ring[:,1], .2 + .1*ring[:,0] + .03*ring[:,2], atol=1e-7)
        for mesh, sources in [(body, ancestry), parts[0]]:
            for face, index in zip(mesh, sources):
                basis = np.column_stack([points[tri[index]], np.ones(3)])
                weights = np.column_stack([attr[face,:3], np.ones(3)]) @ np.linalg.pinv(basis)
                np.testing.assert_allclose(attr[face,6:], weights @ uv[tri[index]], atol=1e-7)

    def test_a_tapered_foot_fits_the_available_armour_under_the_casting(self):
        points = np.array([[-.06,.10,-.09], [.06,.10,-.09], [.06,.10,.09],[-.06,.10,.09]],'f4')
        step = .003
        low = np.array([-.1,-.1,-.15])
        allowed = np.zeros((68,84,101),bool)
        allowed[31:48,35:54,30:68] = True
        pad, data = tapered_pad(points,allowed,low,step,.30)
        self.assertLess(data['taper'],1.)
        self.assertGreaterEqual(data['taper'],.30)
        indices = np.floor((pad-low)/step).astype(int)
        self.assertTrue(allowed[tuple(indices.T)].all())
        self.assertGreater(pad[:,0].mean(),0.)

    def test_a_buried_donor_rim_contracts_without_moving_the_exposed_crown(self):
        ring = np.array([[0.,0,0], [1.,0,0], [0.,0,1]], 'f4')
        lower = ring + np.array([0,.1,0], 'f4')
        points = np.vstack([ring, [.2,.30,.2]]).astype('f4')
        trimmed = trim_casting(points,ring,np.array([[0,1,2]]),lower)
        np.testing.assert_array_equal(points[-1],trimmed[-1])
        np.testing.assert_allclose(trimmed[:3,1], .1008, atol=1.e-6)


if __name__ == '__main__':
    unittest.main()
