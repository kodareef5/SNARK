# Development tools

Tools may import any zone and use Bun's built-ins. Nothing in a runtime zone imports from
here. Each tool says in its first lines how to run it and what its flags do.

## Every day

| Command | What it does |
| --- | --- |
| `bun run dev` | A dev server on `localhost:8787` that rebuilds the client when its sources change. Restart it for server changes |
| `bun run check -- <test files>` | Policy rules, type checks and those tests; `--smoke` for twenty files across the game, `--types` for no tests. The whole of it, `--gate`, runs before a publish ([tests](../tests/README.md)) |
| `bun run slow` | The slow tier of tests alone |
| `bun run build` | Builds the client into `client/dist` |
| `bun run media` | Installs the pinned art and city kits ([distribution](../distribution/README.md)) |
| `bun run art -- <pack>:<name>` | Builds one asset into its pack ([editable art](../assets/source/README.md)) |
| `bun tools/maps/city.ts <city>` | Builds a city's map ([maps](maps/README.md)) |

## Now and then

| Command | What it does |
| --- | --- |
| `bun run ci` | Checks a commit on its own, in a fresh folder, from the lockfile |
| `bun run bench` | Measurements against budgets. Writes `artifacts/bench.json` and fails on a miss. Record results in [performance](../planning/quality/performance.md) |
| `bun tools/bench.ts --tick` | Runs the server sizing target alone and prints the slowest one percent of measured ticks with their CPU time and parts. Writes `artifacts/bench-tick.json` |
| `bun tools/bench/store.ts` | Measures sleeping creatures and a full store of props. Add `--fleet` to fill it with air carriers and include vehicle storage |
| `taskset -c 8-11 nice -n 5 bun run bench --carjack` | Times 16 occupied compacts through simultaneous pulls (`--active`) or at rest (`--quiet`). `--knockdowns` strikes the standing survivors and `--knockdown-quiet` times them standing. `--proof` measures three ticks. Pin each revision to the same cores |
| `bun tools/report-trip.ts` | Checks captures and audio previews in Chrome and measures the debug bar on a built client |
| `bun tools/reports.ts audio N` | Lists the packed effects and playback outcomes in an uploaded capture |
| `bun run probe` | Opens Chrome headless on the self-check page and passes or fails on its report |
| `bun run device` | A throwaway server a phone opens, for measuring the phone. `--tunnel` gives it a public link |
| `bun run snap` | Draws a scene to a PNG with the software rasterizer, no browser |
| `bun run icons` | Draws the inventory pictures to `artifacts/` |
| `bun run sounds` | How much of the sound catalogue has sounds |
| `bun run supply` | Judges the starter drop book against the game |
| `bun run wiki` | Builds the wiki into `client/dist/wiki`, after the client and maps |
| `bun run site` | Builds the lobby site into `site/dist` from `site/site.json`. `--wiki [folder]` copies a built wiki into it, and `--deploy <folder>` writes what a Cloudflare deploy reads ([the site's notes](../site/README.md)) |
| `bun run source` | The code as it may be shown outside, as one commit |
| `bun run cluster-trip`, `bed-trip`, `agent-trip` | An agent plays a cluster trip, beds, or its whole loop on a throwaway server. Too slow for the check |
| `bun run map-trip --mbit 100` | Miami street detail, a flight, a jump and a lost terrain part. Add `--h2` for local TLS or `--muted` to join quietly |
| `bun tools/first-wait.ts --runs cold,known,title,again,deploy --mbit 5,20` | A Chrome join on a shaped link: when the world is shown, the requests before the first frame and what the workers fetch. `again` is a second visit and `deploy` a visit after a build wrote the same files again. Each run says until when the splash waited for each thing. `--times 5 --against <client folder>` runs two clients in turn and prints medians. Add `--step` for a direct join with movement or `--unmute` for time to a decoded cue. Both join tools use Node and OpenSSL for `--h2` |
| `bun tools/map/arrival.ts --route pan --tier high` | A fixed 1080p view with frame times and submitted geometry. Routes include jump, turn, pan and rise. Use `--control` to turn off the spatial allowance, `--timing` to time it or `--profile` to trace WebGL calls |
| `bun tools/bench/asset-cost.ts var/arrival/water-high.json` | Stored and expanded mesh and texture costs plus draws in one or more arrival captures |
| `bun run title:retake` | Takes the title screen's scenes again from a running world |
| `bun tools/title/film.ts` | Films the title's opening shot from the built client as the loop behind the lobby site, with its still ([the site's notes](../site/README.md)) |

A headless browser's frame times say little about a player's. For a real number, run
`bun run dev` and open `http://localhost:8787/?bench=1` on the device.

## Generated pages

`bun run settings`, `bun run catalogue` and `bun run events` write the pages in
`planning/reference/`. A test fails when one is stale. Never edit those pages by hand.

## Folders with their own notes

[maps](maps/README.md), [mapworld](mapworld/README.md), [mapdata](mapdata/README.md),
[decide](decide/README.md), [sound](sound/README.md), [trike](trike/README.md),
[screens/ads2](screens/ads2/README.md), [cruise/dome-fit](cruise/dome-fit/README.md).

`check.ts` holds the zone import table and the list of allowed development packages.
