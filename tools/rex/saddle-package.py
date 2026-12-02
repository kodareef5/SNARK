"""Build the offline Rex saddle review from native renders, field recordings and its release pin."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile
import zipfile

from PIL import Image

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
REX = ROOT / "assets/source/core/creatures/rex"


def load(path):
    return json.loads(path.read_text())


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def movie(path):
    return json.loads(subprocess.check_output(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
         "stream=codec_name,nb_frames,width,height,r_frame_rate,duration", "-of", "json", str(path)]
    ))["streams"][0]


def glb(path):
    with path.open("rb") as f:
        magic, version, size, count, chunk = struct.unpack("<4sIIII", f.read(20))
        if (magic, version, size, chunk) != (b"glTF", 2, path.stat().st_size, 0x4E4F534A):
            raise ValueError("Incomplete GLB")
        return json.loads(f.read(count))


def copy_previous(previous, review, studio, media):
    prior = load(previous / "media/review.json")
    if prior["orbit"] != review["orbit"] or prior["nativeSha256"] == review["nativeSha256"]:
        raise ValueError("A comparison needs distinct saddles and matching orbit angles")
    lines = (previous / "SHA256SUMS.txt").read_text().splitlines()
    sums = {path: checksum for checksum, path in (line.split("  ", 1) for line in lines)}
    names = ["brow", "cockpit", "emitters", "flank"]
    for angle in range(review["orbit"]):
        bare = f"bare-{angle}"
        with Image.open(studio / (bare + ".png")) as new, Image.open(previous / "media" / (bare + ".webp")) as old:
            if new.size != old.size or new.convert("RGB").tobytes() != old.convert("RGB").tobytes():
                raise ValueError(f"Camera, light or pose differs at angle {angle}")
        names.append(f"tek-{angle}")
    for name in names:
        path = previous / "media" / (name + ".webp")
        if digest(path) != sums[path.relative_to(previous).as_posix()]:
            raise ValueError(f"The earlier review image changed: {name}")
        shutil.copyfile(path, media / ("previous-" + name + ".webp"))
    review["previous"] = {"nativeSha256": prior["nativeSha256"], "commit": prior["build"]["commit"]}


def package(work, archive, dist, dest, previous=None):
    studio, field = work / "studio", work / "field"
    review, live, codecs = load(studio / "review.json"), load(field / "field.json"), load(studio / "codecs.json")
    stage_build = load(dist / "build.json")
    if not stage_build["clean"] or stage_build["wire"] != live["wire"]:
        raise ValueError("Field recording and production build differ")
    manifest = digest(dist / "assets/manifest.json")
    if (previous or "manifestSha256" in live) and live.get("manifestSha256") != manifest:
        raise ValueError("The mounted recording must use the reviewed art manifest")
    if {r["format"] for r in codecs} != {"bc", "astc", "rgba"} or any(r["manifestSha256"] != manifest for r in codecs):
        raise ValueError("The texture samples must come from the same built client")
    pin = next(r for r in load(ROOT / "distribution/release.json")["art"]["files"] if r["name"] == "core-creatures-rex")
    if (archive.name, archive.stat().st_size, digest(archive)) != (pin["file"], pin["bytes"], pin["sha256"]):
        raise ValueError("The supplied release archive differs from the Rex pin")
    prefix = "assets/source/core/creatures/rex/"
    packed = subprocess.check_output(["tar", "--zstd", "-xOf", str(archive), prefix + "rex.snpk"])
    if review["nativeSha256"] != digest(REX / "rex.snpk") or review["nativeSha256"] != sha256(packed).hexdigest():
        raise ValueError("The stills and archive need the same Rex mesh")
    credits = (REX / "CREDIT.txt").read_text()
    model = glb(studio / "Rex-Tek-Saddle.glb")
    if [m["name"] for m in model["meshes"]] != ["core:rex", "core:saddle_rex_tek/worn"]:
        raise ValueError("The review GLB needs the body and worn Tek armor")
    if len(model["skins"][0]["joints"]) != review["joints"] or model["asset"]["copyright"].strip() != credits.strip():
        raise ValueError("GLB rig or credit mismatch")
    if [a["name"] for a in model["animations"]] != [c["name"] for c in review["clips"]]:
        raise ValueError("GLB and native animation libraries differ")
    if any("uri" in obj for obj in model["buffers"] + model["images"]):
        raise ValueError("The review GLB must embed every resource")
    p = live["pulse"]
    if min(p["shots"], p["effects"].get("core:plasma_bolt", 0), p["effects"].get("core:plasma_burst", 0)) < 1 or not all(live[k] for k in ("bite", "roar", "dismounted")):
        raise ValueError("Mounted actions or visible pulse effects are missing")
    dest.parent.mkdir(parents=True, exist_ok=True)
    zip_path = dest.parent / (dest.name + "-Review.zip")
    with tempfile.TemporaryDirectory(dir=dest.parent, prefix=".rex-saddle-") as tmp:
        stage = Path(tmp) / "review"
        media = stage / "media"
        media.mkdir(parents=True)
        game = stage / "game-art"
        game.mkdir()
        shutil.copyfile(archive, game / archive.name)
        shutil.copyfile(studio / "Rex-Tek-Saddle.glb", stage / "Rex-Tek-Saddle.glb")
        (stage / "CREDIT.txt").write_text(credits)
        review.update(archive=archive.name, build=stage_build, approach=(studio / "approach.png").is_file(),
                      target=(field / "target.png").is_file())
        if previous:
            copy_previous(previous, review, studio, media)
        (media / "review.json").write_text(json.dumps(review, indent=2))
        shutil.copyfile(studio / "codecs.json", media / "codecs.json")
        shutil.copyfile(field / "field.json", media / "field.json")
        names = [f"{gear}-{i}" for gear in ("bare", "leather", "tek") for i in range(review["orbit"])]
        names += ["brow", "cockpit", "emitters", "flank", "codec-bc", "codec-astc", "codec-rgba"]
        if review["approach"]:
            names += ["approach"]
        names += ["lod-" + str(i) for i, _ in enumerate(review["shell"])]
        pictures = [studio / (n + ".png") for n in names] + [field / "mounted.png", field / "driver.png"]
        if review["target"]:
            pictures.append(field / "target.png")

        def convert(path):
            with Image.open(path) as img:
                img.save(media / (path.stem + ".webp"), "WEBP", lossless=True, method=4)

        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(convert, pictures))
        for clip in review["clips"]:
            film = studio / (clip["name"] + ".mp4")
            info = movie(film)
            if info["codec_name"] != "h264" or int(info["nb_frames"]) != clip["frames"] or info["r_frame_rate"] != "30/1":
                raise ValueError(f"Native clip timing differs in {film}")
            shutil.copyfile(film, media / film.name)
        transcode = ["ffmpeg", "-nostdin", "-v", "error", "-y"]
        encode = ["-an", "-vf", "fps=30,pad=ceil(iw/2)*2:ceil(ih/2)*2", "-c:v", "libx264", "-threads", "2",
                  "-crf", "17", "-preset", "fast", "-pix_fmt", "yuv420p", "-movflags", "+faststart"]
        subprocess.run(transcode + ["-i", str(field / "field.webm")] + encode + [str(media / "field.mp4")], check=True)
        start = max(0, p["start"] - .25)
        subprocess.run(transcode + ["-ss", str(start), "-i", str(media / "field.mp4"), "-t", str(p["end"] - start)] +
                       encode + [str(media / "pulse.mp4")], check=True)
        if float(movie(media / "pulse.mp4")["duration"]) < p["end"] - start - .15:
            raise ValueError("The recorded pulse sequence ends too early")
        metadata = json.dumps(review, separators=(",", ":")).replace("<", "\\u003c")
        (stage / "index.html").write_text((HERE / "saddle-review.html").read_text().replace("__REX_REVIEW__", metadata))
        files = sorted(f for f in stage.rglob("*") if f.is_file())
        (stage / "SHA256SUMS.txt").write_text("".join(f"{digest(f)}  {f.relative_to(stage).as_posix()}\n" for f in files))
        output = Path(tmp) / "review.zip"
        all_files = sorted(f for f in stage.rglob("*") if f.is_file())
        with zipfile.ZipFile(output, "w") as z:
            for f in all_files:
                info = zipfile.ZipInfo(f.relative_to(stage).as_posix(), (1980, 1, 1, 0, 0, 0))
                info.external_attr = 0o644 << 16
                if f.suffix in {".glb", ".json", ".html", ".txt"}:
                    info.compress_type = zipfile.ZIP_DEFLATED
                z.writestr(info, f.read_bytes())
        with zipfile.ZipFile(output) as z:
            if z.testzip() or any(sha256(z.read(f.relative_to(stage).as_posix())).hexdigest() != digest(f) for f in all_files):
                raise ValueError("ZIP entries differ from the offline review")
        dest.mkdir(exist_ok=True)
        for f in all_files:
            target = dest / f.relative_to(stage)
            target.parent.mkdir(parents=True, exist_ok=True)
            os.replace(f, target)
        os.replace(output, zip_path)
    print(dest / "index.html")
    print(f"{zip_path}\n{zip_path.stat().st_size:,} bytes · SHA-256 {digest(zip_path)}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("work", "pinned_archive", "built_client", "desktop_folder"):
        parser.add_argument(arg, type=Path)
    parser.add_argument("--previous", type=Path, help="An earlier offline review rendered with matching cameras")
    args = parser.parse_args()
    package(*(p.resolve() if p else None for p in vars(args).values()))
