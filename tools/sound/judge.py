"""Score candidates against what their slot asks for, with CLAP, for pick.py.

    tools/sound/.venv/bin/python tools/sound/judge.py <brief.json>... [--slot S] [--cuda]

For every candidate under .work/<asset>/takes/<slot>/ (and every event review.py found in it) this writes, to
.work/<asset>/judge.json:
- `match`: CLAP's cosine between the audio and the slot's text (its `want`, else the take's prompt), the higher of the
  two where both exist;
- `stray`: the highest cosine against texts for what a take must not be (music, speech, static, silence, wind);
- `score`: match less any amount stray exceeds it.
Scores are cached by file hash and model. The model runs on the CPU unless --cuda, which takes the render lock.
CLAP is pinned by revision; it only judges and ships nothing.
"""

import argparse
import fcntl
import hashlib
import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import generate  # noqa: E402

CLAP = {
    "general": ("laion/larger_clap_general", "ada0c23a36c4e8582805bb38fec3905903f18b41"),
}
# laion/larger_clap_music's text side gives every text nearly one embedding here (0.999 between "metal" and "a dog
# barking"), so music is judged by the general model, which tells them apart.
CLAP["music"] = CLAP["general"]
STRAY = {
    "general": ["music playing", "a person talking", "static noise", "silence", "wind blowing into a microphone"],
    "voice": ["music playing", "static noise", "silence", "a machine humming"],
    "music": ["silence", "static noise", "a person talking"],
}
RATE = 48000
VERSION = 1


class Judge:
    def __init__(self, which="general", device="cpu"):
        import torch
        from transformers import ClapModel, ClapProcessor

        torch.set_num_threads(8)
        repo, rev = CLAP[which]
        self.which, self.device, self.torch = which, device, torch
        self.model = ClapModel.from_pretrained(repo, revision=rev).to(device).eval()
        self.proc = ClapProcessor.from_pretrained(repo, revision=rev)
        self.texts = {}

    def text(self, words):
        if words not in self.texts:
            with self.torch.no_grad():
                t = self.proc(text=[words], return_tensors="pt", padding=True).to(self.device)
                e = self.model.get_text_features(**t)[0]
            self.texts[words] = (e / e.norm()).cpu().numpy()
        return self.texts[words]

    def audio(self, clips):
        """Unit embeddings of mono 48 kHz clips."""
        out = []
        with self.torch.no_grad():
            for i in range(0, len(clips), 16):
                a = self.proc(audios=clips[i:i + 16], sampling_rate=RATE, return_tensors="pt").to(self.device)
                e = self.model.get_audio_features(**a)
                out += list((e / e.norm(dim=-1, keepdim=True)).cpu().numpy())
        return out

    def score(self, emb, wants, strays):
        match = max(float(emb @ self.text(w)) for w in wants)
        stray = max(float(emb @ self.text(s)) for s in strays)
        return {"match": round(match, 4), "stray": round(stray, 4), "score": round(match - max(0.0, stray - match), 4)}


def load_mono(path, start=None, end=None):
    import soundfile as sf
    from scipy.signal import resample_poly

    x, sr = sf.read(str(path), dtype="float32", always_2d=True)
    x = x.mean(axis=1)
    if start is not None:
        x = x[int(start * sr): int(end * sr)]
    if sr != RATE:
        g = np.gcd(sr, RATE)
        x = resample_poly(x, RATE // g, sr // g).astype(np.float32)
    # CLAP reads at least a second; a short event is padded with silence.
    if len(x) < RATE:
        x = np.pad(x, (0, RATE - len(x)))
    return x


def wants_of(spec, recipe):
    out = [w for w in (spec.get("want"), recipe.get("prompt")) if w]
    # Stable Audio's prompts open with a tag CLAP never saw.
    return [w.replace("TrackType: SFX, ", "") for w in out] or ["a sound effect"]


def judge_brief(j, brief, slots=None):
    work = generate.work_dir(brief)
    measures = work / "measures.json"
    meas = json.loads(measures.read_text()) if measures.exists() else {}
    path = work / "judge.json"
    old = json.loads(path.read_text()) if path.exists() else {}
    out = {}
    n = 0
    for slot, spec in brief["slots"].items():
        if slots and slot not in slots:
            continue
        strays = STRAY["voice" if spec.get("words") or spec.get("trim") else j.which if j.which == "music" else "general"]
        for wav in sorted((work / "takes" / slot).glob("*.wav")):
            take = wav.stem
            digest = hashlib.sha256(wav.read_bytes()).hexdigest()[:16]
            key = f"{VERSION}:{j.which}:{digest}"
            prev = old.get(slot, {}).get(take)
            if prev and prev.get("key") == key:
                out.setdefault(slot, {})[take] = prev
                continue
            side = wav.with_suffix(".json")
            recipe = json.loads(side.read_text()) if side.exists() else {}
            wants = wants_of(spec, recipe)
            events = meas.get(slot, {}).get(take, {}).get("events", [])
            clips = [load_mono(wav)] + [load_mono(wav, e["start"], e["end"]) for e in events]
            embs = j.audio(clips)
            row = {"key": key, **j.score(embs[0], wants, strays), "events": [j.score(e, wants, strays) for e in embs[1:]]}
            out.setdefault(slot, {})[take] = row
            n += 1
    for slot in old:
        if slots and slot not in slots:
            out[slot] = old[slot]
    path.write_text(json.dumps(out, indent=1) + "\n")
    return n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("brief", nargs="+")
    ap.add_argument("--slot", action="append")
    ap.add_argument("--music", action="store_true", help="use CLAP's music model")
    ap.add_argument("--cuda", action="store_true")
    a = ap.parse_args()
    lock = None
    if a.cuda and sys.platform != "darwin":
        lock = open("/tmp/snark-render.lock", "w")
        fcntl.flock(lock, fcntl.LOCK_EX)
    j = Judge("music" if a.music else "general", "cuda" if a.cuda else "cpu")
    for b in a.brief:
        brief = generate.load_brief(b)
        print(f"{brief['asset']}: {judge_brief(j, brief, a.slot)} takes judged", flush=True)


if __name__ == "__main__":
    main()
