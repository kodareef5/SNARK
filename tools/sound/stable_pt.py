"""Stable Audio 3 Small SFX on CUDA: the upstream PyTorch package, run by generate.py's worker in .venv-stable.

One model load a chunk; each take is generated alone with its own seed and written as 32-bit float at the model's
rate, its channels as made. Weights and code are pinned (music.py's pin and source).
"""

import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import generate  # noqa: E402
import music  # noqa: E402

MODEL = "small-sfx"


def run_stable_torch(jobs):
    import json

    import soundfile as sf
    import torch

    sys.path.insert(0, str(music.CODE))
    music.pin()
    from stable_audio_3 import StableAudioModel

    stage = {}
    t0 = time.time()
    model = StableAudioModel.from_pretrained(MODEL, device="cuda", model_half=True)
    rate = int(model.model.sample_rate)
    stage["load"] = {"seconds": round(time.time() - t0, 1), "gpu_peak_gb": round(torch.cuda.max_memory_allocated() / 1e9, 2)}
    torch.cuda.reset_peak_memory_stats()
    runtime = {"torch": torch.__version__, "cuda": torch.version.cuda, "device": torch.cuda.get_device_name(0)}
    t0 = time.time()
    for job in jobs:
        s = job["settings"]
        out = Path(job["out"])
        out.parent.mkdir(parents=True, exist_ok=True)
        t1 = time.time()
        wav = model.generate(prompt=job["prompt"], negative_prompt=job["negative"] or None, duration=float(job["seconds"]),
                             steps=int(s["steps"]), cfg_scale=float(s["cfg"]), apg_scale=float(s["apg"]), seed=int(job["seed"]))
        wav = wav[0] if wav.dim() == 3 else wav
        sf.write(str(out), wav.float().cpu().numpy().T, rate, subtype="FLOAT")
        extra = {"writer": f"soundfile, 32-bit float, {wav.shape[0]} channels, {rate} Hz, the model's output unchanged",
                 "prompt_sent": job["prompt"], "pipeline": "tools/sound/stable_pt.py run_stable_torch",
                 "sample_seconds": round(time.time() - t1, 2), "runtime": runtime}
        out.with_suffix(".json").write_text(json.dumps(generate.recipe(job, extra), indent=2) + "\n")
        print(f"stable-pt {job['slot']} {out.name} {time.time() - t1:.1f}s", flush=True)
    stage["generate"] = {"seconds": round(time.time() - t0, 1), "gpu_peak_gb": round(torch.cuda.max_memory_allocated() / 1e9, 2)}
    del model
    torch.cuda.empty_cache()
    return stage
