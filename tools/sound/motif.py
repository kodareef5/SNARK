"""The score's motif: one hook written as notes, rendered as guide audio, and a measure of how well a take keeps it.

    tools/sound/.venv/bin/python tools/sound/motif.py render OUT.wav [--bpm 96] [--shift 0] [--timbre metal] [--seconds 120]
    tools/sound/.venv/bin/python tools/sound/motif.py score TAKE.wav GUIDE.wav

Every track of the score grows from this hook: the guide is the starting audio of a track's base layer (music.py), at
the track's tempo, key and colour, and music_pick.py keeps candidates that still carry it. The hook is eight bars in D
minor over i-VI-III-VII|V, i-VI-iv-V. The guide is a plain synth, not music to ship; the model replaces its sound.
"""

import argparse
import sys
from pathlib import Path

import numpy as np

RATE = 44100
# (MIDI note, beats); 0 is a rest. Two four-bar phrases: a rising call and a higher answer that falls home.
HOOK = [
    (69, 1), (74, 1), (77, 1), (81, 1),
    (82, 1.5), (81, 0.5), (79, 1), (77, 1),
    (77, 1), (79, 1), (81, 1.5), (84, 0.5),
    (79, 2), (76, 1), (73, 1),
    (74, 1), (77, 1), (81, 1), (86, 1),
    (86, 1.5), (84, 0.5), (82, 1), (81, 1),
    (79, 1), (82, 1), (86, 1.5), (84, 0.5),
    (81, 3), (69, 1),
]
# Each chord as (root MIDI note in octave 3, minor?, beats).
CHORDS = [(50, True, 4), (46, False, 4), (53, False, 4), (48, False, 2), (45, False, 2),
          (50, True, 4), (46, False, 4), (55, True, 4), (45, False, 4)]
BARS = 8
TIMBRES = ("metal", "orchestra", "piano", "pluck", "synth", "choir")


def hz(n):
    return 440.0 * 2 ** ((n - 69) / 12)


def env(n, attack, release, sustain=1.0, decay=None):
    t = np.arange(n) / RATE
    e = np.minimum(1.0, t / max(attack, 1e-4)) * sustain
    if decay:
        e *= np.exp(-t / decay)
    tail = int(release * RATE)
    if tail and n > tail:
        e[-tail:] *= np.linspace(1, 0, tail)
    return e


def tone(f, n, timbre, rng):
    t = np.arange(n) / RATE
    vib = 1 + 0.004 * np.sin(2 * np.pi * 5.5 * t) if timbre in ("orchestra", "choir") else 1.0
    ph = 2 * np.pi * f * np.cumsum(np.full(n, 1.0) * vib) / RATE
    if timbre == "metal":
        saw = sum(np.sin(k * ph) / k for k in range(1, 16))
        return np.tanh(3.0 * saw) * env(n, 0.005, 0.05)
    if timbre == "orchestra":
        return sum(np.sin(k * ph) / k ** 1.4 for k in range(1, 10)) * env(n, 0.08, 0.15)
    if timbre == "choir":
        return (np.sin(ph) + 0.5 * np.sin(2 * ph) + 0.3 * np.sin(3 * ph) + 0.2 * np.sin(5 * ph)) * env(n, 0.12, 0.2)
    if timbre == "piano":
        return sum(np.sin(k * ph) * np.exp(-t * k * 1.5) / k for k in range(1, 8)) * env(n, 0.002, 0.08)
    if timbre == "pluck":
        period = max(2, int(RATE / f))
        buf = rng.uniform(-1, 1, period)
        out = np.empty(n)
        for i in range(n):
            out[i] = buf[i % period]
            buf[i % period] = 0.5 * (buf[i % period] + buf[(i + 1) % period]) * 0.996
        return out * env(n, 0.001, 0.05)
    sq = np.sign(np.sin(ph)) * 0.6 + 0.4 * np.sin(ph)
    return sq * env(n, 0.01, 0.06)


