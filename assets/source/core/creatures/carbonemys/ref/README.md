# Carbonemys

The spiked turtle uses the second-pass rig. One source unit is 4.04 m in game. The adult measures 4.71 m from tail to beak, 2.74 m across the hind feet and 2.21 m to the tallest spike. Positive Z points toward the beak. The leather seat follows the front scutes, 1.978 m above ground. Two leather girths follow the rigid shell and belly. The collar and leg-opening rims follow the shell as the animal moves.

The close mesh, inner shell and mouth lining share one UV atlas and material. The sculpt supplies the colour, surface normals and roughness. Six dye regions cover hide, markings, shell base, growth ridges, margins and underside. The refitted mesh keeps the original skin weights and the mouth opens on the bite. The game simplifier builds four lower meshes from the same skin. The bake softens the few normal blocks that BC5 cannot hold (`tex/normal_blocks.py`), so the 2048 normal step can ship as AVIF. The inner scutes stay under the armour through retraction.

Install the ready-to-use art, check it and draw the standing and retracted poses from the repository root.

```sh
bun run media art core-creatures-carbonemys
bun run art -- core:carbonemys --check --sheet
bun assets/source/core/creatures/carbonemys/review.ts var/carbonemys/views
bun assets/source/core/creatures/carbonemys/shell-review.ts var/carbonemys/shell
```

To change the UVs or rebake the maps, use the original close mesh and full sculpt from the rig delivery. The bake needs Blender and Bun on the path. The following commands install the tested Python packages in a separate environment and write the new source mesh and maps to a writable art install.

```sh
bun run media art core-creatures-carbonemys --copy
python3 -m venv .cache/carbonemys-bake
.cache/carbonemys-bake/bin/pip install numpy==2.0.2 scipy==1.13.1 Pillow==11.3.0 rectpack==0.2.2 embreex==4.4.0.post1
delivery="$HOME/Downloads/Carbonemys - Rig Pass 2"
.cache/carbonemys-bake/bin/python assets/source/core/creatures/carbonemys/tex/bake.py \
  "$delivery/Game LODs/Carbonemys_LOD00.glb" "$delivery/Carbonemys - Sculpt Rig.glb"
bun run art -- core:carbonemys --no-sheet
```

The asset archive includes the generation and adaptation credits. [Art credit](../CREDIT.txt)
