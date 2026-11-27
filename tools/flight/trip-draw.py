"""The flight trip's pictures (tools/flight/trip.ts): the frames of one act on a sheet, and its path from above with
its height and speed against time. Called as `trip-draw.py <folder> <act> <frame.png>...`; reads `<act>-path.json`."""
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw

folder, act, frames = Path(sys.argv[1]), sys.argv[2], sys.argv[3:]

# The film: every frame at a quarter of its size, eight to a row, numbered by the half second.
if frames:
    first = Image.open(frames[0])
    w, h = first.width // 4, first.height // 4
    cols = 8
    rows = (len(frames) + cols - 1) // cols
    sheet = Image.new("RGB", (cols * w, rows * h), (16, 22, 30))
    pen = ImageDraw.Draw(sheet)
    for i, name in enumerate(frames):
        cell = Image.open(name).convert("RGB").resize((w, h), Image.LANCZOS)
        x, y = (i % cols) * w, (i // cols) * h
        sheet.paste(cell, (x, y))
        pen.text((x + 5, y + 4), f"{i * 0.5:.1f} s", fill=(255, 255, 255))
    sheet.save(folder / f"{act}-film.png")

data = json.loads((folder / f"{act}-path.json").read_text())
path, me = data["path"], data["me"]
W, H, pad = 1100, 700, 40
img = Image.new("RGB", (W, H), (16, 22, 30))
pen = ImageDraw.Draw(img)
if len(path) > 1:
    xs, zs = [q[1] for q in path] + [me[0]], [q[3] for q in path] + [me[1]]
    span = max(max(xs) - min(xs), max(zs) - min(zs), 1.0)
    side = H - 2 * pad
    cx, cz = (max(xs) + min(xs)) / 2, (max(zs) + min(zs)) / 2
    at = lambda x, z: (pad + side / 2 + (x - cx) / span * side, pad + side / 2 - (z - cz) / span * side)
    top = max(q[4] for q in path) or 1.0
    # From above: the path, lighter where it is faster, a dot each second, the watcher as a square.
    for a, b in zip(path, path[1:]):
        k = int(70 + 185 * min(1.0, b[4] / top))
        pen.line([at(a[1], a[3]), at(b[1], b[3])], fill=(k, k, 255 - k // 3), width=3)
    second = -1
    for q in path:
        if int(q[0]) != second:
            second = int(q[0])
            x, y = at(q[1], q[3])
            pen.ellipse([x - 3, y - 3, x + 3, y + 3], fill=(255, 190, 60))
            pen.text((x + 5, y - 5), str(second), fill=(200, 200, 200))
    x, y = at(me[0], me[1])
    pen.rectangle([x - 5, y - 5, x + 5, y + 5], outline=(255, 255, 255))
    pen.text((pad, 10), f"{act}: from above, {span:.0f} m across; a dot each second; brighter is faster (top {top:.1f} m/s)", fill=(230, 230, 230))
    # Beside it: height and speed against time.
    gx, gw, gh = pad + side + 50, W - (pad + side + 50) - pad, (H - 3 * pad) // 2
    t1 = path[-1][0] or 1.0
    for row, (col, label, colour) in enumerate([(2, "height, m", (120, 220, 160)), (4, "speed, m/s", (120, 170, 255))]):
        gy = pad + row * (gh + pad)
        vals = [q[col] for q in path]
        lo, hi = min(vals), max(vals)
        hi = hi if hi > lo else lo + 1.0
        pen.rectangle([gx, gy, gx + gw, gy + gh], outline=(60, 75, 95))
        pts = [(gx + q[0] / t1 * gw, gy + gh - (q[col] - lo) / (hi - lo) * gh) for q in path]
        pen.line(pts, fill=colour, width=2)
        pen.text((gx + 4, gy + 3), f"{label}: {lo:.1f} to {hi:.1f} over {t1:.0f} s", fill=(230, 230, 230))
img.save(folder / f"{act}-path.png")
print(f"{act}: film of {len(frames)} frames and the path's picture written")
