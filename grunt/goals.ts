// Goals as data: a small set of wants whose finish is checked in the world as the character knows it, never taken from
// a skill saying "done". Each want says whether it is met, how much is left, and what comes next: a step (a skill to
// run), wants that must be met first, a wait, or stuck with the reason. `resolve` walks a want down to the next step
// for the body and the steps that can run beside it. Nothing here acts: the worker (grunt/worker.ts) does.

import type { Belief, Remembered } from "./belief.ts";
import { BLUEPRINTS } from "./blueprints.ts";
import { FUELS, GAME, holding, NODES, PICK_ONLY, ROLES } from "./know.ts";
import { type Fact, type Memory, SEARCH_CELL } from "./memory.ts";
import type { Craftable } from "./protocol.ts";

export type Items = Record<string, number>;

/** Where a build stands and how far it is, kept with its want so a build taken up again is the same one. */
export interface Site {
  x: number;
  z: number;
  facing: string;
  base?: string;
  built?: number;
  pieces?: number;
  bill?: Items;
  /** Something standing where a piece goes. */
  by?: string;
}

export type Want =
  /** The bag holds these. `fresh`: gathered or made, not taken from the stores. */
  | { kind: "have"; items: Items; fresh?: true }
  /** The stores of ours hold these, counted with the box open. */
  | { kind: "stock"; items: Items }
  /** A structure of this kind stands and is ours (a forge, a storage_box), or a blueprint is whole. */
  | { kind: "built"; what: string; site?: Site }
  /** A place this comes from is known. */
  | { kind: "know"; of: string }
  /** Nothing to harvest is left within the radius. */
  | { kind: "cleared"; x: number; z: number; radius: number }
  | { kind: "at"; x: number; z: number; reach?: number };

export interface Step {
  skill: string;
  args: Record<string, unknown>;
  lane: "body" | "side";
  /** What names this step among others, to rule it out for a while when it does not help. */
  sig: string;
  why: string;
  /** How much is left of what this step is for; a step that leaves it no smaller did not help. */
  left: (v: View) => number;
  /** The remembered fact it leans on: it failing counts against the fact. */
  fact?: Fact;
  /** Not for a hurt character: a hunt, unknown ground. */
  risky?: true;
  /** The want it is for, set as the plan is walked: its result is that want's to learn from. */
  for?: Want;
}

export type Next =
  | { kind: "met" }
  | { kind: "step"; step: Step }
  | { kind: "need"; wants: Want[] }
  | { kind: "wait"; until: number; why: string }
  | { kind: "stuck"; why: string };

export interface View {
  b: Belief;
  mem: Memory;
  /** The memory's clock, ms. */
  now: number;
  home: [number, number] | null;
  /** What the plan in hand still needs: never set down, never spent beside it. */
  reserved: Items;
  /** Whether a step is ruled out for now. */
  barred: (sig: string) => boolean;
}

export interface Resolved {
  met: boolean;
  body?: Step;
  side: Step[];
  wait?: { until: number; why: string };
  stuck?: string;
  /** The wants from the goal down to where the next step, the wait or the block is. */
  path: string[];
  /** Everything the unmet wants ask to be in the bag. */
  bill: Items;
}

// --- Small things ---------------------------------------------------------------------------------------------

type Role = keyof typeof ROLES;
const isRole = (name: string): name is Role => Object.hasOwn(ROLES, name);
/** How many of an item, or of a role (a pick, whatever the game calls it), the bag holds. */
export const count = (b: Belief, name: string): number => (isRole(name) ? holding((i) => b.count(i), name) : b.count(name));
/** The game's own name for a role: the first it can make or already has. */
const named = (b: Belief, name: string): string => (isRole(name) ? (ROLES[name].find((i) => b.count(i) > 0 || b.inventory?.craftable.some((r) => r.item === i)) ?? ROLES[name][0]!) : name);
const far = (b: Belief, x: number, z: number) => Math.hypot(b.pos[0] - x, b.pos[2] - z);
const lacks = (b: Belief, items: Items) => Object.entries(items).filter(([i, n]) => count(b, i) < n);
const step = (s: Step): Next => ({ kind: "step", step: s });
const stuck = (why: string): Next => ({ kind: "stuck", why });
const round = (v: number) => Math.round(v * 10) / 10;

