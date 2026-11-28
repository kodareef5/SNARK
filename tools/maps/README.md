# City maps

A city's map is built from a small folder of what people wrote, in `assets/source/maps/<city>/`,
and public data. Five cities ship: Miami, Tampa, Las Vegas, Los Angeles and San Francisco.

## Build a shipped city

```sh
bun run media kit miami        # the city's prepared data, from the map-kits release
bun tools/maps/city.ts miami   # makes var/maps/miami.snmap
bun server/main.ts --dev --map var/maps/miami.snmap
```

The kit holds every stage's output but the last, so this needs only Bun. A stage whose code
changed since the kit was packed runs again, and may need the Python environment below.

## Make a new city

```sh
bun tools/maps/new-city.ts chicago "Chicago" -87.6298,41.8781   # a city.json round its centre
tools/mapdata/.venv/bin/python -I tools/maps/survey.py assets/source/maps/chicago   # proposes cuts: var/survey/chicago/
# put the cut you choose in city.json's bounds, then:
bun tools/maps/city.ts chicago                   # every stage, then var/maps/chicago.snmap
bun tools/maps/city.ts chicago --from labels     # from one stage on
bun tools/maps/city.ts chicago --only build      # one stage, whether or not its inputs changed
bun tools/maps/city.ts chicago --bounds w,s,e,n  # another cut, up to the vocabulary, to compare with diff-layers.ts
```

The Python stages need `tools/mapdata/.venv`: Python 3.12 with OpenSSL (on Ubuntu,
`apt install python3.12-venv`).

```sh
python3.12 -m venv tools/mapdata/.venv
tools/mapdata/.venv/bin/pip install -r tools/maps/requirements.txt
```

## A city's folder

`assets/source/maps/<city>/` holds only what people wrote. Everything made from it is in `var/` and never in git.

| File | Holds |
| --- | --- |
| `city.json` | `"v": 2`, `name`, `label`, `centre` (the city's projection, fixed for its life) and `bounds` (the cut: west, south, east and north in metres from the centre, on chunk edges, which fall 32 m off a multiple of 64; up to 255 chunks a side). Then only what differs from [defaults.json](defaults.json) and [sources.json](sources.json). It also records two facts a wider cut must not change: `height_units` (whether OpenStreetMap's bare heights are metres or feet) and `ruins.budgets.maxHeight` (the tallest building). The stages propose both and stop when the evidence disagrees |
| `rules.json` | The city's rule tables over [rules/tables.json](rules/tables.json), key by key: its own recipes, categories, surge (`event`), sight corridors, choices. The rest of the rule library is [tools/mapworld/rules](../mapworld/rules/README.md) |
| `places.json`, `compositions.json` | Named places and the shapes built on them. A place names its building by OpenStreetMap way (`osm_way`, a relation's id negative) or by a point in it (`at`, longitude and latitude), which the build finds again whatever the download or split does; one it cannot find stops the vocabulary stage |
| `heights.json` | Reviewed building heights where the sources are wrong (Aria on the Bay is 163 m, not 8.4): each a `name`, a point in the building (`at`), what to `set` (`height_m`, `levels`, `height_from`), and its `reason` and `sources`; with `"part": true` the least part of the building holding the point takes the height, and the building stands to its tallest part. The labels stage sets them; one on no building stops it |
| `world.json` | The districts as drawn (name, style, how tall, a ring of longitudes and latitudes) and the spawn points as placed. The world stage keeps them and proposes districts and spawn points only for the ground they leave, so a bigger cut grows round them |
| `streets/*.jsonl` | The street overlay: one entry a line, a street's type or any field of its section for an OpenStreetMap way, a point, a line or an area in longitude and latitude, with its reason, over what the rules (`tools/mapworld/rules/streets.json`, and this city's `rules.json` `streets`) make of it. The build reads them alone, whatever the order of the files and their lines, and stops on one that matches no street and on two as particular that set one field differently with no `priority` between them. |
| `look/` | Cameras and routes for judging the city by eye |
| `art/map.png` | The map screen's picture, once it is painted (below). No city has one yet |

