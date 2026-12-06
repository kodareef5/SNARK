import { expect, test } from "bun:test";
import type { Host } from "../../server/host.ts";
import type { Fetch } from "../../server/signin/discord-api.ts";
import { idText } from "../../server/survivor-ids.ts";
import { TestCluster, beat, keyAt, travel } from "../fixtures/cluster.ts";
import { listener } from "../fixtures/module.ts";
import { camp, record, survivor } from "../kit/kit.ts";

const TOKEN = "Ab9_xY-".repeat(10);
const URL = "https://discord.com/api/webhooks/123456789012345678/" + TOKEN;
const REFUSED = "Discord refused the tribe log's webhook; it is off.";

function recorder() {
  const clock = { ms: 0 };
  const posts: { url: string; init: RequestInit; body: { content: string; username: string; allowed_mentions: unknown } }[] = [];
  const answers: (() => Response | Promise<Response>)[] = [];
  const fetch: Fetch = async (url, init) => {
    posts.push({ url, init, body: JSON.parse(String(init.body)) });
    return answers.shift()?.() ?? new Response(null, { status: 204 });
  };
  async function advance(ms: number, ...hosts: Host[]) {
    clock.ms += ms;
    for (const host of hosts) host.idle();
    await Bun.sleep(0);
  }
  return { posts, answers, advance, discord: { fetch, now: () => clock.ms } };
}

function tribe() {
  const net = recorder();
  const ears = listener("ears", ["command", "command.ran", "tribe.log"]);
  const log: string[] = [];
  const { h, ada, me } = camp({
    tribe: "Herons", rules: { SessionName: "River" },
    host: { discord: net.discord, modules: [ears.def], log: line => log.push(line) },
  });
  const say = (line: string) => h.say(ada, "tribe discord" + (line ? " " + line : ""))[0];
  const write = (line: string) => {
    h.host.tribes.writeLog(me.team, line);
    h.host.bus.flush();
  };
  return { h, ada, me, say, write, net, log, heard: ears.heard.lines };
}

test("only the tribe owner can set, test or clear a Discord webhook", async () => {
  const { h, ada, me, say, net, heard, log } = tribe();
  try {
    const bob = survivor(h, "bob");
    expect(h.host.tribes.invite(me, record(h, bob), true)).toBe("");
    expect(h.host.tribes.accept(record(h, bob))).toBe("");
    h.run(100);
    const denied = "Only the tribe's owner can do that.";
    expect(h.say(bob, "tribe discord " + URL)).toEqual([denied]);
    expect(say("")).toBe("The tribe has no Discord webhook.");
    expect(say(URL)).toBe("The tribe log now goes to Discord.");
    expect(h.say(bob, "tribe discord test")).toEqual([denied]);
    expect(h.say(bob, "tribe discord off")).toEqual([denied]);
    expect(h.say(bob, "tribe discord")).toEqual(["The tribe log's Discord webhook is …/webhooks/1234…/****."]);
    expect(say("test")).toBe("The tribe log has queued a test for Discord.");
    expect(h.say(ada, "tribe log").at(-1)).toContain("ada sent the tribe log to Discord.");
    expect(heard.some(s => s.includes('"line":"tribe discord ****"'))).toBe(true);
    expect(JSON.stringify([ada.tribe, ada.log, bob.tribe, bob.log, heard, log])).not.toContain(TOKEN);
    await net.advance(3000, h.host);
    expect(net.posts.map(p => p.url)).toEqual([URL]);
    expect(net.posts[0]!.body.content).toContain("This is a test of the tribe log.");
    expect(say("off")).toBe("The tribe log's Discord webhook is off.");
    expect(say("test")).toBe("The tribe has no Discord webhook.");
  } finally { h.host.shutdown(); }
});

test("the console accepts only the Discord hosts and webhook paths", () => {
  const { h, say, me, heard } = tribe();
  try {
    for (const host of ["discord.com", "discordapp.com", "canary.discord.com", "ptb.discord.com"]) {
      const url = `https://${host}/api/v10/webhooks/1234/${TOKEN}`;
      expect(say(url)).toBe("The tribe log now goes to Discord.");
      expect(h.host.tribes.book!.hook(me.team)?.webhook).toBe(url);
    }
    const kept = h.host.tribes.book!.hook(me.team);
    for (const url of [
      URL + "?wait=true", URL + "#", URL + "?", URL + "/messages", URL.replace("https:", "http:"),
      URL.replace("discord.com", "discord.com.example.org"), URL.replace("discord.com", "discord.com@localhost"),
      URL.replace("discord.com", "me@discord.com"), URL.replace("discord.com", "discord.com:444"),
      URL.replace("/123456789012345678/", "/abc/"), URL.replace("/api/", "/api/vX/"),
      URL.replace("/webhooks/", "/other/../webhooks/"), URL + "%2F",
    ]) expect(say(url)).toBe("Give a Discord webhook URL.");
    expect(h.host.tribes.book!.hook(me.team)).toEqual(kept);
    expect(heard.join("\n")).not.toContain(TOKEN);
  } finally { h.host.shutdown(); }
});

