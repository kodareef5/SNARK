"""Draw the CC0 harvest cutouts and a preview at the two review sizes."""
from pathlib import Path
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent


def card(name, faces):
    pic = Image.new("RGBA", (1024, 1024))
    pen = ImageDraw.Draw(pic)
    for grey, vertices in faces:
        pen.polygon(vertices, fill=(grey, grey, grey, 255))
    pic.save(HERE / f"{name}.png", optimize=True)
    return pic


splinter = card("splinter", [
    (176, [(601, 82), (532, 460), (588, 351), (562, 707), (492, 879),
           (448, 934), (444, 854), (402, 886), (435, 535), (414, 595)]),
    (224, [(601, 82), (491, 570), (448, 934), (444, 854), (402, 886), (435, 535), (414, 595)]),
    (246, [(601, 82), (469, 559), (435, 726), (456, 491)]),
    (198, [(588, 351), (562, 707), (492, 879), (530, 632)]),
])
leaf = card("leaf", [
    (188, [(646, 77), (675, 293), (692, 443), (682, 559), (654, 544), (650, 599),
           (574, 702), (494, 770), (431, 800), (398, 923), (382, 913), (407, 784),
           (329, 693), (301, 591), (304, 502), (329, 405), (367, 350), (393, 368),
           (409, 296), (482, 221), (557, 168)]),
    (220, [(646, 77), (601, 231), (553, 389), (485, 584), (419, 794), (329, 693),
           (301, 591), (304, 502), (329, 405), (367, 350), (393, 368), (409, 296),
           (482, 221), (557, 168)]),
    (238, [(646, 77), (541, 450), (426, 780), (398, 923), (386, 918),
           (413, 777), (525, 451)]),
    (202, [(664, 399), (585, 459), (504, 559), (521, 527), (586, 447)]),
    (240, [(313, 501), (370, 592), (463, 663), (465, 654), (377, 585)]),
    (204, [(333, 405), (386, 448), (504, 521), (497, 541), (380, 452)]),
])
preview = Image.new("RGB", (384, 160), (61, 67, 64))
for x, pic in [(8, splinter), (198, leaf)]:
    for size in (128, 32):
        small = pic.resize((size, size), Image.Resampling.LANCZOS)
        preview.paste(small, (x + (140 if size == 32 else 0), (160 - size) // 2), small)
preview.save(HERE / "harvest-preview.png", optimize=True)
