# Hosting a world

## What a host needs

A Mac or Linux machine with git, Python 3 and zstd. `deploy/host.sh` checks for Bun at the version
`package.json` pins. Disk: the art is 4.3 GiB to download and about 4.8 GiB unpacked, the built client
about 3 GB, and each city about 1.3 GB with its kit and map. Windows runs worlds too
([deploy/windows](windows/README.md)), with maps built on a Mac or Linux machine.

## The demo setup

```sh
git clone https://github.com/kodareef5/SNARK.git
cd SNARK
brew install cloudflared        # or Cloudflare's Linux package (link below)
TUNNEL=quick deploy/host.sh miami
```

Hosting opens a machine to strangers on the internet and the game does not secure it for you, so host if you know your way around a network.

The first run downloads the art and builds the city and the client. Then it prints the address: `https://<name>.trycloudflare.com/miami/` is the
world, and the address alone is the start screen. Ctrl+C stops it, and the world saves.
`var/admin-password.txt` holds the password `enablecheats` asks for.

## Reaching a world

| Way | Needs | Suits | Free | Paid |
| --- | --- | --- | --- | --- |
| Quick tunnel | `cloudflared` | Trying it: 200 requests in flight, no uptime guarantee, a new address each start [1] | No account or domain [1] | |
| Named tunnel | A Cloudflare account and a website added to it; WebSockets supported [2] | A lasting address with no open port | | |
| Own certificate | A domain, a certificate for it, port 443 open to the machine | One world on a machine you reach directly | Let's Encrypt certificates, 90 days each [3] | |
| Any proxy or tunnel | One that passes the path as it came, and WebSockets; Caddy does both, and gets its own certificates [4] | Several cities at one address you already serve | Caddy is free software [5] | |

[1] [Quick tunnels](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/),
[2] [creating a tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/) and [its FAQ](https://developers.cloudflare.com/cloudflare-one/faq/cloudflare-tunnels-faq/),
[3] [Let's Encrypt FAQ](https://letsencrypt.org/docs/faq/),
[4] [Caddy's reverse_proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy),
[5] [caddyserver.com](https://caddyserver.com/).
`cloudflared` downloads: [Cloudflare's page](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/).

Quick tunnel:

```sh
TUNNEL=quick deploy/host.sh miami
```

Named tunnel, its public hostname sent to `http://127.0.0.1:8787`:

```sh
TUNNEL_TOKEN=$(cat var/tunnel-token.txt) cloudflared tunnel --no-autoupdate run
TUNNEL=https://play.example.org deploy/host.sh miami
```

Own certificate, one world on port 443:

```sh
deploy/host.sh --build miami
bun server/main.ts --map var/maps/miami.snmap --db var/world.db --config config/official --host 0.0.0.0 --port 443 --cert cert.pem --key key.pem --public-url https://play.example.org
```

Any proxy, here a Caddyfile:

```text
play.example.org {
  reverse_proxy 127.0.0.1:8787
}
```

```sh
TUNNEL=https://play.example.org deploy/host.sh miami
```

## Listing a world

`LIST=1` puts each world on the official server list, [getsnark.com](https://getsnark.com).
`SNARK_DIRECTORY_URL` names lists of your own, separated by spaces. A list reads a world at its
whole HTTPS address on port 443, so either needs `TUNNEL`. A world started on its own takes `--list` and `--public-url https://…`.

```sh
LIST=1 TUNNEL=quick deploy/host.sh miami
SNARK_DIRECTORY_URL=https://lists.example.net/directory TUNNEL=https://play.example.org deploy/host.sh miami
```

What a listing shows comes from `GameUserSettings.ini` in the settings folder
(`cp -r config/official var/config`, then `CONFIG=var/config`):

```ini
[ServerSettings]
serverPVE=True
[SnarkSettings]
ServerDescription=Chill PvE on Miami Beach. Boosted taming, weekly events.
DiscordUrl=https://discord.gg/your-invite
ServerTags=rates=3x, region=eu, wipe=never
```

## Hosting a list

| Host | Command | Free | Paid |
| --- | --- | --- | --- |
| A game world | `--directory` on its command line; the list is at `<its address>/directory` | With the world | |
| Any machine with Bun | `bun run site`, then `bun server/directory.ts var/list.sqlite serve --site site/dist` | The machine and its address are yours to keep up | A rented server |
| A Cloudflare Worker | [site/README.md](../site/README.md) | 100,000 requests a day [6]; static files free and unmetered [7] | 5 dollars a month with 10 million requests [8] |

[6] [Workers limits](https://developers.cloudflare.com/workers/platform/limits/),
[7] [static assets billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/),
[8] [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/),
[9] [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/).

A list reads its worlds again itself, and tells each how long to wait before it announces again: a
quarter of an hour on a small list, hours on a large one. A free Worker carries 4,096 worlds, 2,000 of
them read again each five minutes, and about a dollar a month over the paid plan reads them each minute
and a half [9].
[The site's notes](../site/README.md) have each host's commands and the keeper's.
A proxy in front of a list must pass the `Host` header: a world is listed only by the host name it announced to.

## Several cities at one address

```sh
TUNNEL=quick deploy/host.sh miami tampa las-vegas
```

Each world is at its city's path, `/miami/`, `/tampa/`, behind one front on `127.0.0.1:8787`. The
first lines of `deploy/mac/cluster.sh` list what else it takes, and [the server's notes](../server/README.md#a-cluster)
say how a cluster works.

Every city reads the same settings folder, so rates set in its `GameUserSettings.ini` and `Game.ini` hold on every
city from their next start. To change them while the cities run, say for a weekend of boosted taming, start with
`FLAGS=-UseDynamicConfig` and edit `DynamicConfig.ini` in that folder:

```ini
TamingSpeedMultiplier=3
HarvestAmountMultiplier=2
```

Each city reads it again every `AutoSavePeriodMinutes` (15 by default), or at once when an admin types
`forceupdatedynamicconfig`. To end the boost, write the old values in it: a line taken out keeps its value until the
city restarts.

## Keeping it running

A world that exits starts again by itself. To start the whole cluster at boot, on Mac or Linux with pm2
([as deploy/linux does](linux/README.md)):

```sh
deploy/host.sh --build miami tampa
TUNNEL=https://play.example.org LIST=1 pm2 start deploy/host.sh --name snark --kill-timeout 60000 -- miami tampa
pm2 save
pm2 startup
```

On Windows, the scheduled task: [deploy/windows](windows/README.md).

## Updating

```sh
pm2 stop snark
git pull
deploy/host.sh --build miami tampa   # builds what changed
pm2 start snark
```

A map is not rebuilt while `var/maps/<city>.snmap` is there: delete it to build it again.
