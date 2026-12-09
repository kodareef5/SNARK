// Sends to Discord webhooks for every sink: a tribe's log (server/tribe-discord.ts) or a server feed (feeds.ts). Each sink
// has a queue of lines, posted between ticks in batches. Every world of a cluster shares one send slot per webhook id.

import type { Fetch } from "../signin/discord-api.ts";

const API = "https://discord.com/api/v10";
const WEBHOOK = /^https:\/\/(?:(?:canary\.|ptb\.)?discord\.com|discordapp\.com)\/api\/(?:v\d+\/)?webhooks\/(\d+)\/([A-Za-z0-9_-]+)(?:\?thread_id=(\d{1,20}))?$/;
export const BATCH_MS = 3000;
const BACKOFF_MAX = 180_000;
const QUEUE_MAX = 200;
export const CONTENT_MAX = 2000;
const TIMEOUT_MS = 10_000;
/** 400s in a row, with nothing taken between them, that turn a webhook off. */
export const REFUSALS_MOST = 3;
const LOG_EVERY_MS = 60_000;
/** Names one gathered line holds before another is begun. */
const NAMES_MOST = 50;
/** Posts each sink may make at a stop, within Discord's five a webhook in two seconds. */
const STOP_POSTS = 2;
const WORDS_MAX = 200;
export const SUPPRESS_EMBEDS = 1 << 2;
export const SUPPRESS_NOTIFICATIONS = 1 << 12;

export interface Webhook {
  id: string;
  token: string;
  /** A forum post's or thread's id, or "". */
  thread: string;
}

/** A pasted webhook URL, in any of Discord's forms, or null for anything else. */
export function readWebhook(url: string): Webhook | null {
  const m = WEBHOOK.exec(url);
  return m ? { id: m[1]!, token: m[2]!, thread: m[3] ?? "" } : null;
}

export function maskedWebhook(url: string): string {
  const id = readWebhook(url)?.id;
  return id ? `…/webhooks/${id.slice(0, 4)}…/****` : "";
}

/** Discord refuses a webhook's name that holds "discord" or "clyde". */
export function postName(name: string, fallback: string): string {
  return name.replace(/discord|clyde/gi, "").replace(/\s+/g, " ").trim() || fallback;
}

/** The address of a webhook, or of one of its messages, at the API version this sender speaks. */
export function hookAddress(hook: Webhook, message = "", wait = false): string {
  const query = new URLSearchParams();
  if (wait) query.set("wait", "true");
  if (hook.thread) query.set("thread_id", hook.thread);
  const q = query.toString();
  return `${API}/webhooks/${hook.id}/${hook.token}${message ? `/messages/${message}` : ""}${q ? `?${q}` : ""}`;
}

/** What Discord shows of a post. `flags` replaces the sink's own where it is given. */
export interface Payload {
  content?: string;
  username?: string;
  embeds?: unknown[];
  flags?: number;
}

export interface WebhookFile {
  name: string;
  type: string;
  bytes: Uint8Array;
}

/** What a post, edit or removal came to: the message's id where Discord gave one, or Discord's refusal in words. */
export type Sent = { ok: true; id: string } | { ok: false; status: number; why: string };

/** What a test line's answer says to a person. */
export function testWords(sent: Sent): string {
  return sent.ok ? "Discord took the test line." : `Discord did not take the test line: ${sent.why}`;
}

export interface Sink {
  /** "tribe 4097" or "feed 2": the queue's key, and how the server log names it. */
  readonly key: string;
  /** Flags added to SUPPRESS_EMBEDS on each post. */
  readonly flags: number;
  /** The webhook and the name to post under, read before each post. Null drops what is queued. */
  hook(): { url: string; username: string } | null;
  /** The line a post begins with after `n` lines were dropped. */
  dropped(n: number): string;
  /** Discord refused `url` for good: the sink turns it off if it still has it, and says whether it did. */
  refused(url: string, status: number, words: string): boolean;
}

