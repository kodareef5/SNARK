import { chooseWay, resolveGoal } from "../shared/autopilot/worker.ts";
// Goals as data. A want is a goal the code can check against the world.
//
// - Each want kind answers three things: is it met, how much is left, and what is next.
// - "Next" is one of: a step (a skill to run), other wants that must be met first, a wait, or stuck with a reason.
// - `resolve` turns a want into the next body step and the side steps that can run with it.
// - A want is met only by checking belief and memory. A skill returning "done" does not close it.
// - This file starts nothing. The worker (grunt/worker.ts) runs the steps.

import type { Belief, Remembered } from "./belief.ts";
import { BLUEPRINTS, HOME_STAGES } from "./blueprints.ts";
import { FUEL_SECONDS, FUELS, GAME, holding, NODES, PICK_ONLY, ROLES } from "./know.ts";
import { type Fact, type Memory, SEARCH_CELL } from "./memory.ts";
import { BLOCKED, DEEP } from "./nav.ts";
import type { Moment } from "./decide.ts";
import { roundMetres, situation, type Way, wayMoment } from "./jev.ts";
import type { Craftable } from "./protocol.ts";

export type Items = Record<string, number>;

/** Where a build is and how far along. Stored on the want so a retry uses the same site. */
export interface Site {
  x: number;
  z: number;
  facing: string;
  base?: string;
  built?: number;
  pieces?: number;
  /** Piece items the rest of the build places, by item name: what the bag must hold. */
  need?: Items;
  /** Tier of the pieces the last build or check was for. */
  tier?: string;
  /** The new tier extends the standing frame. */
  replace?: boolean;
  /** Id of a thing blocking a piece. */
  by?: string;
}

export type Want =
  /** These items are in the bag. `fresh` means gathered or crafted, not taken from stores. */
  | { kind: "have"; items: Items; fresh?: true }
  /** The tribe's stores hold these items. Counted from opened boxes. */
  | { kind: "stock"; items: Items }
  /** A structure of this type exists and is ours, or every piece of a blueprint is placed, in `tier` if given. */
  | { kind: "built"; what: string; tier?: string; site?: Site }
  /** Memory has a source for this item. */
  | { kind: "know"; of: string }
  /** No harvestable node is left inside the radius. */
  | { kind: "cleared"; x: number; z: number; radius: number }
  | { kind: "at"; x: number; z: number; reach?: number };

export interface Step {
  skill: string;
  args: Record<string, unknown>;
  lane: "body" | "side";
  /** Id used to ban this step when it does not help. */
  sig: string;
  why: string;
  /** What is left of the step's job. The step helped if this number went down. */
  left: (v: View) => number;
  /** The memory fact the step relies on. A failed step marks the fact as failed. */
  fact?: Fact;
  /** Risky steps (hunt, explore) need enough health. */
  risky?: true;
  /** The want that produced this step. resolve sets it. The step's result updates that want. */
  for?: Want;
  /** Bag items this step will use up or move. They stay reserved while it runs. */
  uses?: Items;
}

export type Next =
  | { kind: "met" }
  | { kind: "step"; step: Step }
  | { kind: "need"; wants: Want[] }
  | { kind: "wait"; until: number; why: string }
  | { kind: "stuck"; why: string };

export interface View {
  meal?: boolean;
  b: Belief;
  mem: Memory;
  /** Time on memory's clock, ms. */
  now: number;
  home: [number, number] | null;
  /** Items the current plan needs. Skills must not drop them and side crafts must not use them. */
  reserved: Items;
  /** Items in the bag that goals before this one need. This goal cannot use them. */
  held: Items;
  /** Build sites by structure or blueprint name. A build nested in another goal finds its site here. */
  sites: Record<string, Site>;
  /** True if the step is banned right now. */
  barred: (sig: string) => boolean;
  /** Why a banned step failed, from its last result. */
  failure?: (sig: string) => string | undefined;
  /** Jev's pick for a fork's choice question, or undefined to let the rules' order stand. */
  choose?: (m: Moment, question: string) => string | undefined;
}

export interface Resolved {
  met: boolean;
  body?: Step;
  side: Step[];
  wait?: { until: number; why: string };
  stuck?: string;
  /** Wants from the goal down to the next step, wait or block. */
  path: string[];
  /** All items the unmet wants need in the bag. */
  bill: Items;
}

// --- Helpers --------------------------------------------------------------------------------------------------

type Role = keyof typeof ROLES;
const isRole = (name: string): name is Role => Object.hasOwn(ROLES, name);
/** Bag count of an item, or of a role such as "pick". */
export const count = (b: Belief, name: string): number => (isRole(name) ? holding((i) => b.count(i), name) : b.count(name));
/** The game's item name for a role: the first one in the bag or craftable. */
const named = (b: Belief, name: string): string => (isRole(name) ? (ROLES[name].find((i) => b.count(i) > 0 || b.inventory?.craftable.some((r) => r.item === i)) ?? ROLES[name][0]!) : name);
const far = (b: Belief, x: number, z: number) => Math.hypot(b.pos[0] - x, b.pos[2] - z);
/** Bag count this goal may use: the bag minus what goals before it hold. */
const avail = (v: View, name: string): number => Math.max(0, count(v.b, name) - (v.held[named(v.b, name)] ?? 0));
const lacks = (v: View, items: Items) => Object.entries(items).filter(([i, n]) => avail(v, i) < n);
const step = (s: Step): Next => ({ kind: "step", step: s });
const stuck = (why: string): Next => ({ kind: "stuck", why });
const round = (v: number) => Math.round(v * 10) / 10;

