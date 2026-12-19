"""The quilt bridges the gaps between dorsal scutes."""
from trail_tack import Trail

s = Trail('kaprosuchus_body', 'chest', 'tack', (0, 1.345, -.072), .842, compact=True)
s.skirt(.438, 1.19, sweep=-.018, slope=.018, follow_rise=True)
s.belt(.068, .121, .88, rake=.015, clearance=.012)
s.bow((.168, 1.554, .221), 1.305, .017, (-.075, .08))
s.irons((.603, .739, .171), (.239, 1.293, .066), (.573, 1.213, .107), (.083, .106))
s.finish()
