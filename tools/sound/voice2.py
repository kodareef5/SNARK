"""Spoken lines from two newer voice models, each in a venv of its own, run by generate.py's worker on CUDA:

- "voxcpm": VoxCPM2 (`.venv-voxcpm`). It designs a voice from the description in parentheses before the line, as its
  model card says, or clones a reference take (the card's "ultimate cloning": the take as prompt and reference, with
  its transcript).
- "qwentts": Qwen3-TTS 12Hz 1.7B VoiceDesign (`.venv-qwentts`), the description as its `instruct`.
- "qwenclone": Qwen3-TTS 12Hz 1.7B Base (`.venv-qwentts`), which clones a reference take from it and its transcript.

    tools/sound/.venv/bin/python -W ignore tools/sound/generate.py <brief.json> --model voxcpm|qwentts|qwenclone

A prompt gives `text` (the line) and `instruction` (the voice), as for MOSS-VoiceGenerator (voice.py), or `reference`
(a take in the asset's work folder, `reference_<model>` for one model's) and `reference_text` (what it says) to clone.
One model load a chunk; each take is seeded (torch, numpy, random) before it samples and written as 32-bit float at
the model's rate. A take is capped a few seconds past the prompt's `seconds`, as MOSS's is, so a runaway line ends.
"""

import gc
import json
import random
import time
from importlib.metadata import version
from pathlib import Path

import models

VOXCPM_STEPS_PER_SECOND = 6.25  # VoxCPM2's language model: one step a 160 ms patch
QWEN_FRAMES_PER_SECOND = 12.5  # Qwen3-TTS-Tokenizer-12Hz: 24 kHz, 1920 samples a frame


def seed_all(seed):
    import numpy as np
    import torch

    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)


def stages():
    import torch

    stage = {}

    def mark(name, t0):
        stage[name] = {"seconds": round(time.time() - t0, 1), "gpu_peak_gb": round(torch.cuda.max_memory_allocated() / 1e9, 2)}
        torch.cuda.reset_peak_memory_stats()
        print(f"{name} {stage[name]}", flush=True)

    return stage, mark


def runtime(**more):
    import torch

    return {"torch": torch.__version__, "cuda": torch.version.cuda, "device": torch.cuda.get_device_name(0), **more}


def write(job, wav, rate, extra):
    import numpy as np
    import soundfile as sf

    import generate

    out = Path(job["out"])
    out.parent.mkdir(parents=True, exist_ok=True)
    wav = np.asarray(wav, dtype=np.float32).reshape(-1)
    sf.write(str(out), wav, rate, subtype="FLOAT")
    voice = {"instruction": job["instruction"]} if "instruction" in job else {}
    if "reference" in job:
        ref = Path(job["reference"])
        # The reference is a take under .work; its hash says which take it was if it is made again.
        voice = {"reference": str(ref.relative_to(models.WORK)) if ref.is_relative_to(models.WORK) else str(ref),
                 "reference_sha256": generate.sha256(ref), "reference_text": job["reference_text"]}
    extra = {**voice, "writer": f"soundfile, 32-bit float, mono, {rate} Hz, the model's output unchanged",
             "audio_seconds": round(len(wav) / rate, 3), **extra}
    out.with_suffix(".json").write_text(json.dumps(generate.recipe(job, extra), indent=2) + "\n")
    print(f"{job['model']} {job['slot']} {out.name} {extra['sample_seconds']}s for {extra['audio_seconds']}s", flush=True)


def run_voxcpm_torch(jobs):
    import torch
    from huggingface_hub import snapshot_download
    from voxcpm import VoxCPM

    spec = models.spec("voxcpm", "torch")
    code = {**spec["code"], "package": f"voxcpm {version('voxcpm')}"}
    path = snapshot_download(spec["repo"], revision=spec["revision"])
    stage, mark = stages()
    t0 = time.time()
    # torch.compile on, as the package ships it; no denoiser, which only cleans reference recordings.
    model = VoxCPM(voxcpm_model_path=path, zipenhancer_model_path=None, enable_denoiser=False, optimize=True, device="cuda")
    rate = int(model.tts_model.sample_rate)
    rt = runtime(compiled=True, dtype=model.tts_model.config.dtype)
    mark("load", t0)
    t0 = time.time()
    for job in jobs:
        s = job["settings"]
        ref = job.get("reference")
        sent = job["prompt"] if ref else f"({job['instruction']}){job['prompt']}"
        clone = {"prompt_wav_path": ref, "prompt_text": job["reference_text"], "reference_wav_path": ref} if ref else {}
        cap = int(float(job["seconds"]) * VOXCPM_STEPS_PER_SECOND) + 20
        t1 = time.time()
        seed_all(int(job["seed"]))
        wav = model.generate(text=sent, cfg_value=float(s["cfg_value"]), inference_timesteps=int(s["inference_timesteps"]), max_len=cap,
                             **clone)
        extra = {"prompt_sent": sent, "max_len": cap, "mode": "clone (prompt and reference)" if ref else "design",
                 "pipeline": "tools/sound/voice2.py run_voxcpm_torch",
                 "sample_seconds": round(time.time() - t1, 2), "runtime": rt, "code": code}
        write(job, wav, rate, extra)
    mark("generate", t0)
    del model
    gc.collect()
    torch.cuda.empty_cache()
    return stage


