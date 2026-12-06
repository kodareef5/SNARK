# Creature scan refit

This toolkit fits an unrigged HY 3D surface to a playable family skeleton. The species owns its landmark and paint plans, its finished low mesh and its maps. The original scan stays outside the checkout.

Run these commands from the repository root. The Trike uses the art Python environment, Bun and Blender. Blender supplies Mikk tangents, exports the regular pack input, and renders the reference pictures. The fit, reduction, unwrap and ray bake run in Python outside Blender.

```sh
py=~/.venvs/snark-art/bin/python
kit=assets/source/core/creatures/scan_refit
work=/private/tmp/snark-tek
body=assets/source/core/creatures/tek_trike

nice -n 20 "$py" -I -B "$kit/fit.py" tek_trike
nice -n 20 "$py" -I -B "$kit/low.py" "$work/high.npz" "$work/low.npz"
nice -n 20 "$py" -I -B "$kit/seat.py" tek_trike
nice -n 20 "$py" -I -B "$kit/shells.py" tek_trike
nice -n 20 "$py" -I -B "$kit/seat.py" tek_trike --rider
```

Landmarks use the scan’s units after the axis change in the plan. Segment heads and ends identify the measured joint centres. A named native end refers to a child joint. A numeric end locates a tip in native rest metres. Pairs of hip, shoulder and toe landmarks set the scale. `landmarks.jpg` in scratch shows both sides. The pack’s rest joints supply the bind coordinates.

The fitter samples the posed base surface, transfers skin weights, and inverts the blended transform at each scan vertex. The round-trip check includes local clearance edits. The reducer keeps the midline whole. The casting pass gives the armour rigid sections with closed ends that can slide past each other. Opposite flanks share charts. The bake excludes the recessed ends and samples their dark metal finish from unused atlas space.

The preview uses four subpixel samples and four occlusion rays per sample. Allow about two minutes for the Trike. The long bake uses nine samples and 48 rays. A 262,144-sample run took 3.41 seconds at that setting. Allow about 12 minutes for the full bake and normal steps. Run either against the fitted high surface and the finished low mesh.

```sh
nice -n 20 "$py" -I -B "$kit/bake.py" tek_trike --quality preview
nice -n 20 "$py" -I -B "$kit/bake.py" tek_trike --quality final
```

Build after a bake so the flat colours match the pictures. The cook measures the compressed BC ranges that the two desktop tiers fetch. ModelView reads the native mesh and shades the desktop BC textures. It decodes each stored AVIF through the player's block encoder. The review puts the scan comparisons and day and night views in `$work/review`. It checks the armour and winding through every native clip and tests the worn rider for intersections.

```sh
TMPDIR="$work" nice -n 20 bun run art -- core:tek_trike --no-sheet --relayout
nice -n 20 bun run art -- core:tek_trike --check
nice -n 20 bun "$kit/cook.ts" tek_trike
nice -n 20 bun "$kit/cook.ts" tek_trike --trials
nice -n 20 "$py" -I -B "$kit/review.py" tek_trike
nice -n 20 "$py" -I -B "$kit/review.py" tek_trike --only trials --before-normal "$body/tex/body_normal.png"
nice -n 20 "$py" -I -B "$kit/review_albedo.py" tek_trike
```

Compare the engine and chart-preserving reducers at the same triangle budgets and camera angles with the following command.

```sh
nice -n 20 "$py" -I -B "$kit/low_levels.py" "$body/low0.npz" "$work/levels" \
  --limits 11000 5200 --preserve frill_l frill_r horn_l horn_r horn_nose tail_tip
```