/** The thing standing where a fact says, if it is in view. */
function thingAt(b: Belief, f: { x: number; z: number }, test: (t: Remembered) => boolean, within = 3): Remembered | undefined {
  return b.find((t) => test(t) && Math.hypot(t.pos[0] - f.x, t.pos[2] - f.z) <= within)[0];
}
const holder = (t: Remembered) => t.kind === "container" || t.kind === "structure";

/** Going to a place: on foot when near, by the quickest way the character has when far. */
function go(v: View, x: number, z: number, why: string, fact?: Fact, reach = 3): Step {
  return { skill: far(v.b, x, z) > 150 ? "travel" : "walk_to", args: { x: round(x), z: round(z), reach }, lane: "body", sig: `go:${Math.round(x)},${Math.round(z)}`, why, left: (w) => Math.max(0, Math.ceil(far(w.b, x, z) - reach - 1)), ...(fact ? { fact } : {}) };
}

/** What a want is called, in the trace and to people. */
export function say(w: Want): string {
  const list = (items: Items) => Object.entries(items).map(([i, n]) => `${n} ${i}`).join(", ");
  switch (w.kind) {
    case "have": return `have ${list(w.items)}`;
    case "stock": return `stock ${list(w.items)}`;
    case "built": return `a ${w.what} built`;
    case "know": return `know where ${w.of} is`;
    case "cleared": return `clear ${w.radius} m round ${Math.round(w.x)}, ${Math.round(w.z)}`;
    case "at": return `be at ${Math.round(w.x)}, ${Math.round(w.z)}`;
  }
}

/** A want's name among wants, whatever its numbers have come to. */
export function keyOf(w: Want): string {
  switch (w.kind) {
    case "have": return `have:${w.fresh ? "fresh:" : ""}${Object.keys(w.items).sort().join(",")}`;
    case "stock": return `stock:${Object.keys(w.items).sort().join(",")}`;
    case "built": return `built:${w.what}`;
    case "know": return `know:${w.of}`;
    case "cleared": return `cleared:${Math.round(w.x)},${Math.round(w.z)}`;
    case "at": return `at:${Math.round(w.x)},${Math.round(w.z)}`;
  }
}

// --- Having a thing ---------------------------------------------------------------------------------------------

/** One thing the bag is short of: from what is kept, from a recipe, from the land, from game, or by finding out where. */
function obtain(item: string, target: number, fresh: boolean, v: View): Next {
  const b = v.b, lack = target - count(b, item), real = named(b, item);
  let block: Next | null = null;
  // The first way that is open: a barred step or a dead end makes room for the next way.
  const open = (n: Next | null): Next | null => {
    if (!n) return null;
    if (n.kind === "stuck" || (n.kind === "step" && v.barred(n.step.sig))) return void (block ??= n.kind === "stuck" ? n : stuck(`${n.step.why} did not help`)), null;
    return n;
  };
  if (!fresh) {
    for (const h of v.mem.holds(real).sort((p, q) => far(b, p.fact.x, p.fact.z) - far(b, q.fact.x, q.fact.z))) {
      const n = open(fetch(h.fact, real, lack, v));
      if (n) return n;
    }
  }
  const recipe = b.inventory?.craftable.find((r) => r.item === real);
  const made = recipe ? open(make(recipe, lack, v)) : null;
  if (made) return made;
  const land = open(fromLand(real, target, v));
  if (land) return land;
  if (GAME.includes(real)) {
    const prey = b.find((t) => t.kind === "creature" && !!t.tags?.includes("prey") && b.age(t.seen) < 3000 && b.distance(t.pos) <= 40)[0]
      ?? b.find((t) => !!t.tags?.includes("carcass") && b.age(t.seen) < 3000 && b.distance(t.pos) <= 40)[0];
    const hunt = prey ? open(step({ skill: "hunt", args: { target: prey.id }, lane: "body", sig: `hunt:${prey.id}`, why: `hunt the ${prey.type} for ${real}`, left: (w) => Math.max(0, target - count(w.b, item)), risky: true })) : null;
    if (hunt) return hunt;
  }
  if (GAME.includes(real) || Object.values(NODES).some((gives) => gives.includes(real))) return { kind: "need", wants: [{ kind: "know", of: real }] };
  return block ?? stuck(`I know no way to get ${real}`);
}

