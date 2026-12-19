"""Fit the skirt between the hip and the forward sweep of the arms."""
from trail_tack import Trail

s = Trail('iguanodon_body', 'chest', 'tack', (0, 2.485, .015), 1.79, compact=True)
s.skirt(.455, 1.10, sweep=-.035, slope=-.086, follow_rise=True)
s.belt(.128, .118, .86, rake=-.04, clearance=.012)
s.bow((.168, 2.694, .308), 2.397, .017, (-.075, .08))
s.irons((.582, 1.879, .258), (.241, 2.438, .135), (.535, 2.299, .183), (.083, .106))
s.finish()
