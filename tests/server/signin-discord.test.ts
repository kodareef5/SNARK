// Signing in with Discord (server/signin/discord.ts) against a Discord made of maps (tests/fixtures/discord.ts).
import { afterAll, expect, test } from "bun:test";
import { defaultLook, setFace } from "../../shared/anim/look.ts";
import { hashKey } from "../../server/records.ts";
import { NOT_MEMBER, NOT_SET_UP, NO_CHANNEL, NO_ROLE, PENDING, SIGN_IN, UNREACHABLE, tagOf } from "../../server/signin/discord.ts";
import { SurvivorAccess, ownerOf } from "../../server/survivor-access.ts";
import { REJECT_DENIED, REJECT_SIGNIN, SESSION_ALIVE, SESSION_CREATING } from "../../shared/net/protocol.ts";
import { TestCluster, beat, keyAt, rec, travel } from "../fixtures/cluster.ts";
import { ADMINISTRATOR, FakeDiscord, PAGE, VIEW_CHANNEL, discordReturn, discordWorld, hexKey, signInAs, signinPost, startSignIn, type Overwrite } from "../fixtures/discord.ts";
import { Harness, testKey } from "../fixtures/net.ts";
import { loadConfig } from "../../server/settings/config.ts";

const ADA = "4400000000000000001";
const BEN = "4400000000000000002";
const SURVIVOR = "3300000000000000003";
const HELPER = "3300000000000000004";
const LOBBY = "5500000000000000001";
const HALL = "5500000000000000002";

/** Lets what waits on Discord's answer go on. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
};

/** Joins `name` with `key` and says how it stands once Discord has answered about it. */
async function joined(h: Harness, name: string, key: Uint8Array): Promise<[string, number]> {
  const s = h.join(name, {}, { key });
  h.run(300);
  await settle();
  h.run(300);
  return [s.state, s.state === "closed" ? s.closeReason : 0];
}

const roster = async (h: Harness, key: Uint8Array): Promise<{ status: number; names: string[]; signin: boolean }> => {
  const req = new Request(`${PAGE}/survivors`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "roster", key: hexKey(key) }) });
  const res = await new SurvivorAccess(h.host).answer(req, "203.0.113.5");
  const body = (await res.json()) as { survivors?: { name: string }[]; signin?: boolean };
  return { status: res.status, names: (body.survivors ?? []).map((s) => s.name), signin: body.signin === true };
};

test("a browser joins only once it has signed in, and its survivor is its Discord account's", async () => {
  const fake = new FakeDiscord();
  fake.members.set(ADA, []);
  const h = discordWorld(fake);
  const key = testKey("ada-laptop");
  expect(h.host.signin.entry()).toEqual({ method: "discord" });
  expect(await joined(h, "Ada", key)).toEqual(["closed", REJECT_SIGNIN]);
  expect(await roster(h, key)).toEqual({ status: 403, names: [], signin: true });
  const needs = { guild: "Reef Club", invite: "", roles: [], channel: "", help: "", link: "", missing: "" };
  expect((await signinPost(h.host, { action: "status", key: hexKey(key) })).body).toEqual({ method: "discord", signed: false, ok: false, why: "", account: "", needs });

  const { body, cookie } = await signinPost(h.host, { action: "start", key: hexKey(key) });
  const ask = new URL(String(body.url));
  expect(`${ask.origin}${ask.pathname}`).toBe("https://discord.com/oauth2/authorize");
  expect([ask.searchParams.get("client_id"), ask.searchParams.get("scope"), ask.searchParams.get("response_type"), ask.searchParams.get("redirect_uri")]).toEqual([fake.clientId, "identify", "code", `${PAGE}/signin/discord/callback`]);
  const state = ask.searchParams.get("state")!;
  expect(cookie).toMatch(/^__Host-.*; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600; Secure$/);
  expect(await discordReturn(h.host, `code=${fake.code(ADA, "Ada L")}&state=${state}`, cookie)).toBe(`/?signin=${state}`);
  expect((await signinPost(h.host, { action: "finish", key: hexKey(key), state })).body).toEqual({ method: "discord", signed: true, name: "Ada L", ok: true, why: "", account: tagOf(`discord:${ADA}`) });
  // The token Discord gave was handed back.
  expect(fake.calls.filter((c) => c.endsWith("/oauth2/token/revoke"))).toHaveLength(1);

  expect(await joined(h, "Ada", key)).toEqual(["active", 0]);
  expect(ownerOf(h.host.survivorRecord("Ada")!)).toBe(`discord:${ADA}`);
  expect(await roster(h, key)).toEqual({ status: 200, names: ["Ada"], signin: false });
});