/** Taking a thing from a store or a drop: opening it when it is in view, going there when it is not. */
function fetch(f: Fact, item: string, lack: number, v: View): Next {
  const it = thingAt(v.b, f, f.kind === "drop" ? (t) => t.type === "bag" : holder);
  if (!it) return step(go(v, f.x, f.z, `go to the ${f.kind === "drop" ? "things I left" : (f.name ?? f.what)} for ${item}`, f));
  return step({ skill: "loot", args: { target: it.id, items: [item] }, lane: "body", sig: `loot:${Math.round(f.x)},${Math.round(f.z)}:${item}`, why: `take ${item} from the ${f.kind === "drop" ? "things I left" : (f.name ?? f.what)}`, left: (w) => Math.max(0, lack - (count(w.b, item) - (count(v.b, item)))), fact: f });
}

/** Making a thing by its recipe: its inputs first, its station standing, then the craft, or the fire. */
function make(r: Craftable, lack: number, v: View): Next {
  const b = v.b;
  if (r.level) return stuck(`${r.item} is learned at level ${r.level}`);
  const station = r.at ? v.mem.all("station", r.at).filter((f) => f.own !== false && v.mem.usable(f)).sort((p, q) => far(b, p.x, p.z) - far(b, q.x, q.z))[0] : undefined;
  if (r.at && !station) return { kind: "need", wants: [{ kind: "built", what: r.at }] };
  if (r.fired) return smelt(r, lack, station!, v);
  const inputs = Object.fromEntries(Object.entries(r.needs).map(([i, n]) => [i, n * lack]));
  if (lacks(b, inputs).length) return { kind: "need", wants: [{ kind: "have", items: inputs }] };
  if (station && far(b, station.x, station.z) > 5) return step(go(v, station.x, station.z, `go to the ${station.what} to make ${r.item}`, station));
  if (r.can < 1) return stuck(`the game will not let me make ${r.item}`);
  const had = b.count(r.item);
  return step({ skill: "craft", args: { item: r.item, count: Math.min(lack, r.can) }, lane: "side", sig: `craft:${r.item}`, why: `make ${lack} ${r.item}`, left: (w) => Math.max(0, lack - (w.b.count(r.item) - had) - (w.b.inventory?.crafting.find((c) => c.item === r.item)?.left ?? 0)) });
}

