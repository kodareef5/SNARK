import { needStatus } from "../shared/autopilot/worker.ts";
// Monitors judge the moment, each its own concern, and raise signals; none of them moves the body. The arbiter (in
// runtime.ts) decides what a signal does.

import type { Belief } from "./belief.ts";

export interface Signal {
  kind: "danger" | "critical" | "need" | "addressed" | "overheard" | "noticed";
  /** 0 (ignorable) to 1 (act now). */
  urgency: number;
  /** An entity id it is about, if there is one. */
  about?: string;
  /** A world yaw it comes from, for things heard and not seen. */
  yaw?: number;
  detail: Record<string, unknown>;
}

export interface MonitorContext {
  name: string;
  /** Names whose instructions the character follows, beyond anyone who addresses it by name. */
  owners: string[];
}

export type Monitor = (b: Belief, ctx: MonitorContext) => Signal[];

/** Hostile creatures seen near and closing, being hurt, and hunters heard but not seen. */
export const threat: Monitor = (b) => {
  const out: Signal[] = [];
  for (const t of b.find((r) => (r.kind === "creature" || r.kind === "player") && r.disposition === "hostile" && b.age(r.seen) < 3000)) {
    const d = b.distance(t.pos);
    if (d > 25 || (b.pos[1] - t.pos[1] > 5 && !t.tags?.includes("flyer") && t.kind === "creature")) continue;
    let u = Math.max(0, Math.min(1, (25 - d) / 20));
    if (t.tags?.includes("hunting")) u = Math.min(1, u + 0.3);
    out.push({ kind: "danger", urgency: u, about: t.id, detail: { type: t.type, distance: Math.round(d * 10) / 10, hunting: !!t.tags?.includes("hunting") } });
  }
  // Being hurt is danger, unless what did it is known to be gone (dead, used up) since.
  // Only blows and shots count: drowning, cold or a fall is the body's trouble, not something to run from.
  const hurt = b.since(b.now - 2000, "hurt").filter((e) => (e.data.kind === "melee" || e.data.kind === "projectile") && (typeof e.data.by !== "string" || b.things.has(e.data.by) || b.dangers.has(e.data.by)));
  if (hurt.length) {
    const by = hurt.at(-1)!.data.by;
    out.push({ kind: "danger", urgency: 1, ...(typeof by === "string" ? { about: by } : {}), detail: { hurt: hurt.reduce((n, e) => n + Number(e.data.amount), 0) } });
  }
  for (const h of b.heard) {
    if (b.now - h.t > 2000 || h.kind !== "creature" || h.loudness < 0.4) continue;
    out.push({ kind: "danger", urgency: 0.4 + h.loudness * 0.3, yaw: h.yaw, detail: { heard: h.what ?? "something", loudness: h.loudness } });
  }
  return out;
};

/** The body's own state: hurt badly, carrying too much, hungry. */
export const body: Monitor = (b) => {
  const out: Signal[] = [];
  if (!b.self) return out;
  if (b.vital("health") < 0.35) out.push({ kind: "critical", urgency: 0.9, detail: { health: b.vital("health") } });
  if (b.weightFraction() > 0.9) out.push({ kind: "need", urgency: 0.5, detail: { need: "unload", weight: b.weightFraction() } });
  if (needStatus(b.vital("food"), "auto")) out.push({ kind: "need", urgency: 0.4, detail: { need: "eat" } });
  if (needStatus(b.vital("water"), "auto")) out.push({ kind: "need", urgency: 0.5, detail: { need: "drink" } });
  return out;
};

/** Lines in the chats the character reads: said to it (by its name, or by someone whose word it follows), or only
 * overheard (said to everyone, or to someone else: a call for help, a question, news), which a player reads too. Its own
 * lines, coming back to it, are neither. */
export const social: Monitor = (b, ctx) => {
  const out: Signal[] = [];
  const me = ctx.name.toLowerCase();
  const named = new RegExp(`(^|[^a-z0-9])${me.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`, "i");
  for (const l of b.chat) {
    if (l.read) continue;
    l.read = true;
    if (l.from.toLowerCase() === me) continue;
    // The claims list already records routine tribe job updates.
    if (l.channel === "group" && /^(on it|done|stuck):\s/i.test(l.text.trim())) continue;
    const owner = ctx.owners.some((o) => o.toLowerCase() === l.from.toLowerCase());
    // Spoken close by, by an owner, it is said to the character even without its name (as one speaks to a companion).
    const near = l.channel === "voice" && (l.voice?.distance ?? 99) <= 15;
    const detail = { from: l.from, text: l.text, channel: l.channel, owner, ...(l.from_id ? { from_id: l.from_id } : {}), ...(l.voice ? { voice: l.voice } : {}) };
    if (named.test(l.text) || (owner && (l.channel !== "voice" || near))) out.push({ kind: "addressed", urgency: owner ? 0.8 : 0.6, detail });
    else out.push({ kind: "overheard", urgency: 0.3, detail });
  }
  return out;
};

export const MONITORS: Monitor[] = [threat, body, social];