test("only the browser that began a sign-in finishes it, once, and in time", async () => {
  const fake = new FakeDiscord();
  fake.members.set(ADA, []);
  const clock = { ms: 1_700_000_000_000 };
  const h = discordWorld(fake, {}, clock);
  const [laptop, phone] = [testKey("laptop"), testKey("phone")];
  const { state, cookie } = await startSignIn(h.host, laptop);
  const other = await startSignIn(h.host, phone);
  const callback = `code=${fake.code(ADA, "Ada")}&state=${state}`;
  await discordReturn(h.host, callback, other.cookie);
  await discordReturn(h.host, callback);
  expect(fake.calls).toBeEmpty();
  expect((await signinPost(h.host, { action: "finish", key: hexKey(laptop), state })).status).toBe(409);
  expect(h.host.signin.method.subject(hashKey(laptop))).toBe("");
  await discordReturn(h.host, callback, cookie);
  expect((await signinPost(h.host, { action: "finish", key: hexKey(phone), state })).status).toBe(410);
  expect((await signinPost(h.host, { action: "finish", key: hexKey(laptop), state })).status).toBe(200);
  expect((await signinPost(h.host, { action: "finish", key: hexKey(laptop), state })).status).toBe(410);

  const late = await startSignIn(h.host, phone);
  expect((await signinPost(h.host, { action: "finish", key: hexKey(phone), state: late.state })).status).toBe(409);
  clock.ms += 601_000;
  await discordReturn(h.host, `code=${fake.code(ADA, "Ada")}&state=${late.state}`, late.cookie);
  expect((await signinPost(h.host, { action: "finish", key: hexKey(phone), state: late.state })).status).toBe(410);

  const refused = await startSignIn(h.host, phone);
  await discordReturn(h.host, `error=access_denied&state=${refused.state}`, refused.cookie);
  expect(await signinPost(h.host, { action: "finish", key: hexKey(phone), state: refused.state })).toEqual({ status: 403, body: { error: "Discord sign-in was cancelled." } });
  const forged = await startSignIn(h.host, phone);
  await discordReturn(h.host, `code=${fake.code(ADA, "Ada")}&state=${forged.state}&iss=${encodeURIComponent("https://evil.example")}`, forged.cookie);
  expect((await signinPost(h.host, { action: "finish", key: hexKey(phone), state: forged.state })).status).toBe(403);
  expect(await discordReturn(h.host, "code=x&state=nothing")).toBe("/?signin=nothing");
});

test("parallel returns exchange one code and a pending finish can be retried", async () => {
  const fake = new FakeDiscord();
  const pending = Promise.withResolvers<void>();
  fake.waitForCode = pending.promise;
  const h = discordWorld(fake);
  const key = testKey("ada");
  const { state, cookie } = await startSignIn(h.host, key);
  const query = `code=${fake.code(ADA, "Ada")}&state=${state}`;
  const first = discordReturn(h.host, query, cookie);
  await discordReturn(h.host, query, cookie);
  expect((await signinPost(h.host, { action: "finish", key: hexKey(key), state })).status).toBe(409);
  pending.resolve();
  await first;
  expect((await signinPost(h.host, { action: "finish", key: hexKey(key), state })).body.signed).toBe(true);
  expect(fake.calls.filter((c) => c.endsWith("/oauth2/token"))).toHaveLength(1);
});

test("one who is not in the Discord server, or lacks its role, is told why and kept out until that changes", async () => {
  const fake = new FakeDiscord();
  const clock = { ms: 1_700_000_000_000 };
  const h = discordWorld(fake, { DiscordRoles: `${SURVIVOR}, ${HELPER}` }, clock);
  const key = testKey("ada-laptop");
  expect((await signInAs(h.host, fake, key, ADA)).body).toMatchObject({ signed: true, ok: false, why: NOT_MEMBER });
  expect(await joined(h, "Ada", key)).toEqual(["closed", REJECT_SIGNIN]);
  expect((await roster(h, key)).status).toBe(403);

  fake.members.set(ADA, []);
  clock.ms += 11_000;
  expect((await signinPost(h.host, { action: "status", key: hexKey(key) })).body).toMatchObject({ ok: false, why: NO_ROLE });
  expect(await joined(h, "Ada", key)).toEqual(["closed", REJECT_SIGNIN]);

  fake.members.set(ADA, [HELPER]);
  clock.ms += 11_000;
  expect((await signinPost(h.host, { action: "status", key: hexKey(key) })).body).toMatchObject({ ok: true, why: "" });
  expect(await joined(h, "Ada", key)).toEqual(["active", 0]);
});

test("a role taken away keeps the next session out before it can act", async () => {
  const fake = new FakeDiscord();
  fake.members.set(ADA, [SURVIVOR]);
  const clock = { ms: 1_700_000_000_000 };
  const h = discordWorld(fake, { DiscordRoles: SURVIVOR }, clock);
  const key = testKey("ada-laptop");
  await signInAs(h.host, fake, key, ADA);
  fake.members.set(ADA, []);
  clock.ms += 11_000;
  const s = h.join("Ada", {}, { key });
  h.run(300);
  expect(s.state).not.toBe("active");
  expect(h.host.survivorRecord("Ada")).toBeUndefined();
  await settle();
  h.run(300);
  expect([s.state, s.closeReason]).toEqual(["closed", REJECT_SIGNIN]);
  const before = fake.calls.length;
  const again = h.join("Ada", {}, { key });
  h.run(300);
  expect([again.state, again.closeReason, fake.calls.length]).toEqual(["closed", REJECT_SIGNIN, before]);
});