/** A thing a lit station makes by itself: inputs and fuel in, light it, wait, take what it made. */
function smelt(r: Craftable, lack: number, st: Fact, v: View): Next {
  const b = v.b, item = r.item;
  const it = thingAt(b, st, holder);
  const inside = st.sure ? (st.items ?? {}) : null;
  const here = (s: Step): Next => (it ? step(s) : step(go(v, st.x, st.z, `go to the ${st.what}`, st)));
  const at = `${Math.round(st.x)},${Math.round(st.z)}`;
  const had = b.count(item);
  if (inside && (inside[item] ?? 0) > 0) return here({ skill: "loot", args: { target: it?.id, items: [item] }, lane: "body", sig: `loot:${at}:${item}`, why: `take the ${item} from the ${st.what}`, left: (w) => Math.max(0, lack - (w.b.count(item) - had)), fact: st });
  const rounds = inside ? Math.min(...Object.entries(r.needs).map(([i, n]) => Math.floor((inside[i] ?? 0) / n))) : 0;
  const fuel = !!inside && FUELS.some((f) => (inside[f] ?? 0) > 0);
  if (rounds > 0 && fuel) {
    if (st.state !== "lit") return here({ skill: "light", args: { target: it?.id }, lane: "body", sig: `light:${at}`, why: `light the ${st.what}`, left: (w) => (w.mem.near("station", st.x, st.z, 2)?.state === "lit" ? 0 : 1), fact: st });
    const ready = st.at + Math.min(rounds, lack) * r.seconds * 1000 + 2000;
    if (v.now < ready) return { kind: "wait", until: ready, why: `the ${st.what} is making ${item}` };
    return here({ skill: "peek", args: { target: it?.id }, lane: "body", sig: `peek:${at}`, why: `see what the ${st.what} has made`, left: (w) => ((w.mem.near("station", st.x, st.z, 2)?.items?.[item] ?? 0) > 0 ? 0 : 1), fact: st });
  }
  // Never opened: what lies in it gates everything else, so look.
  if (!inside) return here({ skill: "peek", args: { target: it?.id }, lane: "body", sig: `peek:${at}`, why: `see what is in the ${st.what}`, left: (w) => (w.mem.near("station", st.x, st.z, 2)?.sure ? 0 : 1), fact: st });
  const inputs: Items = Object.fromEntries(Object.entries(r.needs).map(([i, n]) => [i, Math.max(0, n * lack - (inside[i] ?? 0))]).filter(([, n]) => (n as number) > 0));
  const fuelItem = FUELS.find((f) => b.count(f) > 0) ?? FUELS[0]!;
  const burn = fuel ? {} : { [fuelItem]: Math.max(2, Math.ceil((lack * r.seconds) / 30) + 1) };
  const load = { ...inputs, ...burn };
  if (lacks(b, load).length) return { kind: "need", wants: [{ kind: "have", items: load }] };
  const carried = () => Object.keys(load).reduce((n, i) => n + b.count(i), 0);
  const before = carried();
  return here({ skill: "stash", args: { to: it?.id, items: Object.keys(load) }, lane: "body", sig: `load:${at}`, why: `put ${Object.keys(load).join(" and ")} in the ${st.what}`, left: (w) => (Object.keys(load).reduce((n, i) => n + w.b.count(i), 0) < before ? 0 : 1), fact: st });
}

/** Gathering a thing: a node in view that gives it, else the way to a place known to. */
function fromLand(item: string, target: number, v: View): Next | null {
  const b = v.b;
  const sure = v.mem.sources(item).filter((f) => f.sure).map((f) => f.name);
  const names = [...new Set([...sure, ...Object.entries(NODES).filter(([, gives]) => gives.includes(item)).map(([name]) => name)])].filter((n): n is string => !!n);
  if (!names.length) return null;
  if (PICK_ONLY.includes(item) && count(b, "pick") < 1) return { kind: "need", wants: [{ kind: "have", items: { pick: 1 } }] };
  const left = (w: View) => Math.max(0, target - count(w.b, item));
  const harvest = (node: Remembered, fact?: Fact): Step => {
    const name = node.name ?? node.type;
    return { skill: "harvest", args: { kind: node.type, target: node.id, ...(node.name ? { node: name } : {}), until: { [item]: target }, keep: v.reserved }, lane: "body", sig: `harvest:${item}:${name}:${Math.round(node.pos[0] / 20)},${Math.round(node.pos[2] / 20)}`, why: `gather ${item} from the ${name}`, left, ...(fact ? { fact } : {}) };
  };
  // Nodes in view, by how sure their name is to give it, then the nearest.
  const nodes = b.find((t) => t.kind === "resource" && names.includes(t.name ?? t.type) && b.distance(t.pos) <= 80)
    .sort((p, q) => names.indexOf(p.name ?? p.type) - names.indexOf(q.name ?? q.type));
  for (const node of nodes) {
    const fact = v.mem.near("source", node.pos[0], node.pos[2], 25, item);
    if (fact && !v.mem.usable(fact)) continue;
    const s = harvest(node, fact);
    if (!v.barred(s.sig)) return step(s);
  }
  for (const f of v.mem.sources(item).sort((p, q) => Number(q.sure) - Number(p.sure) || far(b, p.x, p.z) - far(b, q.x, q.z))) {
    if (far(b, f.x, f.z) < 25) continue;
    const s = go(v, f.x, f.z, `go to the ${f.name ?? "place"} that gives ${item}`, f, 8);
    if (!v.barred(s.sig)) return step(s);
  }
  return null;
}

