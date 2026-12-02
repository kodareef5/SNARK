"""A flight scene drawn as one sheet (tools/flight/play.ts --sheet): the course from above with its gates, what is built
and each body's way, brighter where faster; the way from the side, height against metres along it; and against time each
body's pace, height over what is under it, reserve, jet mode, coast and glide, the manoeuvre in hand, its keys and the
view's turn, with marks for contacts, gates passed, landings and standing still. Called as `sheet.py <scene.json>...`;
writes `<scene>.png` beside each."""
import colorsys
import json
import math
import sys
from pathlib import Path

from PIL import Image, ImageDraw

BG, GRID, TEXT, DIM = (16, 22, 30), (40, 50, 64), (232, 232, 232), (150, 160, 175)
BODIES = [(120, 190, 255), (255, 170, 80), (170, 235, 140)]
# A change of course in mid-flight: its mark, the dinosaur seen, and the point the new course made for.
SWAP, MARK, AIM = (255, 230, 90), (255, 80, 80), (120, 255, 160)
MODES = {"none": (34, 38, 46), "lift": (90, 140, 255), "hover": (250, 210, 60), "boost": (255, 90, 40), "burst": (255, 255, 255), "fist": (255, 40, 200)}
W, TOP, PAD, SIDE_H = 1820, 790, 12, 230
RX = TOP + 2 * PAD + 30
RW = W - RX - PAD
# The columns of a sample (tools/flight/sheet.ts SheetBody).
T, X, Y, Z, SPEED, LEVEL, VY, OVER, UNDER, ENERGY, STAMINA, MODE, FLAGS, HAND, RATE, GATE, CHARGE, KEYS = range(18)
GROUNDED, DONE, RESTING, COAST, GLIDE = 1, 2, 4, 8, 16


def hand_colours(n):
    out = []
    for i in range(n):
        r, g, b = colorsys.hsv_to_rgb((i * 0.618034) % 1.0, 0.75, 1.0 if i % 2 == 0 else 0.72)
        out.append((int(r * 255), int(g * 255), int(b * 255)))
    return out


def shade(c, k):
    return tuple(int(v * k) for v in c)


