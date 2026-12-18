"""Pixel rectangles shared by the leather patterns and the cutting templates."""

SIZE = 1024
CUT = {
    'quilt': (0, 0, 512, 400), 'skirt': (0, 400, 512, 340),
    'girth': (0, 740, 136, 284), 'fender': (136, 740, 244, 284), 'tongue': (380, 740, 132, 284),
    'seat': (512, 0, 512, 392), 'pocket': (512, 392, 264, 264), 'flap': (776, 392, 248, 212),
    'welt': (776, 604, 248, 52), 'tree': (512, 656, 512, 144),
    'bronze': (512, 800, 144, 224), 'iron': (656, 800, 112, 224), 'grip': (768, 800, 104, 224),
    'sole': (872, 800, 152, 224),
}
BORDER = 7


def uv(piece, u, v):
    x, y, w, h = CUT[piece]
    return ((x+BORDER+u*(w-2*BORDER))/SIZE, 1-(y+BORDER+v*(h-2*BORDER))/SIZE)
