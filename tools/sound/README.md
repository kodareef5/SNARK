# Sound tools

Local audio models make most sound effects, spoken lines and music. Their takes are measured, picked by rule and
cut into the asset folders by the scripts here. This folder is how a take is made and how it can be made again.

**It is not part of the build.** `bun run build`, `bun run check` and the server never run anything here, and never
need a GPU, Python or a model. The build reads only what this folder has already written into `assets/source`
(`sounds.json` and the takes, installed from the `art` release). For sports sounds the packer renders the tracked
`foley.json` voices into short PCM takes during the build. Everything after the model (cutting, levelling,
coding) is the repository's own code.

You need this folder only to **make or remake sounds**, on a machine with an NVIDIA GPU (or an Apple Silicon Mac).

- [Asking for a sound](#asking-for-a-sound): no GPU needed
- [Setting up a machine](#setting-up-a-machine)
- [Making sounds](#making-sounds): effects, layers, spoken lines, music
- [Briefs](#briefs): what a run is asked to make
- [Listening](#listening)
- [Shipping takes](#shipping-takes): from the asset folder to the `art` release
- [Making a take again](#making-a-take-again)
- [The models](#the-models)
- [What has been learned](#what-has-been-learned)
- [Rules](#rules)

## Finding a take in play

Open **Shift+F3 → Audio** and choose a recent effect. **Preview** plays the selected take.
**Copy ref** gives its sound ID, take number and hash. Admins can press **Source** first
to include the sheet, source file and cut or voice in the copied reference.

## Asking for a sound

Wanted, missing and replacement sounds are rows in [`assets/source/sound-requests.md`](../../assets/source/sound-requests.md).
Anyone can add a row in their own branch: one sound a row, named as the game looks it up (`<owner>/sound/<name>`,
such as `core:dodo/sound/chase`), with what fires it, its length, whether it loops, how many takes, and the nearest
sound that exists. A replacement names the sound it replaces and says why.

`bun run sounds` lists every occasion the game fires that no sound answers; `bun run sounds --all` lists every
occasion. Neither needs a GPU, but both read the cue sheets only once the whole `art` release is installed
(`bun run media art`, about 3.7 GiB, with GitHub CLI); before that they report every occasion silent.

Whoever makes the sound answers the row on a branch of their own (below), and deletes the row when that branch is on
`main`.

## Setting up a machine

### What it needs

| | Linux (CUDA) | Mac (MLX) |
| --- | --- | --- |
| GPU | NVIDIA, 8 GB or more (made on an RTX 4070 Laptop with 8 GB) | Apple Silicon (made on one with 24 GB) |
| Memory | 32 GB or more: a MOSS run starts once 10 GB is free, a voice run once 14 GB is, VoxCPM2 once 12 GB is | — |
| Python | 3.12; [uv](https://docs.astral.sh/uv/) if present, else `python3.12 -m venv` | 3.12 |
| Disk | about 15 GB of venvs and 35 GB of weights (the Hugging Face cache) | about 10 GB of weights |
| Also | `flock`, `ffmpeg` (music export); Bun and GitHub CLI (`gh`) to install the shipped takes and listen | `ffmpeg`, Bun, `gh` |

### Installing

```sh
tools/sound/setup.sh                     # PYTHON=... chooses the interpreter
```

On Linux this makes two venvs, because their pins conflict:

- `tools/sound/.venv` from `requirements-cuda.txt`: MOSS-SoundEffect (torch 2.9, transformers 4.57), Whisper, and the
  measuring and picking scripts.
- `tools/sound/.venv-stable` from `requirements-stable.txt`: Stable Audio 3 for music, and MOSS-VoiceGenerator, whose
  code needs transformers 5 (torch 2.7.1).

VoxCPM2 and Qwen3-TTS (its VoiceDesign and Base models share one) each want a venv of their own, made by hand for
now (`setup.sh` does not make them):

```sh
uv venv -p 3.12 tools/sound/.venv-voxcpm  && uv pip install -p tools/sound/.venv-voxcpm/bin/python voxcpm==2.0.3 soundfile
uv venv -p 3.12 tools/sound/.venv-qwentts && uv pip install -p tools/sound/.venv-qwentts/bin/python qwen-tts==0.1.1 soundfile
```

It then fetches the pinned MOSS-TTS and Stable Audio 3 source into `tools/sound/.work/src/` (MOSS-TTS is checked
against its SHA-256) and the MOSS-SoundEffect v2.0 weights at their pinned revision. Running it again changes nothing
that is already right. On a Mac it makes `.venv` from `requirements.txt` and fetches the MLX ports and their weights.

The other weights download the first time a model runs, each at the revision pinned in `models.py` or `music.py`.
**Stable Audio 3 is gated**: accept its terms on Hugging Face (`stabilityai/stable-audio-3-medium`, and
`stable-audio-3-small-sfx` for a Mac), then sign in once with `tools/sound/.venv/bin/hf auth login`.

### Keeping the heavy parts outside the clone

The venvs, the weights and `.work/` (every candidate a run makes) are large and never committed. A machine that makes
sounds for long should keep them in one place outside any clone, so a new clone or worktree costs nothing:

```sh
mkdir -p ~/.cache/snark-sound/work
ln -s ~/.cache/snark-sound/.venv        tools/sound/.venv
ln -s ~/.cache/snark-sound/.venv-stable tools/sound/.venv-stable
ln -s ~/.cache/snark-sound/work         tools/sound/.work
tools/sound/setup.sh
```

Git ignores the links as it ignores the folders. Weights stay in the Hugging Face cache (`HF_HOME`).

### Sharing the GPU

Every model run on Linux holds the render lock, `/tmp/snark-render.lock` (`flock`, waiting up to two hours), and
waits up to 30 minutes for the machine to have the memory free that its model needs. Any other GPU job on the machine should take the
same lock (`flock /tmp/snark-render.lock <command>`), so two jobs never share 8 GB. No process holds a model between
runs. A Mac runs without the lock, a few takes at a time.

## Making sounds

Every command runs from the root of the clone. A run is **make, measure, pick, accept**: candidates go to
`tools/sound/.work/<asset>/` and are never committed. Only what `accept.py` writes into the asset folder is kept.

On Linux, `generate.py` needs `--model moss` or `stable` (effects; `stable` runs in `.venv-stable`) or `--model voice`,
`voxcpm`, `qwentts` or `qwenclone` (spoken lines). Stable Audio's music model runs through `music.py`, ACE-Step through
`ace.py`. A long run of many briefs goes through `batch.py` ([below](#many-briefs-batchpy)).

### Effects (MOSS-SoundEffect)

```sh
py=tools/sound/.venv/bin/python
$py -W ignore tools/sound/generate.py assets/source/core/creatures/dodo/sound/brief.json --model moss
$py -W ignore tools/sound/review.py assets/source/core/creatures/dodo/sound/brief.json --out tools/sound/.work/core/creatures/dodo/review
$py -W ignore tools/sound/pick.py assets/source/core/creatures/dodo/sound/brief.json
$py -W ignore tools/sound/accept.py assets/source/core/creatures/dodo/sound/brief.json tools/sound/.work/core/creatures/dodo/picks.json
bun run sounds
```

- **`generate.py`** makes each prompt's takes, seeds `seed`, `seed+1`, and so on, as
  `.work/<asset>/takes/<slot>/<model>-pt-<seed>.wav` with a recipe beside each (`<model>-<seed>.wav` on a Mac, so
  the two never meet). Takes already made are kept unless `--force`. `--slot` and `--prompt` narrow a run; several
  briefs can be given at once.
- **`review.py`** measures every candidate (`measures.json`) and draws a contact sheet of spectrograms per slot,
  with accepted takes framed green. Give `--out` under `.work`: without it the sheets replace the ones kept in the
  asset's review folder.
- **`pick.py`** chooses by measure, not by ear: the loudest clean events, one from each file first; a seamless
  stretch for a loop; the whole file for a slot that keeps whole. Clipped files, noisy floors and impacts over a
  steady tone are skipped. Where `judge.py` has scored the slot, takes under the floor (0.15, or the slot's
  `judge_floor`) are skipped and the rest are ranked by the judge first. `--prefix` limits it to one model's
  candidates (default `moss-pt`; `""` for every model).
- **`judge.py`** scores how well each candidate matches its prompt with CLAP (`laion/larger_clap_general`, for music
  too: the music model's text side gives every text nearly the same embedding): its similarity to the prompt, less any lead a stray text has over it (music, speech, hiss,
  silence and the like by kind). Scores go to `.work/<asset>/judge.json`. Round one's accepted takes score 0.14 at the
  5th percentile and 0.34 at the median, which set the floor.
- **`accept.py`** stores each pick as a cut (`cut.py`: the event plus 50 ms each side, mono, 24-bit or the brief's
  `bits`) under the asset's `sound/takes/<slot>/`, and writes `sounds.json` and `recipes.json`. Picks are added to
  the takes already accepted; `--replace` starts the picked slots afresh. Files under `takes/` that no take names
  are removed.

### Synthesised and layered takes (`layer.ts`)

```sh
bun tools/sound/layer.ts assets/source/core/sfx/greatsword/sound/brief.json    # --only <slot>/<name> for one
```

`layer.ts` makes a candidate by summing parts. A part is a voice of the build's own synthesis (`tools/pack/foley.ts`:
struck modes and a burst of noise) or a span of another candidate. The asset's `sound/layers.json` holds the voices
and, for each slot, its named layers; the head of `layer.ts` gives the fields.

- The candidate is `foley-<name>.wav` when every part is a voice and `layer-<name>.wav` when a model's span is in
  it. Its recipe keeps each voice's numbers and each span's own recipe. `accept.py` takes it like any candidate; give
  its picks bounds.
- Use it where the models fail: a chime that must start from silence, a hum that must loop, a body under a thin take.
- Place a voice 50 ms into the mix (`"at": 0.05`) and start the pick a few milliseconds before it, so the build's
  fade lands on silence.
- A part's `rate` plays its span slower and lower (0.66) or quicker and higher. Its `highpass` takes what is under
  that many Hz off its file before the span is cut. Use the first to bring a cry to its animal's size, and the second
  where a take's rumble would set its level.
- `remake.py` sums a layered take again from the candidates in `.work`. Run `generate.py` on the brief first: it
  brings back a model's part.
- Do not name a voice in `sounds.json` beside archived takes. The build takes the tracked voice file as proof that
  the takes are installed, and fails in a clone with no art.

### Spoken lines (MOSS-VoiceGenerator)

```sh
py=tools/sound/.venv/bin/python
brief=assets/source/core/sfx/voices/sound/brief.json
$py -W ignore tools/sound/generate.py $brief --model voice      # its worker runs in .venv-stable
flock /tmp/snark-render.lock $py -W ignore tools/sound/transcribe.py $brief --cuda
$py -W ignore tools/sound/review.py $brief --out tools/sound/.work/core/sfx/voices/review
$py -W ignore tools/sound/pick.py $brief --prefix voice-pt
$py -W ignore tools/sound/accept.py $brief tools/sound/.work/core/sfx/voices/picks.json
```

A voice is designed from a description (`instruction`: an accent, an age, a mood) with no reference recording, and
says the prompt's `text`. `transcribe.py` runs Whisper over each take and writes `heard.json`: what it said, how well
its words match the line, and where the line is, because the model often opens with a mumble and a pause.
`pick.py` then cuts to that span, and in a slot marked `"words": true` drops a take that did not say its line.
Without `--cuda` Whisper runs on the CPU (about 15 s a take) and needs no lock.

`--model voxcpm` (VoxCPM2) and `--model qwentts` (Qwen3-TTS VoiceDesign) design a voice from the same `instruction`.
`transcribe.py` hears every spoken model's takes; `pick.py` takes `--prefix voxcpm-pt` or `qwentts-pt` to keep one model's.

A voice designed afresh for every line drifts from line to line, even on one seed. Where one person must speak many
lines (a radio DJ, an announcer), design the first line, pick its best take, cut it to its words, and clone it: a
prompt's `reference` names that take by its path in the asset's work folder, and `reference_text` gives its words.
With a reference, `--model voxcpm` clones instead of designing, and `--model qwenclone` (Qwen3-TTS Base) only clones.
`reference_<model>` and `reference_text_<model>` give one model its own.

### Music (Stable Audio 3 Medium, ACE-Step 1.5)

```sh
py=tools/sound/.venv-stable/bin/python
brief=assets/source/core/music/sound/brief.json
$py tools/sound/music.py $brief            # then music_pick.py, again, until nothing waits
$py tools/sound/music_pick.py $brief
$py tools/sound/music_export.py $brief     # assets/source/core/music/<track>/<layer>.opus and music.json
```

A track is two minutes in layers by intensity (calm, tense, combat, climax). Its base layer comes from its prompt or
from another track's layer (`from`), and every further layer is made from the base as starting audio, so all keep
its tempo, bars and key and the game can cross between them on a bar. `music.py` makes `candidates` of each layer;
`music_pick.py` measures them (dropouts, steadiness, clipping, beats against the base, a rise in loudness and
brightness) and copies the one it keeps. A layer whose source is not chosen yet waits for the next round.
`music_export.py` encodes the chosen layers to Opus, cut to loop on a bar; a stinger (`family: "sting"`) plays once,
uncut. Stable Audio clamps what it decodes to full scale; `music.py` holds that clamp off and scales a loud take
under full scale whole instead. `music_demo.py <brief> <track>` writes a
walk through the intensities to hear. `music_pick.py` runs in `.venv` (it needs librosa).

The score shares one theme. `motif.py` holds it as notes (an 8-bar hook and its chords in D minor) and renders guide
audio at any tempo, key and timbre (`motif.py render out.wav --bpm 96 --timbre metal`). A track with `guide` starts
from that audio instead of noise, so the theme is in it; `guide.noise` says how far the model may move from it.
`music_pick.py` scores how much of the theme each candidate keeps (chroma against the guide under time warping,
0 to 1; the same notes in another timbre score 0.99, unrelated music in the same key about 0.79) and weighs it into
the pick. On the title, Stable Audio kept the theme at a guide noise of 0.7 (0.91 to 0.97) and lost it at 0.8 and 0.9.

A track with `"model": "ace"` is made by ACE-Step 1.5 instead (`tools/sound/.venv-ace/bin/python tools/sound/ace.py
<brief>`): from its prompt, or as a cover of the guide or another track's layer (`strength`, how much the source
steers; `noise`, how far from the source it starts, 1 being fresh noise as in `music.py`). A layer may name its own
`model`, so a track can make its base with ACE-Step and its further layers with Stable Audio on the base's bars. Its
`lyrics` are sung; `think` lets ACE-Step's planner write the song
first. Radio songs are ACE-Step tracks with lyrics.

### Many briefs (`batch.py`)

```sh
tools/sound/.venv/bin/python tools/sound/batch.py <queue.json>      # --check runs its self-checks
```

A queue is `{"items": [{"id", "brief", "models", "slots"?, "prefix"?, "replace"?}]}` in the order to make them. One
thread makes each item's takes through `generate.py`, retrying an abort (the lock, the memory wait, a worker) up to
four times; takes already made are kept, so a retry or a rerun loses nothing. A second thread finishes each made item
while the next is on the GPU: `review.py --out`, Whisper for worded slots, `judge.py`, `pick.py` and `accept.py`.
Logs go to `.work/logs/<id>.log` and the state of each item to `.work/status-<queue>.json`. Several queues may run at
once and share the GPU through the lock. Queues that share an asset finish it one item at a time (a lock in its work
folder), since `accept.py` rewrites its sheet; each item's picks are `picks-<id>.json`. Touch `.work/STOP` to stop
them after their current items.

## Briefs

Each asset that has sounds has `sound/brief.json` beside its `sounds.json`. The music has one brief of its own
(`assets/source/core/music/sound/brief.json`, with `tracks` in place of `slots`).

| Field | Where | Says |
| --- | --- | --- |
| `asset` | top | the asset folder under `assets/source`, which names the work folder |
| `about`, `notes` | top | what the thing is and sounds like; what was learned making it |
| `bits` | top | 16 to store its cuts as 16-bit (the large libraries) |
| `slots` | top | one per sound the cue sheet names |
| `kind` | slot | `voice` (syllables merge into one call), `impact` or `step` (each hit apart) |
| `range`, `level`, `vary` | slot | metres heard, loudness in dB, how far each play varies; copied into `sounds.json` |
| `want` | slot | the sound asked for, in words |
| `keep`, `loop`, `whole`, `trim`, `words`, `space` | slot | how many takes to keep; cut to loop; keep the file whole; keep each clean take whole; check the words; `ear` for a sound not placed in the world |
| `prompts` | slot | each a prompt to run |
| `id`, `text`, `seconds`, `seed`, `takes` | prompt | its name, the text, the length, the first seed, how many takes |
| `models` | prompt | which models run it (default all) |
| `instruction` | prompt | the voice to design (voice model) |
| `reference`, `reference_text` | prompt | a take in the work folder to clone and its words (`voxcpm`, `qwenclone`) |
| `takes_<m>`, `text_<m>`, `seconds_<m>`, `settings.<m>` | prompt | one model's own count, text, length or settings; a torch run reads `<model>-pt` |

## Listening

**The owner hears picks in play and asks for a redo.** Picks are made by measure and the judge, and a wave merges
once its checks pass. A redo is the slot run again through a queue with new prompts or seeds, accepted with
`--replace`.

```sh
bun install --frozen-lockfile
bun run media art          # every archive: the game reads the sound sheets only once all are installed
PORT=8790 bun tools/dev.ts
```

- `http://localhost:8790/sounds.html`, the sound board: every owner and every occasion it has, what sets it off in
  play, and how this build hears it (its own takes, a stand-in, a shared sound, or none), with each take playable
  with its file, length and recipe. It is an admin's page: open on a `--dev` server, as `tools/dev.ts` runs.
- `http://localhost:8790/`: open the console (backquote or Tab), `enablecheats`, then `spawn dodo 1 40` and walk
  among them. `sound` lists the sounds, `sound <name>` plays one three metres ahead.
- `assets/source/core/music/listen.html`, opened from its folder, plays a track's layers together and switches
  intensity on the bar.

## Shipping takes

Git carries no audio: `*.wav` and `*.opus` under `assets/` are ignored. What Git carries is each asset's `brief.json`,
`sounds.json` and `recipes.json`. The takes themselves travel in the public repository's **`art` release**, one
archive to an asset (`core-sfx-ui`, `core-creatures-dodo`, `core-music-dread`), each named for its own bytes and
pinned in `distribution/release.json`. `bun run media art` installs them.

A branch that adds sounds therefore carries two things: the changed `sounds.json` and `recipes.json` (and the brief),
and the takes. The release is updated from the owner's checkout, which has upload rights:

1. With every art archive installed (`bun run media art`) and the new takes in place, the inventory of binary
   inputs, `distribution/source-files.txt`, is written from what is installed.
2. `python3 tools/release/pack.py art OUT` packs one archive to an asset and pins them in `release.json`. An asset
   that did not change packs to the same file as before, so only changed assets have new files.
3. `gh release upload art OUT/<new files> --repo kodareef5/SNARK` uploads the new ones; the old files stay, so every
   commit still finds the files its manifest names.
4. `release.json` and `source-files.txt` are committed on the branch with the recipes.

A contributor without upload rights opens the branch with the recipes and sends the new takes beside it, as a
tarball of each asset's `sound/takes/` (or the music's Opus files).

## Making a take again

Every accepted take keeps beside it, in `recipes.json`: the prompt, seed, model, repository and revision, settings,
licence, the source file's SHA-256 and the cut in frames.

```sh
tools/sound/.venv/bin/python tools/sound/remake.py assets/source/core/creatures/dodo/sound
```

remakes each source once into `.work/remake/`, cuts it as the recipe says, and compares. Takes from the torch
backend come back **close, not identical**: the compiled DiT differs slightly from one process to the next (a sample
differs by 0.02 at most), so `remake.py` reports them as close. MLX takes come back identical on a Mac.
`assets/source/core/creatures/dodo/sound/make.sh` is the same for the dodo.

## The models

All are pinned by repository and revision in `models.py` (and `music.py`); a take's recipe names what really made it.

| Model | Makes | Runs on | Venv | Time on an 8 GB laptop GPU | Licence |
| --- | --- | --- | --- | --- | --- |
| MOSS-SoundEffect v2.0 | effects, steps, creature calls | CUDA (upstream PyTorch), Mac (MLX) | `.venv` | 32 s a take after a first that compiles (about 100 s); GPU peak 5.8 GB | Apache-2.0 |
| MOSS-VoiceGenerator, with MOSS-Audio-Tokenizer | spoken lines from a described voice | CUDA | `.venv-stable` | about 1.5 s a line; 4.3 GB sampling, 7.3 GB decoding | Apache-2.0 |
| Stable Audio 3 Medium | music | CUDA | `.venv-stable` | about 5 s for two minutes | Stability AI Community: free under US$1M annual revenue, registration for commercial use, outputs ours |
| Stable Audio 3 Small SFX | effects, foley, steps | CUDA (upstream PyTorch), Mac (MLX) | `.venv-stable` on CUDA, `.venv` on a Mac | 0.2 s a take on CUDA, 1 s on a Mac | Stability AI Community |
| ACE-Step 1.5 (turbo DiT, 0.6B planner LM) | score tracks as covers of the guide, sung songs | CUDA | `.venv-ace` | measured in `planning/workstreams/sound-round-2.md` | MIT |
| CLAP (`laion/larger_clap_general`) | the judge's prompt-match score | CPU or CUDA | `.venv` | under a second for a slot's takes | Apache-2.0 |
| VoxCPM2 | spoken lines from a described voice, or cloned from a take | CUDA | `.venv-voxcpm` | about 2.8 s a line (0.9 of its length); 60 s to load the first time (it compiles), 16 to 28 s after; GPU peak 6.0 GB; 11.8 GB of memory | Apache-2.0 |
| Qwen3-TTS 12Hz 1.7B VoiceDesign | spoken lines from a described voice | CUDA | `.venv-qwentts` | about 1.4 s a line (0.7 of its length); 3 s to load; GPU peak 4.5 GB | Apache-2.0 |
| Qwen3-TTS 12Hz 1.7B Base | spoken lines cloned from a take | CUDA | `.venv-qwentts` | about 2.9 s a radio line (0.7 of its length); GPU peak 4.7 GB | Apache-2.0 |
| Whisper large-v3-turbo | checks what a spoken take says | CPU or CUDA | `.venv` | 15 s a take on the CPU | MIT |

## What has been learned

- **MOSS always denoises 30 s**, whatever length is asked, so a prompt asks for several events with pauses ("three
  separate knocks ... with pauses between"), and `pick.py` takes the events apart.
- MOSS gives the cleaner, more animal calls and squawks; Stable Audio's effects model gives clean, fast foley and
  steps but little variety between seeds.
- Stable Audio effects: keep lengths to whole seconds (1.2, 1.5 and 2.5 s gave clipped noise on MLX). Any prompt with
  "animal vocalisation" gave broadband noise. Its prompts start "TrackType: SFX, ...".
- Prompts that missed: "mumble" (a rumble, or a human mumble), "chirrup" (small-bird chirps), a squawk with wing flaps
  (thumps only), "panic" on MOSS (buried in wing noise).
- On 8 GB: leave `torch.compile` on (eager mode keeps a bf16 copy of every fp32 weight under autocast and runs out of
  memory), and do not use upstream's CPU offload (it holds 17 GB of system memory and pushes other jobs into swap).
- The voice model often opens with a short mumble and a second of silence, or adds a word after the line; the cut
  from `heard.json` removes them.
- Eight radio lines designed one by one from one description and one seed sounded like several people (speaker
  cosine 0.14 to 0.51 between lines); the same lines cloned from one take held (0.58 to 0.73). Words matched as well
  either way. None of the three voice models gave a scream: most came out a short "Ah!".
- Music layers keep their track's bars but beats line up only loosely (onset correlation 0.0 to 0.13), so a change of
  layer can sound like a cross into a related passage. A lower `noise` keeps layers closer, at some cost in
  intensity.
- A cue sheet's bounds that start at 0.0 put the build's 3 ms fade on the onset. Landings with a strong sub-bass ring
  sound quiet when levelled on plain RMS (`loudness` in `tools/pack/sound.ts`).
- 16-bit cuts are a third smaller than 24-bit with nothing lost in the game's 16-bit pack; large libraries set
  `"bits": 16`.
- Stable Audio often starts a hard sound (a clang, a chime) on its file's first sample, at a tenth to a half of its
  peak, at 1 s and at 2 s alike. A prompt that tells of a motion before the hit ("slam together", "chops down into",
  "is caught") left 10 to 150 ms of silence first. Look at a hit's first millisecond before taking it.
- Whooshes on Stable Audio: "deep" and "heavy" alone gave a thump under 500 Hz, "bright airy hiss" alone gave hiss with
  nothing under 500 Hz, and "a sharp bright airy swish over a deep rush of wind" gave both. Now and then a take is a
  second of noise at -90 dB, which `review.py` marks silent.
- A sword swing asked of MOSS came as a crack with a ringing blade, not a whoosh. A slash, a clang or a chime from
  MOSS starts clean from silence and rings one to two seconds: cut it where it has fallen 25 dB or more.
- A hum for a loop: Stable Audio's were swells under 120 Hz, and a singing bowl beat or died away on both models. A
  plain hum from MOSS held within 3 dB over 3.5 s.
- A level a take cannot reach with its peak at -1 dB makes the takes of one sound play unalike, since the build holds
  each at its peak. Clangs and thuds reached -17 to -22 dB.
- `pick.py` takes the loudest clean events. Where a sound's character matters more, write the picks by hand with
  bounds: the loudest whoosh was a thump with no air.
- MOSS on a Mac (MLX, 4-bit DiT) takes 3.5 to 4 minutes a take, more while the machine builds. The Mac's requirements
  also install and run on Python 3.14.
- Stable Audio's chimes sit too high for a small speaker: a spoon on a glass and a run of tiny bells had 94% and more
  of their energy over 5 kHz, with their onsets cut. MOSS asked for a rising chime gave one pure tone 2 to 4 s long.
  Synthesise a chime (`layer.ts`): struck modes at 1.7 to 3.5 kHz start from silence, and a rise is a run of notes
  45 ms apart.
- A synthesised hum that loops: give every partial a whole number of turns and a quarter in the loop's length.
  `cut.py`'s equal-power crossfade then holds each at its level; a whole number of turns swells 3 dB at the join.
- "Deep" in a prompt for a hit put 68 to 77% of the take under 120 Hz, which a laptop does not give. "A hard heavy
  crunch ... with a solid thud" put 22 to 24% there. Stable Audio asked for an electric arc or a transformer gave
  hiss with no hum.
- Sum two takes where one has what the other lacks. Noise on noise is one sound (a hiss over a rush). Two hits need
  their peaks within a millisecond. A growl under a grunt needs to fade in and out with it.
- MOSS gave a bear's grunts short (0.4 s) for "eight separate very short grunts ... a third of a second long". The
  same words gave a lion's growls of 2 to 4 s, and a boar's and a crocodile's ran 2 to 3.5 s.
- A line on a mel sheet may be a band: the greatsword's heavy whoosh has one 60 Hz wide at 280 Hz. Look in 5 Hz bins
  before calling it a tone.
- Measure a hit's bands with the file padded a window each side. Unpadded, the window loses a hit at the file's start
  and the low tail counts for too much: one ground hit read 45% under 120 Hz, and 24% padded.
- MOSS ran every cry long. Screams asked at "half a second" and "about a second" came 2 to 3 s each, growls 5 to 7 s,
  grunts and huffs 1.5 to 2 s, a dying scream 7 s. Cut a span of one. Where a cry's start and end are both wanted,
  join them across 0.12 s: two parts of one layer, the first faded out as the second fades in.
- MOSS's eagle screams sit at 1.2 to 2 kHz whatever size the prompt gives the bird. A part's `rate` of 0.5 to 0.78
  brought them near 950 Hz for an animal the Rex's size, and slowed their rasp with them.
- One line of a scream may hold nearly all of it, and then it is a whistle. "One long scream that falls in pitch"
  held 98% in its fundamental. "A fierce hunting cry" held 50 to 80%, "shrieks in pain, one harsh shrill broken cry"
  28 to 93% from one event to the next, and "a sudden loud startled squawk" 30%. Measure the share of each frame's
  strongest line before taking a cry. The Pteranodon's shipped calls hold 36 to 77%.
- A lion's growl from MOSS had its chest (60 to 90% at 80 to 300 Hz, on a 100 Hz pitch) and a rasp only in its first
  second. A lion's roar came as breath at 300 to 1500 Hz with no chest. Summed, they are a growl a laptop gives.
  A lion's purr was 90% under 300 Hz.
- A soft bird sound is hard to ask for. "A soft low chattering trill" gave two chirps in 30 s, "a raven's soft low
  rolling croak" a steady drone, and "chitters softly, a quick low rattle of clucks" wavering syllables for 5 s.
- Stable Audio's rustles, whumps and soft winds carry sub-bass a mel sheet does not show: a feather rustle had 71 to
  90% of its energy under 80 Hz, a soft wind 98%, a padded paw 71 to 91% on two prompts. The build levels a take by
  all of it, so take the rumble off with a part's `highpass`.
- A rustle of feathers from Stable Audio sits at 5 to 7 kHz. At a `rate` of 0.5 it sits at 3 kHz and lasts twice as
  long, as larger feathers would.
- A part's `gain` is against its file's own level, and two models' takes may be 25 dB apart: a rustle needed +10 dB
  to be an eighth of a whoosh's energy. Measure the mix's bands after summing, not the gains.
- A wind asked of Stable Audio as "steady, constant and even" held within 2 dB over 3.5 s when it was "strong wind
  roaring and tearing past". Asked soft, it was all under 80 Hz; asked "bright airy hiss", it swelled and died away
  40 dB down; asked "whistling", it was one line. A soft wind that loops is low-passed noise from `layer.ts` (a
  voice with no modes and a long decay), with a model's hiss over it.
- `review.py` writes "silent" on a step whose hit is on the file's first sample: it finds no peak at the edge. The
  file is a cut onset, not silence. "A clawed foot is lifted and comes down hard" left 5 ms before all 16 hits.
- A sound a clip sets off is heard from the tick the game fires it. A wingbeat is fired at the top of the stroke,
  0.4 s before the wing is fastest: put the whump there. Read the clip's bones for when feet plant and wings open.
- The game plays `chase` every 1.2 to 3.5 s while a creature runs, and `growl` every 4 to 8 s near a walking hunter,
  tame or wild. Keep both short and low. A scream belongs on a cue that fires once.
- A sound's level can be no higher than its quietest-reaching take: `prepareTake` (`tools/pack/sound.ts`) says how
  far each take is brought down. A beak's clack reaches -20 dB, a scream -8 dB, a thud -21 to -24 dB.
- A thing that falls and lands, asked of Stable Audio, comes with 0.3 to 0.4 s of rustle before its thud and little
  after. Start the take 40 ms before the thud and lay a rush under it: "a big leafy tree branch is shaken hard" rises
  in 0.1 s and dies away over 1.5 s.
- Every hiss asked of either model sat over 3 kHz: frost, gas, steam and cold wind alike. A part's `rate` of 0.5 to
  0.66 puts its body at 1 to 3 kHz. A hiss that rises is "a rising rush of cold wind", cut where it is loudest.
- A sword through a bamboo pole came from Stable Audio as a swish, a crack and a short ring; one through a tree trunk
  came as hiss. MOSS's cut was a ringing blade with no wood: its ring falls 25 dB in 0.3 s, then holds a tone. Fade it.

## Rules

- Every accepted take keeps its full recipe, and a script here makes it again.
- Candidates stay in `.work/`; only accepted takes leave it.
- No outside encoder in `bun run build`. The models and ffmpeg are for making art only.
- No personal details in any prompt, and no game's audio as an input or reference. A voice is cloned only from a
  take a model designed, never from a recording of a person.
- One heavy job on the GPU at a time, under the render lock; no process holds a model between jobs.
- Takes are picked by measure and the judge; the owner hears them in play and asks for redos.
- Only weights whose licence allows selling the game's output; non-commercial models are not used.