def top_view(img, pen, d, x0, y0, side):
    cols, rows, cell = d["cols"], d["rows"], d["cell"]
    span = max(cols, rows) * cell
    scale = side / span
    built, terrain = d["built"], d["terrain"]
    hi = max([b for b in built if b > -99] + [10]) / 10
    low = min(terrain + [0]) / 10
    small = Image.new("RGB", (cols, rows), BG)
    px = small.load()
    for j in range(rows):
        for i in range(cols):
            k = j * cols + i
            if built[k] > -99:
                h = built[k] / 10 - terrain[k] / 10
                v = int(90 + 150 * min(1.0, h / max(1.0, hi - low)))
                px[i, rows - 1 - j] = (v, v - 12, v - 30)
            else:
                g = max(0, min(40, int((terrain[k] / 10 - low) * 4)))
                px[i, rows - 1 - j] = (30 + g, 52 + g, 36 + g)
    img.paste(small.resize((round(cols * cell * scale), round(rows * cell * scale)), Image.NEAREST), (x0, y0))
    bottom = y0 + rows * cell * scale
    at = lambda x, z: (x0 + (x - d["x0"]) * scale, bottom - (z - d["z0"]) * scale)
    for n, g in enumerate(d["gates"]):
        if g["kind"] in (3, 4):
            continue
        cx, cy = at(g["x"], g["z"])
        if g["kind"] == 0:
            ax, az = g["nz"] * g["hw"], -g["nx"] * g["hw"]
            a, b = at(g["x"] - ax, g["z"] - az), at(g["x"] + ax, g["z"] + az)
            pen.line([a, b], fill=(255, 255, 255), width=3)
            pen.line([(cx, cy), at(g["x"] + g["nx"] * 2, g["z"] + g["nz"] * 2)], fill=(200, 200, 200), width=1)
        else:
            r = max(3, g["radius"] * scale)
            pen.ellipse([cx - r, cy - r, cx + r, cy + r], outline=(255, 255, 255), width=2)
        pen.text((cx + 5, cy + 3), str(n + 1), fill=(255, 255, 200))
    fastest = max([q[SPEED] for b in d["bodies"] for q in b["path"]] + [1.0])
    for n, b in enumerate(d["bodies"]):
        base, path = BODIES[n % len(BODIES)], b["path"]
        for a, c in zip(path, path[1:]):
            pen.line([at(a[X], a[Z]), at(c[X], c[Z])], fill=shade(base, 0.3 + 0.7 * min(1.0, c[SPEED] / fastest)), width=3 if n == 0 else 2)
        for q in path:
            if abs(q[T] - round(q[T])) < 0.05:
                x, y = at(q[X], q[Z])
                pen.ellipse([x - 2, y - 2, x + 2, y + 2], fill=(255, 255, 255) if n == 0 else base)
                if round(q[T]) % 5 == 0 and n == 0:
                    pen.text((x + 4, y - 11), str(round(q[T])), fill=TEXT)
        if path:
            x, y = at(path[0][X], path[0][Z])
            pen.rectangle([x - 4, y - 4, x + 4, y + 4], outline=base, width=2)
    for ev in d["events"]:
        x, y = at(ev["x"], ev["z"])
        if ev["what"] == "hit":
            pen.line([x - 6, y - 6, x + 6, y + 6], fill=(255, 60, 60), width=2)
            pen.line([x - 6, y + 6, x + 6, y - 6], fill=(255, 60, 60), width=2)
            pen.text((x + 7, y + 1), f"{ev['t']:.1f}s {ev['speed']:.1f}", fill=(255, 120, 120))
        elif ev["what"] == "land":
            pen.polygon([(x, y - 6), (x - 5, y + 4), (x + 5, y + 4)], outline=(255, 255, 255))
    for i, q in enumerate(d.get("aims", [])):
        if i % 2 == 0:
            x, y = at(q[1], q[3])
            pen.ellipse([x - 1.5, y - 1.5, x + 1.5, y + 1.5], fill=AIM)
    for m in d.get("marks", []):
        path = m["path"]
        for a, c in zip(path, path[1:]):
            pen.line([at(a[1], a[3]), at(c[1], c[3])], fill=MARK, width=2)
        for q in path:
            if abs(q[0] - round(q[0])) < 0.05:
                x, y = at(q[1], q[3])
                pen.ellipse([x - 2, y - 2, x + 2, y + 2], fill=MARK)
        if path:
            x, y = at(path[0][1], path[0][3])
            pen.text((x + 5, y - 12), f"{m['role']} {path[0][0]:.1f}s", fill=MARK)
    sw = d.get("swap")
    if sw:
        x, y = at(sw["x"], sw["z"])
        pen.ellipse([x - 7, y - 7, x + 7, y + 7], outline=SWAP, width=2)
        pen.text((x + 9, y + 2), f"swap {sw['t']:.1f}s", fill=SWAP)
    pen.text((x0 + 4, bottom + 4), f"from above, {span:.0f} m across, north up; a dot a second; brighter is faster (top {fastest:.1f} m/s); X a contact", fill=TEXT)


PLAN = (240, 190, 90)