/** The entity at a fact's position, if it is in view. */
export function thingAt(b: Belief, f: { x: number; z: number }, test: (t: Remembered) => boolean, within = 3): Remembered | undefined {
  const off = (t: Remembered) => Math.hypot(t.pos[0] - f.x, t.pos[2] - f.z);
  // The one nearest the fact's position, not the one nearest the survivor.
  return b.find((t) => test(t) && off(t) <= within).sort((p, q) => off(p) - off(q))[0];
}
const holder = (t: Remembered) => t.kind === "container" || t.kind === "structure";
/** Matches the entity a store, station or drop fact describes. */
export const isThe = (f: Fact) => (t: Remembered) => (f.kind === "drop" ? t.type === "bag" : holder(t) && t.type === f.what);

/** A step that goes to a place: walk_to when near, travel when far. */
export function go(v: View, x: number, z: number, why: string, fact?: Fact, reach = 3): Step {
  return { skill: far(v.b, x, z) > 150 ? "travel" : "walk_to", args: { x: round(x), z: round(z), reach }, lane: "body", sig: `go:${Math.round(x)},${Math.round(z)}`, why, left: (w) => Math.max(0, Math.ceil(far(w.b, x, z) - reach - 1)), ...(fact ? { fact } : {}) };
}

/** A want's name for the trace and for people. */
export function say(w: Want): string {
  const list = (items: Items) => Object.entries(items).map(([i, n]) => `${n} ${i}`).join(", ");
  switch (w.kind) {
    case "have": return `have ${list(w.items)}`;
    case "stock": return `stock ${list(w.items)}`;
    case "built": return `build ${w.what}${w.tier ? ` in ${w.tier}` : ""}`;
    case "know": return `find ${w.of}`;
    case "cleared": return `clear ${w.radius} m around ${Math.round(w.x)}, ${Math.round(w.z)}`;
    case "at": return `go to ${Math.round(w.x)}, ${Math.round(w.z)}`;
  }
}

/** A want's key. Counts are left out, so the key stays the same as they change. */
export function keyOf(w: Want): string {
  switch (w.kind) {
    case "have": return `have:${w.fresh ? "fresh:" : ""}${Object.keys(w.items).sort().join(",")}`;
    case "stock": return `stock:${Object.keys(w.items).sort().join(",")}`;
    case "built": return `built:${w.what}${w.tier ? `:${w.tier}` : ""}`;
    case "know": return `know:${w.of}`;
    case "cleared": return `cleared:${Math.round(w.x)},${Math.round(w.z)}`;
    case "at": return `at:${Math.round(w.x)},${Math.round(w.z)}`;
  }
}

// --- Getting one item -----------------------------------------------------------------------------------------

