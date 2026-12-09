// A fake of Discord's webhook API for the tribe log and the server feeds (server/discord/webhook.ts). It records every
// call, keeps the messages it was sent, and answers as Discord does: a POST with wait=true gives the message, a PATCH
// changes one, a DELETE removes one. A test may queue its own answers, which come first.

import type { Host } from "../../server/host.ts";
import type { Fetch } from "../../server/signin/discord-api.ts";

const ADDRESS = /^https:\/\/discord\.com\/api\/v10\/webhooks\/(\d+)\/([A-Za-z0-9_-]+)(?:\/messages\/(\d+))?$/;

export interface WebhookPart {
  field: string;
  name: string;
  type: string;
  bytes: Uint8Array;
}

export interface WebhookCall {
  /** The whole address, with its query. */
  url: string;
  init: RequestInit;
  method: string;
  hook: string;
  message: string;
  query: URLSearchParams;
  /** The JSON payload, or `payload_json` of a multipart body, with "" for a content it did not give. */
  body: Payload & { content: string };
  /** The files of a multipart body. */
  files: WebhookPart[];
  at: number;
}

type Payload = { content?: string; username?: string; flags?: number; allowed_mentions?: unknown; attachments?: unknown[]; [key: string]: unknown };

export interface Message {
  id: string;
  hook: string;
  content: string;
  username: string;
  flags: number;
  files: string[];
}

export class FakeDiscord {
  readonly calls: WebhookCall[] = [];
  readonly messages = new Map<string, Message>();
  /** Answers to give before the fake's own, in order. */
  readonly answers: (() => Response | Promise<Response>)[] = [];
  readonly clock: { ms: number };
  private made = 0;

  constructor(clock = { ms: 0 }) {
    this.clock = clock;
  }

  readonly now = (): number => this.clock.ms;

  readonly fetch: Fetch = async (url, init) => {
    const u = new URL(url);
    const m = ADDRESS.exec(u.origin + u.pathname);
    const method = init.method ?? "GET";
    const { body, files } = await read(init.body);
    this.calls.push({ url, init, method, hook: m?.[1] ?? "", message: m?.[3] ?? "", query: u.searchParams, body: { ...body, content: body.content ?? "" }, files, at: this.clock.ms });
    const queued = this.answers.shift();
    if (queued) return queued();
    if (!m) return Response.json({ message: "Unknown Webhook", code: 10015 }, { status: 404 });
    const [, hook, , message] = m;
    if (method === "POST" && !message) {
      const id = String(1_100_000_000_000_000_000n + BigInt(++this.made));
      const made: Message = { id, hook: hook!, content: body.content ?? "", username: body.username ?? "", flags: body.flags ?? 0, files: files.map((f) => f.name) };
      this.messages.set(id, made);
      return u.searchParams.get("wait") === "true" ? Response.json(made) : new Response(null, { status: 204 });
    }
    const held = message ? this.messages.get(message) : undefined;
    if (!held || held.hook !== hook) return Response.json({ message: "Unknown Message", code: 10008 }, { status: 404 });
    if (method === "DELETE") {
      this.messages.delete(held.id);
      return new Response(null, { status: 204 });
    }
    if (method !== "PATCH") return Response.json({ message: "405: Method Not Allowed", code: 0 }, { status: 405 });
    if (body.content !== undefined) held.content = body.content;
    if (files.length) held.files = files.map((f) => f.name);
    return Response.json(held);
  };

  /** What `HostOptions.discord` takes. */
  get discord(): { fetch: Fetch; now: () => number } {
    return { fetch: this.fetch, now: this.now };
  }

  /** The contents of the posts made, in order. */
  contents(): string[] {
    return this.calls.filter((c) => c.method === "POST").map((c) => c.body.content ?? "");
  }

  /** Moves the clock on, gives each host its time between ticks, and lets the answers arrive. */
  async advance(ms: number, ...hosts: Host[]): Promise<void> {
    this.clock.ms += ms;
    for (const host of hosts) host.idle();
    await settle();
  }
}

/** Lets every answer already given reach whoever waits for it. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) await Bun.sleep(0);
}

async function read(body: RequestInit["body"]): Promise<{ body: Payload; files: WebhookPart[] }> {
  if (body instanceof FormData) {
    const files: WebhookPart[] = [];
    let payload: Payload = {};
    const entries: [string, string | File][] = [];
    body.forEach((value, field) => entries.push([field, value]));
    for (const [field, value] of entries) {
      if (typeof value === "string") {
        if (field === "payload_json") payload = JSON.parse(value) as Payload;
      } else files.push({ field, name: value.name, type: value.type, bytes: new Uint8Array(await value.arrayBuffer()) });
    }
    return { body: payload, files };
  }
  return { body: typeof body === "string" ? (JSON.parse(body) as Payload) : {}, files: [] };
}