Nothing a person writes is kept in a map's own metres or by a source's row number, so a new cut, a re-download or a
new split leaves it where it was: points and areas are longitude and latitude, buildings are OpenStreetMap ways, and
lattice metres (`shared/coords.ts`) are the same for every cut of the city since its centre never moves.

## The work folder

`bun tools/maps/city.ts <city>` lays the city's settings over the defaults and the shared sources, finds the counties
the cut touches (`counties.py`), and works in `var/mapdata/<city>/<cut>/<city>/`, one folder for each centre and bounds,
so a new cut never reads another's downloads. `var/mapdata/<city>/current` is the cut built last. Each stage runs
again only when its inputs, its own code or a stage before it changed (`stages.json`). Every cut builds the same
`var/maps/<city>.snmap`, so the build also runs again unless `var/maps/<city>/stamp.json` names this cut and build key.
An authored file or a file of `look/` taken out of the city's folder is taken out of the work folder too:

| Stage | Tool | Makes |
| --- | --- | --- |
| frame | `tools/mapdata/frame.py` | `map.json`: the projection, the cut, its corners and its place on the lattice |
| fetch | `tools/mapdata/fetch.py` | `raw/`: TIGER, the elevation, NLCD, USA Structures, the coastal model, OpenStreetMap, each in `downloads.json` with its request, licence and SHA-256 |
| prepare | `tools/mapdata/prepare.py` | `base/`: the 2 m layers, the vectors, land cover and succession |
| attributes | `tools/mapworld/fetch-attributes.ts` | `base/buildings_attributes.json` |
| split | `tools/mapdata/split.py` | footprints cut into OpenStreetMap's buildings, where the settings say |
| future | `tools/mapdata/future.py` | broken spans, wrecks, tunnels |
| fine | `tools/mapdata/fine.py` | the fine masks and the canopy |
| bathymetry | `tools/mapdata/bathy.py` | the sea bed |
| labels | `tools/mapdata/labels.py` | `blocks/`: each building's name, kind and height, the named places |
| ways | `tools/mapdata/ways.py` | bridges, piers, towers, stairs, lettered signs |
| world | `tools/mapdata/world.py --accept` | `world/world.json`: districts round OpenStreetMap's places, spawn points, and what `city.json`'s `world` sets |
| vocabulary | `tools/mapdata/vocabulary.py` | `ruins/vocabulary.json`: the rule tables, the city's own over them, budgets by its footprints |
| build | `tools/mapworld/build.ts` | `var/maps/<city>.snmap`, and in `reports/` what the streets were fitted and typed as (`streets.json`; `bun tools/maps/street.ts <city> <way, name or lon,lat>` reads it and draws the street) |

The downloads are a build's: keep them on a machine that does map work and fetch them again elsewhere. A 16 km cut
holds several gigabytes of them; `du -sh var/mapdata/*` says what each city keeps, and an old cut's folder can go.

## Kits: sharing a city without its downloads

A kit is a cut's work folder without `raw/` and `reports/`, but with `raw/osm/all.json` (the
world stage reads it) and the stages' keys. Keys are inputs and code, never paths, so at the
kit's commit every stage but the build is done.

- An edit to the build's code (`tools/mapworld`, `tools/map`, the shared world code) builds
  again from the kit alone.
- An edit to a stage that reads the downloads (its `reads` in `STAGES`) makes `city.ts` fetch
  them first.
- The kit keeps `downloads.json`. A source fetched with other bytes runs again from the first
  stage that reads it, or stops a `--from` or `--only` run that starts after it.
- A kit made at another commit still unpacks; the stages whose code differs run again. Make
  kits again after a change to a stage before the build.

A newer kit for the same cut replaces its prepared layers together. The installer keeps the
whole previous cut, local edits and reports included, under
`var/mapdata/<city>/previous-kits/`, and prints its path. A cut built from source stays in
place. City builds and kit installs share the city's lock.

Kits stay out of Git, since they would come with every clone. Besides the release, a machine
with the downloads can hand kits to others over HTTP:

```sh
bun tools/maps/kit.ts pack all     # var/kits/<city>-<cut>.tar.gz (0.2 to 0.4 GB) and index.json
bun tools/maps/kit.ts serve        # var/kits, read-only, on 127.0.0.1:8455
bun tools/maps/kit.ts fetch <url>  # elsewhere: every kit the URL lists, checked against its hash, into var/mapdata
bun tools/maps/kit.ts unpack <file>
```

