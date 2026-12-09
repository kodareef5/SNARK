// The Discord admin page's API (client/admin/discord.ts), at the site's own paths, as the people pages' are. The caller has
// checked the admin password and, for a POST, the page's origin (server/main.ts). A change is judged again once its body
// is in (gate.ts stillHolds), and written in the admin log as its actor's. The world that answers decides the ranks: a
// feed of that world alone is an admin's to manage, a feed of more than that world a cluster admin's.
//
//   GET  /admin/discord/state    FeedsState: every feed with its webhook masked, the worlds, and what the viewer may do
//   GET  /admin/discord/signin   {lines}: what the `discord` command says of the sign-in's setup
//   POST /admin/discord/save     FeedChange: a new feed where id is null, else a change to one
//   POST /admin/discord/test     {id}: sends one line to the feed now, and says what Discord answered
//   POST /admin/discord/remove   {id}

import {
  DISCORD_GETS, DISCORD_PATHS, EVERY_MAP, FEED_NAME_MAX, FEEDS_MOST, isTopic, type FeedAnswer, type FeedMaps, type FeedsState, type Topic,
} from "../../shared/discord-feeds.ts";
import { MAX_WORLD_ID } from "../../shared/ids.ts";
import { RANK_ADMIN, RANK_CLUSTER, RANK_NAMES, mayEdit } from "../../shared/ranks.ts";
import type { Feed, FeedFields } from "../discord/store.ts";
import { maskedWebhook, readWebhook, testWords } from "../discord/webhook.ts";
import type { Host } from "../host.ts";
import { entryReply, readEntryJson } from "../survivor-access.ts";
import { actorOf, onlyRead, stillHolds } from "./gate.ts";

const CHANGE_BYTES_MAX = 8192;
/** How long a test waits for Discord before the page is told to look again later. */
const TEST_WAIT_MS = 15_000;

/** The rank a feed over `maps` needs on world `here`: of this world alone an admin's, of more the cluster's. */
export function feedRank(maps: FeedMaps, here: number, cluster: boolean): number {
  if (!cluster) return RANK_ADMIN;
  return maps !== EVERY_MAP && maps.every((m) => m === here) ? RANK_ADMIN : RANK_CLUSTER;
}

function stateOf(host: Host, rank: number): FeedsState {
  const f = host.discordFeeds;
  const here = f.here, cluster = f.cluster;
  return {
    world: here, cluster, rank,
    own: mayEdit(rank, RANK_ADMIN),
    wide: mayEdit(rank, feedRank(EVERY_MAP, here, cluster)),
    worlds: f.worlds(),
    feeds: f.feeds().map((feed) => ({
      id: feed.id, name: feed.name, webhook: maskedWebhook(feed.webhook), maps: feed.maps, topics: feed.topics, by: feed.by, made: feed.made, fault: feed.fault,
      may: mayEdit(rank, feedRank(feed.maps, here, cluster)),
    })),
  };
}

const answer = (a: FeedAnswer, status = 200): Response => entryReply(a, status);
const no = (why: string, status = 400): Response => answer({ ok: false, why }, status);

/** The maps a change names, or why not. Each must be a world of the cluster, or this world outside one. */
function mapsOf(sent: unknown, worlds: readonly number[]): { maps: FeedMaps } | { why: string } {
  if (sent === EVERY_MAP) return { maps: EVERY_MAP };
  if (!Array.isArray(sent) || sent.length === 0) return { why: "Name the maps: every map, or one or more worlds." };
  const ids = [...new Set(sent)];
  for (const id of ids) {
    if (!Number.isSafeInteger(id) || id < 1 || id > MAX_WORLD_ID) return { why: "A map is named by its world id." };
    if (!worlds.includes(id)) return { why: `There is no world ${id} in this cluster.` };
  }
  return { maps: (ids as number[]).sort((a, b) => a - b) };
}

function topicsOf(sent: unknown): Topic[] | string {
  if (!Array.isArray(sent) || sent.length === 0 || !sent.every(isTopic)) return "Tick one topic or more.";
  return [...new Set(sent)];
}

function nameOf(sent: unknown): string | null {
  if (typeof sent !== "string") return null;
  const name = sent.replace(/\s+/g, " ").trim();
  return name !== "" && [...name].length <= FEED_NAME_MAX && !/[\u0000-\u001f\u007f]/.test(name) ? name : null;
}

const idOf = (sent: unknown): number | null => (Number.isSafeInteger(sent) && (sent as number) >= 1 ? (sent as number) : null);

/** A feed's maps and topics in the admin log's words. */
function feedWords(host: Host, id: number, f: FeedFields): string {
  const names = new Map(host.discordFeeds.worlds().map((w) => [w.id, w.name]));
  const maps = f.maps === EVERY_MAP ? "every map" : f.maps.map((m) => names.get(m) ?? `world ${m}`).join(", ");
  return `the Discord feed ${id} "${f.name}" (${maps}; ${f.topics.join(", ")})`;
}

class FeedRoutes {
  private readonly host: Host;
  private readonly req: Request;
  private readonly path: string;
  private readonly rank: number;

  constructor(host: Host, req: Request, path: string) {
    this.host = host;
    this.req = req;
    this.path = path;
    this.rank = actorOf(req).rank;
  }

  private get feeds() {
    return this.host.discordFeeds;
  }

  private state(): FeedsState {
    return stateOf(this.host, this.rank);
  }