/** How to get one missing item. Tries in order: stores and drops, a recipe, a node, a hunt, then a search. */
function obtain(item: string, target: number, fresh: boolean, v: View): Next {
  const b = v.b, lack = target - avail(v, item), real = named(b, item);
  let block: Next | null = null;
  // Every way that is not banned and not a dead end. The rules' order is the list's order; Jev may pick another.
  const ways: (Way & { n: Next })[] = [];
  const offer = (id: string, describe: string, n: Next | null, facts: Omit<Way, "id" | "describe"> = {}) => {
    if (!n) return;
    if (n.kind === "stuck" || (n.kind === "step" && v.barred(n.step.sig))) return void (block ??= n.kind === "stuck" ? n : stuck(`"${n.step.why}" failed: ${v.failure?.(n.step.sig) ?? "unknown"}`));
    // Ready: the option's own step can start now, with nothing to fetch or make first.
    ways.push({ id, describe, n, ready: n.kind === "step", ...facts });
  };
  const m = (x: number, z: number) => roundMetres(far(b, x, z));
  // An earlier goal needs this item: gather new ones instead of taking it from the stores.
  if (!fresh && !(v.held[real] ?? 0)) {
    for (const h of v.mem.holds(real).sort((p, q) => far(b, p.fact.x, p.fact.z) - far(b, q.fact.x, q.fact.z))) {
      // Fuel and ore inside a station are being used there. Do not take them back out.
      if (h.fact.kind === "station" && (FUELS.includes(real) || b.inventory?.craftable.some((r) => r.fired && r.at === h.fact.what && real in r.needs))) continue;
      const before = ways.length;
      offer("store", `Take it from ${h.fact.kind === "drop" ? "a bag I dropped" : `the ${h.fact.name ?? h.fact.what}`} ${m(h.fact.x, h.fact.z)} m away, which holds about ${roundMetres(h.count)}.`, fetch(h.fact, real, lack, v), { metres: m(h.fact.x, h.fact.z), enough: h.count >= lack });
      if (ways.length > before) break;
    }
    // A tribe store nearby that was never opened may hold the item.
    const unseen = v.mem.stores(b.pos[0], b.pos[2]).find((f) => !f.sure && far(b, f.x, f.z) <= 80);
    if (unseen) offer("peek", `Open the ${unseen.name ?? unseen.what} ${m(unseen.x, unseen.z)} m away. It was never opened and may hold some.`, step(peekAt(unseen, v)), { metres: m(unseen.x, unseen.z) });
  }
  const recipe = b.inventory?.craftable.find((r) => r.item === real);
  if (recipe) {
    const inputs = Object.entries(recipe.needs).map(([i, n]) => `${n * lack} ${i}`).join(", ");
    offer("craft", `Craft it from ${inputs}${recipe.can >= 1 ? ", which the bag holds for at least one" : ", which must be fetched or gathered first"}.`, make(recipe, lack, v), { metres: 0, enough: recipe.can >= lack });
  }
  const land = fromLand(real, target, v);
  if (land?.kind === "step") {
    const s = land.step, at = s.skill === "harvest" ? b.things.get(String(s.args.target)) : undefined;
    if (at) offer("here", `Harvest the ${at.name ?? at.type} ${m(at.pos[0], at.pos[2])} m away.`, land, { metres: m(at.pos[0], at.pos[2]) });
    else offer("source", `Walk to a place known to give ${real}, ${m(Number(s.args.x), Number(s.args.z))} m away, and harvest there.`, land, { metres: m(Number(s.args.x), Number(s.args.z)) });
  } else offer("land", `Get the tools to harvest ${real} first.`, land);
  if (GAME.includes(real)) {
    const prey = v.meal ? smallPrey(b) : preyNear(b)
      ?? b.find((t) => !!t.tags?.includes("carcass") && b.age(t.seen) < 3000 && b.distance(t.pos) <= 40)[0];
    // The hunt skeletons the body with a hatchet or a pick; without one it gets nothing.
    const tooled = [...ROLES.hatchet, ...ROLES.pick].some((t) => b.count(t) > 0);
    if (prey && tooled) offer("hunt", `Hunt the ${prey.type} ${m(prey.pos[0], prey.pos[2])} m away.`, step({ skill: "hunt", args: { target: prey.id }, lane: "body", sig: `hunt:${prey.id}`, why: `hunt the ${prey.type} for ${real}`, left: (w) => Math.max(0, target - count(w.b, item)), risky: true }), { metres: m(prey.pos[0], prey.pos[2]), risky: true });
    // Prey in sight and no tool: make a hatchet first, then hunt.
    else if (prey) offer("hunt", `Make a hatchet, then hunt the ${prey.type} ${m(prey.pos[0], prey.pos[2])} m away.`, { kind: "need", wants: [{ kind: "have", items: { [named(b, "hatchet")]: 1 } }] }, { metres: m(prey.pos[0], prey.pos[2]), ready: false, risky: true });
  }
  let advice: string | undefined;
  if (ways.length > 1 && v.choose) {
    const danger = b.find((t) => t.disposition === "hostile" && b.distance(t.pos) < 30 && b.age(t.seen) < 5000).length > 0;
    advice = v.choose(wayMoment(real, lack, ways, situation(b.weightFraction(), b.vital("health"), danger)), "way");
  }
  const pick = chooseWay(ways, advice);
  if (pick) return ways.find((w) => w.id === pick)!.n;
  if (v.meal && GAME.includes(real)) return stuck("no safe prey in sight");
  if (GAME.includes(real) || Object.values(NODES).some((gives) => gives.includes(real))) return { kind: "need", wants: [{ kind: "know", of: real }] };
  return block ?? stuck(`no known way to get ${real}`);
}

/** A step that opens a store to learn its contents. Goes there first if it is not in view. */
function peekAt(f: Fact, v: View): Step {
  const it = thingAt(v.b, f, isThe(f));
  const label = f.name ?? f.what;
  if (!it) return go(v, f.x, f.z, `go to the ${label}`, f);
  return { skill: "peek", args: { target: it.id }, lane: "body", sig: `peek:${Math.round(f.x)},${Math.round(f.z)}`, why: `check what the ${label} holds`, left: (u) => (u.mem.near(f.kind, f.x, f.z, 2)?.sure ? 0 : 1), fact: f };
}

/** Raw material units fetched for one crafting batch. Keeps the load carriable. */
const BATCH_UNITS = 500;

/** One loot step from a store or drop in view that holds two or more of the short items, or null. */
function combinedLoot(short: (readonly [string, number])[], v: View): Step | null {
  const wanted = short.filter(([i]) => !(v.held[i] ?? 0));
  for (const f of v.mem.facts) {
    if ((f.kind !== "store" && f.kind !== "drop") || (f.kind === "store" && f.own !== true) || !v.mem.usable(f) || !f.items) continue;
    const counts: Items = Object.fromEntries(wanted.map(([i, n]) => [i, Math.min(n, f.items![i] ?? 0)] as const).filter(([, n]) => n > 0));
    if (Object.keys(counts).length < 2) continue;
    const it = thingAt(v.b, f, isThe(f));
    if (!it) continue;
    const sig = `loot:${Math.round(f.x)},${Math.round(f.z)}:${Object.keys(counts).sort().join("+")}`;
    if (v.barred(sig)) continue;
    const had = Object.fromEntries(Object.keys(counts).map((i) => [i, count(v.b, i)]));
    return { skill: "loot", args: { target: it.id, counts }, lane: "body", sig, why: `take ${Object.keys(counts).join(", ")} from ${f.kind === "drop" ? "my dropped bag" : `the ${f.name ?? f.what}`}`, left: (u) => Object.entries(counts).reduce((n, [i, k]) => n + Math.max(0, k - (count(u.b, i) - had[i]!)), 0), fact: f };
  }
  return null;
}