/** One post per webhook id at a time, across every world of a cluster. */
export interface SendSlots {
  /** 0 where this world may post now, else when it may. */
  reservePost(id: string, now: number, delay: number): number;
  delayPost(id: string, until: number): void;
}

interface Gathered {
  group: string;
  names: string[];
}

type Item = string | Gathered;

interface Direct {
  method: "POST" | "PATCH" | "DELETE";
  message: string;
  payload: Payload;
  files: readonly WebhookFile[];
  wait: boolean;
  done: (sent: Sent) => void;
}

interface Queue {
  sink: Sink;
  items: Item[];
  dropped: number;
  due: number;
  backoff: number;
  pending: AbortController | null;
  direct: Direct[];
  refusals: number;
  /** The webhook the refusals were counted against. */
  url: string;
  loggedAt: number;
}

export interface SenderOptions {
  slots: SendSlots;
  log: (line: string) => void;
  fetch?: Fetch;
  now?: () => number;
}

const render = (item: Item): string => (typeof item === "string" ? item : `${item.group}: ${item.names.join(", ")}.`.slice(0, CONTENT_MAX));

/** Words Discord's refusals say plainly, by Discord's error code. */
const KNOWN: Readonly<Record<number, string>> = {
  10003: "the channel is gone",
  10008: "the message is gone",
  10015: "the webhook is gone",
  50083: "the thread is archived",
  220001: "a forum channel needs a thread link",
  220003: "only a forum channel's webhook may start a thread",
};

const UNKNOWN_MESSAGE = 10008;

const clean = (text: string): string => text.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, WORDS_MAX);

/** The first message of a JSON error's nested field errors, as Discord gives them for an invalid form. */
function fieldError(errors: unknown): string {
  if (!errors || typeof errors !== "object") return "";
  const own = (errors as { _errors?: { message?: unknown }[] })._errors?.[0]?.message;
  if (typeof own === "string") return own;
  for (const value of Object.values(errors)) {
    const found = fieldError(value);
    if (found) return found;
  }
  return "";
}

interface Refusal {
  /** What Discord said, for the server log. */
  said: string;
  /** What Discord said in plain words, for a person. */
  words: string;
  /** Discord's error code, or 0. */
  code: number;
  retry: number;
}

async function refusal(res: Response, now: number): Promise<Refusal> {
  const body = (await res.json().catch(() => null)) as { message?: unknown; code?: unknown; errors?: unknown; retry_after?: unknown } | null;
  const message = typeof body?.message === "string" ? body.message : "";
  const field = fieldError(body?.errors);
  const code = typeof body?.code === "number" ? body.code : 0;
  const said = clean(`${message}${field ? `: ${field}` : ""}${code ? ` (${code})` : ""}`) || `Discord answered ${res.status}`;
  const words = clean(KNOWN[code] ?? (field || message)) || `Discord answered ${res.status}`;
  let retry = BATCH_MS;
  if (typeof body?.retry_after === "number" && Number.isFinite(body.retry_after) && body.retry_after >= 0) retry = body.retry_after * 1000;
  else {
    const header = res.headers.get("Retry-After");
    const delay = Number(header);
    if (header) retry = Number.isFinite(delay) ? delay * 1000 : Date.parse(header) - now || BATCH_MS;
  }
  return { said, words, code, retry };
}

/** A request's body: JSON, or with files the form Discord takes, its payload in `payload_json`. */
function bodyOf(payload: Payload & { allowed_mentions: { parse: string[] } }, files: readonly WebhookFile[]): { body: string | FormData; headers: Record<string, string> } {
  if (files.length === 0) return { body: JSON.stringify(payload), headers: { "content-type": "application/json" } };
  const form = new FormData();
  form.append("payload_json", JSON.stringify({ ...payload, attachments: files.map((f, id) => ({ id, filename: f.name })) }));
  files.forEach((f, i) => form.append(`files[${i}]`, new Blob([f.bytes], { type: f.type }), f.name));
  return { body: form, headers: {} };
}

