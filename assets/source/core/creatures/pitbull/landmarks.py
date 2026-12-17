"""Face landmarks in the sculpt's original glTF frame."""
import numpy as np
from frame import ORIGIN, SCALE, place, place_normals


def unit(v):
    return np.asarray(v) / np.linalg.norm(v)


def raw(points):
    basis = place_normals(np.eye(3))
    return np.einsum('...i,ji->...j', points, basis) / SCALE + ORIGIN


# The iris centres were picked on the full sculpt's textured frontal projection.
EYES = {
    'eye_l': ([-.1671, .6313, .3703], unit([.05, -.06, 1.])),
    'eye_r': ([-.2614, .6395, .3656], unit([-.16, -.06, 1.])),
}
EYE_RADIUS = .012 / SCALE
HINGE = np.array([-.215, .554, .324])
AXIS = unit([1., -.075, .045])


def jaw_pivot():
    return place([HINGE])[0], place_normals([AXIS])[0]


# The line follows the lip crease in the front and both profile views.
LIP = np.array([
    [-.281, .554, .332], [-.278, .54, .349], [-.269, .531, .379],
    [-.263, .530, .406], [-.252, .534, .417], [-.239, .542, .422],
    [-.225, .545, .423], [-.208, .537, .422], [-.191, .525, .415],
    [-.180, .524, .400], [-.174, .529, .375], [-.161, .535, .350],
    [-.154, .547, .337],
])
