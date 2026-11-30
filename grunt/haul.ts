// Moving things between containers: looting bodies, stashing the bag, emptying a harvester into a vault, sorting vaults,
// moving a base's stores to another. Each is trips of the same few moves: walk to a container, open it, "transfer all"
// with a filter (the inventory screen's own, through the protocol), walk to the next, put down what was picked up. A
// trip ends when the character can carry no more or the container is empty; a destination full goes on to the next.

import type { Remembered } from "./belief.ts";
import type { Run } from "./body.ts";
import type { Slot, Vec3 } from "./protocol.ts";
import type { SkillContext, SkillResult } from "./skills.ts";

export interface Filter {
  items?: string[];
  kinds?: string[];
}

type Moved = Record<string, number>;
const OPEN_REACH = 3.2;
const add = (into: Moved, more: Moved) => {
  for (const [k, v] of Object.entries(more)) into[k] = (into[k] ?? 0) + v;
  return into;
};
const said = (m: Moved) => Object.entries(m).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`).join(", ") || "nothing";

/** Storage containers near a point, tribe-owned first. Skips corpses, dropped bags and other tribes' boxes. */
export function stores(b: SkillContext["belief"], near: Vec3 = b.pos, radius = 60): Remembered[] {
  const keeps = (t: Remembered) => t.kind === "container" && t.type !== "corpse" && t.type !== "bag" && t.disposition !== "neutral" && t.disposition !== "hostile";
  const found = b.find((t) => keeps(t) && Math.hypot(t.pos[0] - near[0], t.pos[2] - near[2]) <= radius);
  return [...found.filter((t) => t.disposition === "own"), ...found.filter((t) => t.disposition !== "own")];
}

/** A container's type, name and position for a result. Memory keys facts by position, not id. */
export const placeOf = (t: Remembered) => ({ id: t.id, type: t.type, ...(t.name ? { name: t.name } : {}), x: Math.round(t.pos[0] * 10) / 10, z: Math.round(t.pos[2] * 10) / 10 });

/** A container by id, or by name ("stone vault"), or the nearest whose name has the word. */
export function resolve(b: SkillContext["belief"], what: unknown): Remembered | null {
  if (typeof what !== "string") return null;
  const byId = b.things.get(what);
  if (byId) return byId;
  const w = what.toLowerCase();
  return b.find((t) => (t.kind === "container" || !!t.tags?.includes("inventory")) && !!t.name && t.name.toLowerCase().includes(w))[0] ?? null;
}

/** Why an open failed: could not reach it, or the game refused (with its code). */
export type Opened = { ok: true } | { ok: false; why: "unreachable" | "refused"; code?: string };

/** Walks to a container or creature inventory, opens it and waits for its contents. Returns why on failure. */
export function* tryOpen(ctx: SkillContext, id: string): Run<Opened> {
  const b = ctx.belief;
  if (b.inventory?.open?.id === id) return { ok: true };
  const target = () => b.things.get(id)?.pos ?? null;
  // Each approach gives up after 30 s.
  const within = (ms: number) => { const end = b.now + ms; return () => b.now > end; };
  if (!b.self?.status.includes("overloaded")) {
    const r = yield* ctx.body.goTo(target, 2, { ignore: id, until: within(30_000) });
    const pos = target();
    if (r !== "arrived" && pos && b.distance(pos) < 15) yield* ctx.body.walkTo(target, 2, { ignore: id, until: within(15_000) });
  }
  const pos = target();
  if (!pos) return { ok: false, why: "unreachable" };
  const at = b.now;
  const open = () => ctx.body.perform({ control: "interact", target: id, verb: "open" }, `open ${id}`, 15_000);
  // A box can be opened from beside it even when the character cannot take a step.
  let outcome = b.distance(pos) <= OPEN_REACH ? yield* open() : undefined;
  // Some games require the target to be under the crosshair before they accept open.
  if (outcome?.code === "out_of_reach" && (yield* ctx.body.face(id))) outcome = yield* open();
  // Not reached, or out of sight: the box may be inside a closed hut. Swing the nearest door by it, step in and try
  // again. A door that was open is shut by the first swing, so a second swing is tried too.
  const door = outcome?.status !== "completed" && (!outcome || outcome.code === "blocked" || /out of sight|too far|in the way/.test(String(outcome.detail?.reason ?? ""))) ? doorBy(b, pos) : undefined;
  for (let tries = 0; door && tries < 2 && outcome?.status !== "completed"; tries++) {
    yield* ctx.body.goTo(() => door.pos, 2.5, { ignore: door.id, until: within(30_000) });
    yield* swing(ctx, door.id);
    yield* ctx.body.walkTo(target, 1.8, { ignore: id, until: within(15_000) });
    if (b.distance(pos) <= OPEN_REACH) outcome = yield* open();
  }
  if (!outcome) return { ok: false, why: "unreachable" };
  const refused = (): Opened => ({ ok: false, why: "refused", ...(outcome?.code ? { code: outcome.code } : {}) });
  if (outcome?.status !== "completed") return refused();
  yield { until: () => b.inventoryAt > at && b.inventory?.open?.id === id, ms: 2000 };
  return b.inventory?.open?.id === id ? { ok: true } : refused();
}

/** Swings a door. The game's open of a door also marks it as the open container: that is cleared at once. */
export function* swing(ctx: SkillContext, door: string): Run<void> {
  yield* ctx.body.perform({ control: "interact", target: door, verb: "open" }, `swing door ${door}`, 10_000);
  ctx.body.act([{ control: "interact", target: door, verb: "close" }], "forget the door as open");
}

/** The nearest door of the tribe's within 8 m of a point. */
function doorBy(b: SkillContext["belief"], at: Vec3): Remembered | undefined {
  return b.find((t) => /^door_/.test(t.type) && t.disposition === "own" && Math.hypot(t.pos[0] - at[0], t.pos[2] - at[2]) <= 8)
    .sort((x, y) => Math.hypot(x.pos[0] - at[0], x.pos[2] - at[2]) - Math.hypot(y.pos[0] - at[0], y.pos[2] - at[2]))[0];
}

export function* openUp(ctx: SkillContext, id: string): Run<boolean> {
  return (yield* tryOpen(ctx, id)).ok;
}

/** "Transfer all" between the bag and the open container, and a fresh look at both after. */
export function* transfer(ctx: SkillContext, from: "self" | "open", f: Filter, keep?: Record<string, number>): Run<{ moved: Moved; reason: string | null }> {
  const b = ctx.belief;
  const [o] = yield* ctx.body.settle(ctx.body.act([{ control: "items", op: "transfer", from, to: from === "self" ? "open" : "self", ...(f.items ? { items: f.items } : {}), ...(f.kinds ? { kinds: f.kinds } : {}), ...(keep ? { keep } : {}) }], `transfer ${from === "self" ? "in" : "out"}`), 30_000);
  const at = b.now;
  yield { until: () => b.inventoryAt > at, ms: 1500 };
  const d = (o?.detail ?? {}) as { moved?: Moved; reason?: string | null };
  return { moved: d.moved ?? {}, reason: d.reason ?? (o?.status === "completed" ? null : (o?.code ?? "failed")) };
}

const matches = (s: Slot, f: Filter) => (!f.items || f.items.includes(s.item)) && (!f.kinds || (!!s.kind && f.kinds.includes(s.kind)));

/** Carries what matches out of one container into others, trip after trip, until the source has none left, the
 * destinations are full, or a trip moves nothing. */
export function* haul(ctx: SkillContext, source: string, dests: string[], f: Filter): Run<{ moved: Moved; trips: number; left: boolean; why?: string }> {
  const b = ctx.belief;
  const moved: Moved = {};
  let trips = 0;
  for (; trips < 40; trips++) {
    if (!(yield* openUp(ctx, source))) return { moved, trips, left: true, why: `I can't get at ${source}` };
    const there = (b.inventory?.open?.slots ?? []).filter((s) => matches(s, f));
    if (!there.length) return { moved, trips, left: false };
    // What the bag held of these before: kept back when putting down, so the character's own things stay with it.
    const before = Object.fromEntries([...new Set(there.map((s) => s.item))].map((i) => [i, b.count(i)]));
    const took = yield* transfer(ctx, "open", f);
    if (!Object.keys(took.moved).length) return { moved, trips, left: true, why: took.reason === "weight" ? "I'm carrying too much to take any" : `nothing would come out (${took.reason ?? "?"})` };
    const picked = Object.keys(took.moved);
    let pending = true;
    for (const d of dests) {
      if (!(yield* openUp(ctx, d))) continue;
      const put = yield* transfer(ctx, "self", { items: picked }, before);
      add(moved, put.moved);
      if (picked.every((i) => b.count(i) <= (before[i] ?? 0))) {
        pending = false;
        break;
      }
    }
    if (pending) return { moved, trips: trips + 1, left: true, why: "every place to put it is full" };
    if (took.reason !== "weight" && took.reason !== "full") return { moved, trips: trips + 1, left: false };
  }
  return { moved, trips, left: true, why: "too many trips" };
}

