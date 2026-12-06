"""Pack the binary art and the map kits as release files and pin them in distribution/release.json.

    python3 tools/release/pack.py art OUTPUT [--root ROOT] [--private REPO] [--only PREFIX]
    python3 tools/release/pack.py pictures OUTPUT [--root ROOT]
    python3 tools/release/pack.py kits OUTPUT [--from var/kits]

Art is packed one archive to an asset: a creature, a vehicle, a set of sounds. A kit is one file to a city.
Each file is named for its own bytes (NAME.<12 hex of its SHA-256>.tar.zst), so a release can hold old files
beside new ones, an asset that did not change is never uploaded again, and a clone at any commit finds
exactly the files its manifest names. Packing the same files twice gives the same archive.

With --private REPO, an archive the manifest doesn't pin yet (new or changed art) is pinned to REPO's `art` release
instead of the public one. Previously packed archives keep their location during a private build. Without --private,
the selected archives move to the public release. It prints the files to upload to each repository. tools/private/publish.py won't publish a manifest that pins private archives.

With --only PREFIX, only the assets whose names start with PREFIX are packed, and every other asset keeps the archive
the manifest pins, so a few new assets need only their own files installed (core-screens- for the default screen media).
"""
import argparse
from collections import defaultdict
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "distribution/release.json"


def asset(path):
    """The archive a binary input belongs to: assets/source/core/creatures/dodo/... is core-creatures-dodo."""
    folders = path.split("/")[1:-1]
    if folders[0] == "raw":
        return "-".join(folders[:2])
    folders = folders[1:]
    return "-".join(folders[:3] if folders[:1] == ["core"] else folders[:2])


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def write_manifest(update):
    manifest = json.loads(MANIFEST.read_text()) if MANIFEST.exists() else {}
    manifest.update(update)
    # One file to a line, so a change to one asset is a change to one line.
    lines = ["{"]
    keys = list(manifest)
    for key in keys:
        value = manifest[key]
        comma = "," if key != keys[-1] else ""
        if isinstance(value, dict) and "files" in value:
            lines.append(f"  {json.dumps(key)}: {{")
            for k, v in value.items():
                if k != "files":
                    lines.append(f"    {json.dumps(k)}: {json.dumps(v)},")
            lines.append('    "files": [')
            lines += [f"      {json.dumps(f)}{',' if f is not value['files'][-1] else ''}" for f in value["files"]]
            lines.append(f"    ]\n  }}{comma}")
        else:
            lines.append(f"  {json.dumps(key)}: {json.dumps(value)}{comma}")
    with tempfile.TemporaryDirectory(dir=MANIFEST.parent) as tmp:
        part = Path(tmp) / MANIFEST.name
        part.write_text("\n".join(lines) + "\n}\n")
        part.replace(MANIFEST)


def archive(output, name, root, paths, validate=None):
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output) as tmp:
        part = Path(tmp) / "archive"
        with part.open("wb") as dest:
            with subprocess.Popen(["zstd", "-q", "-T1", "-3", "-c"], stdin=subprocess.PIPE, stdout=dest) as proc:
                with tarfile.open(fileobj=proc.stdin, mode="w|", format=tarfile.GNU_FORMAT) as tar:
                    for path in sorted(paths):
                        info = tarfile.TarInfo(Path(path).as_posix())
                        info.mode = 0o644
                        with (root / path).open("rb") as source:
                            info.size = os.fstat(source.fileno()).st_size
                            if validate:
                                validate(source, path)
                                source.seek(0)
                            tar.addfile(info, source)
                proc.stdin.close()
                if proc.wait():
                    raise SystemExit(f"Compression failed for {name}")
        digest = sha256(part)
        target = output / f"{name}.{digest[:12]}.tar.zst"
        part.replace(target)
    return {"name": name, "file": target.name, "bytes": target.stat().st_size, "sha256": digest}


def pack_art(output, root, private=None, only=None):
    before = json.loads(MANIFEST.read_text()).get("art", {}).get("files", []) if MANIFEST.exists() else []
    pinned = {f["file"]: f for f in before}
    groups = defaultdict(list)
    for path in (ROOT / "distribution/source-files.txt").read_text().splitlines():
        groups[asset(path)].append(path)
    output.mkdir(parents=True, exist_ok=True)
    files = []
    if only:
        # The others stay as pinned; those of the prefix that are no longer listed go.
        files = [f for f in before if not f["name"].startswith(only) and f["name"] in groups]
        groups = {name: paths for name, paths in groups.items() if name.startswith(only)}
    for name, paths in sorted(groups.items()):
        entry = archive(output, name, root, paths)
        known = pinned.get(entry["file"])
        repo = known.get("repository") if known and private else private
        if repo:
            entry["repository"] = repo
        files.append(entry)
    files.sort(key=lambda f: f["name"])
    listing = "\n".join(f'{f["name"]} {f["sha256"]}' for f in files)
    # The id names this exact set of archives. The installer leaves it in assets/.art-installed once all are in place.
    write_manifest({"art": {"release": "art", "id": hashlib.sha256(listing.encode()).hexdigest()[:16], "files": files}})
    print(f'{len(files)} art archives, {sum(f["bytes"] for f in files) / 2**30:.2f} GiB, in {output}')
    new = [f for f in files if f["file"] not in pinned or f.get("repository") != pinned[f["file"]].get("repository")]
    for repo in sorted({f.get("repository", "the public repository") for f in new}):
        names = [f["file"] for f in new if f.get("repository", "the public repository") == repo]
        print(f"{len(names)} new archives to upload to {repo}'s art release:")
        for n in names:
            print(f"  {n}")