/** Take an item from a store or a drop. Go there first if it is not in view. */
function fetch(f: Fact, item: string, lack: number, v: View): Next {
  const it = thingAt(v.b, f, isThe(f));
  if (!it) return step(go(v, f.x, f.z, `go to ${f.kind === "drop" ? "my dropped bag" : `the ${f.name ?? f.what}`} for ${item}`, f));
  const had = count(v.b, item);
  return step({ skill: "loot", args: { target: it.id, counts: { [item]: lack } }, lane: "body", sig: `loot:${Math.round(f.x)},${Math.round(f.z)}:${item}`, why: `take ${item} from ${f.kind === "drop" ? "my dropped bag" : `the ${f.name ?? f.what}`}`, left: (w) => Math.max(0, lack - (count(w.b, item) - had)), fact: f });
}

/** Craft an item: get the inputs, need the station, then craft. Fired recipes go to smelt. */
function make(r: Craftable, lack: number, v: View): Next {
  const b = v.b;
  if (r.level) return stuck(`${r.item} unlocks at level ${r.level}`);
  const stations = r.at ? v.mem.all("station", r.at).filter((f) => f.own !== false).sort((p, q) => far(b, p.x, p.z) - far(b, q.x, q.z)) : [];
  const station = stations.find((f) => v.mem.usable(f));
  if (r.at && !stations.length) return { kind: "need", wants: [{ kind: "built", what: r.at }] };
  if (r.at && !station) return stuck(`the ${r.at} failed: ${stations[0]!.bad?.why ?? "unknown"}`);
  if (r.fired) return smelt(r, lack, station!, v);
  // Craft in batches the bag can carry: a wood 4x4's foundations alone take 1,280 wood.
  const per = Object.values(r.needs).reduce((n, k) => n + k, 0);
  // And by weight: one batch's inputs at most 60% of what the survivor carries.
  const perWeight = weighs(b, r.needs), cap = b.self?.vitals.weight?.[1];
  const byWeight = perWeight && cap ? Math.floor((cap * 0.6) / perWeight) : Infinity;
  const batch = Math.max(1, Math.min(lack, Math.floor(BATCH_UNITS / Math.max(1, per)), byWeight));
  const inputs = Object.fromEntries(Object.entries(r.needs).map(([i, n]) => [i, n * batch]));
  // Crafted now when at least half a batch is ready. Otherwise, if the boxes hold the rest, fetch the batch first, so
  // each trip pays for several.
  const ready = Math.min(lack, r.can);
  const inStores = Object.entries(inputs).every(([i, n]) => b.count(i) + v.mem.stock(i) >= n);
  if ((ready < 1 || (ready < Math.ceil(Math.min(lack, batch) / 2) && inStores)) && lacks(v, inputs).length) return { kind: "need", wants: [{ kind: "have", items: inputs }] };
  if (station && far(b, station.x, station.z) > 5) return step(go(v, station.x, station.z, `go to the ${station.what} to make ${r.item}`, station));
  if (r.can < 1) return stuck(`the game refuses to craft ${r.item}`);
  const had = b.count(r.item);
  return step({ skill: "craft", args: { item: r.item, count: Math.max(1, ready) }, lane: "side", sig: `craft:${r.item}`, why: `make ${Math.max(1, ready)} ${r.item}`, uses: inputs, left: (w) => Math.max(0, lack - (w.b.count(r.item) - had) - (w.b.inventory?.crafting.find((c) => c.item === r.item)?.left ?? 0)) });
}

/** A fired recipe (ingot in a forge): put inputs and fuel in, light it, wait, take the result. */
function smelt(r: Craftable, lack: number, st: Fact, v: View): Next {
  const b = v.b, item = r.item;
  const it = thingAt(b, st, isThe(st));
  // Contents are known only after the station was opened.
  const inside = st.items ?? null;
  const here = (s: Step): Next => (it ? step(s) : step(go(v, st.x, st.z, `go to the ${st.what}`, st)));
  const at = `${Math.round(st.x)},${Math.round(st.z)}`;
  const had = b.count(item);
  if (inside && (inside[item] ?? 0) > 0) return here({ skill: "loot", args: { target: it?.id, items: [item] }, lane: "body", sig: `loot:${at}:${item}`, why: `take the ${item} from the ${st.what}`, left: (w) => Math.max(0, lack - (w.b.count(item) - had)), fact: st });
  const rounds = inside ? Math.min(...Object.entries(r.needs).map(([i, n]) => Math.floor((inside[i] ?? 0) / n))) : 0;
  const fuel = !!inside && FUELS.some((f) => (inside[f] ?? 0) > 0);
  if (rounds > 0 && fuel) {
    if (st.state !== "lit") return here({ skill: "light", args: { target: it?.id }, lane: "body", sig: `light:${at}`, why: `light the ${st.what}`, left: (w) => (w.mem.near("station", st.x, st.z, 2)?.state === "lit" ? 0 : 1), fact: st });
    const ready = st.at + Math.min(rounds, lack) * r.seconds * 1000 + 2000;
    if (v.now < ready) return { kind: "wait", until: ready, why: `waiting for the ${st.what} to make ${item}` };
    return here({ skill: "peek", args: { target: it?.id }, lane: "body", sig: `peek:${at}`, why: `check the ${st.what} for ${item}`, left: (w) => ((w.mem.near("station", st.x, st.z, 2)?.items?.[item] ?? 0) > 0 ? 0 : 1), fact: st });
  }
  // The station was never opened, so its contents are unknown. Open it first.
  if (!inside) return here({ skill: "peek", args: { target: it?.id }, lane: "body", sig: `peek:${at}`, why: `check what the ${st.what} holds`, left: (w) => (w.mem.near("station", st.x, st.z, 2)?.items ? 0 : 1), fact: st });
  const inputs: Items = Object.fromEntries(Object.entries(r.needs).map(([i, n]) => [i, Math.max(0, n * lack - (inside[i] ?? 0))]).filter(([, n]) => (n as number) > 0));
  const fuelItem = FUELS.find((f) => b.count(f) > 0) ?? FUELS[0]!;
  const burn = fuel ? {} : { [fuelItem]: Math.max(2, Math.ceil((lack * r.seconds) / (FUEL_SECONDS[fuelItem] ?? 30)) + 1) };
  const load = { ...inputs, ...burn };
  if (lacks(v, load).length) return { kind: "need", wants: [{ kind: "have", items: load }] };
  const carried = () => Object.keys(load).reduce((n, i) => n + b.count(i), 0);
  const before = carried();
  return here({ skill: "stash", args: { to: it?.id, items: Object.keys(load) }, lane: "body", sig: `load:${at}`, why: `put ${Object.keys(load).join(" and ")} in the ${st.what}`, uses: load, left: (w) => (Object.keys(load).reduce((n, i) => n + w.b.count(i), 0) < before ? 0 : 1), fact: st });
}