// --- The skills -------------------------------------------------------------------------------------------------

/** Loot: bodies (and any container named) into the bag, as much as it can carry. */
export function* loot(ctx: SkillContext, args: Record<string, unknown>): Run<SkillResult> {
  const b = ctx.belief;
  const f: Filter = { ...(Array.isArray(args.items) ? { items: args.items as string[] } : {}), ...(Array.isArray(args.kinds) ? { kinds: args.kinds as string[] } : {}) };
  const one = resolve(b, args.target);
  if (args.target && !one) return { status: "blocked", summary: `I cannot find ${args.target} to loot`, data: { got: {}, reason: "unknown_target" } };
  const bodies = () => b.find((t) => t.type === "corpse" && b.distance(t.pos) < 60);
  // A kill this moment: its body comes into view a moment later.
  if (!one && !bodies().length) yield { until: () => bodies().length > 0, ms: 1500 };
  const targets = one ? [one] : bodies();
  if (!targets.length) return { status: "done", summary: "nothing to loot about" };
  const got: Moved = {};
  for (const t of targets) {
    const opened = yield* tryOpen(ctx, t.id);
    if (!opened.ok) {
      if (one) return { status: "blocked", summary: `I could not open ${t.name ?? t.type} ${t.id}${opened.code ? ` (${opened.code})` : ""}`, data: { got, from: placeOf(t), reason: opened.why, ...(opened.code ? { code: opened.code } : {}) } };
      continue;
    }
    // `counts` takes only that many of each item and leaves the rest in the container.
    const counts = args.counts && typeof args.counts === "object" ? (args.counts as Record<string, number>) : null;
    const inBox = (item: string) => (b.inventory?.open?.slots ?? []).filter((x) => x.item === item).reduce((n, x) => n + x.count, 0);
    const leave = counts ? Object.fromEntries(Object.entries(counts).map(([item, n]) => [item, Math.max(0, inBox(item) - n)])) : undefined;
    const r = yield* transfer(ctx, "open", counts ? { items: Object.keys(counts) } : f, leave);
    add(got, r.moved);
    if (r.reason === "weight" || r.reason === "full") return { status: "blocked", summary: `my bag is full; looted ${said(got)}`, data: { got, from: placeOf(t), reason: "weight" } };
    if (one && r.reason) return { status: "blocked", summary: `looted ${said(got)} before the transfer stopped (${r.reason})`, data: { got, from: placeOf(t), reason: r.reason } };
  }
  if (one) {
    const target = `${one.name ?? one.type} ${one.id}`;
    if (!Object.keys(got).length && (f.items?.length || f.kinds?.length)) {
      return { status: "blocked", summary: `I found none of the requested items in ${target}`, data: { got, from: placeOf(one), reason: "empty" } };
    }
    return { status: "done", summary: `looted ${said(got)} from ${target}`, data: { got, from: placeOf(one) } };
  }
  return { status: "done", summary: `looted ${said(got)} from ${targets.length} ${targets.length > 1 ? "bodies" : "body"}`, data: { got } };
}

