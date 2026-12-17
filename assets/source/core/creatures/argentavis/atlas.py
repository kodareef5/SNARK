"""Where things lie in the Argentavis's one texture atlas (UV 0 to 1, v up).

The body and covert shell are packed into the square BODY at the top left. The six feather pictures, secondary,
primary and tail, top and underside, fill the L around it: the wing's four along the bottom, the tail's two up the
right. Every card of a kind shares its two. A picture is (u0, v0, u1, v1, upright): upright pictures run the
feather's length along v.
"""

BODY = (0., .1875, .8125, 1.)
MARGIN = .004
FEATHER_RECTS = {
    ('sec', 'top'): (0., 0., .5, .09375, False),
    ('sec', 'under'): (0., .09375, .5, .1875, False),
    ('pri', 'top'): (.5, 0., 1., .09375, False),
    ('pri', 'under'): (.5, .09375, 1., .1875, False),
    ('tail', 'top'): (.8125, .1875, .90625, 1., True),
    ('tail', 'under'): (.90625, .1875, 1., 1., True),
}