export class WebhookSender {
  private readonly queues = new Map<string, Queue>();
  private readonly inflight = new Set<Promise<unknown>>();
  private readonly o: SenderOptions;
  private readonly now: () => number;
  private readonly send: Fetch;
  private stopped = false;
  private flushing: Promise<void> | null = null;

  constructor(o: SenderOptions) {
    this.o = o;
    this.now = o.now ?? Date.now;
    this.send = o.fetch ?? ((url, init) => fetch(url, init));
  }

  /** Queues a line for the next batch. */
  add(sink: Sink, line: string): void {
    const q = this.queue(sink);
    if (!q) return;
    q.items.push(line.slice(0, CONTENT_MAX));
    this.trim(q);
  }

  /** Adds a name to the batch's line of `group`, as in "Joined: Ada, Bo.". */
  gather(sink: Sink, group: string, name: string): void {
    const q = this.queue(sink);
    if (!q) return;
    const line = q.items.findLast((item): item is Gathered => typeof item !== "string" && item.group === group);
    if (line && line.names.length < NAMES_MOST) line.names.push(name);
    else q.items.push({ group, names: [name] });
    this.trim(q);
  }

  /** Posts once, ahead of the batch. With `wait`, Discord answers the message's id. */
  post(sink: Sink, payload: Payload, o: { wait?: boolean; files?: readonly WebhookFile[] } = {}): Promise<Sent> {
    return this.direct(sink, { method: "POST", message: "", payload, files: o.files ?? [], wait: o.wait ?? false });
  }

  /** Changes a message the webhook posted. */
  edit(sink: Sink, message: string, payload: Payload, files: readonly WebhookFile[] = []): Promise<Sent> {
    return this.direct(sink, { method: "PATCH", message, payload, files, wait: false });
  }

  /** Deletes a message the webhook posted. */
  remove(sink: Sink, message: string): Promise<Sent> {
    return this.direct(sink, { method: "DELETE", message, payload: {}, files: [], wait: false });
  }

  /** Drops what a sink has queued. A post on its way is let go, and what it was answered changes nothing. */
  forget(key: string): void {
    const q = this.queues.get(key);
    if (!q) return;
    q.pending?.abort();
    this.queues.delete(key);
    for (const d of q.direct) d.done({ ok: false, status: 0, why: "It was called off." });
  }

  /** Forgets every sink whose key begins with `prefix`. */
  forgetAll(prefix: string): void {
    for (const key of [...this.queues.keys()]) if (key.startsWith(prefix)) this.forget(key);
  }

  /** Between ticks: posts each queue that is due. */
  idle(): void {
    if (this.stopped || this.queues.size === 0) return;
    const now = this.now();
    for (const q of this.queues.values()) if (!q.pending && now >= q.due) this.track(this.next(q));
  }

  /**
   * Sends what is queued at a stop, a post or two a sink, and settles once each is answered or `ms` have passed. It reads
   * every webhook before it returns, so the stores may close at once. Nothing after it changes a store.
   */
  flush(ms: number): Promise<void> {
    if (this.flushing) return this.flushing;
    this.stopped = true;
    this.flushing = this.sendLast(ms);
    return this.flushing;
  }

  private sendLast(ms: number): Promise<void> {
    const end = AbortSignal.timeout(ms);
    for (const q of this.queues.values()) {
      for (const d of q.direct) d.done({ ok: false, status: 0, why: "The server stopped." });
      let hook: ReturnType<Sink["hook"]> = null;
      try {
        hook = q.sink.hook();
      } catch {
        continue;
      }
      const web = hook && readWebhook(hook.url);
      if (!hook || !web) continue;
      for (let n = 0; n < STOP_POSTS && (q.items.length > 0 || q.dropped > 0); n++) {
        const { content } = this.take(q);
        const { body, headers } = bodyOf({ username: hook.username, content, allowed_mentions: { parse: [] }, flags: SUPPRESS_EMBEDS | q.sink.flags }, []);
        this.track(this.send(hookAddress(web), { method: "POST", redirect: "error", headers, body, signal: end }).then(
          (res) => (res.ok ? undefined : refusal(res, this.now()).then((r) => this.failed(q, res.status, r.said))),
          (err: unknown) => this.failed(q, 0, err),
        ));
      }
    }
    this.queues.clear();
    if (this.inflight.size === 0) return Promise.resolve();
    return new Promise((done) => {
      const timer = setTimeout(done, ms);
      void Promise.allSettled([...this.inflight]).then(() => {
        clearTimeout(timer);
        done();
      });
    });
  }

