// Each world sends its own tribe log lines between ticks.

import type { Bus } from "./events/bus.ts";
import type { Fetch } from "./signin/discord-api.ts";
import type { TribeStore } from "./tribe-store.ts";
import type { Tribes } from "./tribes.ts";

const WEBHOOK = /^https:\/\/(?:(?:canary\.|ptb\.)?discord\.com|discordapp\.com)\/api\/(?:v\d+\/)?webhooks\/(\d+)\/[A-Za-z0-9_-]+$/;
const BATCH_MS = 3000;
const BACKOFF_MAX = 180_000;
const QUEUE_MAX = 200;
const CONTENT_MAX = 2000;

/** Discord refuses a webhook's name that holds "discord" or "clyde". */
export function postName(tribe: string): string {
  return tribe.replace(/discord|clyde/gi, "").replace(/\s+/g, " ").trim() || "Tribe log";
}

export function maskedWebhook(url: string): string {
  const id = WEBHOOK.exec(url)?.[1];
  return id ? `…/webhooks/${id.slice(0, 4)}…/****` : "";
}

interface Queue {
  lines: string[];
  dropped: number;
  due: number;
  backoff: number;
  pending: AbortController | null;
}

function trim(q: Queue): void {
  const excess = q.lines.length - QUEUE_MAX;
  if (excess > 0) {
    q.lines.splice(0, excess);
    q.dropped += excess;
  }
}

function backOff(q: Queue, now: number): void {
  q.backoff = Math.min(BACKOFF_MAX, Math.max(BATCH_MS * 2, q.backoff * 2));
  q.due = Math.max(q.due, now + q.backoff);
}

async function retryWait(response: Response, now: number): Promise<number> {
  const body = await response.json().catch(() => null) as { retry_after?: unknown } | null;
  const seconds = body?.retry_after;
  if (typeof seconds === "number" && Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const header = response.headers.get("Retry-After");
  if (!header) return BATCH_MS;
  const delay = Number(header);
  return Number.isFinite(delay) ? delay * 1000 : Date.parse(header) - now || BATCH_MS;
}

interface DiscordOptions {
  store: TribeStore;
  tribes: Tribes;
  enabled: () => boolean;
  prefix: () => string;
  fetch?: Fetch;
  now?: () => number;
}

export class TribeDiscord {
  private readonly queues = new Map<number, Queue>();
  private readonly options: DiscordOptions;
  private readonly now: () => number;
  private readonly send: Fetch;

  constructor(bus: Bus, options: DiscordOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
    this.send = options.fetch ?? ((url, init) => fetch(url, init));
    bus.on("tribe-discord", "tribe.log", ({ data }) => {
      if (!data.source) this.enqueue(Number(data.team), String(data.text));
    });
  }

  enqueue(team: number, line: string): void {
    if (!this.options.enabled()) return;
    let q = this.queues.get(team);
    if (!q) {
      q = { lines: [], dropped: 0, due: this.now() + BATCH_MS, backoff: 0, pending: null };
      this.queues.set(team, q);
    }
    q.lines.push(`${this.options.prefix()} ${line}`.slice(0, CONTENT_MAX));
    trim(q);
  }

  forget(team: number): void {
    this.queues.get(team)?.pending?.abort();
    this.queues.delete(team);
  }

  clear(): void {
    for (const team of this.queues.keys()) this.forget(team);
  }

  idle(): void {
    if (!this.queues.size) return;
    const now = this.now();
    if (!this.options.enabled()) return this.clear();
    for (const [team, q] of this.queues) {
      if (!q.pending && now >= q.due) void this.post(team, q);
    }
  }

  private async post(team: number, q: Queue): Promise<void> {
    const request = new AbortController();
    q.pending = request;
    let sent: string[] = [];
    let dropped = 0;
    try {
      const tribe = this.options.store.hook(team);
      const id = tribe && WEBHOOK.exec(tribe.webhook)?.[1];
      if (!tribe || !id) {
        this.queues.delete(team);
        return;
      }
      const until = this.options.store.reservePost(id, this.now(), BATCH_MS);
      if (until) {
        q.due = until;
        return;
      }
      dropped = q.dropped;
      let content = dropped ? `${this.options.prefix()} ${dropped} tribe log lines were dropped.` : "";
      let count = 0;
      for (const line of q.lines) {
        if (content && content.length + 1 + line.length > CONTENT_MAX) break;
        content += content ? "\n" + line : line;
        count++;
      }
      sent = q.lines.splice(0, count);
      q.dropped = 0;
      const res = await this.send(tribe.webhook, {
        method: "POST", redirect: "error", headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: postName(tribe.name), content, allowed_mentions: { parse: [] } }),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]),
      });
      if (this.queues.get(team) !== q) return;
      q.due = this.now() + BATCH_MS;
      if (res.ok) {
        q.backoff = 0;
        if (!q.lines.length) this.queues.delete(team);
        return;
      }
      if (res.status === 401 || res.status === 403 || res.status === 404) {
        if (this.options.store.clearHook(team, tribe.webhook)) {
          this.queues.delete(team);
          this.options.tribes.writeLog(team, "Discord refused the tribe log's webhook; it is off.", "discord");
          return;
        }
      } else if (res.status === 400) {
        // Discord will refuse these lines however often they are sent: they count as dropped.
        dropped += sent.length;
        sent = [];
      } else if (res.status === 429) {
        const wait = await retryWait(res, this.now());
        if (this.queues.get(team) !== q) return;
        q.due = this.now() + Math.max(BATCH_MS, wait);
        this.options.store.delayPost(id, q.due);
      } else backOff(q, this.now());
    } catch {
      backOff(q, this.now());
    } finally {
      q.pending = null;
    }
    q.lines = sent.concat(q.lines);
    q.dropped += dropped;
    trim(q);
  }
}