test("a browser that leaves during a role check gets no session", async () => {
  const fake = new FakeDiscord();
  fake.members.set(ADA, []);
  const clock = { ms: 1_700_000_000_000 };
  const h = discordWorld(fake, {}, clock);
  const key = testKey("ada");
  await signInAs(h.host, fake, key, ADA);
  clock.ms += 11_000;
  const pending = Promise.withResolvers<void>();
  fake.waitForMember = pending.promise;
  const session = h.join("Ada", {}, { key });
  h.run(300);
  expect(h.host.game.playerCount).toBe(0);
  session.close();
  h.run(300);
  pending.resolve();
  await settle();
  h.run(300);
  expect(h.host.game.playerCount).toBe(0);
  expect(h.host.survivorRecord("Ada")).toBeUndefined();
});

test("while Discord cannot be reached its last answer stands, and one it never answered about is not kept", async () => {
  const fake = new FakeDiscord();
  fake.members.set(ADA, []);
  const clock = { ms: 1_700_000_000_000 };
  const h = discordWorld(fake, {}, clock);
  const [ada, ben] = [testKey("ada-laptop"), testKey("ben-laptop")];
  await signInAs(h.host, fake, ada, ADA);
  fake.down = true;
  clock.ms += 11_000;
  expect(await joined(h, "Ada", ada)).toEqual(["active", 0]);

  // Ben is signed in on a browser this world never asked Discord about, as one arriving from another address is.
  h.host.signin.method.carry(hashKey(ben), `discord:${BEN}`);
  expect(await joined(h, "Ben", ben)).toEqual(["closed", REJECT_SIGNIN]);
  expect((await signinPost(h.host, { action: "status", key: hexKey(ben) })).body).toMatchObject({ signed: true, ok: false, why: UNREACHABLE });

  const { state, cookie } = await startSignIn(h.host, testKey("cy-laptop"));
  await discordReturn(h.host, `code=${fake.code("4400000000000000003", "Cy")}&state=${state}`, cookie);
  expect(await signinPost(h.host, { action: "finish", key: hexKey(testKey("cy-laptop")), state })).toEqual({ status: 403, body: { error: UNREACHABLE } });
});

test("a returning Discord survivor keeps their face and wardrobe on a new device", async () => {
  const fake = new FakeDiscord();
  fake.members.set(ADA, []);
  const h = discordWorld(fake);
  try {
    const laptop = testKey("wardrobe-laptop"), phone = testKey("wardrobe-phone");
    const look = defaultLook();
    setFace(look, 3, 0.65);
    await signInAs(h.host, fake, laptop, ADA);
    const first = h.join("Ada", {}, { key: laptop, look });
    h.run(600);
    expect(first.ownLook).toEqual(look);
    const ada = h.host.survivorRecord("Ada")!;
    const tee = h.reg.index.get("core:tee")!;
    const slot = h.host.items.inv(ada).wardrobe;
    expect(h.host.items.mintAt(ada, slot, tee, 1)).toBe(1);

    await signInAs(h.host, fake, phone, ADA);
    const back = h.join("Ada", {}, { key: phone });
    h.run(600);
    expect(back.ownLook).toEqual(look);
    expect(back.inventory!.item[back.inventory!.wardrobe]).toBe(tee);
  } finally {
    h.host.shutdown();
  }
});

test("an account's survivors follow it to another browser, and a signed-out browser is kept out", async () => {
  const fake = new FakeDiscord();
  fake.members.set(ADA, []).set(BEN, []);
  const h = discordWorld(fake);
  const [laptop, phone] = [testKey("laptop"), testKey("phone")];
  await signInAs(h.host, fake, laptop, ADA);
  expect(await joined(h, "Ada", laptop)).toEqual(["active", 0]);
  await signInAs(h.host, fake, phone, ADA);
  expect((await roster(h, phone)).names).toEqual(["Ada"]);
  expect(await joined(h, "Ada", phone)).toEqual(["active", 0]);
  // Both browsers are told the same account, which the page keys its survivors by.
  const account = async (key: Uint8Array): Promise<unknown> => (await signinPost(h.host, { action: "status", key: hexKey(key) })).body.account;
  expect(await account(laptop)).toBe(await account(phone));
  // Lending and recovering a survivor are the browser key's ways, and are not offered here.
  const pair = new Request(`${PAGE}/survivors`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "pair", key: hexKey(phone) }) });
  expect((await new SurvivorAccess(h.host).answer(pair, "203.0.113.5")).status).toBe(400);

  // Ben signs in on Ada's laptop: her survivor is not his, though the laptop played it.
  await signInAs(h.host, fake, laptop, BEN, "Ben");
  expect(await account(laptop)).not.toBe(await account(phone));
  expect((await roster(h, laptop)).names).toEqual([]);
  expect(await joined(h, "Ada", laptop)).toEqual(["closed", REJECT_DENIED]);

  expect((await signinPost(h.host, { action: "out", key: hexKey(phone) })).body).toMatchObject({ signed: false });
  expect(await joined(h, "Ada", phone)).toEqual(["closed", REJECT_SIGNIN]);
});

