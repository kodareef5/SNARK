# The title and survivor entry

The start screen a player sees at the cluster's root or at a map's own address. It shows
the emblem, Play and a still of the title scene. On a visible tab with a good connection, a
live shot follows. Reduced motion and data saver keep the still.

- **Play** resumes the last survivor. A new player names a survivor and enters; appearance,
  the spawn map, other worlds and recovery are in the same flow.
- A world, survivor or spawn opens from its own card. Back, Escape and tapping the scenery return one step.
  Form actions stay above the fields. Long forms scroll with the page.
  The appearance editor keeps the survivor beside the controls in landscape and above them in portrait.
- **Music.** The score's `title` theme plays on the title, and its piano layer under the other screens, once the
  player has turned sound on: the title's Sound button and the game's Sound setting are one saved choice. Its
  `music.json` is asked for after the title's first paint, from the world the scene loads from.
- **A world** is a cluster: the maps that share players and travel, on one origin, are one card
  in the world list. A map outside a cluster is a world of one map. Choosing a world opens on the
  map last played there, and a new survivor picks a map before a spawn point.
- **The roster** lists the survivors of every map of the world, each card naming its map. It
  belongs to the browser's identity, or under Discord sign-in to the account, on any browser.
  Signing out forgets that world's survivors on this browser. `?screen=roster` and
  `?screen=link` open those screens directly. Sign-in is asked for when a player goes to play
  or create, and the page carries on from there when Discord sends the player back.
- **Linking another browser**: the owning browser approves a code that lasts five minutes.
  Recovery needs a one-use code saved beforehand.
- **The live scene** starts on the Red Tide still. After the game files warm, a worker draws
  the title on an offscreen canvas. The survivor preview uses the same worker. On a slow link,
  with reduced motion or data saver, or without offscreen WebGL 2, Play live scene opens
  `flight.html` on request. Scene Studio and the camera tools also use that page.
  The worker and the page share `flight-scene.ts` and import the renderer from the game's
  `page.js`. Rebuild them with `bun run build`.
- **The title** warms the last map played or the page's own map. At a cluster root with
  no history it guesses the busiest open local map with room. Ties keep list order. For a new
  survivor with several starting maps, that guess stays at low priority until they pick a map.
- **Choosing a world** downloads what its game page waits for, at the address of the map it opens on: the
  script, manifest, reaction curves, asset worker, HUD atlas and font (`entry-media.json`'s
  `game`), the boot pack, content and sky, the map's head, its landmarks' files, then the ground
  round the spawn up to 3 or 4 MiB. The title's guess at a world asks for the same at low
  priority and skips slow connections and hidden tabs. A world the player chose fetches what its
  page waits for on any link, and Enter leaves those transfers running. Data saver skips all of it.

## Updating the changelog

The title shows [CHANGELOG.txt](../../CHANGELOG.txt), newest first. For a release:

1. Raise `version` in the root `package.json`.
2. Add a heading at the top of the changelog, such as `v0.0.16 — 2026-11-28`.
3. Under it, a feature name, then one `- ` bullet per change. A blank line goes between the
   heading and each feature group.

The build fails if the newest heading does not match the package version. To refresh a built
client, run `bun tools/build-entry.ts client/dist`.

## Directing scenes

**Scene Studio** is at `/admin/scenes/`. Title and Loaders each have drafts, a live camera and
a published landscape and portrait shot. Drag to aim, shift-drag to move, scroll to dolly.
Edited shots are kept beside the cluster's saves. To add a player scene, write a declaration
([scene declarations](../../shared/player-scene-declarations.md)).

- The default camera is in `shared/title-scene.ts`. The cast, light and portrait framing are
  in `client/core/title-shore.ts`.
- `/flight.html?set=wynwood-shore&still=16` shows the cycle at that second. There `titleStep(seconds)` moves the
  clock and draws, which is how `bun tools/title/film.ts` films the shot for the lobby site a frame at a time.
- After a Miami map update, `bun tools/title/shore.ts var/maps/miami.parts` recuts the
  shoreline and building heights.
- `bun run build` renders the default stills in local Chrome and caches them. Without Chrome or
  WebGL it copies each matching landscape or portrait file from `client/entry/media`.
  The first loader shares the title camera. The other loader scenes stay available in Studio.

## Retaking the title art

Build the client and run `bun run title:retake` to draw the title and loader posters from
the built packs in Chrome. Use `--out` for a review folder. Commit both sizes of each
poster in `client/entry/media`. Run `bun tools/build-entry.ts client/dist` to refresh the entry.

With a built Miami world running, `bun run title:retake --regions --world http://localhost:8799/miami/`
takes an aerial picture at each public spawn for the gallery. FFmpeg encodes those stills.

## The wiki's 3D view

A wiki entry with a model has a View in 3D button, which opens `studio.html?id=<content id>`.
It draws that one thing on the title's beach with the game's renderer, with no server.
Creatures and the survivor play their clips; vehicles turn their wheels or rotors. Drag or use
the arrow keys to turn, and scroll, pinch or plus and minus to zoom. The logic is in
`client/core/studio`. Where 3D cannot be shown, the wiki keeps its picture.
`bun run probe -- --wiki --shots <dir>` tries it on a few entries.

## The person stage

`person-stage.html` draws one person on a plain floor, for the admin pages that hold it in an
iframe. It takes messages only from its parent on its own origin: a look, gear, a wardrobe,
prints, a pose, an hour, a framing, and a request for a PNG. The message shapes are in
`shared/people/stage.ts`. `bun tools/people/stage-drive.ts` drives it in headless Chrome and
saves pictures under `artifacts/people/stage/`.

## Listing a world

**Find a server** lists the worlds of the directories a world names, as ARK's server list
does. A world lists itself by announcing; there is nothing to register. Give it a public HTTPS
address on port 443 and the directories:

```sh
SNARK_DIRECTORY_URL="https://one.example/directory https://two.example/directory" \
  bun server/main.ts --public-url https://play.example.org/miami --db var/world.db
bun server/main.ts --list --public-url https://play.example.org/miami --db var/world.db   # the official list
```

It announces itself as often as each directory asks, a minute unless the directory says
otherwise. The directory then reads the world's `entry-world.json` itself, so a listing shows
only what the world says, with its map and release. That file names the directories the world
announces to (`lists`), and a directory lists only a world that names it. A listing goes
offline after three missed announcements, leaves the search after a day and is dropped after a
week; one at a quick tunnel's address is dropped as soon as it is offline. A host name has
room for 16 listings. The card's PvE or PvP, blurb, Discord
invite and tags come from ARK's `serverPVE` and from `ServerDescription`, `DiscordUrl` and
`ServerTags` in `[SnarkSettings]`. The directory adds two facts of its own: when it first
listed the world, and the most players it saw in each of the last 24 hours.

A directory is a world's own (`--directory`, at `/directory`) or a host by itself:

```sh
bun server/directory.ts var/directory.sqlite serve --port 8790 --site <folder>
bun server/directory.ts var/directory.sqlite                      # every world, with its marks
bun server/directory.ts var/directory.sqlite feature <address>    # or unfeature, hide, show, remove
```

A world's own file is `<save>.directory.sqlite`, or `directory.sqlite` in a cluster's folder. A list on a
Cloudflare Worker, and the site around a list, are in [the site's notes](../../site/README.md).
