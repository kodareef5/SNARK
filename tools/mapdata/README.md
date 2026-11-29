# Map data stages

The Python stages of a city's map. `tools/maps/city.ts` runs them in the city's work folder,
`var/mapdata/<city>/current`, never in `assets/source/maps` ([maps](../maps/README.md)). Each
reads the folder's `city.json` (the city's settings over `tools/maps/defaults.json` and
`sources.json`) and `map.json`, and writes what the next stage reads. Run them through
`city.ts`: it knows their order, and runs a stage again only when its inputs, its code or an
earlier stage changed.

Run every Python tool with `-I`, since the downloads are untrusted. `units.py` reads height tags for split, labels and
ways, and is in their keys. The venv is
`tools/mapdata/.venv`, made from `tools/maps/requirements.txt` with a Python 3.12 linked to
OpenSSL.

Every path below is inside the work folder, and every file is made by a build.

| Stage | Tool | Writes |
| --- | --- | --- |
| frame | `frame.py --force` | `map.json`: the local Transverse Mercator rectangle round the centre, its bounds, its place on the lattice, its corners and grid |
| fetch | `fetch.py [tiger dem nlcd fema bathymetry osm]` | `raw/`, and `downloads.json` (request, source, licence, bytes, SHA-256 and time per file), `dem_selection.json`. OpenStreetMap comes from the city's Geofabrik extract (`osm.extract`), or from Overpass queries for a city without one |
| prepare | `prepare.py` | `base/`: vectors, 2 m layers, land cover, succession (`biome.png`, desert where `dry_classes` lie), drowned streets, lakes above the sea, an airfield's paving, `stats.json` |
| attributes | `tools/mapworld/fetch-attributes.ts` | `base/buildings_attributes.json`: each footprint's height, use and source, from the USA Structures pages `fetch` kept |
| split | `split.py` | With `footprints.split_by_osm`: footprints holding rows of attached buildings cut into OpenStreetMap's outlines (the taller of two that overlap first), the ground under a roof or a raised building over none cut out, and the buildings it lacks added |
| future | `future.py` | `base/future_changes.geojson`, `bridge_gaps.png` (a span takes every carriageway of its road), `wrecks.png`, tunnels in `roads.png` |
| fine | `fine.py` | `*_fine.png` at about a metre a pixel, endpoint corrections, `painted_canopy*` by the canopy rule |
| bathymetry | `bathy.py` | `base/bathymetry/` and `source.json` |
| labels | `labels.py` | `blocks/labels.json` (outlines joined to footprints by overlap; a building's parts with their own heights), `blocks/places.json`, `blocks/height-units.json`. OpenStreetMap's bare heights are read in the city's `height_units`, the survey's ratio checking it |
| ways | `ways.py` | `blocks/ways.json`, `blocks/supports.json`, `blocks/stairs.json`, `blocks/signs.json` |
| world | `world.py --accept` | `world/world.json`: the city's drawn districts and placed spawn points (from its `world.json`), then districts round OpenStreetMap's places and spawn points on parks, gardens, beaches, viewpoints and marinas for the ground they leave |
| vocabulary | `vocabulary.py` | `ruins/vocabulary.json`: `tools/maps/rules/tables.json` with the city's `rules.json` over it, its districts' palettes, its compositions, and budgets by its footprints; its named places found by OpenStreetMap way or by position |

The last stage, `build`, is `tools/mapworld/build.ts` ([mapworld](../mapworld/README.md)).
`steep.ts` is not a stage: it walks a built city's steepest streets and stairs.

A stage's settings are set in each city's `city.json`, with defaults in `tools/maps/defaults.json`
and `sources.json`. `fine.py` makes its canopy a band of rows at a time and held 3.5 GB at most
on the 16 km Miami; the build takes about 20 GB. Run one city at a time.