def picture_keys(root, manifest, bundle):
    if not manifest.is_file():
        raise SystemExit(f"Missing built manifest {manifest}. Run bun run build with the art installed.")
    files = [f for f in json.loads(manifest.read_text())["files"] if f["role"] == "tex"]
    if not files:
        if bundle == "core":
            raise SystemExit("The core build has no textures.")
        return []
    expected = sorted((f["name"], f["format"], f["bytes"]) for f in files)
    if any(not (manifest.parent / n).is_file() or (manifest.parent / n).stat().st_size != size
           for n, _, size in expected):
        raise SystemExit(f"Incomplete built textures for {bundle}. Run bun run build again.")

    # Finished files normally share their inodes with the exact cache record that supplied them.
    matches = []
    built = root / ".cache/textures/built"
    for record in sorted(built.glob(f"{bundle}.*/built.json")):
        if record.parent.name.endswith(".making"):
            continue
        try:
            data = json.loads(record.read_text())
            if sorted((f["name"], f["format"], f["bytes"]) for f in data["files"]) != expected:
                continue
            linked = all((record.parent / n).is_file() and (manifest.parent / n).samefile(record.parent / n)
                         for n, _, _ in expected)
        except (OSError, ValueError, KeyError):
            continue
        keys = data.get("pictureKeys")
        if data.get("missingPictureKeys") or record.parent.name.endswith(".fallback"):
            keys = None
        matches.append((linked, keys))
    linked_keys = [keys for linked, keys in matches if linked]
    choices = linked_keys or [keys for _, keys in matches]
    if not choices or choices[0] is None or any(keys != choices[0] for keys in choices):
        raise SystemExit(f"No matching complete cooked inventory for {bundle}. Build with the cooked cache or AVIF-enabled Pillow.")
    keys = choices[0]
    if not isinstance(keys, list) or any(not isinstance(k, str) or not re.fullmatch(r"[0-9a-f]{64}", k) for k in keys):
        raise SystemExit(f"Invalid cooked picture key in {bundle}.")
    return keys


def check_picture(source, path):
    digest = source.read(32)
    if digest != hashlib.sha256(source.read()).digest():
        raise SystemExit(f"Corrupt cooked picture entry {path.name}. Restore or regenerate it before packing.")


def pack_pictures(output, root):
    if not (root / "assets/.art-installed").is_file():
        raise SystemExit("Install the painted art and run bun run build before packing pictures.")
    assets = root / "client/dist/assets"
    keys = set(picture_keys(root, assets / "manifest.json", "core"))
    landmarks = root / "assets/source/landmarks"
    for landmark in sorted(p for p in landmarks.glob("*") if p.is_dir()):
        keys.update(picture_keys(root, assets / "landmarks" / (landmark.name + ".json"), landmark.name))
    if not keys:
        raise SystemExit("The built textures did not use any cooked picture keys.")
    paths = [Path(".cache/textures/pictures", k[:2], k) for k in keys]
    for path in paths:
        if not (root / path).is_file():
            raise SystemExit(f"Missing cooked picture entry {path.name}. Restore or regenerate it before packing.")
    item = archive(output, "cooked-pictures", root, paths, check_picture)
    write_manifest({"pictures": {"files": [item]}})
    print(f'{len(keys)} cooked entries, {item["bytes"]:,} bytes in {output / item["file"]}')


def pack_kits(output, source):
    output.mkdir(parents=True, exist_ok=True)
    files = []
    for record in sorted(source.glob("*-*.json")):
        kit = json.loads(record.read_text())
        if "cut" not in kit:
            continue
        packed = record.with_name(f'{kit["city"]}-{kit["cut"]}.tar.gz')
        digest = sha256(packed)
        target = output / f'{kit["city"]}-{kit["cut"]}.{digest[:12]}.tar.gz'
        shutil.copyfile(packed, target)
        files.append({"city": kit["city"], "cut": kit["cut"], "file": target.name, "bytes": target.stat().st_size,
                      "sha256": digest, "made": kit["made"]})
    write_manifest({"kits": {"release": "map-kits", "files": files}})
    print(f'{len(files)} kits, {sum(f["bytes"] for f in files) / 2**20:.0f} MiB, in {output}')


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("kind", choices=["art", "kits", "pictures"])
    parser.add_argument("output", type=Path)
    parser.add_argument("--root", type=Path, default=ROOT, help="checkout with installed art or a finished picture build")
    parser.add_argument("--private", metavar="REPO", help="pin new or changed art archives to REPO's art release (art)")
    parser.add_argument("--only", metavar="PREFIX", help="pack only the assets whose names start with PREFIX (art)")
    parser.add_argument("--from", dest="source", type=Path, default=ROOT / "var/kits", help="where kit.ts packed the kits")
    args = parser.parse_args()
    if args.kind == "art":
        pack_art(args.output, args.root, args.private, args.only)
    elif args.kind == "pictures":
        pack_pictures(args.output, args.root)
    else:
        pack_kits(args.output, args.source)


if __name__ == "__main__":
    main()
