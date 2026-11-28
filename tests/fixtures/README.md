# Test fixtures

The fixtures most tests use:

| File | Gives |
| --- | --- |
| `net.ts` | `Harness`: a host, a lossy network on virtual time, and client sessions with scripted pilots |
| `world.ts` | The core registry, compiled once per process; a flat world, the proving ground, a sealed room |
| `map.ts` | Maps to write as files: flat ground of any size, and small maps holding one of everything a file can hold |
| `arena.ts` | Level, empty ground of a given size near the spawn point |
| `coast.ts` | A beach, quay wall, and headland for Cast boat and helicopter tests |
| `gather.ts` | Finding a resource node and standing a survivor in reach of it |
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