test("a survivor made before the server asked for Discord is taken by the account that signs in on its browser", async () => {
  const fake = new FakeDiscord();
  fake.members.set(ADA, []);
  const h = discordWorld(fake, { SignIn: "key" });
  const key = testKey("ada-laptop");
  expect(await joined(h, "Ada", key)).toEqual(["active", 0]);
  expect(ownerOf(h.host.survivorRecord("Ada")!)).toBe("");
  expect(h.host.setSetting("SignIn", "discord")).toBe("");
  await signInAs(h.host, fake, key, ADA);
  // Listing it is enough: it is the account's on every browser before it is played again.
  expect((await roster(h, key)).names).toEqual(["Ada"]);
  expect(ownerOf(h.host.survivorRecord("Ada")!)).toBe(`discord:${ADA}`);
  const phone = testKey("ada-phone");
  await signInAs(h.host, fake, phone, ADA);
  expect((await roster(h, phone)).names).toEqual(["Ada"]);
  expect(await joined(h, "Ada", key)).toEqual(["active", 0]);
  // Back on the browser key, the browsers that played it still own it.
  expect(h.host.setSetting("SignIn", "key")).toBe("");
  expect(await joined(h, "Ada", key)).toEqual(["active", 0]);
});

test("a refused account is told by name what it lacks, and where to get it", async () => {
  const fake = new FakeDiscord();
  const clock = { ms: 1_700_000_000_000 };
  fake.channels.set(LOBBY, { name: "lobby", overwrites: [deny(fake.guildId), allow(SURVIVOR)] });
  const h = discordWorld(fake, {
    DiscordRoles: `${SURVIVOR}, ${HELPER}`,
    DiscordChannel: LOBBY,
    DiscordUrl: "https://discord.gg/reef",
    DiscordAccessText: "Ask in #welcome for the Survivor role.",
    DiscordAccessUrl: "https://discord.com/channels/2200000000000000002/5500000000000000009",
  }, clock);
  const key = testKey("ada-laptop");
  // Each change waits out Discord's last answer, kept ten seconds.
  const told = async (): Promise<unknown> => {
    clock.ms += 11_000;
    return (await signinPost(h.host, { action: "status", key: hexKey(key) })).body.needs;
  };
  const needs = { guild: "Reef Club", invite: "https://discord.gg/reef", roles: ["Survivor", "Helper"], channel: "lobby", help: "Ask in #welcome for the Survivor role.", link: "https://discord.com/channels/2200000000000000002/5500000000000000009" };
  // Before signing in, a player sees what the world asks.
  expect(await told()).toEqual({ ...needs, missing: "" });
  await signInAs(h.host, fake, key, ADA);
  expect(await told()).toEqual({ ...needs, missing: "member" });
  fake.members.set(ADA, []);
  fake.pending.add(ADA);
  expect(await told()).toEqual({ ...needs, missing: "pending" });
  fake.pending.delete(ADA);
  expect(await told()).toEqual({ ...needs, missing: "role" });
  fake.members.set(ADA, [HELPER]);
  expect(await told()).toEqual({ ...needs, missing: "channel" });
  // Let in, the page is told nothing more.
  fake.members.set(ADA, [SURVIVOR]);
  expect(await told()).toBeUndefined();
  expect(await h.host.discord.report()).toContain(`discord: a player who may not join is told: ${needs.help} ${needs.link}`);
  // A link that is not https is not given.
  expect(h.host.setSetting("DiscordAccessUrl", "javascript:alert(1)")).toBe("");
  await signInAs(h.host, fake, testKey("bo"), BEN, "Ben");
  expect(((await signinPost(h.host, { action: "status", key: hexKey(testKey("bo")) })).body.needs as { link: string }).link).toBe("");
});

test("a survivor made in the creator is the account's though the sign-in ended there", async () => {
  const fake = new FakeDiscord();
  fake.members.set(ADA, []);
  const h = discordWorld(fake);
  const key = testKey("ada-laptop");
  await signInAs(h.host, fake, key, ADA);
  const s = h.join("Ada", {}, { key, look: null, intent: "create", createRequest: testKey("draft") });
  h.run(300);
  await settle();
  h.run(300);
  expect(s.sessionState).toBe(SESSION_CREATING);
  expect((await signinPost(h.host, { action: "out", key: hexKey(key) })).body).toMatchObject({ signed: false });
  s.create(defaultLook(), 0);
  h.run(400);
  expect(s.sessionState).toBe(SESSION_ALIVE);
  expect(ownerOf(h.host.survivorRecord("Ada")!)).toBe(`discord:${ADA}`);
});

