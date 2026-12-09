"""Make music and songs with ACE-Step 1.5 on CUDA: the layers of a music brief whose `model` (or whose track's) is `ace`.

    tools/sound/.venv-ace/bin/python tools/sound/ace.py <brief.json> [--track ID] [--layer NAME] [--force]

A track is made as music.py makes one. Its base comes from its prompt (text to music), from another track's chosen
layer (`from`), or from the motif's guide (`guide`); its further layers come from its chosen base. A layer made from
audio is ACE-Step's cover task: `strength` says how much the source's codes steer it, `noise` how far from the source
it starts (1 is fresh noise, as in music.py). A track may make its base here and its further layers in music.py. A track's `lyrics` are sung; without them it is instrumental. `think` lets the
planner LM write the song's codes first. Candidates are written as <layer>@<k>.wav for music_pick.py. Weights and code
are pinned; a run holds the render lock from loading to its last take.
"""

import argparse
import datetime
import fcntl
import hashlib
import json
import shutil
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import music  # noqa: E402

WORK = HERE / ".work"
COMMIT = "ca1e85fe9430179831e6bc6be790c332190a3866"
CODE = WORK / "src" / "ACE-Step-1.5"
DIT = "acestep-v15-turbo"
LM = "acestep-5Hz-lm-0.6B"
REVISIONS = {"ACE-Step/Ace-Step1.5": "19671f406d603126926c1b7e2adc169acbcade22",
             "ACE-Step/acestep-5Hz-lm-0.6B": "148d8ea0225bdab342ee1ae3a354275ccd60ca80"}
LICENCE = {"name": "MIT", "terms": "code and weights under MIT; the model card says its output may be used commercially"}


def jobs_of(brief, a):
    jobs = []
    for tid, track in brief["tracks"].items():
        if a.track and tid not in a.track:
            continue
        if "guide" in track:
            music.render_guide(brief, tid)
        for name, layer in track["layers"].items():
            if a.layer and name not in a.layer or music.model_of(track, layer) != "ace":
                continue
            src, _ = music.source_of(brief, tid, name)
            if src is not None and not src.exists():
                print(f"{tid}/{name}: waits for {src.parent.name}/{src.stem} to be chosen", flush=True)
                continue
            for k in range(1, int(layer.get("candidates", track.get("candidates", 3))) + 1):
                out = music.music_dir(brief) / tid / f"{name}@{k}.wav"
                if out.exists() and not a.force:
                    continue
                jobs.append((tid, track, name, layer, k, out, src))
    return jobs


def settings_of(track, layer, src):
    """The layer's own settings over its track's: how a cover holds its source."""
    s = {"strength": 0.7, "noise": 1.0, "steps": 8, "think": False}
    for k in s:
        if k in track:
            s[k] = track[k]
        if k in layer:
            s[k] = layer[k]
    if src is not None and "guide" in track and src.name == "guide.wav":
        s.update({k: track["guide"][k] for k in ("strength", "noise") if k in track["guide"]})
    return s


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("brief")
    ap.add_argument("--track", action="append")
    ap.add_argument("--layer", action="append")
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()
    brief = json.loads(Path(a.brief).resolve().read_text())
    jobs = jobs_of(brief, a)
    print(f"{len(jobs)} takes to make", flush=True)
    if not jobs:
        return
    lock = open("/tmp/snark-render.lock", "w") if sys.platform != "darwin" else None
    if lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
    sys.path.insert(0, str(CODE))
    import torch
    from acestep.handler import AceStepHandler
    from acestep.inference import GenerationConfig, GenerationParams, generate_music
    from acestep.llm_inference import LLMHandler

    t = time.time()
    # The DiT, its text encoder and the VAE fill about 6.9 GB of 8, so the planner LM fits only with them offloaded.
    think = any(settings_of(tr, ly, src)["think"] for _, tr, _, ly, _, _, src in jobs)
    dit = AceStepHandler()
    msg, ok = dit.initialize_service(project_root=str(CODE), config_path=DIT, device="cuda", offload_to_cpu=think)
    if not ok:
        raise SystemExit(f"ACE-Step DiT: {msg}")
    llm = None
    if think:
        llm = LLMHandler()
        msg, ok = llm.initialize(checkpoint_dir=str(CODE / "checkpoints"), lm_model_path=LM, backend="pt", device="cuda", offload_to_cpu=True)
        if not ok:
            print(f"ACE-Step LM did not load, so takes that think are left out: {msg[:200]}", flush=True)
            llm = None
            jobs = [j for j in jobs if not settings_of(j[1], j[3], j[6])["think"]]
            torch.cuda.empty_cache()
    print(f"ACE-Step loaded in {time.time() - t:.0f}s", flush=True)
    tmp = Path(tempfile.mkdtemp(dir=WORK))
    try:
        for tid, track, name, layer, k, out, src in jobs:
            s = settings_of(track, layer, src)
            lyrics = layer.get("lyrics", track.get("lyrics", ""))
            caption = f"{track['style']} {layer['prompt']}".strip()
            seed = int(track["seed"]) + 100 * int(layer.get("seed", 0)) + k
            params = GenerationParams(
                task_type="cover" if src is not None else "text2music",
                caption=caption, lyrics=lyrics or "[Instrumental]", instrumental=not lyrics,
                vocal_language=track.get("language", "en") if lyrics else "unknown",
                bpm=int(track["bpm"]), keyscale=track.get("key", ""), timesignature="4",
                duration=float(track["seconds"]), seed=seed, inference_steps=int(s["steps"]), thinking=bool(s["think"] and llm),
                src_audio=str(src) if src is not None else None,
                audio_cover_strength=float(s["strength"]), cover_noise_strength=1.0 - float(s["noise"]))
            config = GenerationConfig(batch_size=1, use_random_seed=False, seeds=[seed], audio_format="wav32")
            torch.cuda.reset_peak_memory_stats()
            t = time.time()
            res = generate_music(dit, llm, params, config, save_dir=str(tmp))
            secs = time.time() - t
            if not res.success or not res.audios or not res.audios[0].get("path"):
                print(f"{tid}/{name}@{k}: failed: {res.error or res.status_message}", flush=True)
                continue
            out.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(res.audios[0]["path"], out)
            recipe = {"track": tid, "layer": name, "candidate": k, "model": f"ACE-Step 1.5 {DIT}" + (f" with {LM}" if params.thinking else ""),
                      "repos": REVISIONS, "code": {"repo": "github.com/ace-step/ACE-Step-1.5", "commit": COMMIT}, "licence": LICENCE,
                      "task": params.task_type, "prompt": caption, "lyrics": lyrics, "seconds": track["seconds"], "bpm": track["bpm"],
                      "key": track.get("key", ""), "seed": seed, "settings": s,
                      "init_from": None if src is None else f"{src.parent.name}/{src.name}",
                      "seconds_to_make": round(secs, 1), "gpu_peak_gb": round(torch.cuda.max_memory_allocated() / 1e9, 2),
                      "torch": torch.__version__, "device": torch.cuda.get_device_name(0), "date": datetime.date.today().isoformat(),
                      "sha256": hashlib.sha256(out.read_bytes()).hexdigest()}
            out.with_suffix(".json").write_text(json.dumps(recipe, indent=2) + "\n")
            print(f"{tid}/{name}@{k}: {track['seconds']} s in {secs:.0f} s", flush=True)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    main()
