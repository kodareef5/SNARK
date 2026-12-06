# Creature scan refit

This toolkit fits an unrigged HY 3D scan to its own playable skeleton. The family supplies the bind directions and source animation. The species pack carries its measured skeleton and retargeted tracks. The original scan stays outside the checkout.

Run the commands from the repository root. The Trike uses the art Python environment, Bun and Blender. Blender supplies Mikk tangents, the pack input and the comparison renders.

```sh
py=~/.venvs/snark-art/bin/python
kit=assets/source/core/creatures/scan_refit
work=/private/tmp/snark-tek
survey="$work/proportions/reference"
body=assets/source/core/creatures/tek_trike

nice -n 20 "$py" -I -B "$kit/fit.py" tek_trike --scratch "$survey"
nice -n 20 "$py" -I -B "$kit/low.py" "$survey/high.npz" "$survey/low.npz"
nice -n 20 "$py" -I -B "$kit/seat.py" tek_trike --scratch "$survey"
nice -n 20 "$py" -I -B "$kit/shells.py" tek_trike --scratch "$survey" --output "$survey/low0.npz"
nice -n 20 "$py" -I -B "$kit/seat.py" tek_trike --rider --scratch "$survey" --surface "$survey/low0.npz"

nice -n 20 "$py" -I -B "$kit/proportions.py" tek_trike --legs native
nice -n 20 "$py" -I -B "$kit/proportions.py" tek_trike
```

The first five commands recreate the registered surface used to lay out the atlas. Keep that survey in scratch. The last command installs the bind and mesh chosen in the landmark plan. An explicit `--legs scan` or `--legs native` writes an experiment under `$work/proportions`.

Hip, shoulder and toe pairs establish one global scale. The fitter measures each segment between its scan landmarks and places each joint on the native bind direction. The Trike keeps the scan's lengths throughout. Each bone rotates into the scan pose. The low mesh keeps its casting boundaries, joint weights, UVs and pane survey coordinates. The round trip includes the blanket and boot tucks.

The art build reads the family's packed rotations and root offsets. It measures fixed posture corrections against the scan's idle landmarks. The leg solve places the upper and lower links on each foot path, using the original knee bend and foot orientation. Measured stance travel sets the land strides. The pack stores additive actions as turns over the carrier pose, so the carrier supplies the standing posture once.

The preview uses four subpixel samples and four occlusion rays per sample. The long bake uses nine samples and 48 rays. The bake registers the frill pigment to its measured pane rims. Both flanks must admit the whole filter footprint for a shared texel to carry glass or light. The bake checks this at each stored mip and conditions each shipped normal mip for BC5.

```sh
nice -n 20 "$py" -I -B "$kit/bake.py" tek_trike --quality preview
nice -n 20 "$py" -I -B "$kit/bake.py" tek_trike --quality final
```

Build after a bake so the distant levels carry its colours. The cook weighs the compressed desktop ranges, checks the normal angles and audits the optical masks on desktop and mobile. The review plays the packed clips and measures winding, armour strain, blanket and rider clearance.

```sh
TMPDIR="$work" nice -n 20 bun run art -- core:tek_trike --no-sheet --relayout
nice -n 20 bun run art -- core:tek_trike --check
nice -n 20 bun "$kit/cook.ts" tek_trike --trials
nice -n 20 "$py" -I -B "$kit/review.py" tek_trike
nice -n 20 "$py" -I -B "$kit/review_legs.py" tek_trike
nice -n 20 "$py" -I -B "$kit/retarget.py" tek_trike --measure-pack --output "$work/stance/measure"
nice -n 20 "$py" -I -B "$kit/review_deform.py" tek_trike
nice -n 20 "$py" -I -B "$kit/review_albedo.py" tek_trike
```

`review.py` writes its pack and Blender comparisons under `$work/review`. The selected pictures live in `$body/ref/review`. The leg and deformation commands write the contact table and the two shape sheets there directly.

Compare the engine and chart-preserving reducers at the same triangle budgets and camera angles with the following command.

```sh
nice -n 20 "$py" -I -B "$kit/low_levels.py" "$body/low0.npz" "$work/levels" \
  --limits 11000 5200 --preserve frill_l frill_r horn_l horn_r horn_nose tail_tip
```