/** Node types that gave none of the item when tried. Their leads do not count while the failure lasts. */
function failedNodes(v: View, item: string): Set<string> {
  const sure = new Set(v.mem.sources(item).filter((f) => f.sure).map((f) => f.name));
  return new Set(v.mem.all("source", item).filter((f) => !f.sure && !v.mem.usable(f) && f.name && !sure.has(f.name)).map((f) => f.name!));
}

/** Sources of an item worth trying: confirmed ones, and leads whose node type has not failed. */
const goodSources = (v: View, item: string) => {
  const failed = failedNodes(v, item);
  return v.mem.sources(item).filter((f) => f.sure || !f.name || !failed.has(f.name));
};

/** Harvest an item from a node in view, or go to a known source. */
function fromLand(item: string, target: number, v: View): Next | null {
  const b = v.b;
  // Node names from memory, confirmed or not: a game names its trees ("palm") where the table knows only "tree".
  const known = v.mem.sources(item).map((f) => f.name);
  // A node type whose lead was worked and gave none of the item is skipped while that failure lasts.
  const failed = failedNodes(v, item);
  const names = [...new Set([...known, ...Object.entries(NODES).filter(([, gives]) => gives.includes(item)).map(([name]) => name)])].filter((n): n is string => !!n && !failed.has(n));
  if (!names.length) return null;
  if (PICK_ONLY.includes(item) && count(b, "pick") < 1) return { kind: "need", wants: [{ kind: "have", items: { pick: 1 } }] };
  const left = (w: View) => Math.max(0, target - avail(w, item));
  const harvest = (node: Remembered, fact?: Fact): Step => {
    const name = node.name ?? node.type;
    return { skill: "harvest", args: { kind: node.type, target: node.id, ...(node.name ? { node: name } : {}), until: { [item]: target + (v.held[item] ?? 0) }, keep: v.reserved }, lane: "body", sig: `harvest:${item}:${name}:${Math.round(node.pos[0] / 20)},${Math.round(node.pos[2] / 20)}`, why: `gather ${item} from the ${name}`, left, ...(fact ? { fact } : {}) };
  };
  // Nodes in view. Node names known to give the item come first, then the nearest.
  const nodes = b.find((t) => t.kind === "resource" && names.includes(t.name ?? t.type) && b.distance(t.pos) <= 80)
    .sort((p, q) => names.indexOf(p.name ?? p.type) - names.indexOf(q.name ?? q.type));
  const skipped: string[] = [];
  for (const node of nodes) {
    const fact = v.mem.near("source", node.pos[0], node.pos[2], 25, item);
    if (fact && !v.mem.usable(fact)) {
      skipped.push(`${node.id}: source ${fact.bad?.why}`);
      continue;
    }
    const s = harvest(node, fact);
    if (!v.barred(s.sig)) return step(s);
    skipped.push(`${node.id}: ${s.sig} banned (${v.failure?.(s.sig) ?? ""})`);
  }
  for (const f of goodSources(v, item).sort((p, q) => Number(q.sure) - Number(p.sure) || far(b, p.x, p.z) - far(b, q.x, q.z))) {
    if (far(b, f.x, f.z) < 25) continue;
    const s = go(v, f.x, f.z, `go to the known ${item} source`, f, 8);
    // Why not here: the nodes in view and why each was passed over.
    if (!v.barred(s.sig)) return step({ ...s, why: `${s.why}${skipped.length ? ` (passed over ${skipped.length} in view: ${skipped.slice(0, 3).join("; ")})` : nodes.length ? "" : " (none in view)"}` });
  }
  return null;
}

// --- Want kinds -----------------------------------------------------------------------------------------------

interface Kind<W extends Want> {
  met(w: W, v: View): boolean;
  left(w: W, v: View): number;
  next(w: W, v: View): Next;
}
type Of<K extends Want["kind"]> = Extract<Want, { kind: K }>;

/** What a set of items weighs, by the weights seen, or undefined if any is unknown. */
export function weighs(b: Belief, items: Items): number | undefined {
  let total = 0;
  for (const [i, n] of Object.entries(items)) {
    const each = b.unitWeight(named(b, i));
    if (each === undefined) return undefined;
    total += n * each;
  }
  return total;
}