test("a server whose Discord settings are not whole lets nobody in, and says what is missing", async () => {
  const fake = new FakeDiscord();
  fake.members.set(ADA, [SURVIVOR]);
  const h = discordWorld(fake, { DiscordClientId: "" });
  const key = testKey("ada-laptop");
  expect(h.host.signin.method.admits(hashKey(key))).toBe(NOT_SET_UP);
  expect((await signinPost(h.host, { action: "start", key: hexKey(key) })).status).toBe(503);
  const lists = "discord: the application's redirects must list <the address players open>/signin/discord/callback";
  expect(await h.host.discord.report()).toEqual(["discord: DiscordClientId is not set to the application's id", lists]);
  expect(h.host.setSetting("DiscordClientId", fake.clientId)).toBe("");
  expect(h.host.signin.method.admits(hashKey(key))).toBe(SIGN_IN);
  expect(h.host.setSetting("DiscordRoles", `${SURVIVOR} 3300000000000000009`)).toBe("");
  expect(await h.host.discord.report()).toEqual([
    "discord: the bot Reef Gate is in Reef Club; asks for Survivor or 3300000000000000009, which is not a role there",
    `  ${SURVIVOR}  Survivor`,
    `  ${HELPER}  Helper`,
    "discord: DiscordUrl is empty, so a player who is not in your Discord server is not shown how to join it",
    "discord: DiscordAccessText and DiscordAccessUrl are empty, so a player who may not join is told what they need but not where to get it",
    lists,
  ]);
  expect(h.host.setSetting("DiscordGuild", "2200000000000000009")).toBe("");
  expect(await h.host.discord.report()).toEqual(["discord: DiscordGuild names no Discord server the bot can see", lists]);
  // A server told its own address names the redirect whole; one told only its path names the rest.
  for (const [page, redirect] of [["https://play.example/miami/", "https://play.example/miami/signin/discord/callback"], ["/miami", "<the address players open>/miami/signin/discord/callback"]] as const)
    expect(new Harness({}, 1, 60, { discord: { page } }).host.discord.redirect()).toBe(redirect);
  // A bot that cannot ask leaves one already signed in unanswered, so they are not let in.
  expect((await signInAs(h.host, fake, key, ADA)).body).toMatchObject({ signed: true, ok: false, why: NOT_SET_UP });
});

test("a role policy change discards previous grants while Discord is offline", async () => {
  const fake = new FakeDiscord();
  fake.members.set(ADA, []);
  const h = discordWorld(fake);
  const key = testKey("ada");
  await signInAs(h.host, fake, key, ADA);
  fake.down = true;
  h.host.setSetting("DiscordRoles", SURVIVOR);
  expect(await joined(h, "Ada", key)).toEqual(["closed", REJECT_SIGNIN]);
  expect((await roster(h, key)).status).toBe(403);
  h.host.setSetting("DiscordRoles", "wrong-id");
  expect(h.host.signin.method.admits(hashKey(key))).toBe(NOT_SET_UP);
  expect(h.host.discord.fault()).toContain("DiscordRoles");
});

test("a browser's sign-in runs out after DiscordSignInDays", async () => {
  const fake = new FakeDiscord();
  fake.members.set(ADA, []);
  const clock = { ms: 1_700_000_000_000 };
  const h = discordWorld(fake, { DiscordSignInDays: "2" }, clock);
  const key = testKey("ada-laptop");
  await signInAs(h.host, fake, key, ADA);
  clock.ms += 47 * 3_600_000;
  expect(await joined(h, "Ada", key)).toEqual(["active", 0]);
  clock.ms += 2 * 3_600_000;
  expect((await signinPost(h.host, { action: "status", key: hexKey(key) })).body).toMatchObject({ signed: false, ok: false });
  expect(await joined(h, "Ada", key)).toEqual(["closed", REJECT_SIGNIN]);
});

test("DiscordClientSecret and DiscordBotToken are read from the host's files, and nothing changes them while the server runs", async () => {
  const fake = new FakeDiscord();
  fake.members.set(ADA, []);
  const { rules } = loadConfig({ gus: `[SnarkSettings]\nSignIn=discord\nDiscordClientId=${fake.clientId}\nDiscordGuild=${fake.guildId}\nDiscordClientSecret=${fake.secret}\nDiscordBotToken=${fake.botToken}\n` });
  const h = new Harness({}, 1, 60, { config: rules, discord: { fetch: fake.fetch } });
  for (const name of ["DiscordClientSecret", "DiscordBotToken"]) expect(h.host.setSetting(name, "other")).not.toBe("");
  const key = testKey("ada-laptop");
  expect((await signInAs(h.host, fake, key, ADA)).body).toMatchObject({ signed: true, ok: true });
  expect(await joined(h, "Ada", key)).toEqual(["active", 0]);
});

const deny = (id: string, type: 0 | 1 = 0): Overwrite => ({ id, type, allow: "0", deny: String(VIEW_CHANNEL) });
const allow = (id: string, type: 0 | 1 = 0): Overwrite => ({ id, type, allow: String(VIEW_CHANNEL), deny: "0" });

/** What the server says of `id` once it has signed in on a browser of its own. */
const verdict = async (h: Harness, fake: FakeDiscord, id: string): Promise<unknown> => {
  const { body } = await signInAs(h.host, fake, testKey(`browser-${id}`), id);
  return body.why;
};

