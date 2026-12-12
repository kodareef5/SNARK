# Grayzer | SNARK engineering review

Grayzer is a 46.1 m, four-legged mining platform with a 6 × 15 m building deck. The prototype is available by admin summon on the local `grayzer` branch. It uses a separate species ID, `core:grayzer`. SNARK's existing Grazer is unchanged. There are no automatic wild spawns in this branch.

## Quick review

In the unpacked handoff directory run `bash serve.sh`. Open http://127.0.0.1:8796 in a browser on that machine. From a workstation with SSH access, forward the port with `ssh -N -L 8796:127.0.0.1:8796 user@server` and open the same address. The viewer binds to loopback.

Select **Harvest beam** and then **Ore** for the contact patch. Try **Jump** and **Power down** with a building fitted and watch the back edge. **X** deploys or retracts the driveway. Choose **Tail** to see the ground transition, **Garage** to set one through ten floors, or **Ramp** and **Test drive** for the head launch. The example buildings, scripted jeep, lighting and dissolving ore show the design in the yard. The yard reads the actual model, survivor fit and piece meshes. The game and viewer share the collector shader and tail pose. Players decide what to build on the server. No example building spawns there.

## Playtest

Use matching client and server builds. The network hash changes. Use an open, flat test area with generous clearance ahead and behind. With admin privileges on a test world, enter these console commands separately.

    gmsummon grayzer 60
    give core:element_shard 50
    give core:piece_foundation_metal 10
    give core:piece_pillar_metal 1
    give core:piece_roof_metal 12
    give core:piece_ceiling_metal 2
    give core:piece_wall_metal 4
    give core:piece_storage_box 1

Mount with **E**. Open cargo with **F** and transfer shards, a metal pillar and the ten metal foundations to Grayzer. Keep the walls and storage box on the builder.

| Control | Action |
| --- | --- |
| W and mouse | Walk and steer. Hold Shift to increase speed |
| Left mouse | Raise the left foreleg and drive it down |
| Hold right mouse | Collect stone, wood and plant nodes in the forward arc |
| Space | Short chassis jump |
| C while parked | Fit the ten foundations once |
| X while parked | Lower or stow the two-lane driveway |
| N while parked | Fit one metal pillar on the crown with at least three storeys enabled |
| E | Prefer a clear forward deck panel when getting off. At the front of the deck, look into open space and use E to retake the seat |
| Shift + E | Use the regular ground dismount |

The collector requires an active driver, cargo room and Element shards in the mount. A productive pulse consumes one shard every nine simulation ticks at most. Aim from the forward bay. The host checks the mast, boom and moving intake, clips at obstructions, and uses the ordinary resource field for depletion, yield, bonuses, XP and regrowth. Maximum reach from the jaw is 47 m. The cone follows the solved jaw. The return pulse marks a server-confirmed harvest. Misses consume no shards. The mount uses normal creature stat, food and berry-taming rules for this test build.

## Driveway and building

Park on dry, level ground. Leave the two rear panels in place and 21 m of clear ground behind their edge. The 6 m wide tail bed covers a 10 m rise with one continuous tyre contact surface. The deployed bed takes one structure slot and costs no materials. Its traction strips also apply to attached slabs while deployed. The brake holds the carrier until the driveway retracts. Clear the traffic before pressing X again.

**Garage.** Build from the rear foundations, leaving the 6 m opening and the driver bay clear. Use ordinary walls and ceilings at three-metre intervals. To span over the head, fit the post before building above the mast. Its top meets ceiling level three, 9 m above the deck and 12 m forward of its origin.

**Example launch.** Allow at least four storeys. Fit the head pillar, then two metal ceilings, one on each side of the centreline immediately forward of that pillar. Keep the rear two rows of foundations. Exchange the forward three rows for slopes, since a low edge and a foundation would occupy the same cell. The six pairs of ordinary square metal roof panels rise toward the head by 1.5 m per 3 m run. Extend four pairs from the rear and two back from the head landing. The braced ends of sloping panels cost one support point per link on a carrier. Side overhangs and flat ceilings keep the usual rules. The script in tests/creatures/grayzer.test.ts assembles this lattice, checks the limits and stability, and drives a simulated compact past the lip. Placement by a player from every camera angle still needs a live test.

## Server settings

For the tall-build playtest place the following in Game.ini. This existing global option defaults to False and affects other platform creatures too.

    [/script/shootergame.shootergamemode]
    bAllowPlatformSaddleMultiFloors=True

GameUserSettings.ini has the following defaults. The first five values are specific to Grayzer.

    [ServerSettings]
    GrayzerMaxFloors=10
    GrayzerMaxStructures=512
    GrayzerDeckWidth=12
    GrayzerDriveway=True
    GrayzerHeadSupport=True
    PerPlatformMaxStructuresMultiplier=1
    PlatformSaddleBuildAreaBoundsMultiplier=1
    OverrideStructurePlatformPrevention=False

Choose 1–16 storeys, 10–4096 pieces before the global multiplier, and 6–18 m of width measured between allowed piece centres. The normal radial limit is 60 m before the bounds multiplier. Set OverrideStructurePlatformPrevention=True only if the server wants platform defences globally. Local density, team, map, gateway, support, tame and platform checks still apply. The driver clearance, longitudinal bounds, deck dimensions, fuel and physical handling remain in code. Changing limits affects future placements. A deployed driveway can be retracted after an administrator disables it.

## Mobile structures

The host fits one team-owned frame at the level of the deck, keyed by the carrier's persistent ID. The ten metal foundations are real, paid and destructible. Installation checks the driver's rights, position, body state, tame and platform costs, nearby claims and each placement limit. On refusal all staged pieces are removed and the cost is retained. Players add ordinary walls, ceilings, doors and equipment with their normal build commands. Keep the forward bay clear. Removing pieces, changing a door, losing power and damaging panels use existing game systems.

