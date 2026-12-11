# Test fixtures

The fixtures most tests use:

| File | Gives |
| --- | --- |
| `net.ts` | `Harness`: a host, a lossy network on virtual time, and client sessions with scripted pilots |
| `world.ts` | The core registry, compiled once per process; a flat world, the proving ground, a sealed room |
| `map.ts` | Maps to write as files: flat ground of any size, and small maps holding one of everything a file can hold |
| `arena.ts` | Level, empty ground of a given size near the spawn point |
| `coast.ts` | A beach, quay wall, and headland for Cast boat and helicopter tests |
| `gather.ts` | Finding a resource node and standing a survivor in reach of it; a grove of trees in one chunk; a wood of listed nodes, each of a chosen variant and size |
| `build.ts`, `slots.ts` | Survivors set up to build, and bases laid out piece by piece |
| `city.ts`, `cityworld.ts` | Small maps of city pieces, with a server on them |
| `cluster.ts` | Servers that share a cluster folder |
| `agent.ts` | An agent playing on the harness through its tools |
| `pack.ts` | The core asset pack, built once per check |
| `glb.ts` | A glTF file written in code, in place of a Blender export |
| `needs-art.ts` | `artTest`: a test that needs the installed art, skipped where it is missing |
| `load.ts`, `preload.ts` | The one time limit every test has, and what runs before each test file |
| `crash-child.ts` | A process that trades items and commits until it is killed |

Most other files here say in their first lines what they give. Add a row above only for a
fixture many tests will use.

Fixtures are deterministic: seeded randomness, virtual clocks, generated data. No real
accounts, no copied databases, no large binaries.

## Flight district slices

Each checked-in slice contains the terrain and structure pieces of a 9 by 9 chunk window (576 m square). The suffix gives the first chunk in the source map’s array. The original flight training set uses the Miami fixture and two Tampa windows. Expanded training adds two Miami windows and three Los Angeles windows. Wide training adds sixteen more windows, bringing each training city to eight. The windows from the same city do not overlap. Las Vegas stays in development.

The original Miami fixture starts at chunk (111,75). The added fixtures were cut from these private map builds. The version 11 reader and fixture codec came from commit `e4f62d809a4c2d38dc3746e316ca1229bf13c477`. The cutter in `tools/learn/slices.ts` ranks separated windows by tall structure count. It retained terrain and registered structure kinds. Training reads the pinned gzip files directly.

| Source map | SHA-256 of the .snmap file | Original and expanded origins | Additional wide origins |
| --- | --- | --- | --- |
| Miami | `c04f459cfbcaa20858b0e79773034ef13b83d8edb94497c5ac46de8f2eeb1804` | (112,54), (115,86) | (106,103), (108,64), (186,0), (5,149), (106,119) |
| Tampa | `91cb82811045d7fe4280d16a7d22cd9c8f9d5dccb90d385c07a0f902617456a6` | (106,90), (105,81) | (116,91), (200,72), (128,65), (159,10), (92,79), (106,67) |
| Los Angeles | `7b74f650e63ab13796e3d088db41c689e3c93366155591b45fc003526569d548` | (60,61), (57,52), (69,60) | (51,61), (52,70), (66,51), (236,104), (116,82) |

The San Francisco confirmation uses `san-francisco-80-169.gz`. After the actor was frozen, the same version 11 cutter selected the highest-scoring 9 by 9 window from `san-francisco.snmap` with `san-francisco 1 9`. The source map SHA-256 is `709cadf15076b28ac6db843460babcdca45da5f65deb3388ff5641ae197aa73f`. The pinned fixture SHA-256 is `7a058f103413d0af749998a7092014d89039116136ab2d02ceab4cfc18e1cf98`.