def side_view(pen, d, x0, y0, w, h):
    pen.rectangle([x0, y0, x0 + w, y0 + h], outline=GRID)
    ways = []
    for b in d["bodies"]:
        acc, dist, last = 0.0, [], None
        for q in b["path"]:
            if last is not None:
                acc += math.hypot(q[X] - last[X], q[Z] - last[Z])
            dist.append(acc)
            last = q
        ways.append(dist)
    far = max([w_[-1] for w_ in ways if w_] + [1.0])
    tall = max([q[Y] + 1 for b in d["bodies"] for q in b["path"]] + [q[UNDER] for b in d["bodies"] for q in b["path"]] + [g["y"] + g["hh"] for g in d["gates"]] + [5.0]) * 1.08
    ground = min([q[UNDER] for b in d["bodies"] for q in b["path"]] + [0.0])
    sx = lambda m: x0 + m / far * w
    sy = lambda v: y0 + h - (v - ground) / (tall - ground) * h
    for v in range(0, int(tall) + 1, 5 if tall < 40 else 10):
        pen.line([x0, sy(v), x0 + w, sy(v)], fill=(28, 36, 48))
        pen.text((x0 - 24, sy(v) - 6), str(v), fill=DIM)
    if d["bodies"] and d["bodies"][0]["path"]:
        p0 = d["bodies"][0]["path"]
        poly = [(sx(m), sy(q[UNDER])) for m, q in zip(ways[0], p0)]
        pen.polygon([(sx(0), y0 + h)] + poly + [(sx(ways[0][-1]), y0 + h)], fill=(70, 62, 52))
        for g in d["gates"]:
            if g["kind"] in (3, 4):
                continue
            k = min(range(len(p0)), key=lambda i: math.hypot(p0[i][X] - g["x"], p0[i][Z] - g["z"]))
            gx = sx(ways[0][k])
            if g["kind"] == 0:
                pen.line([gx, sy(g["y"] - g["hh"]), gx, sy(g["y"] + g["hh"])], fill=(255, 255, 255), width=3)
            else:
                pen.ellipse([gx - 4, sy(g["y"]) - 4, gx + 4, sy(g["y"]) + 4], outline=(255, 255, 255), width=2)
    fastest = max([q[SPEED] for b in d["bodies"] for q in b["path"]] + [1.0])
    for n, b in enumerate(d["bodies"]):
        base = BODIES[n % len(BODIES)]
        pts = list(zip(ways[n], b["path"]))
        for (ma, a), (mc, c) in zip(pts, pts[1:]):
            pen.line([(sx(ma), sy(a[Y])), (sx(mc), sy(c[Y]))], fill=shade(base, 0.3 + 0.7 * min(1.0, c[SPEED] / fastest)), width=2)
        for m, q in pts:
            if abs(q[T] - round(q[T])) < 0.05 and round(q[T]) % 5 == 0:
                pen.ellipse([sx(m) - 2, sy(q[Y]) - 2, sx(m) + 2, sy(q[Y]) + 2], fill=base)
                if n == 0:
                    pen.text((sx(m) + 3, sy(q[Y]) - 13), str(round(q[T])), fill=TEXT)
    # The suit's leg plans, each from where it was made along the first body's way: dashed, with its seconds planned / flown.
    if d.get("plans") and d["bodies"] and d["bodies"][0]["path"]:
        p0 = d["bodies"][0]["path"]
        for pl in d["plans"]:
            k = min(range(len(p0)), key=lambda i: abs(p0[i][T] - pl["t"]))
            base = ways[0][k]
            pts = [(sx(min(far, base + q[1])), sy(q[2])) for q in pl["pts"]]
            for i, (a_, c_) in enumerate(zip(pts, pts[1:])):
                if i % 2 == 0:
                    pen.line([a_, c_], fill=PLAN, width=1)
            if pts:
                flown = pl.get("flown")
                tag = f"{pl['seconds']:.1f}/{flown:.1f} s" if isinstance(flown, (int, float)) and flown == flown else f"{pl['seconds']:.1f} s"
                pen.text((pts[-1][0] - 40, pts[-1][1] - 14), tag, fill=PLAN)
    if d["bodies"] and d["bodies"][0]["path"]:
        p0 = d["bodies"][0]["path"]
        along = lambda t: ways[0][min(range(len(p0)), key=lambda i: abs(p0[i][T] - t))]
        for m in d.get("marks", []):
            pts = [(sx(along(q[0])), sy(q[2])) for q in m["path"]]
            if len(pts) > 1:
                pen.line(pts, fill=MARK, width=2)
        sw = d.get("swap")
        if sw:
            gx = sx(along(sw["t"]))
            for v in range(0, h, 8):
                pen.line([gx, y0 + v, gx, y0 + min(h, v + 4)], fill=SWAP, width=1)
    pen.text((x0 + 4, y0 + 2), f"from the side: feet's height (m) against metres along each way ({far:.0f} m); brown what is under the first; white bars the gates; a dot each 5 s; dashed amber the plans (seconds planned/flown)", fill=TEXT)


def chart(pen, x0, y0, w, h, t1, series, hi, lo=0.0, step=None, label=""):
    pen.rectangle([x0, y0, x0 + w, y0 + h], outline=GRID)
    sy = lambda v: y0 + h - (max(lo, min(hi, v)) - lo) / (hi - lo) * h
    if step:
        v = math.ceil(lo / step) * step
        while v <= hi:
            pen.line([x0, sy(v), x0 + w, sy(v)], fill=(30, 38, 50) if v else (70, 80, 95))
            pen.text((x0 - 26, sy(v) - 6), f"{v:g}", fill=DIM)
            v += step
    for pts, colour, width in series:
        if len(pts) > 1:
            pen.line([(x0 + t / t1 * w, sy(v)) for t, v in pts], fill=colour, width=width)
    pen.text((x0 + 4, y0 + 1), label, fill=TEXT)
    return sy


def strip(pen, x0, y0, w, h, t1, path, colour_of):
    for a, c in zip(path, path[1:]):
        col = colour_of(a)
        if col:
            pen.rectangle([x0 + a[T] / t1 * w, y0, max(x0 + c[T] / t1 * w, x0 + a[T] / t1 * w + 1), y0 + h], fill=col)


