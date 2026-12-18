"""Laboratory bench and glassware."""

from hand_geometry import Y, Z, rounded_outline


def _outline(prop, width, depth, cut):
    if cut and (prop.level < 3 or cut >= 0.04):
        return rounded_outline(width, depth, min(cut, min(width, depth) * 0.45))
    x, z = width / 2, depth / 2
    return [(-x, z), (x, z), (x, -z), (-x, -z)]


def _sections(prop, start, end, bevel):
    if not bevel or prop.level >= 2:
        return [(start, 0), (end, 0)]
    rows = [(start, bevel), (start + bevel, 0), (end - bevel, 0), (end, bevel)]
    if prop.level == 0:
        rows[1:1] = [(start + bevel * 0.3, bevel * 0.3)]
        rows[-1:-1] = [(end - bevel * 0.3, bevel * 0.3)]
    return rows


def _case(prop, lo, hi, surface, *, cut=0, bevel=0):
    x0, y0, z0 = lo
    x1, y1, z1 = hi
    x, z = (x0 + x1) / 2, (z0 + z1) / 2
    rings = [[(x + a, y, z + b)
              for a, b in _outline(prop, x1 - x0 - 2 * inset, z1 - z0 - 2 * inset, cut)]
             for y, inset in _sections(prop, y0, y1, bevel)]
    prop.shell(rings, surface, planar_sides=True)


def _front(prop, lo, hi, surface, *, cut=0, bevel=0):
    x0, y0, z0 = lo
    x1, y1, z1 = hi
    x, y = (x0 + x1) / 2, (y0 + y1) / 2
    rings = [[(x + a, y + b, -depth)
              for a, b in _outline(prop, x1 - x0 - 2 * inset, y1 - y0 - 2 * inset, cut)]
             for depth, inset in _sections(prop, -z1, -z0, bevel)]
    prop.shell(rings, surface, planar_sides=True)


def _turned(prop, center, axis, rows, sides, surface, **options):
    stations = [(distance, radius) for distance, radius, last in rows if prop.level <= last]
    prop.tube(center, axis, stations, sides[prop.level], surface, **options)


def chemistry_bench(prop):
    level = prop.level
    _case(prop, (-1, -0.020, -0.5), (1, 0.075, 0.5), "steel",
          cut=0.045, bevel=0.025)
    _case(prop, (-0.94, 0.064, 0.285), (0.94, 0.191, 0.465), "cream",
          cut=0.035, bevel=0.024)

    # The offset cabinet leaves a wide knee space between it and the end trestle.
    _case(prop, (-0.94, -0.90, -0.41), (-0.21, -0.76, 0.423), "steel",
          cut=0.036, bevel=0.024)
    _case(prop, (-0.92, -0.795, -0.415), (-0.18, -0.008, 0.44), "cream",
          cut=0.045, bevel=0.025)
    for z in (-0.32, 0.34):
        _case(prop, (0.755, -0.90, z - 0.07), (0.91, -0.010, z + 0.07),
              "steel", cut=0.030, bevel=0.025)
    _case(prop, (0.768, -0.77, -0.31), (0.897, -0.66, 0.36), "steel",
          cut=0.032, bevel=0.025)
    _case(prop, (-0.21, -0.70, 0.29), (0.84, -0.60, 0.40), "steel",
          cut=0.028, bevel=0.024)
    for y0, y1 in ((-0.25, -0.075), (-0.734, -0.29)):
        _front(prop, (-0.87, y0, -0.468), (-0.24, y1, -0.401), "cream",
               cut=0.038, bevel=0.024)
        handle_y = y1 - 0.060
        _front(prop, (-0.71, handle_y - 0.020, -0.498),
               (-0.395, handle_y + 0.020, -0.455), "steel", cut=0.014)

    # The glassware is closed and has no connecting paths.
    _turned(prop, (-0.51, 0, 0.025), Y, (
        (0.074, 0.178, 3), (0.085, 0.204, 1), (0.113, 0.204, 2),
        (0.151, 0.166, 3),
    ), (24, 16, 12, 8), "steel")
    _turned(prop, (-0.51, 0, 0.025), Y, (
        (0.145, 0.119, 3), (0.179, 0.185, 1), (0.212, 0.224, 2),
        (0.271, 0.254, 2), (0.338, 0.263, 0), (0.411, 0.263, 3),
        (0.468, 0.247, 2), (0.513, 0.219, 1), (0.551, 0.177, 3),
        (0.580, 0.131, 1), (0.625, 0.084, 3), (0.664, 0.075, 0),
        (0.840, 0.075, 3), (0.850, 0.095, 2), (0.882, 0.095, 1),
        (0.90, 0.084, 3),
    ), (32, 20, 12, 6), "glass")

    _turned(prop, (0.30, 0, -0.192), Y, (
        (0.075, 0.168, 3), (0.098, 0.194, 2), (0.133, 0.194, 3),
        (0.220, 0.154, 0), (0.313, 0.083, 3), (0.344, 0.064, 1),
        (0.449, 0.064, 3), (0.466, 0.083, 1), (0.493, 0.083, 2),
        (0.510, 0.070, 3),
    ), (28, 16, 10, 6), "glass")

    _case(prop, (0.53, 0.073, 0.018), (0.94, 0.135, 0.257), "steel",
          cut=0.045 if level < 3 else 0, bevel=0.020)
    _turned(prop, (0.742, 0, 0.141), Y, (
        (0.130, 0.08, 3), (0.160, 0.106, 3), (0.370, 0.106, 3),
        (0.402, 0.084, 0), (0.413, 0.072, 3), (0.473, 0.071, 2),
        (0.492, 0.085, 0), (0.522, 0.081, 3),
    ), (20, 12, 8, 6), "glass")
    if level <= 1:
        _front(prop, (-0.89, -0.27, -0.450), (-0.22, -0.23, -0.405),
               "steel", cut=0.012)
        for x in (-0.80, -0.35, 0.14, 0.68):
            _front(prop, (x - 0.095, 0.105, 0.253), (x + 0.095, 0.165, 0.295),
                   "steel", cut=0.016 if level == 0 else 0, bevel=0.009 if level == 0 else 0)
    if level == 0:
        for z in (-0.32, 0.34):
            _case(prop, (0.72, -0.9, z - 0.09), (0.94, -0.828, z + 0.09),
                  "steel", cut=0.035, bevel=0.018)