def run_qwentts_torch(jobs):
    import importlib.util

    import torch
    from huggingface_hub import snapshot_download
    from qwen_tts import Qwen3TTSModel

    spec = models.spec("qwentts", "torch")
    code = {**spec["code"], "package": f"qwen-tts {version('qwen-tts')}"}
    path = snapshot_download(spec["repo"], revision=spec["revision"])
    attn = "flash_attention_2" if importlib.util.find_spec("flash_attn") else "sdpa"
    stage, mark = stages()
    t0 = time.time()
    model = Qwen3TTSModel.from_pretrained(path, device_map="cuda:0", dtype=torch.bfloat16, attn_implementation=attn)
    rt = runtime(attention=attn, dtype="bfloat16", transformers=version("transformers"))
    mark("load", t0)
    t0 = time.time()
    for job in jobs:
        s = dict(job["settings"])
        language = s.pop("language", "English")
        cap = int(float(job["seconds"]) * QWEN_FRAMES_PER_SECOND) + 40
        t1 = time.time()
        seed_all(int(job["seed"]))
        wavs, rate = model.generate_voice_design(text=job["prompt"], instruct=job["instruction"], language=language,
                                                 max_new_tokens=cap, **s)
        extra = {"prompt_sent": job["prompt"], "max_new_tokens": cap, "sampling": model._merge_generate_kwargs(max_new_tokens=cap, **s),
                 "pipeline": "tools/sound/voice2.py run_qwentts_torch", "sample_seconds": round(time.time() - t1, 2),
                 "runtime": rt, "code": code}
        write(job, wavs[0], int(rate), extra)
    mark("generate", t0)
    del model
    gc.collect()
    torch.cuda.empty_cache()
    return stage


def run_qwenclone_torch(jobs):
    """Qwen3-TTS Base in its in-context mode: the reference take's codes and transcript lead, then the new line."""
    import importlib.util

    import torch
    from huggingface_hub import snapshot_download
    from qwen_tts import Qwen3TTSModel

    spec = models.spec("qwenclone", "torch")
    code = {**spec["code"], "package": f"qwen-tts {version('qwen-tts')}"}
    path = snapshot_download(spec["repo"], revision=spec["revision"])
    attn = "flash_attention_2" if importlib.util.find_spec("flash_attn") else "sdpa"
    stage, mark = stages()
    t0 = time.time()
    model = Qwen3TTSModel.from_pretrained(path, device_map="cuda:0", dtype=torch.bfloat16, attn_implementation=attn)
    rt = runtime(attention=attn, dtype="bfloat16", transformers=version("transformers"))
    mark("load", t0)
    t0 = time.time()
    prompts = {}
    for job in jobs:
        s = dict(job["settings"])
        language = s.pop("language", "English")
        key = (job["reference"], job["reference_text"])
        if key not in prompts:
            prompts[key] = model.create_voice_clone_prompt(ref_audio=job["reference"], ref_text=job["reference_text"])
        cap = int(float(job["seconds"]) * QWEN_FRAMES_PER_SECOND) + 40
        t1 = time.time()
        seed_all(int(job["seed"]))
        wavs, rate = model.generate_voice_clone(text=job["prompt"], language=language, voice_clone_prompt=prompts[key],
                                                max_new_tokens=cap, **s)
        extra = {"prompt_sent": job["prompt"], "mode": "clone (in context: reference codes and transcript)", "max_new_tokens": cap,
                 "sampling": model._merge_generate_kwargs(max_new_tokens=cap, **s), "pipeline": "tools/sound/voice2.py run_qwenclone_torch",
                 "sample_seconds": round(time.time() - t1, 2), "runtime": rt, "code": code}
        write(job, wavs[0], int(rate), extra)
    mark("generate", t0)
    del model
    gc.collect()
    torch.cuda.empty_cache()
    return stage