def body_block(pen, d, n, x0, y0, w, t1, hands):
    b = d["bodies"][n]
    path, base = b["path"], BODIES[n % len(BODIES)]
    if not path:
        return y0
    tx = lambda t: x0 + t / t1 * w
    pen.text((x0, y0), f"{b['role']}", fill=base)
    y = y0 + 16
    top = max(q[SPEED] for q in path)
    hi = max(5.0, math.ceil(top / 5) * 5)
    chart(pen, x0, y, w, 110, t1, [([(q[T], q[LEVEL]) for q in path], shade(base, 0.5), 1), ([(q[T], q[SPEED]) for q in path], base, 2)], hi, 0, 5, "speed m/s (dim: level)")
    for ev in d["events"]:
        if ev["body"] != n:
            continue
        x = tx(ev["t"])
        if ev["what"] == "hit":
            pen.line([x, y, x, y + 110], fill=(255, 60, 60), width=2)
            pen.text((x + 2, y + 98), f"{ev['speed']:.1f}", fill=(255, 120, 120))
        elif ev["what"] == "gate":
            pen.line([x, y, x, y + 12], fill=(120, 255, 120), width=2)
        elif ev["what"] == "land":
            pen.polygon([(x, y + 110), (x - 5, y + 100), (x + 5, y + 100)], fill=(255, 255, 255))
            pen.text((x + 4, y + 86), f"v{ev['down']:.1f} h{ev['level']:.1f}", fill=(255, 255, 255))
    y += 116
    tall = max([q[OVER] for q in path if q[OVER] < 150] + [4.0])
    hi = max(4.0, math.ceil(tall / 5) * 5)
    chart(pen, x0, y, w, 64, t1, [([(q[T], min(q[OVER], hi)) for q in path], (220, 220, 220), 2), ([(q[T], q[VY]) for q in path], (110, 150, 200), 1)], hi, min(-5.0, min(q[VY] for q in path)), 5 if hi <= 15 else 10 if hi <= 40 else 25, "height over what is under (m); blue vertical speed")
    y += 70
    stam = max([q[STAMINA] for q in path] + [1.0])
    series = [([(q[T], q[STAMINA] / stam) for q in path], (120, 220, 120), 1)]
    if path[0][ENERGY] >= 0:
        series.append(([(q[T], q[ENERGY]) for q in path], (255, 220, 70), 2))
    chart(pen, x0, y, w, 44, t1, series, 1.0, 0, 0.5, f"reserve left (yellow), stamina (green, of {stam:.0f})")
    y += 50
    modes = d["modes"]
    strip(pen, x0, y, w, 12, t1, path, lambda q: MODES.get(modes[q[MODE]], (200, 200, 200)) if q[MODE] < len(modes) else None)
    for a, c in zip(path, path[1:]):
        if a[CHARGE] > 0:
            k = a[CHARGE]
            pen.rectangle([tx(a[T]), y + 13, max(tx(c[T]), tx(a[T]) + 1), y + 16], fill=(255, int(40 + 160 * (1 - k)), 200))
    pen.text((x0 - 34, y), "mode", fill=DIM)
    y += 18
    strip(pen, x0, y, w, 9, t1, path, lambda q: (60, 230, 240) if q[FLAGS] & COAST else (230, 120, 255) if q[FLAGS] & GLIDE else None)
    pen.text((x0 - 40, y - 2), "coast", fill=DIM)
    y += 12
    strip(pen, x0, y, w, 9, t1, path, lambda q: (230, 80, 60) if q[SPEED] < 0.5 and not q[FLAGS] & DONE and not q[FLAGS] & GROUNDED else (150, 110, 70) if q[FLAGS] & GROUNDED else (90, 90, 200) if q[FLAGS] & RESTING else None)
    pen.text((x0 - 40, y - 2), "still", fill=DIM)
    y += 12
    strip(pen, x0, y, w, 13, t1, path, lambda q: hands[q[HAND]] if 0 <= q[HAND] < len(hands) else None)
    # Each run of one manoeuvre wide enough is named in it.
    start = 0
    for i in range(1, len(path) + 1):
        if i == len(path) or path[i][HAND] != path[start][HAND]:
            h = path[start][HAND]
            a, c = tx(path[start][T]), tx(path[i - 1][T])
            if 0 <= h < len(b["hands"]) and c - a > 7 * len(b["hands"][h]):
                pen.text((a + 2, y + 1), b["hands"][h], fill=(0, 0, 0))
            start = i
    pen.text((x0 - 40, y), "hand", fill=DIM)
    y += 16
    for k, name in enumerate(d["keys"]):
        strip(pen, x0, y, w, 8, t1, path, lambda q: (int(40 + 2.1 * q[KEYS + k]),) * 3 if q[KEYS + k] > 0 else None)
        pen.text((x0 - 40, y - 2), name, fill=DIM)
        y += 11
    y += 3
    # The scale holds most of the turn; a rarer spike runs off it.
    rates = sorted(abs(q[RATE]) for q in path)
    hi = max(90, math.ceil(rates[int(0.98 * (len(rates) - 1))] / 90) * 90)
    chart(pen, x0, y, w, 52, t1, [([(q[T], q[RATE]) for q in path], (240, 170, 240), 1)], hi, -hi, hi, "view's turn, deg/s")
    y += 56
    for t in range(0, int(t1) + 1, 1 if t1 <= 12 else 2 if t1 <= 30 else 5):
        pen.text((tx(t) - 4, y), str(t), fill=DIM)
    sw = d.get("swap")
    if sw and n == 0:
        x = tx(sw["t"])
        pen.line([x, y0 + 16, x, y], fill=SWAP, width=1)
        pen.text((x + 3, y0 + 2), f"swap: {sw['kind']} {sw['species'].replace('core:', '')}", fill=SWAP)
        if sw["plan"] == sw["plan"] and sw["plan"] is not None:
            px = tx(sw["t"] + sw["plan"])
            pen.line([px, y0 + 16, px, y0 + 40], fill=AIM, width=2)
            pen.text((px + 3, y0 + 18), "plan", fill=AIM)
    return y + 16


