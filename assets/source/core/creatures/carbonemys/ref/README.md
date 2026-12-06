# Carbonemys

The original SNARK spiked turtle uses the second-pass gameplay rig. The art archive includes the close mesh and three distance meshes from the delivery, each with its own UVs. The Blender scripts rebuild their skin, fit the saddle and export clips in game coordinates. One source unit is 4.04 m in game. The positive Z axis points toward the beak.

The adult measures 4.71 m from tail to beak, 2.74 m across the hind feet and 2.21 m to the tallest shell spike. The saddle’s seat is 2.16 m above ground on the forward slope. The authored collar and leg-opening rims follow the shell. The inner scutes expand after the plastron reaches the ground.

The close skin keeps the 2048-pixel base and tangent-space normal maps. Three smaller atlases follow the distance meshes. The six genome regions cover the body, hide markings, shell base, growth ridges, shell margins and underside. The mouth has its own lining and palate swatches. Damage and decay use the body UVs.

From the repository root, install the art and draw the packed animal.

```sh
bun run media art core-creatures-carbonemys
bun run art -- core:carbonemys --check --sheet
bun assets/source/core/creatures/carbonemys/review.ts var/carbonemys/views
bun assets/source/core/creatures/carbonemys/shell-review.ts var/carbonemys/shell
```

To rebuild after editing materials or meshes, use a writable install. The paint script needs Python with NumPy, SciPy and Pillow. The art command needs Blender.

```sh
bun run media art core-creatures-carbonemys --copy
python3 assets/source/core/creatures/carbonemys/tex/paint.py
bun run art -- core:carbonemys --no-sheet
```

[Size, motion and LOD choices](../../../../../../planning/workstreams/carbonemys-rig.md)
