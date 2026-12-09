# Server

The Bun process that owns a world. It decides everything; clients predict and are corrected.
It has no rendering or DOM code.

## Run one

```sh
bun server/main.ts --config config/dev --port 8787 --db var/world.db
```

`bun run dev` does this for you and rebuilds the client on change. The flags are listed at the
top of `main.ts`.

- `--config` names a folder of ARK's two files, `GameUserSettings.ini` and `Game.ini`
  ([examples](../config/README.md)). Settings may also be given ARK's way on the command line
  (`?TamingSpeedMultiplier=5 -NoDinos`), which wins over the files. At start the server says
  what it applied, what it refused and what it did not know. Every setting is in the
  [settings reference](../planning/reference/settings.md).
- `--dev` reads `config/dev` when no folder is named, opens the admin pages without a password,
  and turns on `enablecheats` without one. It answers only a browser that reached the machine by
  `localhost`, an address, or the host of `--public-url`. Never use it on a public server.
- `--map` serves a built city map. Without it the server runs the proving ground.
- `--cert` and `--key` serve over TLS. A browser gives a page a microphone only over TLS or on
  `localhost`.

Without `--dev`, a server still gives every survivor cheats and the Creative entry unless its
files set `bShowCreativeMode` or `CreativeForAll` off (`creative.ts`).

## Sign-in and admin

By default a survivor is the browser's own key, and nothing is asked. `SignIn=discord` lets in
only people signed in with Discord, and makes each survivor its Discord account's
(`signin/`).

`/admin/` is the admin site: the server's health, its survivors and a live map, and pages for
loadouts, settings, events, supply drops and more. The routes are listed at the top of
`admin/routes.ts`. Off `--dev`, they open to a browser that gives an admin password
(`ServerAdminPassword`, or the cluster's) at sign-in. `admin/gate.ts` decides.

`SNARK_DIRECTORY_URL` names the server lists a world announces itself to, and `--list` adds
the official one. `--directory` makes a world host a list at `/directory`. A list also runs
by itself, with a site around it if it is given one ([the site's notes](../site/README.md)):

```sh
bun server/directory.ts var/directory.sqlite serve --port 8790 --site <folder>
```

## Where things are

| File | What it does |
| --- | --- |
| `main.ts` | The process: files, sockets, the wall-clock loop. With `front.ts` and `directory.ts`, the only code that opens a socket |
| `host.ts` | `createHost`: builds the world, every system and the save. The `systems` list there is each system's place in the tick |
| `game.ts` | The tick, and what a session remembers |
| `sessions.ts`, `players.ts`, `replication.ts` | Who is connected; their input, bodies and commands; what each is sent |
| `records.ts`, `items.ts` | A survivor's cold record; the only code that edits inventories |
| `persist/` | The SQLite save |
| `settings/` | ARK's settings: the catalogue, the ini reader, the rules they give |
| `commands/`, `console.ts` | Console commands |
| `admin/` | The admin site and its gate |
| `signin/` | Discord sign-in |
| `discord/` | Sending to Discord webhooks: the tribe log's and the server feeds, and the feeds' store |
| `cluster/` | Travel between the servers of a cluster |
| `site.ts`, `front.ts` | Several worlds at paths of one address |
| `directory.ts` | The server list on Bun: its file, the keeper's commands, a host of its own. The list itself is `shared/directory.ts` |

Each other file is one system or part of one. Most say what they are in their first lines.
Because only `main.ts`, `front.ts` and `directory.ts` open sockets, tests run whole servers in memory
(`tests/fixtures/net.ts`).

## A cluster

Servers of one cluster share a folder and nothing else. A survivor travels between them with
what it carries, soul balls and their tames too, as far as each server's transfer settings let it. Give each the same
`-clusterid`, its own save and its own port.

Two cities on one machine, after `bun run build`, `bun run media kit miami` and
`bun tools/maps/city.ts miami` (and the same for Tampa):

```sh
bun server/main.ts --dev --host 0.0.0.0 --map var/maps/miami.snmap --port 8798 --db var/cluster/miami.db -clusterid=florida
bun server/main.ts --dev --host 0.0.0.0 --map var/maps/tampa.snmap --port 8799 --db var/cluster/tampa.db -clusterid=florida
```

The saves sit side by side, so both use the folder `var/cluster/clusters/florida`.
`-ClusterDirOverride=<folder>` puts it elsewhere. Two saves made outside a cluster are both
world 1, so only one of them can join.

To try it, open `http://localhost:8798` and walk to an obelisk. At the terminal at its foot,
press E and choose Tampa. The page moves to port 8799 and you spawn there with what you
carried. A survivor whose page closed on the way is back on the server it left when its owner
next joins there, or after ten minutes.

- Behind tunnels, give each server `--public-url https://<its tunnel's host>`.
- For one address, give each a path (`--public-url /miami`) and run `front.ts` in front. The
  start screen at `/` lists every world.
- On Windows, [deploy/windows](../deploy/windows/README.md) runs a cluster this way and keeps it
  running.

Console commands: `travel [server]` lists the servers or sends you, `cluster` lists the
cluster and who is away, and `cluster audit` checks that every item is accounted for.
`bun run cluster-trip` sends an agent there and back on two throwaway servers, or with
`-- --url ws://localhost:8798/ws --to Tampa` on running ones.
