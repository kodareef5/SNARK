# Shared code

Portable TypeScript that the browser, the server and the tools all run. ECMAScript only: no
DOM, no Bun, no packages. Pass the clock and anything else from the environment in.

Move code here when both sides need the same answer, not because it might be reused.

## Same bits everywhere

`sim/`, `world/`, `math/`, `anim/` and `people/` must give identical results on JavaScriptCore
and V8. `tools/check.ts` rejects `Math.sin`, `**`, `Date.now` and the like there. Use
`math/scalar.ts`.

## Folders

| Folder | What it holds |
| --- | --- |
| `math/` | Trigonometry and roots that are the same bits on every engine |
| `sim/` | The entity store, the character controller, deadlines, slow quantities, the genome |
| `world/` | Ground, structures, collision, path finding, the map file, the proving ground |
| `anim/` | Poses and clips written as code |
| `content/` | Definition types, pack stacking, the compiled registry |
| `pack/` | The asset pack format and the palette |
| `net/` | The bit codec, protocol messages, entity views and deltas, transports |
| `voice/` | Voice socket packets |
| `sound/` | The catalogue of every occasion the game is heard on |
| `video/` | What a screen plays: clips, images and channels |
| `people/` | The person generator, faces, hair and garment cuts |
| `cast/` | Who the city's people are and what they do, as data |
| `decide/` | How the decider combines its scorers |
| `autopilot/` | Grunt and Sir. EE share work priorities, base layouts, advice and retries |
| `driving/` | The road driver and steering decisions for Cast, Sir. EE and headless players |
| `flight/` | Flight courses, craft manoeuvres and the pilot that tries them against the map |
| `route/` | A mover's planned route as a curve in time, and the passes that round its corners and set its speeds |
| `loadout/`, `supply/`, `mapevent/`, `permissions/` | Documents an admin edits while a world runs: loadouts, the drop book, the event book, chat and command permissions |

The files at the top level are small shared pieces: ids, coordinates, seeded randomness,
hashing, and the shapes of admin and console messages. The helicopter autopilot in `autopilot.ts`
turns Cast helicopter goals into rotor controls. `directory.ts` is the server list: it alone uses
the web's `fetch`, `URL` and `Response`, and is given its SQL store, so it runs on Bun and in a
Worker (`server/directory.ts`).

The protocol version is a hash of the `.ts` files here, in `server/` and in `client/core/`.
After a change, rebuild the client and restart the server.
