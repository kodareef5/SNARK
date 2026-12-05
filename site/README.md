# The site

The game's public site: one page in the look of the game's title, with the lobby of the worlds a list shows, how
to host a world and the changelog, and the wiki beside it. The page is plain files for any static host. The list
is the server list a world can host too ([the server's notes](../server/README.md)), and it runs in three places.

## Build

```sh
bun run site                      # site/dist: the page
bun run site -- --wiki            # and the wiki, from client/dist/wiki (bun run build, then bun run wiki)
bun run site -- --wiki <folder>   # a wiki built elsewhere
```

The build writes the changelog into the page from `CHANGELOG.txt`, and copies the title's poster and its films
(`site/page/media`), the emblem and the game's face with its licence. The page holds no form and sends nothing
but its GETs of the lists: a world is a link, and the search, the dropdowns and the columns work on the rows the
page already has.

The poster is the title's opening shot, and its film is that shot as a loop, which the page plays over the poster
(`site/page/scenery.ts`). Both are kept in git. After the title's scene or its art changes, bake them again from a
built client, with Chrome and FFmpeg:

```sh
bun run build && bun tools/title/film.ts   # site/page/media: each film as .webm and .mp4, and its still
```

`site/site.json` is the one file to edit:

| Key | What it is |
| --- | --- |
| `name`, `tagline` | The page's heading and the line under it |
| `links` | `wiki`, `repository`, `discord`: an address or a path of the site. `""` leaves one out. A `repository` on GitHub is also the one the hosting words clone, with its licence and guide; any other leaves those the game's |
| `directories` | The lists the lobby shows. `/directory` is the site's own; another is a whole `https://…/directory` |
| `hosts` | Places to rent or run a world, shown under the hosting words: `name`, `url`, `note` |

The look is `site/page/site.css`, whose first block names every colour and measure; the `#worlds` rule names the
table's, a width for each column. `?test` in the page's address shows sample worlds in place of the lists, and
`?test=one`, `many`, `2000`, `full`, `empty`, `stale`, `down` and `loading` show those cases; the samples are
`client/core/lobby-samples.ts`.

## The worlds table

The worlds are a table in pages of fifty (`client/core/lobby-table.ts`). A head orders by its column, and a second
press turns it round. The search reads a world's name, map, blurb, tags and address. What is searched, filtered,
ordered and the page are in the address after `#`, so a view is a link and Back steps through views:

```
/#q=reef&type=pve&map=Miami&room=1&open=1&sort=-survivors&page=2
```

The browser keeps two things, and nothing leaves it: the columns chosen, one choice for a wide screen and one for
a phone, and each list's last answer. A list that stops answering leaves its last answer on the page for a day,
with a line that says how old it is, and is asked again after a wait that grows from one minute to ten.

A list says how long a page waits before it asks again in the header `x-list-again`, 60 to 900 seconds; one that
says nothing is asked each minute. A list on another origin than the page exposes the header to it
(`Access-Control-Expose-Headers`), or the page reads none.

## Where a list runs

| Host | Free | Paid |
| --- | --- | --- |
| A game world: `--directory` | With the world | |
| A machine with Bun | The machine and its address are yours to keep up | A rented server |
| A Cloudflare Worker: `site/worker` | 100,000 requests a day, the pages unmetered [1][2]: 69 worlds announcing each minute, or 347 each five | 5 dollars a month with 10 million requests [3]: 231 worlds each minute, and about 1.35 dollars more for the list's object [4] |

[1] [Workers limits](https://developers.cloudflare.com/workers/platform/limits/),
[2] [static assets billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/),
[3] [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/),
[4] [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/),
[5] [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/).

### A machine with Bun

```sh
bun run site -- --wiki
bun server/directory.ts var/list.sqlite serve --site site/dist   # 127.0.0.1:8790; --port and --host change it
```

A tunnel or a proxy goes in front of it, as for a world ([hosting a world](../deploy/README.md)).

### A Cloudflare Worker

By hand:

```sh
bun run site -- --wiki
cd site/worker
bunx wrangler login
bunx wrangler deploy                        # at <name>.<account>.workers.dev
bunx wrangler deploy --domain example.org   # at a domain of the account, with no record at that name
openssl rand -hex 24                        # a key for the keeper: keep it
bunx wrangler secret put OPERATOR_KEY       # and paste it
```

By a push, with a repository of its own connected to Cloudflare [5]:

```sh
bun run site -- --wiki --deploy ../my-site --name my-list --domain example.org
git -C ../my-site add -A && git -C ../my-site commit -m "The site" && git -C ../my-site push
```

The folder holds the built site, the Worker as one file and its config, so Cloudflare builds nothing. In its
dashboard: import the repository under Workers & Pages, give the Worker the name `--name` gave, leave the build
command empty and the deploy command `npx wrangler deploy`. The key is `OPERATOR_KEY` under the Worker's Settings,
Variables and Secrets.

`AGAIN` in `wrangler.jsonc` is the seconds a world waits between announcements, 60 to 900. An open lobby asks the
list as often as the list says ([the worlds table](#the-worlds-table)). Past a free day's requests the list answers an error until midnight UTC, and the pages still
serve [1][2].

## The keeper

```sh
bun server/directory.ts <list>                      # every world: online, away or hidden, and featured
bun server/directory.ts <list> hide <address>       # out of the list however it announces, until show
bun server/directory.ts <list> remove <address>     # forgotten until it next announces
bun server/directory.ts <list> feature <address>    # first, with the mark, until unfeature
bun server/directory.ts <list> ban <host>           # the host name and every name under it: its worlds forgotten, none listed, until unban
```

`<list>` is the list's file on the machine that hosts it. For a Worker it is the list's address, with the key in
`SNARK_LIST_KEY`. A key under 16 characters is no key, and with none set a Worker does no verb.

```sh
SNARK_LIST_KEY=<key> bun server/directory.ts https://example.org/directory feature https://play.example.org/miami/
```
