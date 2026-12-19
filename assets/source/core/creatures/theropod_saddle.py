"""Set the river compass, hunting claws and feather crest flush into the skirt."""
from rig import HERE, SPECIES
from field_skirts import escutcheon, make as fit


def make():
    fit(HERE, None if SPECIES == 'carno' else escutcheon)
