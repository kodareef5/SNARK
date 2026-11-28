# Brief: baked splash flipbooks

The largest splashes seen near (a rex, a stego or a car dropped into water, a hull landing flat) are drawn from baked
books: a body dropped into a pool, simulated by Mantaflow in Blender and rendered from the side, 64 frames in an atlas
8 by 8. The engine stands one card on the water per hit, turned to the eye, plays the frames by the hit's age, blends
each toward the next along the water's motion, and lights the water with the game's sun and sky from the baked normal
(client/core/render/splash-flipbook.ts). The drops, mist and rings on the water stay the engine's particles.

Everything here is made by these scripts. There is no third-party art.

## A book

Each book is three pictures beside this file, `<name>.base.png` and so on (one archive holds the set), square, frame k at column k % 8 and row k // 8 from the top left:

| File | What |
| --- | --- |
| `<name>.base.png` | sRGB grey: how white (aerated) the water is. Alpha: how much of the cell it covers. |
| `<name>.mask.png` | Linear, half the side. Red, green: the camera-space normal's x (right) and y (up), 0.5 for 0. Blue: metres of water along the view over 2. |
| `<name>.motion.png` | Linear, half the side. Red, green: how far the water moves to the next frame, in cells × 4 + 0.5 (right, up). |
| `<name>.preview.png` | Every frame lit plainly over a dark ground, to judge by eye. Not shipped to the game. |

Each cell's square is 8 L across, its bottom edge 0.15 L under the water; L is the body's size (a ball's radius, a
hull's half width). The water drawn is what is over 0.08 to 0.3 L above the surface and within 3.2 to 3.8 L of the
middle; the rest is clear. Where nothing covers, each picture holds its neighbours' values.

## Making one

```
blender -b --python bake.py -- --out var/splashes/bake/NAME --stage all --kind plunge --shape sphere --size 1 --speed 10.8 --seed 0 --res 128
blender -b --python assemble.py -- --bake var/splashes/bake/NAME --out assets/source/core/splash --name NAME [--half]
```

`bake.py` takes the body (`--kind plunge|slap`, `--shape sphere|capsule|box`, `--size`, `--speed`, `--seed`) and
the simulation (`--res`, `--fps`, `--frames`); seed 0 is the body square and in the middle, any other turns, tilts and
moves it a little and changes its speed by up to 5 %. Then add the book to `BOOKS` in splash-flipbook.ts with the
numbers `extent.json` and assemble.py print (`top`, the highest the water rises, in metres), and
`bun run art -- core:splash`.

Run Blender alone, under `systemd-run --user --scope -p MemoryMax=20G`, with the bake under the worktree's `var/`.
A bake at 128 cells takes about 10 minutes and 2.5 GB of cache on this machine; delete the cache once assembled.

## The bar

Up close it reads as a body of water thrown up and falling back: a crown that fingers out, a jet that rises from the
middle and breaks, a sheet thin enough to see light through at its edge. It must not read as a white cloud or as glass.
From above it is wrong, and the engine hides it there.
