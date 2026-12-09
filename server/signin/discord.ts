// Signing in with Discord. A browser is sent to Discord with a state this server made for its key, comes back with a code,
// and finishes with the same key: only then is the key signed in as that Discord account. Whether the account may join (in
// the host's Discord server, holding one of its roles, able to see its channel) is asked of Discord with the bot's token, at
// sign-in, at each join, and again for each survivor online every DiscordRecheckMinutes.

import { createHash, randomBytes } from "node:crypto";
import { KEY_BYTES } from "../../shared/net/protocol.ts";
import { hashKey } from "../records.ts";
import { entryReply, readEntryJson } from "../survivor-access.ts";
import { AUTHORIZE_URL, DiscordFault, ISSUER, seesChannel, snowflake, type DiscordApi, type DiscordChannel, type DiscordGuild, type DiscordUser } from "./discord-api.ts";
import type { SignInCall, SignInMethod } from "./method.ts";
import type { Link, SignInStore, Verdict } from "./store.ts";

export const DISCORD = "discord";
const PREFIX = `${DISCORD}:`;
/** A browser has this long to come back from Discord, and then this long to finish. */
const STATE_MS = 600_000;
const FINISH_MS = 120_000;
const STATES_MOST = 2048;
/** An answer from Discord is taken as still true for this long. */
const FRESH_MS = 10_000;
const ASKS_A_MINUTE = 30;
/** The server's roles and the channel's overwrites are taken as still true for this long. */
const PLACE_MS = 60_000;
/** The report lists at most this many redirects that sign-ins used. */
const REDIRECTS_MOST = 8;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** The most DiscordSignInDays may be. */
const DAYS_MOST = 365;

export const SIGN_IN = "Sign in with Discord to join this server.";
export const NOT_MEMBER = "Your Discord account is not in this server's Discord.";
export const NO_ROLE = "Your Discord account does not have the role this server asks for.";
export const PENDING = "Finish the rules screen in this server's Discord, then try again.";
export const NO_CHANNEL = "Your Discord account cannot see the channel this server asks for.";
export const NOT_SET_UP = "Discord sign-in is not set up on this server yet.";
export const UNREACHABLE = "Discord could not be reached. Try again in a moment.";

export interface DiscordConfig {
  readonly clientId: string;
  readonly secret: string;
  readonly botToken: string;
  /** The Discord server whose members may join, or "" for any Discord account. */
  readonly guild: string;
  /** Any one of these roles is enough. None asks only for membership. */
  readonly roles: readonly string[];
  /** A channel the member must be able to see, or "". */
  readonly channel: string;
  /** Days a browser stays signed in. */
  readonly days: number;
  /** Minutes between checks of each survivor online. 0 checks only at sign-in and join. */
  readonly recheckMinutes: number;
  /** Hours an answer that let an account in still stands while Discord cannot be reached. */
  readonly outageHours: number;
  /** The Discord server's invite (DiscordUrl), what a refused player is told to do, and where they do it; "" for none. */
  readonly invite?: string;
  readonly help?: string;
  readonly helpUrl?: string;
}

/** What an account needs to join, by name, and what the account signed in lacks of it. */
export interface Needs {
  /** The Discord server's name, or "" where any account may join or Discord did not say. */
  readonly guild: string;
  readonly invite: string;
  /** Any one of these roles, by name. */
  readonly roles: readonly string[];
  /** A channel the account must see, by name, or "". */
  readonly channel: string;
  readonly help: string;
  readonly link: string;
  /** "member", "pending", "role" or "channel" for what the account lacks; "" where nothing or it is not known. */
  readonly missing: string;
}