/** Stash: the bag's things into a container (by default resources, food and pieces; never the tools in use). */
export function* stash(ctx: SkillContext, args: Record<string, unknown>): Run<SkillResult> {
  const b = ctx.belief;
  const to = resolve(b, args.to) ?? stores(b)[0];
  if (!to) return { status: "failed", summary: "no tribe box or vault nearby" };
  const f: Filter = Array.isArray(args.items) ? { items: args.items as string[] } : { kinds: Array.isArray(args.kinds) ? (args.kinds as string[]) : ["resource", "food", "structure"] };
  const keep = args.keep && typeof args.keep === "object" ? (args.keep as Record<string, number>) : undefined;
  const store = placeOf(to), label = to.name ?? to.id;
  const opened = yield* tryOpen(ctx, to.id);
  if (!opened.ok) {
    const distance = b.distance(to.pos);
    if (b.self?.status.includes("overloaded") && distance > OPEN_REACH) {
      return { status: "blocked", summary: `I carry too much to walk ${Math.round(distance)} m to ${label}. Put some cargo down here first.`, data: { to: store, moved: {}, reason: "weight" } };
    }
    const why = opened.why === "refused" ? `${label} refused to open${opened.code ? ` (${opened.code})` : ""}` : `I can't get to ${label}`;
    return { status: "blocked", summary: why, data: { to: store, moved: {}, reason: opened.why, ...(opened.code ? { code: opened.code } : {}) } };
  }
  const r = yield* transfer(ctx, "self", f, keep);
  // A transfer that moved nothing is not a delivery.
  const none = !Object.values(r.moved).some((n) => n > 0);
  const reason = r.reason ?? (none ? "nothing" : null);
  return { status: reason ? "blocked" : "done", summary: `put ${said(r.moved)} in ${label}${reason ? ` (${reason === "nothing" ? "nothing to move" : reason})` : ""}`, data: { to: store, moved: r.moved, ...(reason ? { reason } : {}) } };
}

