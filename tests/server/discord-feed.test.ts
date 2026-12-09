// Server feeds to Discord (server/discord/feeds.ts): the store in discord.sqlite, each topic's line, which worlds' news a
// feed gets, the send slot worlds share, silence told once, the stop, the admin page's ranks, and the sender's own posts,
// edits and files, against a fake of Discord's API.

import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discordAdmin } from "../../server/admin/discord-routes.ts";
import { refused, type AdminGate } from "../../server/admin/gate.ts";
import { DiscordStore } from "../../server/discord/store.ts";
import { SUPPRESS_NOTIFICATIONS, WebhookSender, type Sink } from "../../server/discord/webhook.ts";
import { eventIndex } from "../../server/events/catalog.ts";
import type { EventData } from "../../server/api/module.ts";
import { Guesses } from "../../server/guesses.ts";
import type { Host } from "../../server/host.ts";
import { TOPICS, type FeedAnswer, type FeedsState } from "../../shared/discord-feeds.ts";
import { TEXT_GLOBAL, TEXT_LOCAL } from "../../shared/net/protocol.ts";
import { TestCluster, beat, type Server } from "../fixtures/cluster.ts";
import { FakeDiscord, settle } from "../fixtures/discord-webhook.ts";
import { camp, record } from "../kit/kit.ts";

