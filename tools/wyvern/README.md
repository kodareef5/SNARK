# SNARK • Wyvern family

This local package adds four elemental bloodlines to the Griffin V2 branch. Each has an ordinary mount, a Crystal mount, a wild Alpha and a wild Queen. The supplied Blender animation library is the source. Its mesh, painted maps and performances stay intact in the original file.

## Inspect the art

From the unpacked package, run the following command and open http://127.0.0.1:8794 on the same machine. If connected by SSH, forward local port 8794 to 127.0.0.1 port 8794 on the server. Ctrl+C stops the server.

    bash serve.sh

Choose the element, rank, movement and detail level. Drag to orbit, scroll to zoom, use Head to inspect the face, and scrub the timeline. Space pauses, B casts the selected breath, F fires a fireball on a Fire Wyvern and V plays the aerial tail vault. Choose Flight before casting for the airborne version. Try Ice on Glide, Fire on Takeoff, a Lightning Queen on Air breath, and Poison on Ground breath. The six swatches preview local dye changes. Restore natural colours resets them.

The viewer reads the game pack, solves its joints, fits the default survivor with the game's hand and foot IK, and uses the game's breath effects. It plays movement clips in place and illustrates a contact seven body-scale metres from the mouth. Its lighting, playback controls and sample impacts are for inspection. Use the game for steering, network prediction, different survivor proportions, terrain contacts, damage and loot.

## Install on another local checkout

The branch contains the recipes and gameplay. The package's review directory also holds the eight generated media files. SNARK keeps built art out of Git. The checksummed installer leaves any changed local file in place and stops before installing. The supplied Git bundle includes the Griffin V2 parent and needs the SNARK 0.1.3 base commit c0a583eeb.

From an existing SNARK clone with that base, set PKG to the unpacked directory and use a new worktree. Skip these steps in the already prepared Wyvern worktree.

    PKG=/absolute/path/to/unpacked/package
    git bundle verify "$PKG/wyvern-family.bundle"
    git fetch "$PKG/wyvern-family.bundle" refs/heads/wyvern-family:refs/heads/wyvern-family
    git worktree add ../SNARK-wyvern wyvern-family
    cd ../SNARK-wyvern
    bash tools/wyvern/install.sh "$PKG/review"
    bun install --frozen-lockfile
    bun run art -- core:wyvern --check

Use Bun 1.4.3. With all original SNARK art in the local cache, install it with the offline media command before running the mounted host tests. The bundled-art list lets the client build find the installed Wyvern in a checkout with only the bundled media. A checkout with the full library gives the normal survivor and environment assets and the existing boss sound bank.

    python3 tools/release/media.py art --offline
    bun test --timeout 150000 tests/creatures/wyvern.test.ts
    bun run build --quick

For a quick client build on a checkout with only bundled art, first restore the extra sound banks from the local cache.

    python3 tools/release/media.py art core-creatures-pitbull core-sfx-boss --offline

Use matching client and server builds. The breath event carries projectile launches, impacts, lightning forks and stream endpoints keyed to the caster. Do not connect an older client to the changed server. Use a disposable test world to assess the new jungle encounters.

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

To rebuild, install the tools locally in this checkout and use the supplied .blend file. Use Python 3.13 with Blender's system libraries, Node, Bun and the normal SNARK project dependencies. The importer uses a fresh intermediate folder and prints its path. It writes regenerated media and rig metadata to this worktree. The preview builder also requires the installed human-bodies art.

    python3.13 -m venv .venv-wyvern
    source .venv-wyvern/bin/activate
    pip install -r tools/wyvern/requirements.txt
    (cd tools/wyvern && bun install --frozen-lockfile)
    tools/wyvern/build.sh "/path/to/Wyvern - Animation Library.blend"
    tools/wyvern/preview.sh /path/to/output/review

The packaged media hashes identify this specific bake. Refresh them only when deliberately making a new package. Tune species, damage, timings and rank probabilities in content/creatures/wyvern.ts and shared/sim/wyvern.ts. Tune the mesh and poses under tools/wyvern. Verify motion and collision on the actual terrain before using the encounter values in a persistent world.