  private track(p: Promise<unknown>): void {
    this.inflight.add(p);
    void p.finally(() => this.inflight.delete(p));
  }

  private queue(sink: Sink): Queue | null {
    if (this.stopped) return null;
    let q = this.queues.get(sink.key);
    if (!q) {
      q = { sink, items: [], dropped: 0, due: this.now() + BATCH_MS, backoff: 0, pending: null, direct: [], refusals: 0, url: "", loggedAt: -LOG_EVERY_MS };
      this.queues.set(sink.key, q);
    }
    q.sink = sink;
    return q;
  }

  private direct(sink: Sink, d: Omit<Direct, "done">): Promise<Sent> {
    return new Promise((done) => {
      const q = this.queue(sink);
      if (!q) return done({ ok: false, status: 0, why: "The server is stopping." });
      q.direct.push({ ...d, done });
      // A post of its own waits for no batch, only for a backoff.
      if (q.backoff === 0) q.due = Math.min(q.due, this.now());
    });
  }

  private trim(q: Queue): void {
    const excess = q.items.length - QUEUE_MAX;
    if (excess <= 0) return;
    for (const item of q.items.splice(0, excess)) q.dropped += typeof item === "string" ? 1 : item.names.length;
  }

  /** The next batch's text, its items taken from the queue. */
  private take(q: Queue): { content: string; taken: Item[]; dropped: number } {
    const dropped = q.dropped;
    let content = dropped ? q.sink.dropped(dropped) : "";
    let count = 0;
    for (const item of q.items) {
      const line = render(item);
      if (content && content.length + 1 + line.length > CONTENT_MAX) break;
      content += content ? "\n" + line : line;
      count++;
    }
    q.dropped = 0;
    return { content, taken: q.items.splice(0, count), dropped };
  }

  private backOff(q: Queue): void {
    q.backoff = Math.min(BACKOFF_MAX, Math.max(BATCH_MS * 2, q.backoff * 2));
    q.due = Math.max(q.due, this.now() + q.backoff);
  }

  /** Says in the server log what failed, at most once a minute a sink. Never the address, which holds the token. */
  private failed(q: Queue, status: number, said: unknown): void {
    const now = this.now();
    if (now - q.loggedAt < LOG_EVERY_MS) return;
    q.loggedAt = now;
    const why = status ? `${status}, ${String(said)}` : `Discord did not answer${said instanceof Error && /^\w+$/.test(said.name) ? ` (${said.name})` : ""}`;
    this.o.log(`discord: a post for ${q.sink.key} failed: ${why}`);
  }

  private drop(q: Queue, why: string): void {
    if (this.queues.get(q.sink.key) === q) this.queues.delete(q.sink.key);
    for (const d of q.direct.splice(0)) d.done({ ok: false, status: 0, why });
  }

  /** Builds the request a queue sends next: its own post first, else a batch. Null where it has nothing to send. */
  private request(q: Queue, web: Webhook, username: string): { url: string; init: RequestInit; direct?: Direct; taken: Item[]; dropped: number } | null {
    const direct = q.direct.shift();
    if (direct) {
      const base = { ...direct.payload, allowed_mentions: { parse: [] } };
      // An edit keeps the message's name and flags unless it gives its own.
      const payload = direct.method === "DELETE" ? null : direct.method === "PATCH" ? base : { username, ...base, flags: direct.payload.flags ?? SUPPRESS_EMBEDS | q.sink.flags };
      const sent = payload ? bodyOf(payload, direct.files) : null;
      return { url: hookAddress(web, direct.message, direct.wait), init: { method: direct.method, ...(sent ? { headers: sent.headers, body: sent.body } : {}) }, direct, taken: [], dropped: 0 };
    }
    const batch = this.take(q);
    if (!batch.content) return null;
    const sent = bodyOf({ username, content: batch.content, allowed_mentions: { parse: [] }, flags: SUPPRESS_EMBEDS | q.sink.flags }, []);
    return { url: hookAddress(web), init: { method: "POST", headers: sent.headers, body: sent.body }, taken: batch.taken, dropped: batch.dropped };
  }

