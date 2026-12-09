// The calls this server makes to Discord: the code a sign-in came back with traded for who signed in, and a bot token's
// questions about a Discord server, its members and a channel. Plain web requests: no bot is kept connected.

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const API = "https://discord.com/api/v10";
const TOKEN_URL = "https://discord.com/api/oauth2/token";
export const AUTHORIZE_URL = "https://discord.com/oauth2/authorize";
export const ISSUER = "https://discord.com";
const TIMEOUT_MS = 8000;
/** The longest a call waits out Discord's rate limit before it gives up. */
const WAIT_MOST_MS = 3000;
const UNKNOWN_GUILD = 10004;

/** A Discord id: digits only, at most the 20 a 64-bit number takes. */
export const snowflake = (s: unknown): s is string => typeof s === "string" && /^\d{5,20}$/.test(s);

/**
 * A call that did not give an answer. `setup` is the host's to mend (a wrong secret or token, a bot not in the server);
 * otherwise Discord could not be reached or asked for patience, and the same call may work later.
 */
export class DiscordFault extends Error {
  readonly setup: boolean;
  constructor(message: string, setup: boolean) {
    super(message);
    this.setup = setup;
  }
}

export interface DiscordUser {
  readonly id: string;
  /** The display name, or the username where none is set. */
  readonly name: string;
}

export interface DiscordRole {
  readonly id: string;
  readonly name: string;
  readonly permissions: bigint;
}

export interface DiscordGuild {
  readonly id: string;
  readonly name: string;
  /** The id of the account that owns the server. */
  readonly owner: string;
  readonly roles: readonly DiscordRole[];
}

/** A channel's overwrite for one role (type 0) or one member (type 1). */
export interface DiscordOverwrite {
  readonly id: string;
  readonly type: number;
  readonly allow: bigint;
  readonly deny: bigint;
}

export interface DiscordChannel {
  readonly name: string;
  /** The id of the Discord server the channel is in, or "". */
  readonly guild: string;
  readonly overwrites: readonly DiscordOverwrite[];
}

export interface DiscordMember {
  readonly roles: readonly string[];
  /** The member has not passed the server's rules screen. */
  readonly pending: boolean;
}

const ADMINISTRATOR = 1n << 3n;
const VIEW_CHANNEL = 1n << 10n;
const ROLE = 0;
const MEMBER = 1;
const UNKNOWN_CHANNEL = 10003;

const bits = (s: unknown): bigint => (typeof s === "string" && /^\d{1,40}$/.test(s) ? BigInt(s) : 0n);

/** Whether `user`, holding `roles`, may see `channel`, worked out in the order Discord documents. */
export function seesChannel(guild: DiscordGuild, channel: DiscordChannel, user: string, roles: readonly string[]): boolean {
  if (user === guild.owner) return true;
  const granted = new Map(guild.roles.map((r) => [r.id, r.permissions]));
  let p = granted.get(guild.id) ?? 0n;
  for (const r of roles) p |= granted.get(r) ?? 0n;
  if ((p & ADMINISTRATOR) !== 0n) return true;
  const roleOverwrite = (id: string) => channel.overwrites.find((o) => o.type === ROLE && o.id === id);
  const everyone = roleOverwrite(guild.id);
  if (everyone) p = (p & ~everyone.deny) | everyone.allow;
  let allow = 0n;
  let deny = 0n;
  for (const r of roles) {
    const o = roleOverwrite(r);
    if (o) {
      allow |= o.allow;
      deny |= o.deny;
    }
  }
  p = (p & ~deny) | allow;
  const own = channel.overwrites.find((o) => o.type === MEMBER && o.id === user);
  if (own) p = (p & ~own.deny) | own.allow;
  return (p & VIEW_CHANNEL) !== 0n;
}

export class DiscordApi {
  private readonly fetch: Fetch;
  private readonly agent: string;
  /** Discord asked every call to wait until then. */
  private pausedUntil = 0;

  /** `site` goes in the User-Agent Discord asks of every client: the address this server is reached at. */
  constructor(fetch: Fetch = (url, init) => globalThis.fetch(url, init), site = "http://localhost") {
    this.fetch = fetch;
    this.agent = `DiscordBot (${site}, 1)`;
  }