* **Close** — the rendered assembly, fixtures and shadows follow the same solved deck socket as the hull through heave, pitch, roll, rest and jumping. The server and collision queries keep a level yaw frame for deterministic snapping. This can leave a visual offset between feet and a rocking floor. Park before building. The deployed driveway levels the hull. The brake checks the overhead envelope, terrain, traffic and other buildings. Only the driver travels with the carrier in this version. Unload cars and other passengers first.

* **Far** — SNARK can merge eligible static faces beyond the existing 40 m threshold. Meshes keep frame-local coordinates. The near layout checks lattice keys and non-pose attributes so rigid movement can reuse distant meshes. Piece edits and changed trims still invalidate the relevant geometry. Interactive and ineligible pieces use their normal paths.
* **Replication** — a stable chunk assignment costs one 23-byte pose payload per update per subscribed peer for the keyed frame. Loose equipment uses row deltas with an optional frame identifier. Both peers need the same network build. At a chunk boundary the engine validates capacity and migrates the frame, remaps references and resynchronizes chunks. This costs more than a rigid step. The benchmark excludes network overhead, rendering, devices and database commits.
* **Persistence** — saves retain the carrier, frame, keys, deck bindings and inventories. Soul balls refuse a Grayzer with a deck. On death the game processes fittings and panels as fallen structures, with the usual equipment landing and cargo recovery rules. An ownership mismatch detaches the frame to keep the old team's property out of the new owner's control.

The 512-piece test covers frame motion and replication. Large powered bases, concurrent carriers and actual multiplayer parking need further playtesting.

## Local installation

Start with an existing clone that contains the handoff's base commit, `c0a583eeb`. Set PKG to the absolute path of the unpacked directory. Skip these steps on the prepared Grayzer worktree.

    git bundle verify "$PKG/grayzer.bundle"
    git fetch "$PKG/grayzer.bundle" refs/heads/grayzer:refs/heads/grayzer
    git worktree add ../SNARK-grayzer grayzer
    cd ../SNARK-grayzer
    bash tools/grayzer/install.sh "$PKG/review"

The equivalent patch is supplied for teams that prefer `git apply --index`. Pick one installation path. When upgrading the earlier Grayzer worktree, keep a backup of the old grayzer.snpk and move that binary aside before installing. The installer verifies every binary checksum and refuses to overwrite local edits. The eight generated binaries are separate from Git. The development branch lists those files in `distribution/source-files.txt` and includes the new art directory in the bundled set. The existing release manifest stays pinned. A candidate archive and manifest diff for the exact base are supplied for the release team. Regenerate the candidate against the eventual combined tree before release. The supplied GLB remains in the shared directory on the owner's server.

## Build and verify

Use the repo's Bun environment with the usual dependencies and matching core art installed. These commands operate from the root of the Grayzer checkout.

    bun run art -- core:grayzer --check
    mkdir -p .cache
    export SNARK_CORE_PACK="$PWD/.cache/grayzer-core.snpk"
    bun -e 'import {buildCorePack} from "./tools/pack/build.ts"; await Bun.write(process.env.SNARK_CORE_PACK, buildCorePack())'
    bun test --timeout 140000 tests/creatures/grayzer.test.ts tests/build/platform-limits.test.ts tests/net/keyed.test.ts tests/render/base-mesh.test.ts
    bun tools/grayzer/bench.ts

The asset import is optional. It reads the exact supplied GLB, uses a new working directory and writes generated media in the checkout. Use Python 3.13 with `tools/grayzer/requirements.txt`, Node 22 and the pinned Bun dependencies in `tools/grayzer`. Viewer and simplifier dependencies are development tools. The runtime uses the existing SNARK engine.

    (cd tools/grayzer && bun install --frozen-lockfile)
    bash tools/grayzer/build.sh /mnt/host/grayzer_tencentcloudapi_2m.glb
    bash tools/grayzer/preview.sh "$PWD/.cache/grayzer-yard"
    bash tools/grayzer/serve.sh "$PWD/.cache/grayzer-yard"

The source SHA-256 is `a1d3a71fadd4325d68a1c1603f4c360a14db387ef44ac3ad08ec5651d337293d`. Preserve this original. Its single unrigged primitive has 1,997,296 triangles. The importer welds the surface, simplifies with feature weights, unwraps a new atlas, transfers the source maps, fits the hydraulic leg chains and serial neck and tail joints, recesses the antennae, and builds a chamfered seat, controls, steps and independent bearing seals. Each triangle belongs to one rigid joint. The leg solver aims the moving segments at the planted foot.

| Level | Triangles | Approximate switch on medium at 1080p |
| --- | ---: | ---: |
| 0 | 59,468 | Close |
| 1 | 21,868 | 61 m |
| 2 | 5,568 | 161 m |
| 3 | 1,566 | 273 m |
| 4 | 476 | 466 m |

The first two levels use textured rigid shells. Far levels use palette geometry. The pack has 43 joints, 32 hit capsules and 19 clips. The largest native texture variant uses 20.3 MB. Watch the intake, foreground foot plants, survivor controls and deck edges while steering.

## Release checks still worth doing

Test simultaneous carriers, repeated border turns near large bases, latency and reconnects, multiple powered rooms, abandoned mounts, tribe transfers and the largest permitted loose-device load on representative hardware. The safety envelope is deliberately conservative around roofs and pedestrians. Exercise cliffs and water before allowing natural spawns. Review fuel economy, tame stats, spawn policy and artwork rights with the owners before a live release.