const have: Kind<Of<"have">> = {
  met: (w, v) => !lacks(v, w.items).length,
  left: (w, v) => lacks(v, w.items).reduce((n, [i, k]) => n + k - avail(v, i), 0),
  next: (w, v) => {
    const short = lacks(v, w.items);
    if (!short.length) return { kind: "met" };
    // One trip: a store in view that holds two or more of the short items gives them all at once.
    if (!w.fresh && short.length > 1) {
      const trip = combinedLoot(short.map(([i, n]) => [named(v.b, i), n - avail(v, i)] as const), v);
      if (trip) return step(trip);
    }
    // Split into one want per item, so one blocked item does not block the others.
    if (short.length > 1) return { kind: "need", wants: short.map(([i, n]) => ({ kind: "have", items: { [i]: n }, ...(w.fresh ? { fresh: true as const } : {}) })) };
    return obtain(short[0]![0], short[0]![1], !!w.fresh, v);
  },
};

/** The gateway marks a living, fleeing wild animal as prey. Ignore other players' animals and distant sightings. */
export function smallPrey(b: Belief): Remembered | undefined {
  return b.find((t) => t.kind === "creature" && t.type === "dodo" && t.disposition === "neutral" &&
    !!t.tags?.includes("prey") && t.tags.includes("wild") && !t.tags.includes("knocked out") && !t.tags.includes("carried") && b.age(t.seen) < 3000 && b.distance(t.pos) <= 24)[0];
}

/** Prey seen in the last 30 s within 150 m, nearest first. Flyers are left out: the hunt cannot reach them. */
function preyNear(b: Belief): Remembered | undefined {
  return b.find((t) => t.kind === "creature" && !!t.tags?.includes("prey") && !t.tags.includes("flyer") && b.age(t.seen) < 30_000 && b.distance(t.pos) <= 150)
    .sort((p, q) => b.distance(p.pos) - b.distance(q.pos))[0];
}

const know: Kind<Of<"know">> = {
  // Hide or meat: prey in sight recently is a place it comes from.
  met: (w, v) => (w.of === "water" ? v.mem.all("water").length > 0 : goodSources(v, w.of).length > 0 || (GAME.includes(w.of) && !!preyNear(v.b))),
  left: (w, v) => (know.met(w, v) ? 0 : 1),
  next: (w, v) => {
    const b = v.b;
    const [ox, oz] = v.home ?? [b.pos[0], b.pos[2]];
    // Search 50 m cells around home, nearest ring first. Skip searched cells.
    for (let ring = 1; ring <= 8; ring++) {
      const cells: [number, number][] = [];
      for (let i = -ring; i <= ring; i++) for (let j = -ring; j <= ring; j++) if (Math.max(Math.abs(i), Math.abs(j)) === ring) cells.push([Math.round(ox / SEARCH_CELL) * SEARCH_CELL + i * SEARCH_CELL, Math.round(oz / SEARCH_CELL) * SEARCH_CELL + j * SEARCH_CELL]);
      cells.sort((p, q) => far(b, p[0], p[1]) - far(b, q[0], q[1]));
      for (const [x, z] of cells) {
        const sig = `scout:${x},${z}`;
        if (v.mem.wasSearched(w.of, x, z) || v.barred(sig)) continue;
        // With a map: skip cells outside it. Always skip cells known to be deep water or blocked.
        if (b.mapAt > -Infinity && b.nav.cellOf(x, z) < 0) continue;
        if (b.nav.kindAt(x, z) === BLOCKED || b.nav.kindAt(x, z) === DEEP) continue;
        return step({ skill: "explore", args: { x, z }, lane: "body", sig, why: `search for ${w.of} near ${x}, ${z}`, left: (u) => (know.met(w, u) || u.mem.wasSearched(w.of, x, z) ? 0 : 1), risky: true });
      }
    }
    return stuck(`searched ${8 * SEARCH_CELL} m around ${v.home ? "home" : "here"}, found no ${w.of}`);
  },
};

const stock: Kind<Of<"stock">> = {
  met: (w, v) => Object.entries(w.items).every(([i, n]) => v.mem.stock(named(v.b, i)) >= n),
  left: (w, v) => Object.entries(w.items).reduce((n, [i, k]) => n + Math.max(0, k - v.mem.stock(named(v.b, i))), 0),
  next: (w, v) => {
    const b = v.b, [hx, hz] = v.home ?? [b.pos[0], b.pos[2]];
    const stores = v.mem.stores(hx, hz);
    const own = v.mem.all("store").filter((f) => f.own !== false);
    // Every box full: a larger one. Every large one full too: stuck.
    if (!stores.length && own.length && own.every((f) => f.bad?.why === "full")) {
      return own.some((f) => f.what === "storage_large") ? stuck("every tribe store is full") : { kind: "need", wants: [{ kind: "built", what: "storage_large" }] };
    }
    if (!stores.length && own.length) return stuck("every tribe store refused me");
    if (!stores.length) return { kind: "need", wants: [{ kind: "built", what: "storage_box" }] };
    // Open any store not opened yet before gathering more. It may already hold the items.
    const unseen = stores.find((s) => !s.sure);
    if (unseen) return step(peekAt(unseen, v));
    const short = Object.entries(w.items).map(([i, n]) => [named(b, i), n - v.mem.stock(named(b, i))] as const).filter(([, n]) => n > 0);
    if (!short.length) return { kind: "met" };
    // One trip's load: the shortfall, scaled to 60% of what the survivor carries when it weighs more.
    let load: Items = Object.fromEntries(short);
    const heft = weighs(b, load), cap = b.self?.vitals.weight?.[1];
    if (heft && cap && heft > cap * 0.6) {
      const k = (cap * 0.6) / heft;
      load = Object.fromEntries(Object.entries(load).map(([i, n]) => [i, Math.max(1, Math.floor(n * k))]));
    }
    if (lacks(v, load).length) return { kind: "need", wants: [{ kind: "have", items: load, fresh: true }] };
    const to = stores[0]!, it = thingAt(b, to, isThe(to));
    if (!it) return step(go(v, to.x, to.z, `go store the load in the ${to.name ?? to.what}`, to));
    const held = Object.fromEntries(short.map(([i]) => [i, v.mem.stock(i)]));
    const total = (u: View) => short.reduce((n, [i, k]) => n + Math.max(0, k - (u.mem.stock(i) - held[i]!)), 0);
    return step({ skill: "stash", args: { to: it.id, items: short.map(([i]) => i) }, lane: "body", sig: `stash:${Math.round(to.x)},${Math.round(to.z)}`, why: `put ${short.map(([i]) => i).join(", ")} in the ${to.name ?? to.what}`, left: total, fact: to });
  },
};