/** Opens a container and returns what it holds. Memory records the contents. */
export function* peek(ctx: SkillContext, args: Record<string, unknown>): Run<SkillResult> {
  const b = ctx.belief;
  const it = resolve(b, args.target);
  if (!it) return { status: "blocked", summary: `cannot find ${String(args.target)}`, data: { reason: "unknown_target" } };
  const opened = yield* tryOpen(ctx, it.id);
  if (!opened.ok) return { status: "blocked", summary: `${it.name ?? it.type} ${it.id} ${opened.why === "refused" ? "refused to open" : "is out of reach"}`, data: { store: placeOf(it), reason: opened.why, ...(opened.code ? { code: opened.code } : {}) } };
  const holds: Moved = {};
  for (const s of b.inventory?.open?.slots ?? []) holds[s.item] = (holds[s.item] ?? 0) + s.count;
  return { status: "done", summary: `${it.name ?? it.type} ${it.id} holds ${said(holds)}`, data: { store: placeOf(it), holds } };
}

/** Lights a station (forge, fire) or puts it out. Lighting needs fuel in it. */
export function* light(ctx: SkillContext, args: Record<string, unknown>): Run<SkillResult> {
  const b = ctx.belief;
  const it = resolve(b, args.target);
  if (!it) return { status: "blocked", summary: `cannot find ${String(args.target)}`, data: { reason: "unknown_target" } };
  const verb = args.out === true ? "put_out" : "light", want = verb === "light" ? "lit" : "out";
  const state = () => b.things.get(it.id)?.tags?.find((t) => t === "lit" || t === "out");
  if (state() === want) return { status: "done", summary: `the ${it.type} is already ${want}`, data: { station: placeOf(it), state: want } };
  // Same approach as opening a box: a route, then a short walk, then face it if the game says it is out of reach.
  const target = () => b.things.get(it.id)?.pos ?? null;
  const r = yield* ctx.body.goTo(target, 2, { ignore: it.id });
  if (r !== "arrived" && b.distance(it.pos) < 15) yield* ctx.body.walkTo(target, 2, { ignore: it.id });
  if (b.distance(it.pos) > OPEN_REACH) return { status: "blocked", summary: `I can't get to the ${it.type}`, data: { station: placeOf(it), reason: "unreachable" } };
  const act = () => ctx.body.perform({ control: "interact", target: it.id, verb }, `${verb} ${it.id}`, 15_000);
  let o = yield* act();
  if (o?.code === "out_of_reach" && (yield* ctx.body.face(it.id))) o = yield* act();
  if (o?.status !== "completed") {
    const why = String(o?.detail?.reason ?? o?.code ?? "no answer from the game");
    return { status: "blocked", summary: `the ${it.type} did not ${verb === "light" ? "light" : "go out"}: ${why}`, data: { station: placeOf(it), reason: "refused", ...(o?.code ? { code: o.code } : {}), why } };
  }
  yield { until: () => state() === want, ms: 2000 };
  return { status: "done", summary: `the ${it.type} is ${want}`, data: { station: placeOf(it), state: want } };
}