// --- The kinds of want -----------------------------------------------------------------------------------------

interface Kind<W extends Want> {
  met(w: W, v: View): boolean;
  left(w: W, v: View): number;
  next(w: W, v: View): Next;
}
type Of<K extends Want["kind"]> = Extract<Want, { kind: K }>;

const have: Kind<Of<"have">> = {
  met: (w, v) => !lacks(v.b, w.items).length,
  left: (w, v) => lacks(v.b, w.items).reduce((n, [i, k]) => n + k - count(v.b, i), 0),
  next: (w, v) => {
    const short = lacks(v.b, w.items);
    if (!short.length) return { kind: "met" };
    // Each thing short is its own want, so one that is blocked does not hold up the rest.
    if (short.length > 1) return { kind: "need", wants: short.map(([i, n]) => ({ kind: "have", items: { [i]: n }, ...(w.fresh ? { fresh: true as const } : {}) })) };
    return obtain(short[0]![0], short[0]![1], !!w.fresh, v);
  },
};

const know: Kind<Of<"know">> = {
  met: (w, v) => (w.of === "water" ? v.mem.all("water").length > 0 : v.mem.sources(w.of).length > 0),
  left: (w, v) => (know.met(w, v) ? 0 : 1),
  next: (w, v) => {
    const b = v.b;
    const [ox, oz] = v.home ?? [b.pos[0], b.pos[2]];
    // The nearest ground round home not yet looked over, ring by ring.
    for (let ring = 1; ring <= 8; ring++) {
      const cells: [number, number][] = [];
      for (let i = -ring; i <= ring; i++) for (let j = -ring; j <= ring; j++) if (Math.max(Math.abs(i), Math.abs(j)) === ring) cells.push([Math.round(ox / SEARCH_CELL) * SEARCH_CELL + i * SEARCH_CELL, Math.round(oz / SEARCH_CELL) * SEARCH_CELL + j * SEARCH_CELL]);
      cells.sort((p, q) => far(b, p[0], p[1]) - far(b, q[0], q[1]));
      for (const [x, z] of cells) {
        const sig = `scout:${x},${z}`;
        if (v.mem.wasSearched(w.of, x, z) || v.barred(sig)) continue;
        return step({ skill: "explore", args: { x, z }, lane: "body", sig, why: `look for ${w.of} round ${x}, ${z}`, left: (u) => (know.met(w, u) || u.mem.wasSearched(w.of, x, z) ? 0 : 1), risky: true });
      }
    }
    return stuck(`I looked ${8 * SEARCH_CELL} m round ${v.home ? "home" : "here"} and found no ${w.of}`);
  },
};

const stock: Kind<Of<"stock">> = {
  met: (w, v) => Object.entries(w.items).every(([i, n]) => v.mem.stock(named(v.b, i)) >= n),
  left: (w, v) => Object.entries(w.items).reduce((n, [i, k]) => n + Math.max(0, k - v.mem.stock(named(v.b, i))), 0),
  next: (w, v) => {
    const b = v.b, [hx, hz] = v.home ?? [b.pos[0], b.pos[2]];
    const stores = v.mem.stores(hx, hz);
    if (!stores.length) return { kind: "need", wants: [{ kind: "built", what: "storage_box" }] };
    // A box never opened may already hold it: look before gathering more.
    const unseen = stores.find((s) => !s.sure);
    if (unseen) {
      const it = thingAt(b, unseen, holder);
      const at = `${Math.round(unseen.x)},${Math.round(unseen.z)}`;
      return step(it ? { skill: "peek", args: { target: it.id }, lane: "body", sig: `peek:${at}`, why: `see what the ${unseen.name ?? unseen.what} holds`, left: (u) => (u.mem.near("store", unseen.x, unseen.z, 2)?.sure ? 0 : 1), fact: unseen } : go(v, unseen.x, unseen.z, `go to the ${unseen.name ?? unseen.what}`, unseen));
    }
    const short = Object.entries(w.items).map(([i, n]) => [named(b, i), n - v.mem.stock(named(b, i))] as const).filter(([, n]) => n > 0);
    if (!short.length) return { kind: "met" };
    const load = Object.fromEntries(short);
    if (lacks(b, load).length) return { kind: "need", wants: [{ kind: "have", items: load, fresh: true }] };
    const to = stores[0]!, it = thingAt(b, to, holder);
    if (!it) return step(go(v, to.x, to.z, `carry the load to the ${to.name ?? to.what}`, to));
    const total = (u: View) => short.reduce((n, [i, k]) => n + Math.max(0, k - (u.mem.stock(i) - v.mem.stock(i))), 0);
    return step({ skill: "stash", args: { to: it.id, items: short.map(([i]) => i) }, lane: "body", sig: `stash:${Math.round(to.x)},${Math.round(to.z)}`, why: `put ${short.map(([i]) => i).join(", ")} in the ${to.name ?? to.what}`, left: total, fact: to });
  },
};