test("channel access follows Discord's order: owner, administrator, then overwrites", async () => {
  const fake = new FakeDiscord();
  const ADMIN = "3300000000000000005";
  const [cy, dee] = ["4400000000000000003", "4400000000000000004"];
  fake.roles.push({ id: ADMIN, name: "Admin", permissions: String(ADMINISTRATOR) });
  fake.channels.set(LOBBY, { name: "lobby", overwrites: [deny(fake.guildId), allow(SURVIVOR), deny(cy, 1)] });
  fake.members.set(fake.ownerId, []).set(ADA, []).set(BEN, [SURVIVOR]).set(cy, [SURVIVOR]).set(dee, [ADMIN]);
  const clock = { ms: 1_700_000_000_000 };
  const h = discordWorld(fake, { DiscordChannel: LOBBY }, clock);
  // The owner and an administrator pass whatever the overwrites say.
  expect(await verdict(h, fake, fake.ownerId)).toBe("");
  expect(await verdict(h, fake, dee)).toBe("");
  // @everyone is denied, Survivor is allowed over that, and Cy's own deny is over Survivor's allow.
  expect(await verdict(h, fake, ADA)).toBe(NO_CHANNEL);
  expect(await verdict(h, fake, BEN)).toBe("");
  expect(await verdict(h, fake, cy)).toBe(NO_CHANNEL);
  // The server's roles and the channel were asked for once for all five.
  expect(fake.calls.filter((c) => c.includes(`/channels/${LOBBY}`))).toHaveLength(1);
  expect(await joined(h, "Ada", testKey(`browser-${ADA}`))).toEqual(["closed", REJECT_SIGNIN]);

  // With DiscordRoles set too, a member needs the role and the channel both.
  expect(h.host.setSetting("DiscordRoles", HELPER)).toBe("");
  fake.members.set(ADA, [HELPER]).set(BEN, [SURVIVOR]).set(cy, [HELPER, SURVIVOR]);
  fake.channels.get(LOBBY)!.overwrites.pop();
  expect(await verdict(h, fake, ADA)).toBe(NO_CHANNEL);
  expect(await verdict(h, fake, BEN)).toBe(NO_ROLE);
  // The overwrites asked for a moment ago still deny Cy, and a minute later they do not.
  expect(await verdict(h, fake, cy)).toBe(NO_CHANNEL);
  clock.ms += 61_000;
  expect(await verdict(h, fake, cy)).toBe("");
});

test("a channel the bot cannot read lets nobody in; a new channel drops old answers", async () => {
  const fake = new FakeDiscord();
  fake.members.set(ADA, []);
  fake.channels.set(LOBBY, { name: "lobby", overwrites: [] }).set(HALL, { name: "hall", overwrites: [], hidden: true });
  const clock = { ms: 1_700_000_000_000 };
  const h = discordWorld(fake, { DiscordChannel: HALL }, clock);
  const key = testKey("ada-laptop");
  expect((await signInAs(h.host, fake, key, ADA)).body).toMatchObject({ ok: false, why: NOT_SET_UP });
  fake.channels.set(HALL, { name: "hall", overwrites: [], guild: "2200000000000000009" });
  clock.ms += 11_000;
  expect((await signinPost(h.host, { action: "status", key: hexKey(key) })).body).toMatchObject({ ok: false, why: NOT_SET_UP });
  expect(h.host.setSetting("DiscordChannel", LOBBY)).toBe("");
  expect((await signinPost(h.host, { action: "status", key: hexKey(key) })).body).toMatchObject({ ok: true, why: "" });
  fake.down = true;
  expect(h.host.setSetting("DiscordChannel", HALL)).toBe("");
  expect(await joined(h, "Ada", key)).toEqual(["closed", REJECT_SIGNIN]);
  expect(h.host.setSetting("DiscordChannel", "lobby")).toBe("");
  expect(h.host.discord.fault()).toBe("DiscordChannel is not a Discord channel's id");
});

test("a member who has not passed the rules screen is told to finish it", async () => {
  const fake = new FakeDiscord();
  fake.members.set(ADA, []);
  fake.pending.add(ADA);
  const clock = { ms: 1_700_000_000_000 };
  const h = discordWorld(fake, {}, clock);
  const key = testKey("ada-laptop");
  expect((await signInAs(h.host, fake, key, ADA)).body).toMatchObject({ signed: true, ok: false, why: PENDING });
  expect(await joined(h, "Ada", key)).toEqual(["closed", REJECT_SIGNIN]);
  fake.pending.delete(ADA);
  clock.ms += 11_000;
  expect(await joined(h, "Ada", key)).toEqual(["active", 0]);
});

/** Runs the world past a sweep, lets Discord answer, and runs it past the next. */
async function sweeps(h: Harness): Promise<void> {
  h.run(1100);
  await settle();
  h.run(1100);
}