  private async call(url: string, init: RequestInit, again = true): Promise<Response> {
    const wait = this.pausedUntil - Date.now();
    if (wait > WAIT_MOST_MS) throw new DiscordFault("Discord asked this server to wait", false);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    let res: Response;
    try {
      res = await this.fetch(url, { ...init, headers: { "user-agent": this.agent, ...(init.headers as Record<string, string>) }, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new DiscordFault("Discord did not answer", false);
    }
    if (res.status === 429) {
      const body = (await res.json().catch(() => null)) as { retry_after?: unknown } | null;
      const seconds = typeof body?.retry_after === "number" ? body.retry_after : Number(res.headers.get("retry-after") ?? 1);
      this.pausedUntil = Date.now() + Math.min(60_000, Math.max(0, seconds * 1000 || 1000));
      if (again && this.pausedUntil - Date.now() <= WAIT_MOST_MS) return this.call(url, init, false);
      throw new DiscordFault("Discord asked this server to wait", false);
    }
    if (res.status >= 500) throw new DiscordFault(`Discord answered ${res.status}`, false);
    return res;
  }

  private asBot(token: string, path: string): Promise<Response> {
    return this.call(`${API}${path}`, { method: "GET", headers: { authorization: `Bot ${token}` } });
  }

  /** What a bot's call may not go on from: a token Discord does not know, or a server the bot is not in. */
  private async botFault(res: Response): Promise<DiscordFault | null> {
    if (res.status === 401) return new DiscordFault("Discord does not know DiscordBotToken", true);
    if (res.status === 403) return new DiscordFault("the bot is not in the Discord server DiscordGuild names", true);
    if (res.status === 404 && ((await res.clone().json().catch(() => null)) as { code?: unknown } | null)?.code === UNKNOWN_GUILD) return new DiscordFault("DiscordGuild names no Discord server the bot can see", true);
    return null;
  }

  /** Who signed in, for the code their browser came back with. The token Discord gives is used once and handed back. */
  async exchange(clientId: string, secret: string, code: string, redirect: string): Promise<DiscordUser> {
    const form = (fields: Record<string, string>): RequestInit => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: clientId, client_secret: secret, ...fields }).toString() });
    const res = await this.call(TOKEN_URL, form({ grant_type: "authorization_code", code, redirect_uri: redirect }));
    if (res.status === 401) throw new DiscordFault("Discord does not know DiscordClientId with DiscordClientSecret", true);
    const grant = (res.ok ? await res.json().catch(() => null) : null) as { access_token?: unknown } | null;
    if (typeof grant?.access_token !== "string") throw new DiscordFault("Discord did not take the sign-in code", false);
    try {
      const me = await this.call(`${API}/users/@me`, { method: "GET", headers: { authorization: `Bearer ${grant.access_token}` } });
      const user = (me.ok ? await me.json().catch(() => null) : null) as { id?: unknown; username?: unknown; global_name?: unknown } | null;
      if (!snowflake(user?.id)) throw new DiscordFault("Discord did not say who signed in", false);
      const name = typeof user.global_name === "string" && user.global_name !== "" ? user.global_name : typeof user.username === "string" ? user.username : user.id;
      return { id: user.id, name: name.slice(0, 64) };
    } finally {
      void this.call(`${TOKEN_URL}/revoke`, form({ token: grant.access_token })).catch(() => {});
    }
  }

  /** `user` as a member of `guild`, or null for one who is not a member. */
  async member(token: string, guild: string, user: string): Promise<DiscordMember | null> {
    const res = await this.asBot(token, `/guilds/${guild}/members/${user}`);
    const fault = await this.botFault(res);
    if (fault) throw fault;
    if (res.status === 404) return null;
    const m = (res.ok ? await res.json().catch(() => null) : null) as { roles?: unknown; pending?: unknown } | null;
    if (!Array.isArray(m?.roles)) throw new DiscordFault(`Discord answered ${res.status} for a member`, false);
    return { roles: m.roles.filter(snowflake), pending: m.pending === true };
  }

  async guild(token: string, guild: string): Promise<DiscordGuild> {
    const res = await this.asBot(token, `/guilds/${guild}`);
    const fault = await this.botFault(res);
    if (fault) throw fault;
    const g = (res.ok ? await res.json().catch(() => null) : null) as { name?: unknown; owner_id?: unknown; roles?: unknown } | null;
    if (typeof g?.name !== "string") throw new DiscordFault(`Discord answered ${res.status} for the server`, false);
    const listed = Array.isArray(g.roles) ? (g.roles as { id?: unknown; name?: unknown; permissions?: unknown }[]) : [];
    const roles = listed.filter((r) => snowflake(r?.id) && typeof r.name === "string").map((r) => ({ id: r.id as string, name: r.name as string, permissions: bits(r.permissions) }));
    return { id: guild, name: g.name, owner: snowflake(g.owner_id) ? g.owner_id : "", roles };
  }

  /** A channel with its overwrites. A channel the bot cannot read is the host's to mend. */
  async channel(token: string, channel: string): Promise<DiscordChannel> {
    const res = await this.asBot(token, `/channels/${channel}`);
    if (res.status === 401) throw new DiscordFault("Discord does not know DiscordBotToken", true);
    if (res.status === 403) throw new DiscordFault("the bot cannot read the channel DiscordChannel names; give it View Channel there", true);
    const c = (await res.json().catch(() => null)) as { code?: unknown; name?: unknown; guild_id?: unknown; permission_overwrites?: unknown } | null;
    if (res.status === 404 && c?.code === UNKNOWN_CHANNEL) throw new DiscordFault("DiscordChannel names no channel the bot can see", true);
    if (!res.ok || !Array.isArray(c?.permission_overwrites)) throw new DiscordFault(`Discord answered ${res.status} for the channel`, false);
    const listed = c.permission_overwrites as { id?: unknown; type?: unknown; allow?: unknown; deny?: unknown }[];
    const overwrites = listed.filter((o) => snowflake(o?.id) && (o.type === ROLE || o.type === MEMBER)).map((o) => ({ id: o.id as string, type: o.type as number, allow: bits(o.allow), deny: bits(o.deny) }));
    return { name: typeof c.name === "string" ? c.name : channel, guild: snowflake(c.guild_id) ? c.guild_id : "", overwrites };
  }

  /** The name of the application a bot token belongs to. */
  async bot(token: string): Promise<string> {
    const res = await this.asBot(token, "/oauth2/applications/@me");
    if (res.status === 401) throw new DiscordFault("Discord does not know DiscordBotToken", true);
    const a = (res.ok ? await res.json().catch(() => null) : null) as { name?: unknown } | null;
    if (typeof a?.name !== "string") throw new DiscordFault(`Discord answered ${res.status} for the bot`, false);
    return a.name;
  }
}