const standing = (w: Of<"built">, v: View) => v.mem.facts.some((f) => (f.kind === "station" || f.kind === "store" || f.kind === "bed") && f.what === w.what && f.own !== false)
  || v.b.find((t) => t.type === w.what && holder(t) && t.disposition !== "neutral" && t.disposition !== "hostile").length > 0;

/** Args for build: a library blueprint, or one thing on its own foundation in the cheapest tier. */
function plan(what: string, b: Belief, tier?: string): Record<string, unknown> {
  if (BLUEPRINTS[what]) return { blueprint: what, ...(tier ? { tier } : {}) };
  const cheap = b.building?.tiers.thatch ? { tier: "thatch" } : {};
  return { layout: { ...cheap, rooms: [], extra: [{ form: "foundation", cell: [0, 0], level: 0 }, { form: "thing", item: what, cell: [0, 0], level: 0, spot: "n" }] } };
}

/** A blueprint want's site: its own, else the shared one. A shared site in another tier gives only its place. */
function siteFor(w: Of<"built">, v: View): Site | undefined {
  if (w.site) return w.site;
  const known = v.sites[w.what];
  const stage = HOME_STAGES.indexOf(w.what);
  if (!known && stage > 0) {
    const prior = v.sites[HOME_STAGES[stage - 1]!];
    if (prior?.base && prior.pieces && prior.built === prior.pieces) {
      return { x: prior.x, z: prior.z, facing: prior.facing, base: prior.base, replace: prior.tier !== w.tier };
    }
  }
  if (!known || !w.tier || !known.tier || known.tier === w.tier) return known;
  return { x: known.x, z: known.z, facing: known.facing, ...(known.base ? { base: known.base } : {}), replace: true };
}

const built: Kind<Of<"built">> = {
  met: (w, v) => {
    if (!BLUEPRINTS[w.what]) return standing(w, v);
    const s = siteFor(w, v);
    return !!s?.pieces && (s.built ?? 0) >= s.pieces && (!w.tier || s.tier === w.tier);
  },
  left: (w, v) => (built.met(w, v) ? 0 : w.site?.pieces ? Math.max(1, w.site.pieces - (w.site.built ?? 0)) : 1),
  next: (w, v) => {
    w.site ??= siteFor(w, v);
    const b = v.b, site = w.site;
    // Something blocks the site. Harvest it first.
    const inWay = site?.by ? b.things.get(site.by) : undefined;
    if (inWay?.kind === "resource") return step({ skill: "harvest", args: { target: inWay.id, only: true, keep: v.reserved }, lane: "body", sig: `clear:${inWay.id}`, why: `clear the ${inWay.name ?? inWay.type} from the build site`, left: (u) => (u.b.things.has(inWay.id) ? 1 : 0) });
    const stage = HOME_STAGES.indexOf(w.what);
    if (stage > 0 && !site?.base) return { kind: "need", wants: [{ kind: "built", what: HOME_STAGES[stage - 1]! }] };
    if (stage >= 0 && site?.replace && !b.building?.upgrade) return stuck("this game cannot upgrade a standing base");
    const where = site ? { x: site.x, z: site.z, facing: site.facing, ...(site.base ? { base: site.base } : {}), ...(site.replace ? { replace: true } : {}) } : {};
    const options = stage >= 0 ? { strict: true, batch: 12 } : {};
    // Run the game's build check first. It picks the site and lists the pieces needed.
    if (!site?.pieces) {
      if (v.home && far(b, v.home[0], v.home[1]) > 15) return step(go(v, v.home[0], v.home[1], `go home to build the ${w.what}`, undefined, 8));
      return step({ skill: "build", args: { ...plan(w.what, b, w.tier), ...where, ...options, check: true }, lane: "body", sig: `check:${w.what}${w.tier ? `:${w.tier}` : ""}`, why: `check where the ${w.what} fits and what it costs`, left: () => (w.site?.pieces ? 0 : 1) });
    }
    // Craft the pieces first. A piece weighs far less than its materials, so the load stays small.
    if (site.need && lacks(v, site.need).length) return { kind: "need", wants: [{ kind: "have", items: site.need }] };
    return step({ skill: "build", args: { ...plan(w.what, b, w.tier), ...where, ...options }, lane: "body", sig: `build:${w.what}${w.tier ? `:${w.tier}` : ""}`, why: `build the ${w.what}`, ...(site.need ? { uses: site.need } : {}), left: (u) => built.left(w, u) });
  },
};