/** Empty: everything (or what matches) out of a container or a carrying creature (a harvester), into stores. */
export function* empty(ctx: SkillContext, args: Record<string, unknown>): Run<SkillResult> {
  const b = ctx.belief;
  const from = resolve(b, args.from);
  if (!from) return { status: "failed", summary: `I don't know ${String(args.from)}` };
  const named = resolve(b, args.to);
  const dests = [...(named ? [named] : []), ...stores(b).filter((s) => s.id !== named?.id && s.id !== from.id).sort((a, c) => Number(c.type === "vault") - Number(a.type === "vault") || b.distance(a.pos) - b.distance(c.pos))];
  if (!dests.length) return { status: "failed", summary: "there is nowhere to put it" };
  const f: Filter = { ...(Array.isArray(args.items) ? { items: args.items as string[] } : {}), ...(Array.isArray(args.kinds) ? { kinds: args.kinds as string[] } : { kinds: ["resource", "food"] }) };
  const r = yield* haul(ctx, from.id, dests.map((d) => d.id), f);
  const where = named?.name ?? named?.id ?? "the stores";
  return r.left
    ? { status: "blocked", summary: `moved ${said(r.moved)} from ${from.name ?? from.type} to ${where} in ${r.trips} trips, then stopped: ${r.why}`, data: { moved: r.moved, reason: "haul" } }
    : { status: "done", summary: `emptied ${from.name ?? from.type} into ${where}: ${said(r.moved)} in ${r.trips} trip${r.trips === 1 ? "" : "s"}`, data: { moved: r.moved, trips: r.trips } };
}

/** Organize: every container about looked into, then each item taken to its home: the container named for it or its
 * kind ("stone vault", "food box"), else the one already holding the most of it. */
export function* organize(ctx: SkillContext, args: Record<string, unknown>): Run<SkillResult> {
  const b = ctx.belief;
  const boxes = (Array.isArray(args.containers) ? (args.containers as string[]).map((c) => resolve(b, c)).filter((x): x is Remembered => !!x) : stores(b));
  if (boxes.length < 2) return { status: "done", summary: "there is only one place to keep things; nothing to sort" };
  // Look into each first (the game shows a container's contents only when it is open).
  for (const x of boxes) if (!b.stores.has(x.id) || b.now - b.stores.get(x.id)!.t > 60_000) yield* openUp(ctx, x.id);
  const held = new Map<string, Map<string, number>>(); // item → container → count
  const kindOf = new Map<string, string>();
  for (const x of boxes) for (const s of b.stores.get(x.id)?.slots ?? []) {
    if (s.kind) kindOf.set(s.item, s.kind);
    const m = held.get(s.item) ?? new Map<string, number>();
    m.set(x.id, (m.get(x.id) ?? 0) + s.count);
    held.set(s.item, m);
  }
  const home = (item: string): string => {
    const words = [item, kindOf.get(item) ?? "", item.replace(/_.*/, "")].filter(Boolean);
    const named = boxes.find((x) => x.name && words.some((w) => x.name!.toLowerCase().includes(w.toLowerCase())));
    if (named) return named.id;
    return [...held.get(item)!.entries()].sort((a, c) => c[1] - a[1])[0]![0];
  };
  // The moves: from each container, what does not live there, grouped by where it goes.
  const jobs = new Map<string, { from: string; to: string; items: string[] }>();
  for (const [item, where] of held) {
    const h = home(item);
    for (const c of where.keys()) {
      if (c === h) continue;
      const k = `${c}>${h}`;
      const j = jobs.get(k) ?? { from: c, to: h, items: [] };
      j.items.push(item);
      jobs.set(k, j);
    }
  }
  if (!jobs.size) return { status: "done", summary: "everything is already where it belongs" };
  const moved: Moved = {};
  let trips = 0;
  const name = (id: string) => boxes.find((x) => x.id === id)?.name ?? id;
  for (const j of jobs.values()) {
    const r = yield* haul(ctx, j.from, [j.to], { items: j.items });
    add(moved, r.moved);
    trips += r.trips;
    ctx.note(`${said(r.moved)}: ${name(j.from)} to ${name(j.to)}`);
    if (r.left) return { status: "blocked", summary: `sorting stopped: ${r.why}; moved ${said(moved)} so far`, data: { moved, reason: "haul" } };
  }
  return { status: "done", summary: `sorted ${boxes.length} containers in ${trips} trips: ${said(moved)} moved to their homes`, data: { moved, trips } };
}