const dir = mkdtempSync(join(tmpdir(), "snark-discord-feed-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let files = 0;

const TOKEN = "Zq7_kP-".repeat(10);
const HOOK = "https://discord.com/api/webhooks/223456789012345678/" + TOKEN;
const SENT = "https://discord.com/api/v10/webhooks/223456789012345678/" + TOKEN;
const BY = { name: "(cluster password)", id: "" };

function raise(host: Host, name: string, data: EventData): void {
  host.bus.after(eventIndex(name), data);
  host.bus.flush();
}

test("the store keeps feeds, and two worlds on one file share slots and silence", () => {
  const path = join(dir, `${files++}.discord.sqlite`);
  const one = new DiscordStore(path), two = new DiscordStore(path);
  try {
    expect([one.feeds(), one.revision(), existsSync(path)]).toEqual([[], -1, false]);
    const id = one.make({ name: "News", webhook: HOOK, maps: [2, 3], topics: ["players", "chat"] }, BY, 1000, 2);
    expect(two.feed(id)).toEqual({ id, name: "News", webhook: HOOK, maps: [2, 3], topics: ["players", "chat"], by: BY.name, byId: "", made: 1000, fault: "" });
    const made = two.revision();
    expect(one.refuse(id, HOOK + "x", "gone")).toBe(false);
    expect(one.refuse(id, HOOK, "the webhook is gone")).toBe(true);
    expect(two.feed(id)).toMatchObject({ webhook: "", fault: "the webhook is gone" });
    expect(two.revision()).toBeGreaterThan(made);
    expect(two.change(id, { name: "News", webhook: HOOK, maps: "*", topics: ["server"] })).toBe(true);
    expect(one.feed(id)).toMatchObject({ webhook: HOOK, maps: "*", topics: ["server"], fault: "" });
    expect(one.make({ name: "Two", webhook: HOOK, maps: "*", topics: ["server"] }, BY, 0, 2)).toBeGreaterThan(0);
    expect(one.make({ name: "Three", webhook: HOOK, maps: "*", topics: ["server"] }, BY, 0, 2)).toBe(0);
    expect([two.remove(id), one.remove(id), one.feeds().map((f) => f.name)]).toEqual([true, false, ["Two"]]);

    expect(one.reservePost("1234", 1000, 3000)).toBe(0);
    expect(two.reservePost("1234", 1000, 3000)).toBe(4000);
    expect(two.reservePost("5678", 1000, 3000)).toBe(0);
    two.delayPost("1234", 9500);
    one.delayPost("1234", 5000);
    expect(one.reservePost("1234", 9499, 3000)).toBe(9500);
    expect(two.reservePost("1234", 9500, 3000)).toBe(0);
    expect(one.reservePost("1234", 9500, 3000)).toBe(12500);

    expect([one.quiet(5, 10), two.quiet(5, 11), [...two.quietWorlds()]]).toEqual([true, false, [5]]);
    expect([two.back(5, 12), one.back(5, 13), one.quietWorlds().size]).toEqual([true, false, 0]);
    one.quiet(5, 14);
    two.started(5, 15);
    expect(one.back(5, 16)).toBe(false);
  } finally {
    one.close();
    two.close();
  }
});

/** A sender on its own, with a fake Discord and a sink of a feed. */
function sender() {
  const net = new FakeDiscord();
  const slots = new DiscordStore(":memory:");
  const log: string[] = [];
  const send = new WebhookSender({ slots, log: (line) => log.push(line), fetch: net.fetch, now: net.now });
  const sink: Sink = {
    key: "feed 1", flags: SUPPRESS_NOTIFICATIONS,
    hook: () => ({ url: HOOK, username: "Board" }), dropped: (n) => `${n} lines were dropped.`, refused: () => false,
  };
  const step = async (ms: number) => {
    net.clock.ms += ms;
    send.idle();
    await settle();
  };
  return { net, send, sink, step, log };
}

test("a post with wait gives its id; an edit sends files; a delete removes it", async () => {
  const { net, send, sink, step } = sender();
  const posted = send.post(sink, { content: "Status: 3 worlds up." }, { wait: true });
  await step(0);
  const sent = await posted;
  expect(sent.ok).toBe(true);
  const id = sent.ok ? sent.id : "";
  expect(net.messages.get(id)?.content).toBe("Status: 3 worlds up.");
  expect(net.calls[0]).toMatchObject({ method: "POST", url: SENT + "?wait=true" });
  expect(net.calls[0]!.body).toMatchObject({ username: "Board", flags: 4 | 4096, allowed_mentions: { parse: [] } });

  const chart = { name: "players.png", type: "image/png", bytes: new Uint8Array([137, 80, 78, 71]) };
  const edited = send.edit(sink, id, { content: "Status: 2 worlds up." }, [chart]);
  await step(0);
  expect(net.calls).toHaveLength(1);
  await step(3000);
  expect(await edited).toEqual({ ok: true, id });
  const patch = net.calls[1]!;
  expect([patch.method, patch.url, patch.init.headers]).toEqual(["PATCH", `${SENT}/messages/${id}`, {}]);
  expect(patch.body).toMatchObject({ content: "Status: 2 worlds up.", attachments: [{ id: 0, filename: "players.png" }] });
  expect(patch.files.map((f) => [f.field, f.name, f.type, [...f.bytes]])).toEqual([["files[0]", "players.png", "image/png", [137, 80, 78, 71]]]);
  expect(net.messages.get(id)).toMatchObject({ content: "Status: 2 worlds up.", files: ["players.png"] });

  const removed = send.remove(sink, id);
  await step(3000);
  expect(await removed).toEqual({ ok: true, id });
  expect([net.calls[2]!.method, net.messages.size]).toEqual(["DELETE", 0]);
  const late = send.edit(sink, id, { content: "Gone" });
  await step(3000);
  expect(await late).toEqual({ ok: false, status: 404, why: "the message is gone" });
});

test("a stop sends what is queued and stops waiting for Discord at its time", async () => {
  const { net, send, sink } = sender();
  net.answers.push(() => new Promise<Response>(() => {}));
  send.add(sink, "Miami is stopping.");
  const asked = send.post(sink, { content: "never" });
  const began = performance.now();
  await send.flush(60);
  expect(performance.now() - began).toBeLessThan(1000);
  expect(await asked).toEqual({ ok: false, status: 0, why: "The server stopped." });
  expect(net.contents()).toEqual(["Miami is stopping."]);
  send.add(sink, "After the stop.");
  expect(await send.post(sink, { content: "After the stop." })).toEqual({ ok: false, status: 0, why: "The server is stopping." });
  expect(net.calls).toHaveLength(1);
});

test("a map's feed tells each topic in its own plain line", async () => {
  const net = new FakeDiscord();
  const save = join(dir, `${files++}.db`);
  const pre = new DiscordStore(`${save}.discord.sqlite`);
  pre.make({ name: "River news", webhook: HOOK, maps: "*", topics: [...TOPICS] }, BY, 0, 50);
  pre.close();
  const { h, ada } = camp({ save, rules: { SessionName: "River" }, host: { discord: net.discord } });
  try {
    const host = h.host;
    await net.advance(3000, host);
    const first = net.contents()[0]!.split("\n");
    expect(first).toEqual(expect.arrayContaining(["River is up.", "New survivor: ada."]));
    expect(net.calls[0]!.body).toMatchObject({ username: "River news", flags: 4 | 4096, allowed_mentions: { parse: [] } });

    const me = record(h, ada).pid;
    const at = h.world.ents;
    const e = h.ent(ada);
    host.spawnCreature("core:rex", at.x[e]! + 30, at.z[e]! + 30, 5);
    const rexKind = host.world.reg.index.get("core:rex");
    const rex = [...host.records.byPid.values()].find((r) => r.kind === rexKind)!.pid;
    raise(host, "session.join", { pid: 90_001, name: "bo", isNew: false });
    raise(host, "session.join", { pid: 90_002, name: "cy", isNew: false });
    raise(host, "session.leave", { pid: me, why: "quit" });
    raise(host, "transfer.done", { op: "survivor", what: "dee" });
    raise(host, "transfer.done", { op: "creature", what: "Rex" });
    raise(host, "mapevent.started", { id: 1, kind: "meteor", schedule: "", source: "console" });
    raise(host, "mapevent.ended", { id: 1, kind: "meteor", why: "looted" });
    raise(host, "supply.landed", { id: 424_242, pid: 0, x: 0, y: 0, z: 0, tier: "white", class: "arms", ringed: 0, stacks: 1, source: "console" });
    raise(host, "death", { victim: me, kind: "core:survivor", cause: "drowned", killer: 0, rider: 0, credit: 0, team: 0, item: "", far: 0 });
    raise(host, "death", { victim: me, kind: "core:survivor", cause: "killed", killer: rex, rider: 0, credit: 0, team: 0, item: "", far: 0 });
    raise(host, "death", { victim: rex, kind: "core:rex", cause: "killed", killer: me, rider: 0, credit: me, team: 0, item: "", far: 0 });
    raise(host, "tame.done", { pid: rex, kind: "core:rex", level: 5, byPid: me, team: 0, how: "knockout", te: 1 });
    raise(host, "chat.said", { pid: me, channel: TEXT_GLOBAL, text: "hi *all* @everyone", heard: 1 });
    raise(host, "chat.said", { pid: me, channel: TEXT_LOCAL, text: "just us", heard: 1 });
    raise(host, "command.ran", { byPid: 0, name: "give", line: "give core:stone 5", source: "operator" });
    raise(host, "command.ran", { byPid: 0, name: "tribe", line: "tribe log", source: "operator" });
    await net.advance(3000, host);
    expect(net.contents()[1]!.split("\n")).toEqual([
      "Joined: bo, cy.",
      "Left: ada.",
      "dee travelled to River.",
      "The map event meteor began.",
      "The map event meteor ended: looted.",
      "A supply drop landed.",
      "ada drowned.",
      "ada was killed by a Rex.",
      "ada tamed a Rex.",
      "ada: hi \\*all\\* @everyone",
      "(operator): give core:stone 5",
    ]);
  } finally { h.host.shutdown(); }
  await h.host.flushed();
  expect(net.contents().at(-1)!.split("\n")).toContain("River is stopping.");
});

/** Three worlds of one cluster on one fake Discord and one clock. */
function three() {
  const cluster = new TestCluster(), clock = { ms: Date.now() };
  const net = new FakeDiscord(clock);
  const servers = ["Miami", "Vegas", "Reno"].map((name) => cluster.server(name, "feeds", clock, { host: { discord: net.discord } }));
  beat(...servers);
  const hosts = servers.map((s) => s.h.host);
  const done = () => {
    for (const host of hosts) host.shutdown();
    cluster.cleanup();
  };
  return { cluster, clock, net, servers: servers as [Server, Server, Server], hosts, done };
}

test("each world tells its own news to the feeds that cover it, one post a slot", async () => {
  const { net, servers: [miami, vegas], hosts, done } = three();
  try {
    const store = miami.h.host.discordFeeds.store;
    store.make({ name: "Miami only", webhook: HOOK, maps: [miami.world], topics: ["players"] }, BY, 0, 50);
    store.make({ name: "All maps", webhook: HOOK, maps: "*", topics: ["players"] }, BY, 0, 50);
    // Each world reads the feeds again within a second of a change.
    await net.advance(1000, ...hosts);
    raise(miami.h.host, "session.join", { pid: 90_001, name: "bo", isNew: false });
    raise(vegas.h.host, "session.join", { pid: 90_002, name: "cy", isNew: false });
    for (let n = 0; n < 4; n++) await net.advance(3000, ...hosts);
    const posts = net.calls.map((c) => [c.body.username, c.body.content]);
    expect(posts).toHaveLength(3);
    expect(posts).toEqual(expect.arrayContaining([["Miami only", "Joined: bo."], ["All maps", "[Miami] Joined: bo."], ["All maps", "[Vegas] Joined: cy."]]));
    const times = net.calls.map((c) => c.at);
    expect(times.slice(1).every((t, i) => t - times[i]! >= 3000)).toBe(true);
  } finally { done(); }
});

test("a world that goes quiet is told once across the cluster, and its return", async () => {
  const { net, clock, servers: [miami, vegas, reno], hosts, done } = three();
  try {
    const watch = miami.h.host.discordFeeds.store.make({ name: "Watch", webhook: HOOK, maps: [vegas.world], topics: ["silence"] }, BY, 0, 50);
    await net.advance(1000, ...hosts);
    for (let n = 0; n < 16; n++) {
      beat(miami, reno);
      await net.advance(5000, ...hosts);
    }
    expect(clock.ms - miami.h.host.cluster!.folder.announcements().find((a) => a.world === vegas.world)!.at).toBeGreaterThan(60_000);
    for (let n = 0; n < 4; n++) {
      beat(miami, vegas, reno);
      await net.advance(5000, ...hosts);
    }
    expect(net.contents()).toEqual(["Vegas went quiet.", "Vegas is back."]);
    // A world gone for over a week leaves the page's list of maps, unless a feed names it.
    clock.ms += 8 * 86_400_000;
    beat(miami, reno);
    const feeds = miami.h.host.discordFeeds;
    const ids = (): number[] => feeds.worlds().map((w) => w.id);
    expect(ids()).toContain(vegas.world);
    feeds.store.remove(watch!);
    feeds.reload();
    expect(ids().sort()).toEqual([miami.world, reno.world].sort());
  } finally { done(); }
});

test("the admin page lets a map's admin manage feeds of that map alone", async () => {
  const { net, servers: [miami, vegas], hosts, done } = three();
  const gate = (dev = false): AdminGate => ({ dev, password: "map-kiwi", cluster: "cluster-pear", guesses: new Guesses(), tick: () => 0 });
  const host = miami.h.host;
  type Answer = FeedAnswer & Partial<FeedsState> & { lines?: string[] };
  async function ask(password: string, path: string, body?: unknown, dev = false): Promise<{ status: number; json: Answer }> {
    const headers: Record<string, string> = { authorization: "Basic " + btoa(`x:${password}`) };
    if (body !== undefined) headers["content-type"] = "application/json";
    const req = new Request("http://localhost" + path, { method: body === undefined ? "GET" : "POST", headers, ...(body !== undefined && { body: JSON.stringify(body) }) });
    const answer = refused(req, "1.2.3.4", gate(dev)) ?? discordAdmin(req, path, host)!;
    // A test line waits for the time between ticks.
    await settle();
    for (const h of hosts) h.idle();
    const res = await answer;
    return { status: res.status, json: (await res.json()) as Answer };
  }
  const feed = (maps: unknown, id: number | null = null, webhook = HOOK) => ({ id, name: "Miami news", webhook, maps, topics: ["players", "chat"] });
  try {
    const seen = await ask("map-kiwi", "/admin/discord/state");
    expect(seen.json).toMatchObject({ world: miami.world, cluster: true, own: true, wide: false, feeds: [] });
    expect(seen.json.worlds!.map((w) => w.name)).toEqual(["Miami", "Vegas", "Reno"]);

    const made = await ask("map-kiwi", "/admin/discord/save", feed([miami.world]));
    expect([made.status, made.json.ok, made.json.id]).toEqual([200, true, 1]);
    expect(made.json.state!.feeds[0]).toMatchObject({ webhook: "…/webhooks/2234…/****", maps: [miami.world], may: true });
    expect(JSON.stringify(made.json)).not.toContain(TOKEN);
    const wide = "This feed needs the cluster rank.";
    expect((await ask("map-kiwi", "/admin/discord/save", feed([miami.world, vegas.world])))).toMatchObject({ status: 403, json: { ok: false, why: wide } });
    expect((await ask("map-kiwi", "/admin/discord/save", feed("*")))).toMatchObject({ status: 403, json: { why: wide } });
    expect((await ask("map-kiwi", "/admin/discord/save", feed("*", 1)))).toMatchObject({ status: 403, json: { why: wide } });
    expect(host.acts.recent().filter((a) => a.kind === "refused")).toHaveLength(3);
    expect((await ask("cluster-pear", "/admin/discord/save", feed("*")))).toMatchObject({ status: 200, json: { ok: true, id: 2 } });
    expect((await ask("map-kiwi", "/admin/discord/test", { id: 2 }))).toMatchObject({ status: 403 });
    expect((await ask("map-kiwi", "/admin/discord/remove", { id: 2 }))).toMatchObject({ status: 403 });
    expect((await ask("map-kiwi", "/admin/discord/state")).json.feeds!.map((f) => f.may)).toEqual([true, false]);
    expect((await ask("anything", "/admin/discord/save", feed([miami.world]), true))).toMatchObject({ status: 403 });

    expect((await ask("map-kiwi", "/admin/discord/save", feed([miami.world], null, "https://example.com/api/webhooks/1/x")))).toMatchObject({ status: 400, json: { why: "Give a Discord webhook URL." } });
    expect((await ask("map-kiwi", "/admin/discord/save", feed([4000])))).toMatchObject({ status: 400, json: { why: "There is no world 4000 in this cluster." } });
    expect((await ask("map-kiwi", "/admin/discord/save", { ...feed([miami.world]), topics: ["weather"] }))).toMatchObject({ status: 400 });
    // An empty webhook keeps the feed's own.
    expect((await ask("map-kiwi", "/admin/discord/save", { ...feed([miami.world], 1, ""), name: "Miami desk" }))).toMatchObject({ status: 200 });
    expect(host.discordFeeds.store.feed(1)).toMatchObject({ name: "Miami desk", webhook: HOOK });

    expect(await ask("map-kiwi", "/admin/discord/test", { id: 1 })).toEqual({ status: 200, json: { ok: true, why: "Discord took the test line." } });
    expect(net.contents()).toEqual(["This is a test line from Miami."]);
    net.answers.push(() => Response.json({ message: "Unknown Webhook", code: 10015 }, { status: 404 }));
    await net.advance(3000);
    expect(await ask("map-kiwi", "/admin/discord/test", { id: 1 })).toEqual({ status: 502, json: { ok: false, why: "Discord did not take the test line: the webhook is gone" } });
    expect(host.discordFeeds.store.feed(1)).toMatchObject({ webhook: "", fault: "the webhook is gone" });

    expect((await ask("map-kiwi", "/admin/discord/remove", { id: 1 }))).toMatchObject({ status: 200, json: { ok: true } });
    expect(host.acts.recent().map((a) => a.what).filter((w) => w.includes("Discord feed"))).toEqual([
      'made the Discord feed 1 "Miami news" (Miami; players, chat)',
      'made the Discord feed 2 "Miami news" (every map; players, chat)',
      'changed the Discord feed 1 "Miami desk" (Miami; players, chat)',
      'removed the Discord feed 1 "Miami desk" (Miami; players, chat)',
    ]);
    const signin = await ask("map-kiwi", "/admin/discord/signin");
    expect(signin.json.lines!.length).toBeGreaterThan(0);
  } finally { done(); }
});
