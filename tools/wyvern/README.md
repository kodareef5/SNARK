# Wyverns

Fire, Ice, Lightning and Poison each have standard and Crystal mounts and wild Alpha and Queen variants.
The build reads the game pack and textures from the art release. The Blender source and motion reel stay
with the artists.

## Install and test

Run these commands at the repository root. The mounted tests need the full art set.

```sh
bun install --frozen-lockfile
bun run media art
bun run art -- core:wyvern --check
bun run check -- tests/creatures/wyvern.test.ts tests/creatures/wyvern.slow.test.ts
```

Use matching client and server builds for the breath events.

## Inspect the art

The optional viewer uses its own build tools. Build it with the installed game art.

```sh
(cd tools/wyvern && bun install --frozen-lockfile)
bash tools/wyvern/preview.sh var/wyvern-preview
python3 -m http.server 8794 --bind 127.0.0.1 --directory var/wyvern-preview
```

Open http://127.0.0.1:8794 and choose the element, rank, movement and detail level.
Drag to orbit and scroll to zoom. Space pauses playback. B casts breath, F fires a fireball
on a Fire Wyvern and V plays the aerial tail vault. The viewer shows poses and sample hits.
Use the game to check steering, terrain, rider fit, damage and loot.

## In-game review

Try these administrator commands separately in an open area. Each spawn appears four metres ahead, so give yourself room and expect immediate aggro. Both wild ranks refuse forced taming and have no driver socket.

    gmsummon wyvern_fire 60
    gmsummon crystal_wyvern_ice 60
    spawn alpha_wyvern_poison 1
    spawn queen_wyvern_lightning 1

Substitute fire, ice, lightning or poison at the end of any of the four IDs. Standard and Crystal adults ride bareback. Use E to mount or dismount, Space to take off or land, Shift with a downward pitch to dive, and X to brake. Pull out of the dive and rake while carrying speed.

| Input | Ground | Air |
| --- | --- | --- |
| Left mouse or G | Height-sensitive bite | Hook rake or speed-scaled swoop |
| Right mouse or Q | Elemental breath | Aimed elemental breath |
| C | Tail spin | Overhead barb vault |

| Breath | Behaviour |
| --- | --- |
| Fireball | Tap right mouse or Q for a single long-range arcing shot with splash |
| Flame jet | Hold right mouse or Q through ignition (about a third of a second) for a short stream with seven damage checks |
| Frost torrent | Continuous ice stream with eight damage checks and a temporary slow |
| Forked current | Continuous lightning with six damage checks, each with up to two nearby arcs |
| Venom cannon | Heavy arcing shot with splash and a three-second poison cloud |

The server solves the posed mouth and stops each stream at the first obstruction. The client follows the moving jaw between updates. Large creatures touching the poison cloud take damage even when their centres are outside it. Each lineage resists its own breath completely. Sounds use retimed samples already in SNARK. The standalone art viewer is silent.

## Encounter tuning

| Rank | Body scale | Starting health | Damage factor | Chance within its lineage |
| --- | --- | --- | --- | --- |
| Standard | 1.00× | 1,180 | 1.00× | 83.5% |
| Crystal | 1.00× | 1,180 | 1.00× | 6% |
| Alpha | 1.35× | 7,400 | 1.65× | 8% |
| Queen | 1.70× | 18,500 | 2.35× | 2.5% |

These are initial balance values. Each element has a solitary jungle entry of weight 0.0012 with a population limit share of 0.025. The rank roll happens after choosing that entry. Levels and server multipliers affect actual health and damage. Alphas and Queens have increased resistance and sight range, enlarged collision geometry, longer reach and faster breath recovery. Red hooks and a dark mantle mark an Alpha. Pale horns and a metallic gold mantle mark a Queen.

Harvest their bodies for weighted rolls of prime meat, crystal, polymer and electronics. Queens also roll for Element. The loot comes from harvesting and varies with the server's harvest settings. There is no guaranteed inventory drop.

## Art and rebuild notes

The original Blender library supplies 44 actions. The importer samples the four-footed repertoire, removes root travel for simulation, fits compression at the wing folds with paired rigid joints and preserves the pose with four skin influences. There are 107 runtime joints including a level seat frame, 60 hit capsules, 47 mount clips and five mesh budgets of 39,994 / 14,400 / 4,998 / 1,598 / 598 triangles. Two near levels use materials. The others retain per-vertex colour regions. Wild rigs omit the seat and unused performances.

The overhead tail vault keeps the original lift, compensates for forward flight and shifts weight to the side as the barb comes through. The contact window is frames 28–39 at 30 Hz.

The simplified surface gets a new UV atlas. The pack uses a 2048-pixel grayscale base, 1024-pixel normal and dye maps, a 512-pixel packed surface map and 256-pixel wear overlays. Colour, roughness and normal detail are transferred from the supplied maps. Scale luminance is balanced by tissue so dyes work on both pale and dark bodies. The two masks separate scales, throat, wing fingers and mantle, sails, horns and hooks, and luminous veins. There are separate hurt and decay overlays. Crystal uses an opalescent palette on the riding body and shares the elemental move set. New Crystal anatomy would require another mesh and matching hit rig.

To rebuild, install the tools locally in this checkout and use the original .blend file. Use Python 3.13 with Blender's system libraries, Node, Bun and the normal SNARK project dependencies. The importer uses a fresh intermediate folder and prints its path. It writes regenerated media and rig metadata to this worktree. The preview builder also requires the installed human-bodies art.

    python3.13 -m venv .venv-wyvern
    source .venv-wyvern/bin/activate
    pip install -r tools/wyvern/requirements.txt
    (cd tools/wyvern && bun install --frozen-lockfile)
    tools/wyvern/build.sh "/path/to/Wyvern - Animation Library.blend"
    tools/wyvern/preview.sh var/wyvern-preview

The packaged media hashes identify this specific bake. Refresh them only when deliberately making a new package. Tune species, damage, timings and rank probabilities in content/creatures/wyvern.ts and shared/sim/wyvern.ts. Tune the mesh and poses under tools/wyvern. Verify motion and collision on the actual terrain before using the encounter values in a persistent world.
