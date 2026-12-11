"""Choose each song's take: the one whose words are heard best and that sounds most like what was asked, with no holes.

    tools/sound/.venv/bin/python -W ignore tools/sound/song_pick.py <brief.json> [--track ID] [--cuda]

For songs and jingles made by ace.py (a music brief's tracks with `lyrics`, or instrumental ones): every candidate
<layer>@<k>.wav is measured as music_pick.py measures a layer (holes, clipping), heard by Whisper against its lyrics
(the share of the lyrics' words heard, in order; nonsense syllables count as words) and judged by CLAP's music model
against its style and prompt. The best is copied to <layer>.wav and the measures go to choices.json. --cuda runs
Whisper and CLAP on the GPU under the render lock.
"""

import argparse
import fcntl
import json
import re
import shutil
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import judge as judging  # noqa: E402
import music  # noqa: E402
import music_pick  # noqa: E402
import transcribe  # noqa: E402

WORDS_WEIGHT = 20
JUDGE_WEIGHT = 30


def sung(lyrics):
    """The lyrics without their section tags and asides."""
    return " ".join(re.sub(r"\[[^\]]*\]|\([^)]*\)", " ", lyrics).split())


def windows(x, n=6, seconds=10.0):
    """Six ten-second stretches across a song, as CLAP hears ten seconds at a time."""
    w = int(seconds * judging.RATE)
    if len(x) <= w:
        return [x]
    return [x[int(s):int(s) + w] for s in np.linspace(0, len(x) - w, n)]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("brief")
    ap.add_argument("--track", action="append")
    ap.add_argument("--cuda", action="store_true")
    a = ap.parse_args()
    brief = json.loads(Path(a.brief).resolve().read_text())
    todo = []
    for tid, track in brief["tracks"].items():
        if a.track and tid not in a.track:
            continue
        for name in track["layers"]:
            cands = sorted((music.music_dir(brief) / tid).glob(f"{name}@*.wav"))
            if cands:
                todo.append((tid, track, name, cands))
    if not todo:
        print("nothing to pick")
        return
    lock = open("/tmp/snark-render.lock", "w") if a.cuda else None
    if lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
    import soundfile as sf
    import torch
    from huggingface_hub import snapshot_download
    from transformers import pipeline

    device = "cuda" if a.cuda else "cpu"
    path = snapshot_download(transcribe.WHISPER["repo"], revision=transcribe.WHISPER["revision"])
    asr = pipeline("automatic-speech-recognition", model=path, device=device, torch_dtype=torch.float16 if a.cuda else torch.float32,
                   chunk_length_s=30)
    clap = judging.Judge("music", device)
    for tid, track, name, cands in todo:
        lyrics = sung(track["layers"][name].get("lyrics", track.get("lyrics", "")))
        want = f"{track['style']} {track['layers'][name]['prompt']}".strip()
        wemb = clap.text(want)
        rows = {}
        for c in cands:
            m = music_pick.measure(c)
            m["judge"] = round(float(np.mean([e @ wemb for e in clap.audio(windows(judging.load_mono(c)))])), 3)
            score = m["score"] + JUDGE_WEIGHT * m["judge"]
            if lyrics:
                x, rate = sf.read(str(c), dtype="float32", always_2d=True)
                import librosa

                mono = librosa.resample(x.mean(axis=1), orig_sr=rate, target_sr=16000)
                lang = {"es": "es"}.get(track.get("language", "en"), "en")
                heard = asr({"raw": np.ascontiguousarray(mono), "sampling_rate": 16000}, generate_kwargs={"language": lang, "task": "transcribe"})["text"].strip()
                m["heard"] = heard[:400]
                m["words"] = transcribe.match(lyrics, heard)
                score += WORDS_WEIGHT * m["words"]
            m["song_score"] = round(score, 3)
            rows[c.stem] = m
        best = max(rows, key=lambda k: rows[k]["song_score"])
        d = music.music_dir(brief) / tid
        shutil.copyfile(d / f"{best}.wav", d / f"{name}.wav")
        shutil.copyfile(d / f"{best}.json", d / f"{name}.json")
        cf = d / "choices.json"
        choices = json.loads(cf.read_text()) if cf.exists() else {}
        choices[name] = {"kept": best, "measures": rows}
        cf.write_text(json.dumps(choices, indent=1) + "\n")
        b = rows[best]
        print(f"{tid}/{name}: {best} (judge {b['judge']:.2f}" + (f", words {b['words']:.2f}" if "words" in b else "") + f", holes {b['dropouts']:.2f})", flush=True)


if __name__ == "__main__":
    main()