test("a member who loses the role is put out at the next sweep, but not in an outage", async () => {
  const fake = new FakeDiscord();
  fake.members.set(ADA, [SURVIVOR]).set(BEN, [SURVIVOR]);
  const clock = { ms: 1_700_000_000_000 };
  const h = discordWorld(fake, { DiscordRoles: SURVIVOR, DiscordOutageHours: "1" }, clock);
  const [adaKey, benKey] = [testKey("ada-laptop"), testKey("ben-laptop")];
  await signInAs(h.host, fake, adaKey, ADA);
  await signInAs(h.host, fake, benKey, BEN, "Ben");
  const [ada, ben] = [h.join("Ada", {}, { key: adaKey }), h.join("Ben", {}, { key: benKey })];
  await sweeps(h);
  expect([ada.state, ben.state]).toEqual(["active", "active"]);
  const asked = (): number => fake.calls.filter((c) => c.includes("/members/")).length;
  const before = asked();

  // Each account is asked once in DiscordRecheckMinutes, the two half a period apart.
  fake.down = true;
  clock.ms += 5 * 60_000;
  await sweeps(h);
  expect(asked()).toBe(before + 1);
  clock.ms += 150_000;
  await sweeps(h);
  expect(asked()).toBe(before + 2);
  expect([ada.state, ben.state]).toEqual(["active", "active"]);
  // Past DiscordOutageHours the old answers no longer count, and still nobody is put out without an answer.
  clock.ms += 3_600_000;
  await sweeps(h);
  clock.ms += 150_000;
  await sweeps(h);
  expect(asked()).toBe(before + 4);
  expect([ada.state, ben.state]).toEqual(["active", "active"]);

  fake.down = false;
  fake.members.set(ADA, []);
  clock.ms += 150_000;
  await sweeps(h);
  expect([ada.state, ada.closeReason, ben.state]).toEqual(["closed", REJECT_SIGNIN, "active"]);
  // The entry page is told why.
  expect((await signinPost(h.host, { action: "status", key: hexKey(adaKey) })).body).toMatchObject({ signed: true, ok: false, why: NO_ROLE });
});

test("while Discord is down, an answer older than DiscordOutageHours lets nobody in", async () => {
  const fake = new FakeDiscord();
  fake.members.set(ADA, []);
  const clock = { ms: 1_700_000_000_000 };
  const h = discordWorld(fake, { DiscordOutageHours: "2" }, clock);
  const key = testKey("ada-laptop");
  await signInAs(h.host, fake, key, ADA);
  const status = async () => (await signinPost(h.host, { action: "status", key: hexKey(key) })).body;
  fake.down = true;
  clock.ms += 119 * 60_000;
  expect(await status()).toMatchObject({ ok: true });
  clock.ms += 2 * 60_000;
  expect(await status()).toMatchObject({ ok: false, why: UNREACHABLE });
  expect(await joined(h, "Ada", key)).toEqual(["closed", REJECT_SIGNIN]);
  fake.down = false;
  expect(await status()).toMatchObject({ ok: true });
});

test("the sign-in after Use another Discord account asks Discord to show its screen", async () => {
  const fake = new FakeDiscord();
  const h = discordWorld(fake);
  const prompt = async (body: object): Promise<string | null> => new URL(String((await signinPost(h.host, { action: "start", key: hexKey(testKey("ada")), ...body })).body.url)).searchParams.get("prompt");
  expect(await prompt({})).toBe("none");
  expect(await prompt({ another: true })).toBe("consent");
});

test("the discord report warns of @everyone, names the channel, lists redirects used", async () => {
  const fake = new FakeDiscord();
  fake.channels.set(LOBBY, { name: "lobby", overwrites: [] });
  const h = discordWorld(fake, { DiscordRoles: `${fake.guildId} ${SURVIVOR}` });
  await startSignIn(h.host, testKey("ada"));
  expect(await h.host.discord.report()).toEqual([
    "discord: the bot Reef Gate is in Reef Club; asks for @everyone or Survivor",
    `  ${SURVIVOR}  Survivor`,
    `  ${HELPER}  Helper`,
    "discord: DiscordUrl is empty, so a player who is not in your Discord server is not shown how to join it",
    "discord: DiscordAccessText and DiscordAccessUrl are empty, so a player who may not join is told what they need but not where to get it",
    `discord: DiscordRoles lists ${fake.guildId}, which is @everyone: no member holds it as a role. Leave DiscordRoles empty to let every member in.`,
    "discord: the application's redirects must list <the address players open>/signin/discord/callback",
    `discord: a sign-in since the start used the redirect ${PAGE}/signin/discord/callback`,
  ]);
  expect(h.host.setSetting("DiscordRoles", "")).toBe("");
  expect(h.host.setSetting("DiscordChannel", LOBBY)).toBe("");
  const [first, , , channel] = await h.host.discord.report();
  expect([first, channel]).toEqual(["discord: the bot Reef Gate is in Reef Club; any member who can see DiscordChannel may join", "discord: DiscordChannel is #lobby, and the bot can read it; a member must see it to join"]);
  fake.channels.get(LOBBY)!.hidden = true;
  expect(await h.host.discord.report()).toContain("discord: the bot cannot read the channel DiscordChannel names; give it View Channel there");
});

const cluster = new TestCluster();
afterAll(() => cluster.cleanup());