/** A link a refused player may be sent to: https only, or "". */
export const accessLinkOf = (raw: string): string => (/^https:\/\/[^\s"'<>\\]+$/i.test(raw.trim()) ? raw.trim() : "");

export interface DiscordContext {
  readonly store: SignInStore;
  /** This world's number: each world keeps its own answers. */
  readonly world: number;
  /** Read at each use, so settings change it while the server runs. */
  readonly config: () => DiscordConfig;
  readonly api: DiscordApi;
  readonly say: (line: string) => void;
  readonly now?: () => number;
  /** The server's --public-url: an address, a path of whatever address it is reached at, or "". */
  readonly page?: string;
  /** The cluster's other live maps and how each signs in (Announcement.signin), so the report can say where they differ. */
  readonly peers?: () => { name: string; signin?: { method: string; policy: string } }[];
}

/** A short tag of an account or a policy: enough to tell two apart, nothing to sign in with. */
export const tagOf = (text: string): string => (text === "" ? "" : createHash("sha256").update(text).digest("hex").slice(0, 16));

/** A sign-in on its way: begun by a key, back from Discord or not, and not yet finished. */
interface Pending {
  /** The key hash that began it, in hex. */
  readonly key: string;
  readonly redirect: string;
  readonly cookie: string;
  /** What the state is for. A later flow (a tribe's log to a channel) is another purpose. */
  readonly purpose: "signin";
  until: number;
  exchanging: boolean;
  user: DiscordUser | null;
  why: string;
}

/** A verdict, and whether Discord gave it: false where Discord could not answer and an old verdict or a fault stands in. */
interface Answer extends Verdict {
  readonly heard: boolean;
}

/** The server's roles and the channel's overwrites, as Discord last gave them. */
interface Place {
  readonly guild: DiscordGuild;
  /** DiscordChannel, or null where none is set. */
  readonly channel: DiscordChannel | null;
}

/** Which need a refusal is for. */
const MISSING = new Map([[NOT_MEMBER, "member"], [PENDING, "pending"], [NO_ROLE, "role"], [NO_CHANNEL, "channel"]]);

const hex = (b: Uint8Array): string => Buffer.from(b).toString("hex");
const keyOf = (s: unknown): Uint8Array | null => (typeof s === "string" && new RegExp(`^[0-9a-f]{${KEY_BYTES * 2}}$`, "i").test(s) ? Uint8Array.from(Buffer.from(s, "hex")) : null);

export class DiscordSignIn implements SignInMethod {
  readonly id = DISCORD;
  private readonly ctx: DiscordContext;
  private readonly now: () => number;
  private readonly pending = new Map<string, Pending>();
  private readonly asking = new Map<string, Promise<Answer>>();
  private readonly asks = new Map<string, { until: number; n: number }>();
  private complained = 0;
  private placed: { key: string; at: number; ask: Promise<Place> } | null = null;
  /** When the sweep last asked about each account online. */
  private readonly swept = new Map<string, number>();
  private sweepAt = 0;
  private sweepPeriod = 0;
  /** Accounts the sweep heard Discord refuse, to put out at its next call. */
  private readonly refused = new Set<string>();
  /** Redirects sent to Discord since the start, the newest last. */
  private readonly used = new Set<string>();

  constructor(ctx: DiscordContext) {
    this.ctx = ctx;
    this.now = ctx.now ?? Date.now;
  }

  /** What is missing from the host's settings, or "". */
  fault(): string {
    const c = this.ctx.config();
    if (!snowflake(c.clientId)) return "DiscordClientId is not set to the application's id";
    if (c.secret === "") return "DiscordClientSecret is not set";
    if (c.guild !== "" && !snowflake(c.guild)) return "DiscordGuild is not a Discord server's id";
    if (c.guild !== "" && c.botToken === "") return "DiscordBotToken is not set, and DiscordGuild needs it";
    if (c.roles.some((role) => !snowflake(role))) return "DiscordRoles must list Discord role ids";
    if (c.guild === "" && c.roles.length > 0) return "DiscordRoles needs DiscordGuild, the Discord server the roles are in";
    if (c.channel !== "" && !snowflake(c.channel)) return "DiscordChannel is not a Discord channel's id";
    if (c.guild === "" && c.channel !== "") return "DiscordChannel needs DiscordGuild, the Discord server the channel is in";
    return "";
  }

  private linked(key: string): Link | null {
    const link = this.ctx.store.link(key);
    return link && link.subject.startsWith(PREFIX) && this.now() - link.at <= this.ctx.config().days * DAY_MS ? link : null;
  }

  admits(keyHash: Uint8Array, travellingAs = ""): string | Promise<string> {
    if (this.fault() !== "") return NOT_SET_UP;
    const subject = travellingAs || this.subject(keyHash);
    if (!subject.startsWith(PREFIX)) return SIGN_IN;
    const c = this.ctx.config();
    const answer = this.check(subject, c);
    if (!(answer instanceof Promise)) return answer.why;
    return answer.then((v) => {
      if (this.fault() || this.policy(this.ctx.config()) !== this.policy(c)) return NOT_SET_UP;
      if (!travellingAs && this.subject(keyHash) !== subject) return SIGN_IN;
      return v.why;
    });
  }

  subject(keyHash: Uint8Array): string {
    return this.linked(hex(keyHash))?.subject ?? "";
  }

  carry(keyHash: Uint8Array, subject: string): void {
    if (subject.startsWith(PREFIX)) this.ctx.store.bind(hex(keyHash), subject, this.ctx.store.nameOf(subject), this.now());
  }

  private complain(e: DiscordFault): void {
    if (this.now() - this.complained < 60_000) return;
    this.complained = this.now();
    this.ctx.say(`discord: ${e.message}${e.setup ? ": nobody new can be checked until it is mended" : ""}`);
  }

  /** An account's name at its newest sign-in, or "" where none is kept. */
  nameOf(subject: string): string {
    return this.ctx.store.nameOf(subject);
  }

  /** This world's guild, roles and channel as a tag, which its cluster's other maps compare with theirs. */
  policyTag(): string {
    return tagOf(this.policy(this.ctx.config()));
  }

  /** The verdicts a world keeps are for one policy. A server without a channel keeps the key it had before channels. */
  private policy(c: DiscordConfig): string {
    return JSON.stringify(c.channel === "" ? [c.guild, ...c.roles] : [c.guild, ...c.roles, `channel:${c.channel}`]);
  }

  /** May `subject` join this world? Asked of Discord unless it answered a moment ago. */
  private check(subject: string, c = this.ctx.config()): Answer | Promise<Answer> {
    const at = this.now();
    if (c.guild === "") return { ok: true, why: "", at, heard: true };
    const policy = this.policy(c);
    const key = policy + subject;
    const last = this.ctx.store.verdict(this.ctx.world, policy, subject);
    if (last && at - last.at < FRESH_MS) return { ...last, heard: true };
    let asking = this.asking.get(key);
    if (!asking) {
      asking = this.ask(c, policy, subject, last).finally(() => this.asking.delete(key));
      this.asking.set(key, asking);
    }
    return asking;
  }

  /** Where Discord cannot answer, its last verdict stands, but one that let the account in stands only DiscordOutageHours. */
  private async ask(c: DiscordConfig, policy: string, subject: string, last: Verdict | null): Promise<Answer> {
    const user = subject.slice(PREFIX.length);
    try {
      const m = await this.ctx.api.member(c.botToken, c.guild, user);
      let why = m === null ? NOT_MEMBER : m.pending ? PENDING : c.roles.length > 0 && !c.roles.some((r) => m.roles.includes(r)) ? NO_ROLE : "";
      if (m && why === "" && c.channel !== "") {
        const { guild, channel } = await this.place(c);
        if (!channel || !seesChannel(guild, channel, user, m.roles)) why = NO_CHANNEL;
      }
      const v = { ok: why === "", why, at: this.now() };
      this.ctx.store.judge(this.ctx.world, policy, subject, v);
      return { ...v, heard: true };
    } catch (e) {
      if (!(e instanceof DiscordFault)) throw e;
      this.complain(e);
      const kept = last && (!last.ok || this.now() - last.at < c.outageHours * HOUR_MS) ? last : null;
      return { ...(kept ?? { ok: false, why: e.setup ? NOT_SET_UP : UNREACHABLE, at: this.now() }), heard: false };
    }
  }

  /** The server's roles and the channel's overwrites, asked of Discord at most once in PLACE_MS. */
  private place(c: DiscordConfig): Promise<Place> {
    const key = `${c.guild}/${c.channel}`;
    const now = this.now();
    if (this.placed && this.placed.key === key && now - this.placed.at < PLACE_MS) return this.placed.ask;
    const ask = Promise.all([this.ctx.api.guild(c.botToken, c.guild), c.channel === "" ? null : this.channel(c)]).then(([guild, channel]) => ({ guild, channel }));
    const placed = { key, at: now, ask };
    this.placed = placed;
    ask.catch(() => {
      if (this.placed === placed) this.placed = null;
    });
    return ask;
  }

  private async channel(c: DiscordConfig): Promise<DiscordChannel> {
    const channel = await this.ctx.api.channel(c.botToken, c.channel);
    if (channel.guild !== c.guild) throw new DiscordFault("DiscordChannel names a channel outside the Discord server DiscordGuild names", true);
    return channel;
  }

  /**
   * Called about once a second with the sessions online. Asks Discord again about the account asked longest ago, when its
   * turn comes: each account once in DiscordRecheckMinutes, the calls spread evenly over it. Returns the sessions to put
   * out, whose account Discord refused at an earlier call. Where Discord cannot answer, nobody is put out.
   */
  sweep<T>(online: readonly T[], keyOf: (t: T) => Uint8Array): T[] {
    const c = this.ctx.config();
    const period = c.recheckMinutes * MINUTE_MS;
    if (period <= 0 || c.guild === "" || this.fault() !== "") {
      this.swept.clear();
      this.refused.clear();
      return [];
    }
    if (period !== this.sweepPeriod) [this.sweepPeriod, this.sweepAt] = [period, 0];
    const now = this.now();
    if (this.refused.size === 0 && now < this.sweepAt) return [];
    const out: T[] = [];
    const accounts = new Set<string>();
    for (const t of online) {
      const subject = this.subject(hashKey(keyOf(t)));
      if (!subject.startsWith(PREFIX)) continue;
      if (this.refused.has(subject)) out.push(t);
      else accounts.add(subject);
    }
    this.refused.clear();
    for (const subject of this.swept.keys()) if (!accounts.has(subject)) this.swept.delete(subject);
    if (now < this.sweepAt || accounts.size === 0) return out;
    // One just seen was checked as it joined, so its first turn is a period away.
    let oldest = "";
    let oldestAt = Infinity;
    for (const subject of accounts) {
      const at = this.swept.get(subject) ?? now;
      this.swept.set(subject, at);
      if (at < oldestAt) [oldest, oldestAt] = [subject, at];
    }
    if (now - oldestAt < period) {
      this.sweepAt = oldestAt + period;
      return out;
    }
    this.swept.set(oldest, now);
    this.sweepAt = now + period / accounts.size;
    const policy = this.policy(c);
    void Promise.resolve(this.check(oldest, c)).then(
      (a) => {
        if (a.heard && !a.ok && this.policy(this.ctx.config()) === policy) this.refused.add(oldest);
      },
      (e: unknown) => this.ctx.say(`discord: a recheck failed: ${e instanceof Error ? e.message : String(e)}`),
    );
    return out;
  }

  /** What the entry page is told of a key: signed in or not, as whom, and whether it may join. */
  private async status(key: string): Promise<Response> {
    const link = this.linked(key);
    if (!link) return entryReply({ method: DISCORD, signed: false, ok: false, why: this.fault() === "" ? "" : NOT_SET_UP, account: "", needs: await this.needs("") });
    const v = this.fault() === "" ? await this.check(link.subject) : { ok: false, why: NOT_SET_UP };
    return entryReply({ method: DISCORD, signed: true, name: link.name, ok: v.ok, why: v.why, account: tagOf(link.subject), ...(v.ok ? {} : { needs: await this.needs(v.why) }) });
  }

  /** What an account needs to join, by name, for a page to list; `why` is the account's refusal, if any. */
  private async needs(why: string): Promise<Needs> {
    const c = this.ctx.config();
    const told = { guild: "", invite: c.invite ?? "", roles: [] as string[], channel: "", help: c.help ?? "", link: c.helpUrl ?? "", missing: MISSING.get(why) ?? "" };
    if (c.guild === "" || this.fault() !== "") return told;
    try {
      const { guild, channel } = await this.place(c);
      const named = new Map(guild.roles.map((r) => [r.id, r.name]));
      return { ...told, guild: guild.name, roles: c.roles.flatMap((r) => (named.has(r) ? [named.get(r)!] : [])), channel: channel?.name ?? "" };
    } catch (e) {
      if (!(e instanceof DiscordFault)) throw e;
      return told;
    }
  }

  answer(call: SignInCall): Promise<Response> | Response | null {
    if (call.path === "/signin/discord/callback") return call.req.method === "GET" ? this.callback(call) : entryReply({ error: "Use GET" }, 405);
    if (call.path !== "/signin") return null;
    return call.req.method === "POST" ? this.post(call) : entryReply({ error: "Use POST" }, 405);
  }

  private async post(call: SignInCall): Promise<Response> {
    let data: Record<string, unknown>;
    try {
      data = await readEntryJson(call.req);
    } catch {
      return entryReply({ error: "Invalid request" }, 400);
    }
    const raw = keyOf(data.key);
    if (!raw) return entryReply({ error: "Browser identity unavailable" }, 400);
    const key = hex(hashKey(raw));
    const now = this.now();
    for (const [state, p] of this.pending) if (p.until <= now) this.pending.delete(state);
    for (const [who, a] of this.asks) if (a.until <= now) this.asks.delete(who);
    const asks = this.asks.get(call.who) ?? { until: now + 60_000, n: 0 };
    if ((!this.asks.has(call.who) && this.asks.size >= 4096) || ++asks.n > ASKS_A_MINUTE) return entryReply({ error: "Try again in a minute" }, 429);
    this.asks.set(call.who, asks);

    if (data.action === "status") return this.status(key);
    if (data.action === "out") {
      this.ctx.store.unbind(key);
      return entryReply({ method: DISCORD, signed: false, ok: false, why: "" });
    }
    if (data.action === "start") {
      if (this.fault() !== "") return entryReply({ error: NOT_SET_UP }, 503);
      // The page's own address is where Discord sends it back. Discord refuses one the application does not list.
      let origin: URL;
      try {
        origin = new URL(call.req.headers.get("origin") ?? "");
      } catch {
        return entryReply({ error: "Open this world's page in a browser to sign in" }, 400);
      }
      if (origin.protocol !== "https:" && origin.protocol !== "http:") return entryReply({ error: "Open this world's page in a browser to sign in" }, 400);
      if (this.pending.size >= STATES_MOST) return entryReply({ error: "Try again shortly" }, 429);
      // The store is the cluster's, and another world may keep a sign-in for longer than this one: only what none keeps goes.
      this.ctx.store.expire(now - DAYS_MOST * DAY_MS);
      const state = randomBytes(16).toString("hex");
      const redirect = `${origin.origin}${call.base}/signin/discord/callback`;
      this.used.delete(redirect);
      this.used.add(redirect);
      if (this.used.size > REDIRECTS_MOST) this.used.delete(this.used.values().next().value!);
      const cookieName = `${origin.protocol === "https:" ? "__Host-" : ""}snark-discord-${state}`;
      const cookie = `${cookieName}=${randomBytes(32).toString("hex")}`;
      this.pending.set(state, { key, redirect, cookie, purpose: "signin", until: now + STATE_MS, exchanging: false, user: null, why: "" });
      // After "Use another Discord account", Discord shows its screen, where another account can be chosen.
      const prompt = data.another === true ? "consent" : "none";
      const ask = new URLSearchParams({ response_type: "code", client_id: this.ctx.config().clientId, scope: "identify", state, redirect_uri: redirect, prompt });
      const reply = entryReply({ url: `${AUTHORIZE_URL}?${ask}` });
      reply.headers.set("set-cookie", `${cookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${STATE_MS / 1000}${origin.protocol === "https:" ? "; Secure" : ""}`);
      return reply;
    }
    if (data.action === "finish") {
      const state = typeof data.state === "string" ? data.state : "";
      const p = this.pending.get(state);
      // The callback already verified the browser. Its original game key completes the link.
      if (!p || p.key !== key) return entryReply({ error: "That sign-in ran out. Start it again." }, 410);
      if (!p.user && p.why === "") return entryReply({ error: "Discord has not answered yet." }, 409);
      this.pending.delete(state);
      if (!p.user) return entryReply({ error: p.why }, 403);
      this.ctx.store.bind(key, PREFIX + p.user.id, p.user.name, now);
      return this.status(key);
    }
    return entryReply({ error: "Unknown action" }, 400);
  }

  /** Discord sends the browser here. It is sent on to the entry page, which finishes with its key. */
  private async callback(call: SignInCall): Promise<Response> {
    const q = call.url.searchParams;
    const state = q.get("state") ?? "";
    const back = new Response(null, { status: 302, headers: { location: `${call.base}/?signin=${encodeURIComponent(state.slice(0, 64))}`, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
    const p = this.pending.get(state);
    if (!p || p.until <= this.now() || p.exchanging || p.user || p.why !== "") return back;
    if (!call.req.headers.get("cookie")?.split(/;\s*/).includes(p.cookie)) return back;
    const [name] = p.cookie.split("=");
    back.headers.set("set-cookie", `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${p.redirect.startsWith("https:") ? "; Secure" : ""}`);
    const code = q.get("code");
    const iss = q.get("iss");
    if (iss !== null && iss !== ISSUER) p.why = "That sign-in did not come from Discord.";
    else if (!code) p.why = q.get("error") === "access_denied" ? "Discord sign-in was cancelled." : "Discord did not sign you in.";
    else {
      p.exchanging = true;
      const c = this.ctx.config();
      try {
        p.user = await this.ctx.api.exchange(c.clientId, c.secret, code.slice(0, 512), p.redirect);
        p.why = "";
      } catch (e) {
        if (!(e instanceof DiscordFault)) throw e;
        this.complain(e);
        p.why = e.setup ? NOT_SET_UP : UNREACHABLE;
      } finally {
        p.exchanging = false;
      }
    }
    p.until = this.now() + FINISH_MS;
    return back;
  }

  /** The redirect the Discord application must list for this world, as far as the server knows its own address. */
  redirect(): string {
    const page = (this.ctx.page ?? "").replace(/\/+$/, "");
    return `${/^https?:\/\//i.test(page) ? page : `<the address players open>${page}`}/signin/discord/callback`;
  }

  /** The setup as Discord sees it, a line each, for the host to read. */
  async report(): Promise<string[]> {
    const c = this.ctx.config();
    const lines = await this.setup();
    if (c.guild !== "" && c.roles.includes(c.guild))
      lines.push(`discord: DiscordRoles lists ${c.guild}, which is @everyone: no member holds it as a role. Leave DiscordRoles empty to let every member in.`);
    const mine = this.policyTag();
    for (const p of this.ctx.peers?.() ?? []) {
      if (p.signin?.method !== DISCORD) lines.push(`discord: ${p.name} does not ask for Discord sign-in; give every map of the cluster the same sign-in settings`);
      else if (p.signin.policy !== mine) lines.push(`discord: ${p.name} asks for another guild, roles or channel; give every map of the cluster the same ones`);
    }
    lines.push(`discord: the application's redirects must list ${this.redirect()}`);
    for (const r of this.used) if (r !== this.redirect()) lines.push(`discord: a sign-in since the start used the redirect ${r}`);
    return lines;
  }

  private async setup(): Promise<string[]> {
    const c = this.ctx.config();
    const fault = this.fault();
    if (fault !== "") return [`discord: ${fault}`];
    if (c.guild === "") return ["discord: any Discord account may join (DiscordGuild is not set)"];
    try {
      const bot = await this.ctx.api.bot(c.botToken);
      const guild = await this.ctx.api.guild(c.botToken, c.guild);
      const named = new Map(guild.roles.map((r) => [r.id, r.name]));
      const asked = c.roles.length > 0 ? `asks for ${c.roles.map((r) => (named.has(r) ? named.get(r) : `${r}, which is not a role there`)).join(" or ")}` : c.channel === "" ? "any member may join" : "any member who can see DiscordChannel may join";
      const told = [
        ...(c.invite ? [] : ["discord: DiscordUrl is empty, so a player who is not in your Discord server is not shown how to join it"]),
        c.help || c.helpUrl ? `discord: a player who may not join is told: ${[c.help, c.helpUrl].filter(Boolean).join(" ")}` : "discord: DiscordAccessText and DiscordAccessUrl are empty, so a player who may not join is told what they need but not where to get it",
      ];
      return [`discord: the bot ${bot} is in ${guild.name}; ${asked}`, ...guild.roles.filter((r) => r.id !== c.guild).map((r) => `  ${r.id}  ${r.name}`), ...(await this.channelLine(c)), ...told];
    } catch (e) {
      if (!(e instanceof DiscordFault)) throw e;
      return [`discord: ${e.message}`];
    }
  }

  /** DiscordChannel by name, and whether the bot can read it. */
  private async channelLine(c: DiscordConfig): Promise<string[]> {
    if (c.channel === "") return [];
    try {
      const channel = await this.channel(c);
      return [`discord: DiscordChannel is #${channel.name}, and the bot can read it; a member must see it to join`];
    } catch (e) {
      if (!(e instanceof DiscordFault)) throw e;
      return [`discord: ${e.message}`];
    }
  }
}
