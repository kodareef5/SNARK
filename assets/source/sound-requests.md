# Sound requests

Sounds the game wants and does not have, or wants replaced. How they are made is in
[`tools/sound/README.md`](../../tools/sound/README.md).

- **To ask:** add a row here in your own branch, one sound a row, named as the game looks it up
  (`<owner>/sound/<name>`). A replacement names the sound it replaces and says why. With the art installed
  (`bun run media art`), `bun run sounds` lists the occasions the game fires that no sound answers.
- **To answer:** make the takes on a branch of your own (`tools/sound/README.md`, "Making sounds" and "Shipping
  takes"), and delete the row in that branch.

| Sound | For | Length, loop | Nearest that exists | Asked |
| --- | --- | --- | --- | --- |
| `core:dodo/sound/chase` | A running dodo's flustered call every 1.2 to 3.5 s as it flees (cue `chase`) | 0.3 to 0.8 s, once; 4 takes | `core:dodo/sound/startled` | 2026-11-16, performance review |
| `core:great_white_shark/sound/surge` | Water rushes past the rider as the shark accelerates toward the surface | 2 to 4 s, loop | `core:body/sound/swim/stroke` | 2026-12-05, shark breach |