const standing = (w: Of<"built">, v: View) => v.mem.facts.some((f) => (f.kind === "station" || f.kind === "store" || f.kind === "bed") && f.what === w.what && f.own !== false)
  || v.b.find((t) => t.type === w.what && holder(t) && t.disposition !== "neutral" && t.disposition !== "hostile").length > 0;

/** What build is asked for: a library blueprint, or one thing on a floor of its own, in the cheapest tier. */
function plan(what: string, b: Belief): Record<string, unknown> {
  if (BLUEPRINTS[what]) return { blueprint: what };
  const tier = b.building?.tiers.thatch ? { tier: "thatch" } : {};
  return { layout: { ...tier, rooms: [], extra: [{ form: "foundation", cell: [0, 0], level: 0 }, { form: "thing", item: what, cell: [0, 0], level: 0, spot: "n" }] } };
}

const built: Kind<Of<"built">> = {
  met: (w, v) => (BLUEPRINTS[w.what] ? !!w.site?.pieces && (w.site.built ?? 0) >= w.site.pieces : standing(w, v)),
  left: (w, v) => (built.met(w, v) ? 0 : w.site?.pieces ? Math.max(1, w.site.pieces - (w.site.built ?? 0)) : 1),
  next: (w, v) => {
    const b = v.b, site = w.site;
    // Something standing on the site: cleared away first.
    const inWay = site?.by ? b.things.get(site.by) : undefined;
    if (inWay?.kind === "resource") return step({ skill: "harvest", args: { target: inWay.id, only: true, keep: v.reserved }, lane: "body", sig: `clear:${inWay.id}`, why: `clear the ${inWay.name ?? inWay.type} off the site`, left: (u) => (u.b.things.has(inWay.id) ? 1 : 0) });
    const where = site ? { x: site.x, z: site.z, facing: site.facing, ...(site.base ? { base: site.base } : {}) } : {};
    // The game's own check finds the ground and says what the build takes, before anything is gathered for it.
    if (!site?.pieces) {
      if (v.home && far(b, v.home[0], v.home[1]) > 15) return step(go(v, v.home[0], v.home[1], `go home to build the ${w.what}`, undefined, 8));
      return step({ skill: "build", args: { ...plan(w.what, b), check: true }, lane: "body", sig: `check:${w.what}`, why: `see where the ${w.what} fits and what it takes`, left: () => (w.site?.pieces ? 0 : 1) });
    }
    if (site.bill && lacks(b, site.bill).length) return { kind: "need", wants: [{ kind: "have", items: site.bill }] };
    return step({ skill: "build", args: { ...plan(w.what, b), ...where }, lane: "body", sig: `build:${w.what}`, why: `build the ${w.what}`, left: (u) => built.left(w, u) });
  },
};

/** What a step's result teaches the want it was for: a build's site, how much stands, what the rest takes. */
export function learn(w: Want, skill: string, result: { status: string; data?: Record<string, unknown> } | undefined): void {
  const d = result?.data;
  if (w.kind !== "built" || skill !== "build" || !d) return;
  const s = d.site as Site | undefined;
  if (s) w.site = { ...w.site, x: s.x, z: s.z, facing: s.facing, ...(s.base ? { base: s.base } : {}) };
  if (!w.site) return;
  if (typeof d.pieces === "number") w.site.pieces = d.pieces;
  if (typeof d.built === "number") w.site.built = d.built;
  if (d.bill && Object.keys(d.bill).length) w.site.bill = d.bill as Items;
  else delete w.site.bill;
  if (typeof d.by === "string") w.site.by = d.by;
  else delete w.site.by;
}

