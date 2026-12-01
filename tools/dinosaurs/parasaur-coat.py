"""Lay out labeled native renderer frames and palette swatches without altering their colors."""
import json
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

source, output = map(Path, sys.argv[1:])
data = json.loads((source / "coat.json").read_text())
zones = data["zones"]
paper, ink, detail = "#f7f7f2", "#22342f", "#445650"


def label(im, xy, value, size, bold=False):
    file = "DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf"
    ImageDraw.Draw(im).text(xy, value, font=ImageFont.truetype(file, size), fill=ink if bold else detail)


def frame(im, name, x, y, w, h):
    with Image.open(source / (name + ".png")) as img:
        im.paste(img.convert("RGB").resize((w, h), Image.Resampling.LANCZOS), (x, y))


def chips(im, x, y, colors):
    draw = ImageDraw.Draw(im)
    for i, col in enumerate(colors):
        start = x + 30 * i
        draw.rounded_rectangle((start, y, start + 24, y + 16), radius=4, fill=tuple(col), outline="#78847f")


def title(im, name, sub):
    label(im, (33, 20), name, 39, True)
    label(im, (35, 79), sub, 20)


def credit(im):
    label(im, (34, im.height - 43),
          "Native RGBA model preview  ·  Model by kenchoo, based on HasanBODOAMAT  ·  CC BY 4.0  ·  Adapted for SNARK", 16)


natural = [z["natural"] for z in zones]
dyes = [z["color"] for z in zones]
colors = [natural, dyes] + [[dyes[j] if j == i else c for j, c in enumerate(natural)] for i in range(4)]
rows = [("Default coat", "default"), ("Four dyes together", "level-0")]
rows += [(z["name"].capitalize() + " only", z["name"]) for z in zones]
w, h = 755, 384
sheet = Image.new("RGB", (2 * w + 96, 1526), paper)
title(sheet, "Parasaurolophus coat", "The default coat combines the original pigment with four natural palette colors. Each single-zone view changes one color.")
for i, (name, image) in enumerate(rows):
    x, y = 33 + (i % 2) * (w + 30), 136 + (i // 2) * (h + 53)
    label(sheet, (x, y), name, 25, True)
    chips(sheet, x + w - 115, y + 9, colors[i])
    frame(sheet, image, x, y + 40, w, h)
label(sheet, (34, 1450), "Swatch order   Back  /  Sides  /  Belly  /  Crest", 16)
credit(sheet)
sheet.save(output / "materials.jpg", quality=95, subsampling=0, optimize=True)

w, h = 610, 310
sheet = Image.new("RGB", (3 * w + 120, 1354), paper)
title(sheet, "Parasaurolophus distance levels", "The same four dye inputs, idle pose and camera at every level. Models are shown at equal scale so the changes are visible.")
for i, level in enumerate(data["levels"]):
    x, y = 33 + (i % 3) * (w + 27), 133 + (i // 3) * (h + 84)
    label(sheet, (x, y), "LOD " + str(i), 24, True)
    label(sheet, (x + 99, y + 4), f'{level["triangles"]:,} triangles  ·  ' + ("textured" if level["textured"] else "vertex colors"), 18)
    frame(sheet, "level-" + str(i), x, y + 39, w, h)
x, y = 33 + w + 27, 133 + 2 * (h + 84)
label(sheet, (x, y), "Game palette", 24, True)
for i, z in enumerate(zones):
    v = y + 55 + 49 * i
    chips(sheet, x, v + 5, [z["color"]])
    label(sheet, (x + 42, v), z["name"].capitalize(), 20, True)
    label(sheet, (x + 140, v), f'#{bytes(z["color"]).hex().upper()}  ·  palette {z["id"]}', 19)
x = 33 + 2 * (w + 27)
label(sheet, (x, y), "Default head detail", 24, True)
frame(sheet, "eye", x, y + 39, w, h)
credit(sheet)
sheet.save(output / "lods.jpg", quality=94, subsampling=0, optimize=True)