  private async next(q: Queue): Promise<void> {
    const key = q.sink.key;
    const pending = new AbortController();
    q.pending = pending;
    let taken: Item[] = [];
    let dropped = 0;
    let direct: Direct | undefined;
    try {
      const hook = q.sink.hook();
      const web = hook && readWebhook(hook.url);
      if (!hook || !web) return this.drop(q, "There is no webhook.");
      if (hook.url !== q.url) [q.url, q.refusals] = [hook.url, 0];
      if (!q.direct.length && !q.items.length && !q.dropped) return this.drop(q, "");
      const until = this.o.slots.reservePost(web.id, this.now(), BATCH_MS);
      if (until) {
        q.due = until;
        return;
      }
      const made = this.request(q, web, hook.username);
      if (!made) return this.drop(q, "");
      ({ taken, dropped, direct } = made);
      const res = await this.send(made.url, { ...made.init, redirect: "error", signal: AbortSignal.any([pending.signal, AbortSignal.timeout(TIMEOUT_MS)]) });
      if (this.queues.get(key) !== q || this.stopped) {
        direct?.done(res.ok ? { ok: true, id: "" } : { ok: false, status: res.status, why: `Discord answered ${res.status}` });
        return;
      }
      q.due = this.now() + BATCH_MS;
      if (res.ok) {
        q.backoff = 0;
        q.refusals = 0;
        if (direct) {
          const message = direct.wait || direct.method === "PATCH" ? ((await res.json().catch(() => null)) as { id?: unknown } | null) : null;
          direct.done({ ok: true, id: typeof message?.id === "string" ? message.id : direct.message });
        }
        if (!q.items.length && !q.direct.length && !q.dropped && this.queues.get(key) === q) this.queues.delete(key);
        return;
      }
      const r = await refusal(res, this.now());
      if (this.queues.get(key) !== q || this.stopped) {
        direct?.done({ ok: false, status: res.status, why: r.words });
        return;
      }
      this.failed(q, res.status, r.said);
      if (res.status === 429) {
        q.due = this.now() + Math.max(BATCH_MS, r.retry);
        this.o.slots.delayPost(web.id, q.due);
        // Held, not refused: the same post goes again when Discord allows it.
        if (direct) q.direct.unshift(direct);
      } else {
        direct?.done({ ok: false, status: res.status, why: r.words });
        // A message that is gone says nothing of the webhook.
        if (res.status === 401 || res.status === 403 || (res.status === 404 && r.code !== UNKNOWN_MESSAGE)) {
          if (q.sink.refused(hook.url, res.status, r.words)) return this.drop(q, r.words);
        } else if (res.status === 400) {
          // Discord would refuse these lines however often they went, so they count as dropped.
          dropped += taken.length;
          taken = [];
          this.backOff(q);
          if (++q.refusals >= REFUSALS_MOST) {
            q.refusals = 0;
            if (q.sink.refused(hook.url, res.status, r.words)) return this.drop(q, r.words);
          }
        } else this.backOff(q);
      }
    } catch (err) {
      direct?.done({ ok: false, status: 0, why: "Discord did not answer." });
      if (this.queues.get(key) === q && !this.stopped) {
        this.backOff(q);
        this.failed(q, 0, err);
      }
    } finally {
      q.pending = null;
    }
    q.items = taken.concat(q.items);
    q.dropped += dropped;
    this.trim(q);
  }
}
