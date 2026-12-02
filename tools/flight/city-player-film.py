"""Compare both players on one simulation clock using frames captured by native-screen.ts."""
import json
import math
import os
import subprocess
import sys
import tempfile
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

W, H, FPS = 1200, 642, 30
PAPER, INK, MUTED = "#f4f2e9", "#122b30", "#506669"
TRAIL = ["#4869a0", "#28785e"]
REGULAR = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
TITLE = ImageFont.truetype(BOLD, 30)
SUB = ImageFont.truetype(BOLD, 18)
TEXT = ImageFont.truetype(REGULAR, 18)
SMALL = ImageFont.truetype(REGULAR, 15)


def label(pen, x, y, text, font=TEXT, color=INK):
    pen.text((x, y), text, font=font, fill=color, anchor="lm")


def map_view(pair):
    ref = pair["previous"]
    sx, sz = ref["start"]["x"], ref["start"]["z"]
    far = max((pair[k]["goals"] for k in pair), key=len)[-1]
    dx, dz = far["x"]-sx, far["z"]-sz
    length = math.hypot(dx, dz) or 1

    def local(x, z):
        return ((x-sx)*dx+(z-sz)*dz)/length, ((x-sx)*(-dz)+(z-sz)*dx)/length

    all_points = [local(f["x"], f["z"]) for c in pair.values() for f in c["frames"]]
    boxes = [[local(b["x"]+x*b["halfX"], b["z"]+z*b["halfZ"])
              for x, z in ((-1, -1), (1, -1), (1, 1), (-1, 1))] for b in ref["buildings"]]
    for box in boxes:
        all_points.extend(box)
    for c in pair.values():
        all_points.extend(local(g["x"], g["z"]) for g in c["goals"])
    xs, ys = zip(*all_points)
    scale = min(201/max(10, max(xs)-min(xs)), 105/max(10, max(ys)-min(ys)))
    midx, midy = (max(xs)+min(xs))/2, (max(ys)+min(ys))/2

    def at(x, y):
        return round(118+(x-midx)*scale), round(67+(y-midy)*scale)

    base = Image.new("RGB", (236, 134), "#dce5df")
    pen = ImageDraw.Draw(base)
    for box in boxes:
        pen.polygon([at(*v) for v in box], fill="#a1b1a9", outline="#70837c")
    return base, lambda p: at(*local(p["x"], p["z"])), scale


@lru_cache(maxsize=4)
def capture(path):
    with Image.open(path) as img:
        return img.convert("RGB").resize((560, 315), Image.Resampling.LANCZOS)