/** Update a built want from a build result: site, pieces placed, pieces still needed. */
export function learn(w: Want, skill: string, result: { status: string; data?: Record<string, unknown> } | undefined, sites: Record<string, Site> = {}): void {
  const d = result?.data;
  if (w.kind !== "built" || skill !== "build" || !d) return;
  // A new site that did not fit is forgotten, so the next try searches from where the survivor stands.
  if ((d.reason === "site" || d.reason === "enemy_near") && !w.site?.built && !w.site?.replace) {
    delete w.site;
    if (!sites[w.what]?.built) delete sites[w.what];
    return;
  }
  w.site ??= sites[w.what];
  const s = d.site as Site | undefined;
  if (s) w.site = { ...w.site, x: s.x, z: s.z, facing: s.facing, ...(s.tier ? { tier: s.tier } : {}), ...(s.base ? { base: s.base } : {}) };
  if (!w.site) return;
  if (typeof d.pieces === "number") w.site.pieces = d.pieces;
  if (typeof d.built === "number") w.site.built = d.built;
  const need = d.need as Items | undefined;
  if (need && Object.keys(need).length) w.site.need = need;
  else if (result?.status === "done" && !d.fits) delete w.site.need;
  if (typeof d.by === "string") w.site.by = d.by;
  else delete w.site.by;
  sites[w.what] = w.site;
}

const nodesIn = (w: Of<"cleared">, b: Belief) => b.find((t) => t.kind === "resource" && Math.hypot(t.pos[0] - w.x, t.pos[2] - w.z) <= w.radius);

const cleared: Kind<Of<"cleared">> = {
  // The survivor can only confirm this when it is there.
  met: (w, v) => far(v.b, w.x, w.z) <= Math.max(20, w.radius) && nodesIn(w, v.b).length === 0,
  left: (w, v) => (far(v.b, w.x, w.z) <= 60 + w.radius ? nodesIn(w, v.b).length : 1),
  next: (w, v) => {
    const b = v.b;
    for (const node of nodesIn(w, b)) {
      const sig = `fell:${node.id}`;
      if (v.barred(sig)) continue;
      return step({ skill: "harvest", args: { target: node.id, only: true, keep: v.reserved }, lane: "body", sig, why: `clear the ${node.name ?? node.type}`, left: (u) => (u.b.things.has(node.id) ? 1 : 0) });
    }
    if (far(b, w.x, w.z) > Math.max(20, w.radius)) return step(go(v, w.x, w.z, "go to the area to clear", undefined, 8));
    return nodesIn(w, b).length ? stuck("cannot reach the nodes that are left") : { kind: "met" };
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

/** Resolves a want into what can run now: the next body step, side steps, and any wait or block.
 * It visits every unmet want below the root, so one blocked branch does not hide work in another. */
export function resolve(root: Want, v: View): Resolved {
  const bill: Items = {};
  const reserve = (items: Items) => {
    for (const [i, n] of Object.entries(items)) {
      const item = named(v.b, i);
      bill[item] = Math.max(bill[item] ?? 0, n);
    }
  };
  const plan = resolveGoal<Want, Step>(root, {
    key: keyOf, label: say, met: (w) => met(w, v),
    next(w) {
      if (w.kind === "have") reserve(w.items);
      const n = KINDS[w.kind].next(w, v);
      if (n.kind !== "step") return n;
      n.step.for = w;
      if (n.step.uses) reserve(n.step.uses);
      return { ...n, side: n.step.lane === "side" };
    },
  });
  return { ...plan, bill };
}

/** Checks a want written by the model or loaded from disk. Throws an error the model can read. */
export function parseWant(input: unknown): Want {
  const w = (input ?? {}) as Record<string, unknown>;
  const items = (v: unknown): Items => {
    const entries = v && typeof v === "object" && !Array.isArray(v) ? Object.entries(v as Record<string, unknown>) : [];
    if (!entries.length || entries.some(([, n]) => typeof n !== "number" || !(n > 0))) throw new Error(`items must be {"item": count}, for example {"wood": 50}`);
    return Object.fromEntries(entries.map(([i, n]) => [i, Math.ceil(n as number)]));
  };
  const num = (k: string) => {
    if (typeof w[k] !== "number" || !Number.isFinite(w[k])) throw new Error(`${String(w.kind)} needs a number "${k}"`);
    return w[k] as number;
  };
  switch (w.kind) {
    case "have": return { kind: "have", items: items(w.items) };
    case "stock": return { kind: "stock", items: items(w.items) };
    case "built":
      if (typeof w.what !== "string" || !w.what) throw new Error(`built needs "what": a structure (forge, smithy, storage_box, bed, campfire) or a blueprint name`);
      if (w.tier !== undefined && !(typeof w.tier === "string" && BLUEPRINTS[w.what])) throw new Error(`"tier" goes with a blueprint name, such as {"kind":"built","what":"base_4x4","tier":"wood"}`);
      return { kind: "built", what: w.what, ...(typeof w.tier === "string" ? { tier: w.tier } : {}) };
    case "know":
      if (typeof w.of !== "string" || !w.of) throw new Error(`know needs "of": an item, for example "ore"`);
      return { kind: "know", of: w.of };
    case "cleared": return { kind: "cleared", x: num("x"), z: num("z"), radius: Math.min(120, Math.max(5, num("radius"))) };
    case "at": return { kind: "at", x: num("x"), z: num("z"), ...(typeof w.reach === "number" ? { reach: w.reach } : {}) };
    default: throw new Error(`unknown goal kind ${JSON.stringify(w.kind)}. Kinds: have, stock, built, know, cleared, at`);
  }
}