const nodesIn = (w: Of<"cleared">, b: Belief) => b.find((t) => t.kind === "resource" && Math.hypot(t.pos[0] - w.x, t.pos[2] - w.z) <= w.radius);

const cleared: Kind<Of<"cleared">> = {
  // Only standing there can it be seen to be clear.
  met: (w, v) => far(v.b, w.x, w.z) <= Math.max(20, w.radius) && nodesIn(w, v.b).length === 0,
  left: (w, v) => (far(v.b, w.x, w.z) <= 60 + w.radius ? nodesIn(w, v.b).length : 1),
  next: (w, v) => {
    const b = v.b;
    for (const node of nodesIn(w, b)) {
      const sig = `fell:${node.id}`;
      if (v.barred(sig)) continue;
      return step({ skill: "harvest", args: { target: node.id, only: true, keep: v.reserved }, lane: "body", sig, why: `clear the ${node.name ?? node.type}`, left: (u) => (u.b.things.has(node.id) ? 1 : 0) });
    }
    if (far(b, w.x, w.z) > Math.max(20, w.radius)) return step(go(v, w.x, w.z, "go to the ground to clear", undefined, 8));
    return nodesIn(w, b).length ? stuck("what is left there I cannot get at") : { kind: "met" };
  },
};

const at: Kind<Of<"at">> = {
  met: (w, v) => far(v.b, w.x, w.z) <= (w.reach ?? 3) + 1,
  left: (w, v) => Math.ceil(far(v.b, w.x, w.z)),
  next: (w, v) => step(go(v, w.x, w.z, `go to ${Math.round(w.x)}, ${Math.round(w.z)}`, undefined, w.reach ?? 3)),
};

const KINDS = { have, stock, built, know, cleared, at } as unknown as Record<Want["kind"], Kind<Want>>;

export const met = (w: Want, v: View): boolean => KINDS[w.kind].met(w, v);
export const left = (w: Want, v: View): number => KINDS[w.kind].left(w, v);

/** A want walked down to what can be done now: the next step for the body, the steps that can run beside it, and
 * where it waits or is blocked. Every unmet want below it is walked, so one blocked branch does not hide the rest. */
export function resolve(root: Want, v: View): Resolved {
  const out: Resolved = { met: false, side: [], path: [], bill: {} };
  const seen = new Set<string>(), chain: string[] = [];
  const mark = () => void (out.path.length || (out.path = [...chain]));
  const walk = (w: Want, depth: number): boolean => {
    const k = KINDS[w.kind];
    if (k.met(w, v)) return true;
    const key = keyOf(w);
    if (seen.has(key) || depth > 8) return void (out.stuck ??= `the plan for ${say(w)} goes round in a circle`), false;
    seen.add(key);
    chain.push(say(w));
    if (w.kind === "have") for (const [i, n] of Object.entries(w.items)) out.bill[named(v.b, i)] = Math.max(out.bill[named(v.b, i)] ?? 0, n);
    const n = k.next(w, v);
    if (n.kind === "step") {
      n.step.for = w;
      if (n.step.lane === "side") out.side.push(n.step);
      else if (!out.body) (out.body = n.step), (out.path = [...chain]);
    } else if (n.kind === "need") {
      // Nothing to do for a want whose needs are all met is a fault in the plan: said, not idled over.
      if (n.wants.map((sub) => walk(sub, depth + 1)).every(Boolean) && !out.body && !out.side.length) (out.stuck ??= `nothing is left to do for ${say(w)}, and it is not done`), mark();
    } else if (n.kind === "wait") {
      if (!out.wait || n.until < out.wait.until) out.wait = { until: n.until, why: n.why };
      mark();
    } else if (n.kind === "stuck") (out.stuck ??= n.why), mark();
    chain.pop();
    return n.kind === "met";
  };
  out.met = walk(root, 0);
  return out;
}
