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
| A Cloudflare Worker: `site/worker` | 100,000 requests a day, the pages unmetered [1][2]: 4,096 worlds, 2,000 of them read again each five minutes ([what a day allows](#what-a-day-allows)) | 5 dollars a month with 10 million requests [3], and about a dollar more for 2,000 worlds each minute and a half [4] |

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

### What a day allows

A list reads its worlds again itself: 45 a batch, those read longest ago first, by the Worker's alarm or a timer on
Bun. `BUDGET` in `wrangler.jsonc` is the day it paces itself by: `free`, `paid`, or `own` for a machine that meters
nothing, with any figure after it (`requests`, `wakes`, `written`, `read`, `duration`, `atOnce`), as
`paid wakes=255555`. An open lobby asks the list as often as the list says ([the worlds table](#the-worlds-table)).

| `BUDGET` | Worlds | Every world read in | Online for | A world announces each | A lobby asks each | Wake-ups a day | Rows written a day | GB-s a day |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `free` | 10 | 60 s | 180 s | 900 s | 60 s | 2,400 | 4,320 | 2,189 |
| | 200 | 60 s | 180 s | 1,728 s | 60 s | 17,200 | 21,600 | 10,944 |
| | 1,000 | 149 s | 600 s | 8,640 s | 149 s | 23,333 | 40,000 | 11,059 |
| | 2,000 | 292 s | 875 s | 17,280 s | 292 s | 23,333 | 40,000 | 11,059 |
| | 4,096 | 596 s | 1,788 s | 21,600 s | 596 s | 29,717 | 40,000 | 11,059 |
| `paid` | 2,000 | 292 s | 875 s | 21,600 s | 292 s | 21,333 | 40,000 | 11,059 |
| `paid wakes=255555` | 2,000 | 84 s | 600 s | 6,762 s | 84 s | 71,635 | 138,240 | 11,059 |
| | 4,096 | 173 s | 600 s | 13,849 s | 173 s | 71,634 | 138,240 | 11,059 |
| `own` | 2,000 | 60 s | 180 s | 900 s | 60 s | | | |

The figures are `dayOf` in `shared/cascade.ts`, before any lobby asks. A free day is 100,000 requests to the Worker
and, for the list's object, 100,000 requests, 100,000 rows written, 5 million rows read and 13,000 GB-s [1][4]. Two
fifths of the wake-ups and rows are the batches', a tenth of the requests the announcements', and lobbies have the
rest: the Worker answers them from what it keeps, and asks the list once in the time the list says. What `paid`
includes has fewer wake-ups of the object than a free day, so `wakes` is the figure to raise: 255,555 a day is about
a dollar a month [4].

| When | The list |
| --- | --- |
| Its day runs ahead of its allowance | Batches come less often, and lobbies and worlds are told to come back later |
| A world does not answer | Stays online for the time above, and is tried again sooner, then less and less often for a week |
| A world answers and no longer asks to be listed here | Leaves at once |
| The store takes no row, or the allowance is gone | A GET goes on with what the list has. Batches rest, and start again by themselves |
| A free day's requests to the Worker are spent | Cloudflare answers an error until midnight UTC, and the pages still serve [1][2] |

```sh
bun server/directory.ts <list> day   # what the day has spent so far, and the list's pace
```

## The keeper

```sh
bun server/directory.ts <list>                      # every world: online, away or hidden, and featured
bun server/directory.ts <list> hide <address>       # out of the list however it announces, until show
bun server/directory.ts <list> remove <address>     # forgotten until it next announces
bun server/directory.ts <list> feature <address>    # first, with the mark, until unfeature
bun server/directory.ts <list> ban <host>           # the host name and every name under it: its worlds forgotten, none listed, until unban
bun server/directory.ts <list> day                  # what the day has spent so far, and the list's pace
```

`<list>` is the list's file on the machine that hosts it. For a Worker it is the list's address, with the key in
`SNARK_LIST_KEY`. A key under 16 characters is no key, and with none set a Worker does no verb.

```sh
SNARK_LIST_KEY=<key> bun server/directory.ts https://example.org/directory feature https://play.example.org/miami/
```