test("a survivor travelling to a world at another address is signed in there as its account", async () => {
  const fake = new FakeDiscord();
  fake.members.set(ADA, []);
  const clock = { ms: 1_700_000_000_000 };
  const discord = { secret: fake.secret, botToken: fake.botToken, fetch: fake.fetch, now: () => clock.ms };
  const [a, b] = [cluster.server("Miami", "signin", clock, { host: { discord } }), cluster.server("Tampa", "signin", clock, { host: { discord } })];
  for (const s of [a, b]) for (const [name, words] of [["SignIn", "discord"], ["DiscordClientId", fake.clientId], ["DiscordGuild", fake.guildId]] as const) expect(s.h.host.setSetting(name, words)).toBe("");
  await signInAs(a.h.host, fake, keyAt("Ada", a.world), ADA);
  const { session } = cluster.survivor(a, "Ada");
  const ticket = travel(a, session, b.world) as Uint8Array;
  expect(ticket).toBeInstanceOf(Uint8Array);
  // The browser has another key at Tampa's address, which nobody signed in with.
  const there = keyAt("Ada", b.world);
  expect(b.h.host.signin.method.subject(hashKey(there))).toBe("");
  b.h.host.setSetting("DiscordRoles", SURVIVOR);
  const refused = b.h.join("Ada", {}, { key: there, ticket });
  b.h.run(300);
  await settle();
  b.h.run(300);
  expect(refused.closeReason).toBe(REJECT_SIGNIN);
  expect(rec(b, "Ada")).toBeUndefined();
  expect(b.h.host.signin.method.subject(hashKey(there))).toBe("");
  fake.members.set(ADA, [SURVIVOR]);
  clock.ms += 11_000;
  const arrived = b.h.join("Ada", {}, { key: there, ticket });
  b.h.run(400);
  await settle();
  b.h.run(300);
  expect(arrived.state).toBe("active");
  expect(b.h.host.signin.method.subject(hashKey(there))).toBe(`discord:${ADA}`);
  expect(ownerOf(rec(b, "Ada")!)).toBe(`discord:${ADA}`);
});

test("each map announces how it signs in, and the report names a map that asks otherwise", async () => {
  const fake = new FakeDiscord();
  const clock = { ms: 1_700_000_000_000 };
  const discord = { secret: fake.secret, botToken: fake.botToken, fetch: fake.fetch, now: () => clock.ms };
  const [a, b] = [cluster.server("Miami", "announce", clock, { host: { discord } }), cluster.server("Tampa", "announce", clock, { host: { discord } })];
  for (const s of [a, b]) for (const [name, words] of [["SignIn", "discord"], ["DiscordClientId", fake.clientId], ["DiscordGuild", fake.guildId]] as const) expect(s.h.host.setSetting(name, words)).toBe("");
  const differ = async (): Promise<string[]> => {
    beat(a, b);
    return (await a.h.host.discord.report()).filter((l) => l.includes("Tampa"));
  };
  expect(await differ()).toEqual([]);
  expect(a.h.host.cluster!.destinations()[0]!.signin).toEqual({ method: "discord", policy: a.h.host.discord.policyTag() });
  b.h.host.setSetting("DiscordRoles", SURVIVOR);
  expect(await differ()).toEqual(["discord: Tampa asks for another guild, roles or channel; give every map of the cluster the same ones"]);
  b.h.host.setSetting("SignIn", "key");
  expect(await differ()).toEqual(["discord: Tampa does not ask for Discord sign-in; give every map of the cluster the same sign-in settings"]);
});

test("a world using browser keys leaves account verification to the destination", async () => {
  const fake = new FakeDiscord();
  fake.members.set(ADA, []).set(BEN, []);
  const clock = { ms: 1_700_000_000_000 };
  const discord = { secret: fake.secret, botToken: fake.botToken, fetch: fake.fetch, now: () => clock.ms };
  const a = cluster.server("Miami", "key-source", clock, { host: { discord } });
  const b = cluster.server("Tampa", "key-source", clock, { host: { discord } });
  for (const s of [a, b]) {
    s.h.host.setSetting("SignIn", "discord");
    s.h.host.setSetting("DiscordClientId", fake.clientId);
    s.h.host.setSetting("DiscordGuild", fake.guildId);
  }
  await signInAs(a.h.host, fake, keyAt("Ada", a.world), ADA);
  const { session } = cluster.survivor(a, "Ada");
  a.h.host.setSetting("SignIn", "key");
  const ticket = travel(a, session, b.world) as Uint8Array;
  const key = keyAt("Ada", b.world);
  const enter = async () => {
    const attempt = b.h.join("Ada", {}, { key, ticket });
    b.h.run(300);
    await settle();
    b.h.run(300);
    return attempt.state;
  };
  expect(await enter()).toBe("closed");
  expect(b.h.host.signin.method.subject(hashKey(key))).toBe("");
  await signInAs(b.h.host, fake, key, BEN);
  expect(await enter()).toBe("closed");
  expect(rec(b, "Ada")).toBeUndefined();
  await signInAs(b.h.host, fake, key, ADA);
  expect(await enter()).toBe("active");
});