def draw(file):
    d = json.loads(Path(file).read_text())
    t1 = max([b["path"][-1][T] for b in d["bodies"] if b["path"]] + [1.0])
    names = d["bodies"][0]["hands"] if d["bodies"] else []
    hands = hand_colours(len(names))
    height = max(TOP + 2 * PAD + 150, PAD + 24 + SIDE_H + 30 + 470 * len(d["bodies"]))
    img = Image.new("RGB", (W, height), BG)
    pen = ImageDraw.Draw(img)
    top_view(img, pen, d, PAD, PAD + 20, TOP)
    pl = d.get("played", {})
    verdict = "ARRIVED" if pl.get("arrived") else "NOT ARRIVED"
    summary = f"{d['title']}: {verdict} at {pl.get('seconds')} s (bound {pl.get('bound')}), gates {pl.get('gates')}/{pl.get('of')}, contacts {pl.get('contacts')} worst {pl.get('worst')}, stopped {pl.get('stopped')} ticks, switches {pl.get('switches')}/s, turn {pl.get('turn')} deg/s, jerk {pl.get('jerk')}"
    extra = []
    for k in ("caught", "unseen", "glided", "rests", "kept"):
        if pl.get(k) is not None:
            extra.append(f"{k} {pl[k]}")
    pen.text((PAD, 4), summary[:230], fill=TEXT)
    span = max(d["cols"], d["rows"]) * d["cell"]
    y = PAD + 20 + round(d["rows"] * d["cell"] * TOP / span) + 20
    pen.text((PAD, y), "  ".join(extra), fill=TEXT)
    y += 16
    # The legends: manoeuvres in hand, modes, and what the strips mean.
    x = PAD
    for name, c in zip(names, hands):
        wdt = 9 * len(name) + 22
        if x + wdt > TOP + PAD:
            x, y = PAD, y + 15
        pen.rectangle([x, y + 2, x + 10, y + 11], fill=c)
        pen.text((x + 14, y), name, fill=TEXT)
        x += wdt
    y += 18
    x = PAD
    for name, c in MODES.items():
        if name in d["modes"]:
            pen.rectangle([x, y + 2, x + 10, y + 11], fill=c)
            pen.text((x + 14, y), name, fill=TEXT)
            x += 9 * len(name) + 22
    y += 16
    pen.text((PAD, y), "pink under mode: a punch wound | coast: cyan coasting, violet the kite open | still: red held still in the air with somewhere to go, brown on the ground, blue resting | hand: what the pilot flies now", fill=DIM)
    y += 14
    pen.text((PAD, y), "speed: red line a contact (m/s), green tick a gate passed, white triangle a landing (v down, h level m/s)", fill=DIM)
    if d.get("swap"):
        y += 14
        sw = d["swap"]
        pen.text((PAD, y), f"yellow: the swap at {sw['t']:.1f} s; red: the {sw['species'].replace('core:', '')}'s way; green dots: the point the new course made for; green bar: where the plan made at the swap ends ({sw['plan']} s on)", fill=SWAP)
    side_view(pen, d, RX, PAD + 20, RW, SIDE_H)
    y = PAD + 24 + SIDE_H + 16
    for n in range(len(d["bodies"])):
        y = body_block(pen, d, n, RX, y, RW, t1, hands)
    out = Path(file).with_suffix(".png")
    img.save(out)
    print(out)


for f in sys.argv[1:]:
    draw(f)