test("Discord gets one batch with the tribe, world, game time and no mentions", async () => {
  const { h, say, net, write } = tribe();
  try {
    say(URL);
    write("@everyone joined.");
    write("The uplink opened.");
    expect(net.posts).toHaveLength(0);
    await net.advance(2999, h.host);
    expect(net.posts).toHaveLength(0);
    await net.advance(1, h.host);
    expect(net.posts).toHaveLength(1);
    const post = net.posts[0]!;
    expect([post.url, post.init.method, post.init.redirect]).toEqual([URL, "POST", "error"]);
    expect(post.body.username).toBe("Herons");
    expect(post.body.allowed_mentions).toEqual({ parse: [] });
    const lines = post.body.content.split("\n");
    expect(lines.every(line => /^\[River \d\d:\d\d\] /.test(line))).toBe(true);
    expect(lines.map(line => line.slice(line.indexOf("] ") + 2))).toEqual([
      "ada sent the tribe log to Discord.", "@everyone joined.", "The uplink opened.",
    ]);
  } finally { h.host.shutdown(); }
});

test("a rate limit holds the batch until Discord's body or header allows it", async () => {
  const { h, say, write, net } = tribe();
  try {
    say(URL);
    net.answers.push(
      () => Response.json({ retry_after: 8.25 }, { status: 429 }),
      () => new Response(null, { status: 429, headers: { "Retry-After": "5" } }),
    );
    await net.advance(3000, h.host);
    write("Second line");
    await net.advance(8249, h.host);
    expect(net.posts).toHaveLength(1);
    await net.advance(1, h.host);
    await net.advance(4999, h.host);
    expect(net.posts).toHaveLength(2);
    await net.advance(1, h.host);
    expect(net.posts).toHaveLength(3);
    expect(net.posts[2]!.body.content).toBe(net.posts[1]!.body.content);
    expect(net.posts[2]!.body.content).toContain("Second line");
  } finally { h.host.shutdown(); }
});

test("network and server errors space out retries and preserve the batch", async () => {
  const { h, say, net, log } = tribe();
  try {
    say(URL);
    net.answers.push(() => { throw Error(URL); }, () => new Response(null, { status: 503 }));
    await net.advance(3000, h.host);
    await net.advance(5999, h.host);
    expect(net.posts).toHaveLength(1);
    await net.advance(1, h.host);
    await net.advance(11_999, h.host);
    expect(net.posts).toHaveLength(2);
    await net.advance(1, h.host);
    expect(net.posts.map(post => post.body.content)).toEqual(Array(3).fill(net.posts[0]!.body.content));
    expect(log.join("\n")).not.toContain(TOKEN);
  } finally { h.host.shutdown(); }
});

test("Discord refusal clears the shared webhook and logs it just once", async () => {
  const { h, me, say, write, net } = tribe();
  try {
    for (const status of [401, 403, 404]) {
      say(URL);
      net.answers.push(() => new Response(null, { status }));
      await net.advance(3000, h.host);
      expect(h.host.tribes.book!.hook(me.team)?.webhook).toBe("");
      write("After refusal.");
      await net.advance(10_000, h.host);
    }
    expect(h.host.tribes.logOf(me.team).filter(l => l.text === REFUSED)).toHaveLength(3);
    expect(net.posts).toHaveLength(3);
    expect(net.posts.every(p => !p.body.content.includes(REFUSED))).toBe(true);
  } finally { h.host.shutdown(); }
});

test("a late refusal keeps the replacement webhook and the next local line", async () => {
  const { h, me, say, write, net } = tribe();
  try {
    const answer = Promise.withResolvers<Response>();
    say(URL);
    net.answers.push(() => answer.promise);
    await net.advance(3000, h.host);
    const replacement = URL + "new";
    const store = h.host.tribes.book!;
    expect(store.setHook(me.team, idText(me), replacement)).toBe(true);
    write("The new watch began.");
    await net.advance(10_000, h.host);
    expect(net.posts).toHaveLength(1);
    answer.resolve(new Response(null, { status: 404 }));
    await Bun.sleep(0);
    await net.advance(3000, h.host);
    expect(store.hook(me.team)?.webhook).toBe(replacement);
    expect(net.posts[1]?.url).toBe(replacement);
    expect(net.posts[1]?.body.content).toContain("The new watch began.");
    expect(h.host.tribes.logOf(me.team).some(l => l.text === REFUSED)).toBe(false);
  } finally { h.host.shutdown(); }
});