def frames(pair, work, chapter, total, labels=("Previous player", "City player")):
    old, new = pair["previous"], pair["candidate"]
    base = Image.new("RGB", (W, H), PAPER)
    pen = ImageDraw.Draw(base)
    label(pen, 28, 25, "MERIDIAN  /  PAIRED FLIGHT REVIEW", SUB, MUTED)
    label(pen, 28, 62, old["title"], TITLE)
    label(pen, 922, 25, f"COURSE {chapter} OF {total}", SUB)
    label(pen, 922, 63, f'Same layout  ·  seed {old["seed"]}', SMALL, MUTED)
    map_image, at, scale = map_view(pair)
    tracks = {k: [at(f) for f in pair[k]["frames"]] for k in pair}
    longest = max(len(old["frames"]), len(new["frames"]))
    for tick in range(longest):
        page = base.copy()
        pen = ImageDraw.Draw(page)
        for col, pilot in enumerate(("previous", "candidate")):
            x = 28+584*col
            clip = pair[pilot]
            poses, result = clip["frames"], clip["result"]
            i = min(tick, len(poses)-1)
            p = poses[i]
            captured = i if (i % 2 == 0 or i == len(poses)-1) else i-1
            key = f'{clip["stage"]}-{clip["seed"]}-{captured}.jpg'
            page.paste(capture(str(work/pilot/key)), (x, 121))
            label(pen, x, 102, labels[col], SUB, TRAIL[col])

            mini = map_image.copy()
            mp = ImageDraw.Draw(mini)
            path = tracks[pilot]
            if i > 0:
                mp.line(path[:i+1], fill=TRAIL[col], width=2)
            gx, gy = at(p["goal"])
            radius = max(3, round(p["radius"]*scale))
            mp.ellipse((gx-radius, gy-radius, gx+radius, gy+radius), outline="#975e1b", width=2)
            px, py = path[i]
            mp.ellipse((px-3, py-3, px+3, py+3), fill=TRAIL[col])
            page.paste(mini, (x, 451))

            tx = x+253
            if i == len(poses)-1:
                status = "Clean finish" if result["clean"] else "Failed · "+result["reason"]
                stamp = f'{result["ticks"]/FPS:.2f} s'
                color = "#166640" if result["clean"] else "#9b492d"
            else:
                status = "Grounded" if p["grounded"] else "Airborne"
                stamp = f'{p["speed"]:.1f} m/s'
                color = INK
            label(pen, tx, 470, status, SUB, color)
            label(pen, tx, 501, stamp)
            kind = "Land" if p["goalKind"] == "land" else "Fly through"
            label(pen, tx, 535, f'Target {p["leg"]} / {result["legCount"]}   ·   {kind}', SMALL, MUTED)
            height = f'{p["heightAboveTerrain"]:.1f} m above terrain' if "heightAboveTerrain" in p else f'{p["y"]:.1f} m elevation'
            label(pen, tx, 565, f'{height}   ·   {p["contacts"]} wall contacts', SMALL, MUTED)

        label(pen, 28, 610, f'Simulation clock   {tick/FPS:05.2f} s', SMALL)
        pen.rectangle((286, 609, W-28, 612), fill="#c0cec4")
        pen.rectangle((286, 609, 286+(W-314)*tick//max(1, longest-1), 612), fill="#537967")
        yield page


def render(trace, work, output):
    replay = json.loads(trace.read_text())
    pairs, labels = replay["clips"], replay.get("labels") or ("Previous player", "City player")
    if not pairs or any(c["tickRate"] != FPS for pair in pairs for c in pair.values()):
        raise ValueError("expected matched flight clips at 30 physics ticks per second")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as directory:
        tmp = Path(directory)
        args = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pixel_format", "rgb24",
                "-video_size", f"{W}x{H}", "-framerate", str(FPS), "-i", "-", "-c:v", "libx264", "-threads", "2",
                "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p", str(tmp/"reel.mp4")]
        chapters, count = [";FFMETADATA1"], 0
        with subprocess.Popen(args, stdin=subprocess.PIPE) as proc:
            for n, pair in enumerate(pairs):
                begin = count
                final = max(len(v["frames"]) for v in pair.values())-1
                for i, page in enumerate(frames(pair, work, n+1, len(pairs), labels)):
                    repeat = 1 + (FPS//2 if i == 0 else 0) + (2*FPS if i == final else 0)
                    raw = page.tobytes()
                    for _ in range(repeat):
                        proc.stdin.write(raw)
                    count += repeat
                chapters += ["[CHAPTER]", f"TIMEBASE=1/{FPS}", f"START={begin}", f"END={count}", "title="+pair["previous"]["title"]]
            proc.stdin.close()
            if proc.wait():
                raise RuntimeError("ffmpeg failed to encode the comparison")
        (tmp/"chapters").write_text("\n".join(chapters)+"\n")
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(tmp/"reel.mp4"),
                        "-f", "ffmetadata", "-i", str(tmp/"chapters"), "-map", "0:v", "-map_metadata", "1", "-map_chapters", "1",
                        "-c", "copy", "-movflags", "+faststart", str(tmp/"complete.mp4")], check=True)
        os.replace(tmp/"complete.mp4", output)


if __name__ == "__main__":
    render(Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]))