/** Migrate: a base's stores to another: every container about one place emptied into the containers about another. */
export function* migrate(ctx: SkillContext, args: Record<string, unknown>): Run<SkillResult> {
  const b = ctx.belief;
  const place = (v: unknown): Remembered[] => {
    if (Array.isArray(v)) return (v as unknown[]).map((x) => resolve(b, x)).filter((x): x is Remembered => !!x);
    const o = v as { x?: number; z?: number; radius?: number } | undefined;
    return o && typeof o.x === "number" && typeof o.z === "number" ? stores(b, [o.x, 0, o.z], o.radius ?? 20) : [];
  };
  const from = place(args.from), to = place(args.to).sort((a, c) => Number(c.type === "vault") - Number(a.type === "vault"));
  if (!from.length || !to.length) return { status: "failed", summary: `I need containers to move from (${from.length}) and to (${to.length}): give ids or {x, z, radius}` };
  const f: Filter = Array.isArray(args.kinds) ? { kinds: args.kinds as string[] } : {};
  const moved: Moved = {};
  let trips = 0;
  for (const s of from) {
    const r = yield* haul(ctx, s.id, to.map((d) => d.id), f);
    add(moved, r.moved);
    trips += r.trips;
    ctx.note(`${s.name ?? s.id} moved: ${said(r.moved)}`);
    if (r.left) return { status: "blocked", summary: `moving the stores stopped at ${s.name ?? s.id}: ${r.why}; moved ${said(moved)} in ${trips} trips`, data: { moved, reason: "haul" } };
  }
  return { status: "done", summary: `moved ${from.length} containers' things into ${to.length} in ${trips} trips: ${said(moved)}`, data: { moved, trips } };
}

/** Fetches materials from the stores about into the bag: each store looked into (nearest first), what is short taken. */
export function* fetch(ctx: SkillContext, bill: Record<string, number>): Run<boolean> {
  const b = ctx.belief;
  const short = () => Object.entries(bill).filter(([i, n]) => b.count(i) < n).map(([i]) => i);
  for (const s of stores(b).sort((x, y) => b.distance(x.pos) - b.distance(y.pos))) {
    if (!short().length) break;
    const known = b.stores.get(s.id);
    if (known && !known.slots.some((x) => short().includes(x.item))) continue;
    if (!(yield* openUp(ctx, s.id))) continue;
    if (!(b.inventory?.open?.slots ?? []).some((x) => short().includes(x.item))) continue;
    yield* transfer(ctx, "open", { items: short() });
  }
  return !short().length;
}

/** Looking after a base, in one go: damage repaired (materials fetched from the stores if the bag is short), the
 * harvesters emptied into the stores, and a heavy bag's spare resources stashed. */
export function* upkeep(ctx: SkillContext, args: Record<string, unknown>, repairIt: (ctx: SkillContext, args: Record<string, unknown>) => Run<SkillResult>): Run<SkillResult> {
  const b = ctx.belief;
  const did: string[] = [];
  if (b.damaged.size) {
    let r = yield* repairIt({ ...ctx, progress: {} }, {});
    if (r.status === "blocked" && r.data?.reason === "materials") {
      // Its bill several times over: a storm leaves more than one piece to mend.
      const bill = Object.fromEntries(Object.entries((r.data.bill ?? {}) as Record<string, number>).map(([i, n]) => [i, b.count(i) + n * 20]));
      if (yield* fetch(ctx, bill)) r = yield* repairIt({ ...ctx, progress: {} }, {});
      else if (Object.keys(bill).some((i) => b.count(i) > 0)) r = yield* repairIt({ ...ctx, progress: {} }, {});
    }
    did.push(r.summary);
    if (r.status !== "done") return { status: "blocked", summary: `looking after the base: ${did.join("; ")}`, data: { ...(r.data ?? {}) } };
  }
  const tames = b.find((t) => !!t.tags?.includes("inventory") && t.disposition === "own" && b.distance(t.pos) < 80);
  for (const t of tames) {
    const r = yield* empty({ ...ctx, progress: {} }, { from: t.id });
    if (!/^moved nothing|^emptied .*: nothing/.test(r.summary)) did.push(r.summary);
  }
  if (b.weightFraction() > 0.5 && stores(b).length) {
    const r = yield* stash({ ...ctx, progress: {} }, { kinds: ["resource"] });
    did.push(r.summary);
  }
  return { status: "done", summary: did.length ? `looked after the base: ${did.join("; ")}` : "the base needs nothing: no damage, the harvesters are empty, the bag is light" };
}