test("a full queue reports its losses and sends the kept lines in order", async () => {
  const { h, say, write, net } = tribe();
  try {
    say(URL);
    await net.advance(3000, h.host);
    for (let n = 1; n <= 210; n++) write(`Line ${n}`);
    for (let n = 0; n < 5; n++) await net.advance(3000, h.host);
    const posts = net.posts.slice(1).map(p => p.body.content);
    expect(posts.length).toBeGreaterThan(1);
    expect(posts.every(content => content.length <= 2000)).toBe(true);
    const lines = posts.join("\n").split("\n").map(line => line.slice(line.indexOf("] ") + 2));
    expect(lines.shift()).toBe("10 tribe log lines were dropped.");
    expect(lines).toEqual(Array.from({ length: 200 }, (_, i) => `Line ${i + 11}`));
  } finally { h.host.shutdown(); }
});

test("the live switch stops pending posts and lets the owner clear the webhook", async () => {
  const { h, say, write, net } = tribe();
  try {
    say(URL);
    expect(h.host.setSetting("TribeLogDiscord", "False")).toBe("");
    expect(say(URL + "other")).toContain("turned off");
    expect(say("test")).toContain("turned off");
    write("While off.");
    await net.advance(10_000, h.host);
    expect(net.posts).toHaveLength(0);
    expect(h.host.setSetting("TribeLogDiscord", "True")).toBe("");
    write("After enabling.");
    await net.advance(3000, h.host);
    expect(net.posts).toHaveLength(1);
    expect(net.posts[0]!.body.content.split("] ")[1]).toBe("After enabling.");
    expect(h.host.setSetting("TribeLogDiscord", "False")).toBe("");
    expect(say("off")).toBe("The tribe log's Discord webhook is off.");
  } finally { h.host.shutdown(); }
});

test("only the world where the owner renamed the tribe posts the rename", async () => {
  const cluster = new TestCluster(), clock = { ms: Date.now() };
  const island = recorder(), city = recorder();
  const a = cluster.server("Island", "discord", clock, { host: { discord: island.discord } });
  const b = cluster.server("Miami", "discord", clock, { host: { discord: city.discord } });
  try {
    beat(a, b);
    const ada = cluster.survivor(a, "ada"), bob = cluster.survivor(a, "bob");
    const tribes = a.h.host.tribes;
    expect(tribes.create(ada.me, "Herons")).toBe("");
    expect(tribes.invite(ada.me, bob.me, true)).toBe("");
    expect(tribes.accept(bob.me)).toBe("");
    const ticket = travel(a, bob.session, b.world);
    expect(ticket).toBeInstanceOf(Uint8Array);
    b.h.join("bob", {}, { key: keyAt("bob", b.world), ticket: ticket as Uint8Array });
    b.h.run(1000);
    a.h.say(ada.session, "tribe discord " + URL);
    expect(tribes.rename(ada.me, "Owls")).toBe("");
    a.h.run(100);
    b.h.run(1000);
    expect(b.h.host.tribes.logOf(ada.me.team).map(l => l.text)).toContain("The tribe was named Owls.");
    b.h.host.tribes.writeLog(ada.me.team, "Bob reached Miami.");
    b.h.run(100);
    await island.advance(3000, a.h.host);
    await city.advance(3000, b.h.host);
    expect(island.posts).toHaveLength(1);
    expect(island.posts[0]!.body.username).toBe("Owls");
    expect(island.posts[0]!.body.content.match(/\[Island \d\d:\d\d\] ada named the tribe Owls\./g)).toHaveLength(1);
    expect(city.posts).toHaveLength(0);
    await city.advance(3000, b.h.host);
    expect(city.posts.map(p => p.url)).toEqual([URL]);
    expect(city.posts[0]!.body.content).toMatch(/^\[Miami \d\d:\d\d\] Bob reached Miami\.$/);
  } finally {
    a.h.host.shutdown();
    b.h.host.shutdown();
    cluster.cleanup();
  }
});

test("a tribe named for Discord posts under a name Discord takes", async () => {
  const { h, me, say, net, write } = tribe();
  try {
    expect(h.host.tribes.rename(me, "Discord Clyde Kings")).toBe("");
    say(URL);
    write("The uplink opened.");
    await net.advance(3000, h.host);
    expect(net.posts.map((p) => p.body.username)).toEqual(["Kings"]);
  } finally { h.host.shutdown(); }
});

test("lines Discord refuses as bad are dropped, and the next post says so", async () => {
  const { h, say, net, write } = tribe();
  try {
    say(URL);
    write("The uplink opened.");
    net.answers.push(() => new Response(null, { status: 400 }));
    await net.advance(3000, h.host);
    write("The uplink closed.");
    await net.advance(3000, h.host);
    const lines = net.posts[1]!.body.content.split("\n").map((line) => line.slice(line.indexOf("] ") + 2));
    expect([net.posts.length, lines]).toEqual([2, ["2 tribe log lines were dropped.", "The uplink closed."]]);
  } finally { h.host.shutdown(); }
});