  /** Null where the viewer may manage a feed that needs `need`, else the logged refusal. */
  private judge(need: number): Response | null {
    if (!mayEdit(this.rank, need)) {
      const why = `This feed needs the ${RANK_NAMES[need]} rank.`;
      const by = actorOf(this.req);
      this.host.acts.refused(by, by.rank, `${this.req.method} ${this.path}`, why);
      return no(why, 403);
    }
    return stillHolds(this.req, this.host, need);
  }

  private async body(): Promise<Record<string, unknown> | Response> {
    try {
      return await readEntryJson(this.req, CHANGE_BYTES_MAX);
    } catch {
      return no("Expected a small JSON change.");
    }
  }

  async save(): Promise<Response> {
    const body = await this.body();
    if (body instanceof Response) return body;
    this.feeds.reload();
    const id = body.id === null || body.id === undefined ? null : idOf(body.id);
    if (id === null && body.id !== null && body.id !== undefined) return no("Name the feed by its id, or null for a new one.");
    const old = id === null ? null : this.feeds.store.feed(id);
    const named = mapsOf(body.maps, this.feeds.worlds().map((w) => w.id));
    const { here, cluster } = this.feeds;
    const need = Math.max("why" in named ? RANK_ADMIN : feedRank(named.maps, here, cluster), old ? feedRank(old.maps, here, cluster) : RANK_ADMIN);
    const refused = this.judge(need);
    if (refused) return refused;
    if (id !== null && !old) return no(`There is no feed ${id}.`, 404);
    if ("why" in named) return no(named.why);
    const { maps } = named;
    const name = nameOf(body.name);
    if (name === null) return no(`Give the feed a name of 1 to ${FEED_NAME_MAX} letters.`);
    const topics = topicsOf(body.topics);
    if (typeof topics === "string") return no(topics);
    const pasted = typeof body.webhook === "string" ? body.webhook.trim() : "";
    if (pasted !== "" && !readWebhook(pasted)) return no("Give a Discord webhook URL.");
    if (pasted === "" && !old) return no("Paste the channel's webhook URL.");
    const fields: FeedFields = { name, webhook: pasted || old!.webhook, maps, topics };
    const by = actorOf(this.req);
    let made = id;
    if (old) {
      if (!this.feeds.store.change(old.id, fields)) return no(`There is no feed ${old.id}.`, 404);
    } else {
      made = this.feeds.store.make(fields, { name: by.name, id: by.id }, Date.now(), FEEDS_MOST);
      if (!made) return no(`There are ${FEEDS_MOST} feeds already. Remove one first.`, 409);
    }
    this.feeds.reload();
    const fresh = old && pasted !== "" && pasted !== old.webhook ? ", with a new webhook" : "";
    this.host.acts.write(by, `${old ? "changed" : "made"} ${feedWords(this.host, made!, fields)}${fresh}`, "change");
    return answer({ ok: true, why: old ? "The feed is changed." : "The feed is made.", id: made!, state: this.state() });
  }

  /** The feed a test or a removal names, judged at its rank, or the answer why not. */
  private async named(): Promise<Feed | Response> {
    const body = await this.body();
    if (body instanceof Response) return body;
    this.feeds.reload();
    const id = idOf(body.id);
    const feed = id === null ? null : this.feeds.store.feed(id);
    const refused = this.judge(feed ? feedRank(feed.maps, this.feeds.here, this.feeds.cluster) : RANK_ADMIN);
    if (refused) return refused;
    return feed ?? no(id === null ? "Name the feed by its id." : `There is no feed ${id}.`, id === null ? 400 : 404);
  }

  async test(): Promise<Response> {
    const feed = await this.named();
    if (feed instanceof Response) return feed;
    onlyRead(this.req);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((done) => (timer = setTimeout(() => done(null), TEST_WAIT_MS)));
    const sent = await Promise.race([this.feeds.test(feed.id), late]);
    clearTimeout(timer);
    if (!sent) return no("Discord has not answered yet. The line goes when it does.", 504);
    return answer({ ok: sent.ok, why: testWords(sent) }, sent.ok ? 200 : 502);
  }

  async remove(): Promise<Response> {
    const feed = await this.named();
    if (feed instanceof Response) return feed;
    if (!this.feeds.store.remove(feed.id)) return no(`There is no feed ${feed.id}.`, 404);
    this.feeds.reload();
    this.host.acts.write(actorOf(this.req), `removed ${feedWords(this.host, feed.id, feed)}`, "change");
    return answer({ ok: true, why: "The feed is removed.", state: this.state() });
  }

  async signin(): Promise<Response> {
    try {
      return entryReply({ lines: await this.host.discord.report() });
    } catch {
      return entryReply({ lines: ["discord: the sign-in's setup could not be read just now"] });
    }
  }

  answer(): Promise<Response> | Response {
    if (DISCORD_GETS.includes(this.path)) {
      if (this.req.method !== "GET" && this.req.method !== "HEAD") return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
      if (this.path === "/admin/discord/signin") return this.signin();
      this.feeds.reload();
      return entryReply(this.state());
    }
    if (this.req.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST" } });
    if (this.path === "/admin/discord/save") return this.save();
    return this.path === "/admin/discord/test" ? this.test() : this.remove();
  }
}

/** Answers a request under /admin/discord/, or null for any other path. */
export function discordAdmin(req: Request, path: string, host: Host): Promise<Response> | Response | null {
  if (!DISCORD_PATHS.includes(path)) return null;
  return new FeedRoutes(host, req, path).answer();
}
