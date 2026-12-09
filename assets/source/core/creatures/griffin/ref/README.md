# Griffin skin

The griffin's skin is one close mesh, one material and one 2048 atlas baked from the kit's 2-million-triangle generation.
The game's reducer makes four more levels from the close mesh on the same texture coordinates.
[The design](DESIGN.md) has the rig and its measures. [Art credit](../CREDIT.txt)

## How it is made

`tex/bake.py` runs six stages. Each leaves its result in a scratch folder, so a later stage can be run again alone.

| Stage | What it does |
| --- | --- |
| `envelope` | Fills the gaps under the kit's overlapping feathers (`tex/envelope.py`, Blender's OpenVDB). The kit's edges, tips and scales stay where they were. |
| `low` | Gives that surface the kit's skin and reduces it to the close mesh with the game's reducer (`tex/low.py`, `tex/reduce.ts`). The head and feet are held finer. |
| `charts` | Cuts the close mesh into charts that flatten well and merges them along their longest shared rims (`tex/unwrap.py`). |
| `pack` | Turns each chart upright, packs them by shape and writes `low0.npz`. |
| `bake` | Casts each texel onto the kit's generation for its colour, roughness, shape and shade (`tex/transfer.py`). |
| `paint` | Paints the six dye regions, the base they dye, the hurt and decay layers and the normal map's steps (`tex/paint.py`). |

`mesh.py` gives the import its `skin(body)`: it puts `low0.npz` in place of the kit's mesh at the size the import gave
that, and each point takes the skin of the nearest place on the kit's surface. It reads no bone names.
`materials.ts` exports the `materials`, `regions`, `flat` and `budgets` of `asset.ts`.
The species' `GRIFFIN_REGIONS` in `content/creatures/griffin.ts` names the regions and their colours.

## Bake it again

The bake needs Blender and Bun on the path, and a Python with numpy, scipy, Pillow, OpenCV and embreex. The kit's two
models are outside the repository.

```sh
py=~/.venvs/snark-art/bin/python
kit=var/griffin/kit
skin=assets/source/core/creatures/griffin
bun run media art core-creatures-griffin --copy
nice -n 20 "$py" -I -B "$skin/tex/bake.py" "$kit/griffin-animated.glb" "$kit/griffin-scan-2m.glb"
nice -n 20 bun run art -- core:griffin --no-sheet --relayout
```

`--from paint` repaints the regions without baking again. After a change to the regions' first colours in
`content/creatures/griffin.ts`, run it so the base still gives the kit's colours back.

The base is the kit's colour divided by what the regions' first colours cast, as the Carbonemys' is, so the griffin
in its first colours is the kit's. It takes the bake's shade, and its colour is evened among neighbours of like
brightness: a block of the player's holds one line of colour from dark to light, and the scan's colour grain strays
from it. Its 1024 and 2048 steps then pass the picture gate; its two smaller steps are stored as blocks. The normal's
steps are tried against the build's own AVIF writer (`tex/gate.ts`), whichever Python runs the bake, and a step that
misses is evened until it passes.

The first colours set three things: the colours low poly and the flat levels draw, how bright the base is (darker
colours leave a brighter base, and one too bright for the kit stops the paint), and how grey the base is under
another dye.

## Check and weigh it

```sh
nice -n 20 bun run art -- core:griffin --check
nice -n 20 bun assets/source/core/creatures/scan_refit/cook.ts griffin python3
nice -n 20 bun "$skin/weigh.ts" client/dist
```

The cook encodes each texture step as the build does and says which passed the picture gate. Give it the build's
Python, `tools/mapdata/.venv/bin/python` where that is and `python3` where not: another Pillow writes other pictures.
`weigh.ts` reads a built client and prints what a player fetches of the griffin beside the Rex and the Carbonemys.

## Review pictures

```sh
out=var/griffin/stage2
nice -n 20 blender -b --python "$skin/ref/kit_views.py" -- "$kit/griffin-animated.glb" "$out"
nice -n 20 bun "$skin/review.ts" "$out" --old OLD
nice -n 20 "$py" -I -B "$skin/ref/sheets.py" "$out"
```

`ref/views.json` holds the cameras all three share. `OLD` is an asset folder with the kit's mesh as delivered, built
with `bun run art -- core:griffin --source`: a level holds 65,535 vertices and the kit's mesh has 186,125, so its import
cuts the mesh in four and names three of them as worn parts. The sheets are `sheet-owner.png` (the kit as delivered
beside the game asset), `sheet-levels-day.png` and `-night.png`, `sheet-closeups.png`, `sheet-dyes.png`,
`sheet-turntable.png` and `sheet-unwrap.png`.
