"""Shared swatches for the mouth closure in the game atlas."""

SIZE = 2048
MARGIN = 3
MOUTH_HEIGHT = 12


def seal_uv(material=1):
    """The two mouth swatches are in the bottom strip, in glTF image coordinates."""
    return (0.75 if material == 3 else 0.25, 1 - MOUTH_HEIGHT / (2 * SIZE))
