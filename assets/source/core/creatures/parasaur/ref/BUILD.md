# Parasaurolophus

The credited Sketchfab download supplies the mesh, painted hide and scale normals. SNARK fits the rig, saddle and hit capsules and authors the animation and surface response. [Source and license](SOURCES.md)

The editable rest surface in `skin.npz` keeps the source UV islands. The bind script joins their shared geometry, closes the relaxed bill, lifts the neck and fits the limbs. The same four feet support a quiet walk. The forelimbs fold for the sprint. The crest follows the skull through its full length.

Build the installed art from the repository root. The species archive includes its source GLB.

```sh
bun run media art core-creatures-parasaur --copy
bun run art -- core:parasaur --no-sheet
```

After editing the rest pose or weights, regenerate the surface, zones, material maps and saddle sockets before building. Blender 5.3, Python 3, NumPy and Pillow were used for the refit.

```sh
species=assets/source/core/creatures/parasaur
blender -b -t 1 --factory-startup --python-exit-code 1 -P "$species/refit.py"
python3 "$species/ref/zones.py"
python3 "$species/tex/paint.py"
blender -b -t 1 --factory-startup --python-exit-code 1 -P "$species/ref/distance.py"
blender -b -t 1 --factory-startup --python-exit-code 1 -P "$species/ref/saddle-distance.py"
PARASAUR_FIT=1 bun run art -- core:parasaur --relayout --no-sheet
bun run art -- core:parasaur --no-sheet
```

The body spans 7.78 m from bill to tail. Seven body meshes range from the full 17,010 source triangles to 164. The nearest four carry the source maps. The last two use 324 and 164 triangles fitted to the welded hide so the crest, toes and tail stay visible. The seat rests 3.04 m above ground over the rib cage. Its socket and the model-less seat anchor share that position. The seat, grips and stirrups move together. The ankle sits 12 cm behind the tread so the ball of the foot rests on it. The pad and girths flex with the chest. Check the seat anchor in the species definition after a fit change. The second build embeds the sockets measured during the first. For the four smallest saddle levels, each cinch, stirrup, grip and pad is simplified separately so a thin part still spans its fitted length.

The base idle has a 5.67-second breathing and weight-shift cycle. At rest the game can choose looking, listening, chewing, grazing, browsing, a tail flick or a call. A threat cues a separate, faster startle. Each planted foot stays in place while the torso moves over it. Death folds the legs in sequence and the native ragdoll takes over on frame 48. The head, limbs and tail can settle independently while the trunk keeps its shape. The skull, bill and crest use additional skin-fitted hit surfaces so an aim ray clears the gap beneath the tube. The ten-view audit matched 97.8% of drawn head pixels.

The hide keeps the original 1024-pixel pigment and normal detail. The 512-pixel masks dye the back, sides, belly and crest separately. A short-range ray bake adds occlusion around the jaw and limb folds. The bill and crest have a smoother finish than dry hide. Only the saddle hardware reflects as metal. The game stores occlusion, roughness and metalness together at 256 pixels and streams mip levels for the active GPU format. The final three body levels use palette dyes.

The heavy pivot turns the head and shoulders into the step while the hips and tail follow. The walk and run each have a left-hand arc authored at 110 degrees per second. The game mirrors each arc for the opposite direction. The rear strike follows the distal tail socket through both rear quarters. When waking, the forefeet brace before the hips lift. For high browse, the hindfeet take the load and the forefeet return in sequence.

The review tools use the installed pack. The still renderer also accepts an earlier source directory and an output directory to photograph both versions with the same camera. The chaptered motion film shows the whole installed library. Its layered shots use the game pose sampler, and the death shot runs the ragdoll until it settles. The highlights use a ground grid and show the tail’s contact path during the attack. Use `--pack <older.snpk> --materials <older-asset-directory> --edition revised --focus` to compare with the preceding animation pass. Use `--edition published` for the first refit.

```sh
bun "$species/review.ts"
bun "$species/ref/motion.ts" var/parasaur/motion.mp4
bun "$species/ref/motion.ts" var/parasaur/highlights.mp4 --focus
bun "$species/ref/fall.ts" var/parasaur/death.mp4
bun tools/rex/contact.ts core:parasaur
```
