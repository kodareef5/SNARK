# Distributing SNARK

A clone holds the engine, client, server, content, tools, tests, the art recipes and five
authored cities. It does not hold the binary files: pictures, models, sounds, packs and the
cities' prepared data. Those come from two GitHub releases, and `distribution/release.json`
pins every file by name, size and SHA-256.

Of the planning notes, a public clone keeps only the generated reference pages and the
benchmark record. Links into the rest of `planning/` lead nowhere there.

## What the releases hold

- **`art`**: textures, packs, sounds, music, fonts and the third-party models the conversions
  read, one archive to an asset. Each asset’s `CREDIT.txt` travels with it. `distribution/source-files.txt` lists the files to install. Older archives can also hold files that now ship in Git.
  Reference pictures, films and concept models are not included.
- **`map-kits`**: one prepared kit to a city, the layers the map build reads. It spares you the
  8 to 10 GB of public downloads they were made from.

Each file name carries its content hash, so a checkout downloads exactly what its manifest
pins. Both releases are on the public repository:
[art](https://github.com/kodareef5/SNARK/releases/tag/art),
[map-kits](https://github.com/kodareef5/SNARK/releases/tag/map-kits).

A few small assets keep their files in Git instead. `distribution/bundled-art.json` lists them.

Built clients and built maps are not published. Both must match one exact commit, so you
build them.

## Installing

`bun run media list` says what this commit pins and what is installed.

- `bun run media art` installs every art archive. `bun run media art core-creatures-dodo`
  installs one, and `bun run media art core-sfx` every archive whose name starts that way.
  With all of them installed, `bun run build` builds the painted game. Without them, the game
  uses generated geometry and the built-in HUD.
- `bun run media pictures --archive PATH` installs the cooked desktop pictures from a
  local archive. With the art installed, hosts can build the small BC file without Pillow.
  Other checkouts on the same machine can run `bun run media pictures --offline`.
- `bun run media kit CITY` restores one city's prepared data to `var/mapdata/CITY`. Then
  `bun tools/maps/city.ts CITY` builds `var/maps/CITY.snmap`. Stages whose code changed since the
  kit was packed run again; those need the Python environment in
  [the map pipeline's notes](../tools/maps/README.md).

Files come over HTTPS from the release, or through GitHub CLI where it is signed in. An archive
pinned to a private repository needs GitHub CLI. `SNARK_RELEASES` names another place that serves
the same paths as `https://github.com`.

Downloads are kept under `~/.cache/snark` (or `SNARK_CACHE`) and checked before unpacking, so an
interrupted run can be repeated; over HTTPS it carries on from where it stopped. A later run
fetches only what is missing or changed. Each art archive is unpacked once on the machine, and
every checkout hard-links its files from there, so a second checkout downloads nothing and uses
no more disk.

Those linked files are read-only, since writing into one would change it in every checkout.
`bun run media art NAME --copy` gives this checkout writable copies of an asset you will
rebuild. Do not `chmod` them. A file you edited is left alone and stops the install, unless you
pass `--force`.

`bun run check` installs missing art itself when the machine already holds the archives. It
downloads nothing. A run that skipped tests for missing art ends with `NOT A GATE`. Where no art
is installed at all, `bun run check -- --no-art` lets those tests skip and counts them.

## Hosting

`deploy/host.sh miami` takes a clone to a running world: the art, the city's kit and map, the
client, then the server. [Hosting a world](../deploy/README.md) says the rest, and
[the server's notes](../server/README.md) say what each server takes.

For the wiki, install Chrome or Chromium with WebGL 2 and put `cwebp` on your path. After the
client and maps are built, run `bun run wiki`. It writes `client/dist/wiki`, which the game
server serves at `/wiki/`. Photos are cached in `.cache/wiki/photographs`.

## Packing a release

`python3 tools/release/pack.py pictures OUTPUT` packs the cooked decisions from a
finished painted build and pins their archive in `distribution/release.json`.
`--root CHECKOUT` reads a build in another worktree. The archive includes each
qualifying AVIF and each decision to keep blocks. The host still installs the
source art for the masks, small mips and other texture formats.

1. With the art installed, `python3 tools/release/pack.py art OUTPUT` writes one archive to an
   asset and pins them in `distribution/release.json`. An unchanged asset packs to the same file
   as before. `--only PREFIX` packs only those assets, so new art needs only its own files
   installed: `--only core-screens-` packs the default screen media.
   To move a staged archive to the public release, run the same command with its exact asset name after `--only` and omit `--private`. The packer lists the file to upload and keeps its digest.
2. On the machine that built the cities, `bun tools/maps/kit.ts pack all`, then
   `python3 tools/release/pack.py kits OUTPUT`.
3. Upload the new files, then commit the manifest:

   ```sh
   gh release upload art OUTPUT/<new files> --repo kodareef5/SNARK
   gh release upload map-kits OUTPUT/<new files> --repo kodareef5/SNARK
   ```

City builds are run by hand. GitHub Actions is off.

## History

The public history is cut from the main branch of a private repository. It keeps every change
to the published paths, with merges and original dates. Commits that changed only omitted
files are absent, and rewritten commits have new IDs. Commit messages still quote the original
IDs; `distribution/history-map.tsv` maps either ID to the other. `distribution/omitted-commits.jsonl`
records the omitted commits with their IDs, parents, dates and messages.