A quick Cloudflare tunnel (`cloudflared tunnel --url http://127.0.0.1:8455`) makes `serve`
reachable from outside; its address is in the tunnel's log and changes when it restarts. A
kit already downloaded and whole is not downloaded again.

## The cities' transfer terminals

Each city's `city.json` gives its three obelisks one red Sextant, one green Louver Lantern and one blue Tide Eye (`color`, and `form`: `sextant`, `lantern` or none), each with its `why`:

| City | Red Sextant | Green Louver Lantern | Blue Tide Eye |
| --- | --- | --- | --- |
| Miami | Wynwood | Miami Beach Golf Club | Virginia Key |
| Tampa | Raymond James Stadium | Ybor City | Davis Islands |
| San Francisco | Embarcadero | Panhandle | Marina Green |
| Los Angeles | Griffith Observatory | Hollywood and Highland | Lake Hollywood Park |
| Las Vegas | The Strat | Welcome to Fabulous Las Vegas | Sphere |

The build finds a deck of dry, open and level enough ground near each site, grades it and places the travel terminal at its centre ([mapworld](../mapworld/README.md), Obelisks): an entry's `deck` caps its radius in metres and `relief` allows more than 4 m of rise under it (Virginia Key's hill). The terminal faces `face`, and so does the broadside of the Sextant and of the Tide Eye's fork. The review cameras in each city's `look/tide-eye.json` follow the sites stored in the generated map; a camera's height over the deck is `over`, so it holds where the decks stand hundreds of metres up.

## Vehicles in a fresh city

The shared parking rules in `tools/mapworld/rules/default.json` mix district buses into residential, concrete and terracotta districts and freight tractors into industrial districts. Long vehicles need a kerb or bay that fits their body and leaves their doors clear. The generator checks every axle, including the tractor's tandem rears. Industrial yards can also hold up to two detached box trailers per district on level hardstanding. Trailers are static scenery. Buses and tractors enter the ordinary saved vehicle fleet.

## Before a city is published: its picture

A map has one painted picture for the map screen: from the top, north up, as wide and deep as
the map. `bun tools/maps/art.ts <city>` writes the reference it is painted over (the built
map's ground as the game colours it) and a brief for the art agent into
`var/mapdata/<city>/current/art/`. The painted picture, checked against the reference for
coasts and roads, is the one art file the city keeps: `assets/source/maps/<city>/art/map.png`.

## Comparing two builds

`bun tools/maps/diff.ts a.snmap b.snmap --near x,z --list` compares two built maps part by part on the lattice, and
`bun tools/maps/diff-layers.ts <work folder> <work folder>` two cuts' 2 m layers away from the smaller's edge. A place
holds the same layers and pieces whatever cut is made round it; an edit changes its own sector's parts, its overview's
tops and the head.

`bun tools/maps/local-gate.ts <city>` holds the generator to that. Run it after any change
under `tools/mapworld`. A list compacted under kept places, a count over the whole map or a
distance with no bound passes every test and still moves pieces kilometres from an edit.

At three places (the middle, the shore, inland) it cuts two nested rectangles, takes one
footprint and one pool out of the outer, and builds the three, one at a time, each once 15 GB of
memory is free. That takes about ten minutes. It exits 1 if anything differs 600 m or more
inside the inner's edge, or from both edits: a part, a static piece, a ground height, a
vehicle, a spawn point, a region, a landmark, or a street stretch as the build reported it
(`unlike.ts`). Found aircraft are reported but not failed, since they are picked over the whole
map. `--places N` tries more of its nine places, and `--only` names one.

## Adding to it

- A setting every city needs: give it a value in `defaults.json`, read it in the stage, and set it in a city's
  `city.json` only where that city differs.
- A source: once in `sources.json`, fetched in `fetch.py`, recorded in `downloads.json`.
- A rule: in `tools/mapworld/rules/default.json` for every city, or in a city's `rules.json` for one.
- A stage: a line in `STAGES` in `city.ts`, naming the files of code it is, so a change to them runs it again.
