"""Encode the radio's chosen songs and jingles whole, for streaming: assets/source/core/radio/songs/<track>.opus and
songs.json.

    tools/sound/.venv/bin/python tools/sound/radio_export.py [<brief.json>] [--kbps 64]

Each song is cut where it stops sounding, levelled a little under the score (-18 LUFS, peaks under -2 dB), its top
softened above 16 kHz so a long drive is easy on the ear, faded in and out, and encoded stereo Opus by ffmpeg. A
track whose take is not chosen yet (song_pick.py) is left out. The recipe of each goes beside it.
"""

import argparse
import json
import subprocess
import sys
from pathlib import Path

import soundfile as sf

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import music  # noqa: E402
from music_export import sounding  # noqa: E402

ROOT = HERE.parent.parent
BRIEF = ROOT / "assets/source/core/radio/sound/brief.json"
OUT = ROOT / "assets/source/core/radio/songs"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("brief", nargs="?", default=str(BRIEF))
    ap.add_argument("--kbps", type=int, default=64)
    a = ap.parse_args()
    brief = json.loads(Path(a.brief).resolve().read_text())
    OUT.mkdir(parents=True, exist_ok=True)
    listed, size = [], 0
    for tid, track in brief["tracks"].items():
        name = track["base"]
        src = music.music_dir(brief) / tid / f"{name}.wav"
        if not src.exists():
            print(f"{tid}: not chosen yet; left out")
            continue
        end = min(sounding(src) + 1.0, sf.info(str(src)).duration)
        fade = min(1.5, end / 6)
        af = f"atrim=0:{end:.3f},loudnorm=I=-18:TP=-2:LRA=11,lowpass=f=16000,afade=t=in:d=0.03,afade=t=out:st={end - fade:.3f}:d={fade:.3f}"
        out = OUT / f"{tid}.opus"
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(src), "-af", af, "-ar", "48000", "-ac", "2",
                        "-c:a", "libopus", "-b:a", f"{a.kbps}k", "-vbr", "on", str(out)], check=True)
        recipe = json.loads((src.with_suffix(".json")).read_text())
        cf = src.parent / "choices.json"
        if cf.exists():
            recipe["chosen"] = json.loads(cf.read_text()).get(name, {}).get("kept")
        recipe["stored_as"] = f"Opus {a.kbps} kb/s stereo (ffmpeg libopus): {af}; the master is made again from this recipe"
        (OUT / f"{tid}.json").write_text(json.dumps(recipe, indent=2) + "\n")
        seconds = round(sf.info(str(out)).duration, 3)
        listed.append({"id": tid, "seconds": seconds})
        size += out.stat().st_size
    (OUT / "songs.json").write_text(json.dumps({"tracks": listed}, indent=1) + "\n")
    print(f"{len(listed)} songs, {size / 1e6:.1f} MB, in {OUT}")


if __name__ == "__main__":
    main()