def render(bpm=96.0, shift=0, timbre="metal", seconds=120.0, drums=True, seed=1):
    """The hook looped for `seconds`: melody, chords, bass and (for most timbres) a plain beat, stereo float."""
    rng = np.random.default_rng(seed)
    beat = 60.0 / bpm
    total = int(seconds * RATE)
    lead = np.zeros(total)
    pad = np.zeros(total)
    bass = np.zeros(total)
    hits = np.zeros(total)
    loop_beats = BARS * 4
    reps = int(np.ceil(seconds / (loop_beats * beat)))
    for r in range(reps):
        b0 = r * loop_beats
        at = b0
        for note, beats in HOOK:
            i, n = int(at * beat * RATE), int(beats * beat * RATE)
            if note and i < total:
                n = min(n, total - i)
                lead[i:i + n] += tone(hz(note + shift), n, timbre, rng)
            at += beats
        at = b0
        for root, minor, beats in CHORDS:
            i, n = int(at * beat * RATE), int(beats * beat * RATE)
            if i < total:
                n = min(n, total - i)
                for step in (0, 3 if minor else 4, 7):
                    pad[i:i + n] += tone(hz(root + 12 + step + shift), n, "orchestra" if timbre != "metal" else "metal", rng) / 3
                for k in range(int(beats // 2)):
                    j = i + int(k * 2 * beat * RATE)
                    m = min(int(2 * beat * RATE), total - j)
                    if m > 0:
                        bass[j:j + m] += tone(hz(root - 12 + shift), m, "synth", rng)
            at += beats
    if drums and timbre not in ("choir", "orchestra"):
        n_beats = int(seconds / beat)
        kick_n, snare_n = int(0.25 * RATE), int(0.18 * RATE)
        tk = np.arange(kick_n) / RATE
        kick = np.sin(2 * np.pi * (50 + 90 * np.exp(-tk * 30)) * tk) * np.exp(-tk * 12)
        snare = rng.uniform(-1, 1, snare_n) * np.exp(-np.arange(snare_n) / RATE * 25)
        for k in range(n_beats):
            i = int(k * beat * RATE)
            src = kick if k % 2 == 0 else snare
            m = min(len(src), total - i)
            if m > 0:
                hits[i:i + m] += src[:m] * (1.0 if k % 2 == 0 else 0.6)
    mix = 0.45 * lead + 0.3 * pad + 0.35 * bass + 0.5 * hits
    mix /= max(1e-9, np.abs(mix).max()) / 0.8
    fade = int(0.01 * RATE)
    mix[:fade] *= np.linspace(0, 1, fade)
    mix[-fade:] *= np.linspace(1, 0, fade)
    return np.stack([mix, mix], axis=1).astype(np.float32)


def chroma(path, sr=22050):
    import librosa

    y, _ = librosa.load(str(path), sr=sr, mono=True)
    c = librosa.feature.chroma_cqt(y=y, sr=sr, hop_length=2048)
    return c / (np.linalg.norm(c, axis=0, keepdims=True) + 1e-9)


def score(take, guide):
    """How closely a take follows the guide's notes, 0 to 1: one less the mean cosine distance of their chroma along
    the best time alignment (DTW), so a take a little ahead or behind is not punished."""
    import librosa

    a, b = chroma(take), chroma(guide)
    n = min(a.shape[1], b.shape[1])
    a, b = a[:, :n], b[:, :n]
    cost = 1 - a.T @ b
    d, path = librosa.sequence.dtw(C=cost, global_constraints=True, band_rad=0.1)
    return round(float(1 - d[-1, -1] / len(path)), 4)


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("render")
    r.add_argument("out")
    r.add_argument("--bpm", type=float, default=96)
    r.add_argument("--shift", type=int, default=0)
    r.add_argument("--timbre", choices=TIMBRES, default="metal")
    r.add_argument("--seconds", type=float, default=120)
    r.add_argument("--no-drums", action="store_true")
    s = sub.add_parser("score")
    s.add_argument("take")
    s.add_argument("guide")
    a = ap.parse_args()
    if a.cmd == "render":
        import soundfile as sf

        Path(a.out).parent.mkdir(parents=True, exist_ok=True)
        sf.write(a.out, render(a.bpm, a.shift, a.timbre, a.seconds, not a.no_drums), RATE, subtype="FLOAT")
        print(a.out)
    else:
        print(score(a.take, a.guide))


if __name__ == "__main__":
    sys.exit(main())
