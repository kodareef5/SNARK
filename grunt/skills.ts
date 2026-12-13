// The skills: small autonomous machines a task runs. Each one is a generator over the body's steps; it asks policies
// the narrow questions (decision points) and returns how it ended. A skill can be stopped between any two steps and
// started again with the same progress (a resumed task restarts its skill), so each is written to pick up from what it
// finds: its progress, and the world as believed.

import { type Belief, compass } from "./belief.ts";
import { build, capture, dismantle } from "./build.ts";
import { emote, perform } from "./idle.ts";
import { ROUTINES } from "./routines.ts";
import { fight } from "./combat.ts";
import { hunt, tame } from "./wildlife.ts";
import { escort, follow, repair, upkeep } from "./company.ts";
import { empty, light, loot, migrate, organize, peek, stash } from "./haul.ts";
import { kit } from "./kit.ts";
import { drink, eat, forage } from "./survival.ts";
import { ROLES } from "./know.ts";
import { type Costs, costsFor, type Danger, type RideKind, rideKind, type Route, WALK } from "./nav.ts";
import type { Remembered } from "./belief.ts";
import type { Arrival, Body, Run } from "./body.ts";
import type { Outcome, Vec3 } from "./protocol.ts";

export interface SkillContext {
  belief: Belief;
  body: Body;
  /** The task's own record, kept when the task is suspended and resumed. */
  progress: Record<string, unknown>;
  decide(point: string, candidates: string[], state: Record<string, unknown>): Run<string>;
  /** A note for the Director while the task runs. */
  note(text: string, data?: Record<string, unknown>): void;
}

export interface SkillResult {
  status: "done" | "blocked" | "failed";
  summary: string;
  data?: Record<string, unknown>;
}

export interface Skill {
  name: string;
  describe: string;
  params: Record<string, string>;
  /** Whether it drives the body (move, look, hands). Two such tasks never run at once. */
  body: boolean;
  run(ctx: SkillContext, args: Record<string, unknown>): Run<SkillResult>;
}

const YIELD: Record<string, string> = { tree: "wood", rock: "stone", bush: "fiber" };
const TOOLS: Record<string, string[]> = { tree: [...ROLES.hatchet, ...ROLES.pick], rock: [...ROLES.pick, ...ROLES.hatchet], bush: [] };

const SOURCE: Record<string, string> = { wood: "tree", thatch: "tree", stone: "rock", flint: "rock", metal: "rock", ore: "rock", obsidian: "rock", fiber: "bush", berries: "bush", berry: "bush", narcoberry: "bush", stimberry: "bush" };

export function gatherSource(item: string): string | undefined {
  return Object.hasOwn(SOURCE, item) ? SOURCE[item] : undefined;
}

interface HarvestPlace { x: number; z: number; map?: string }
interface HarvestYield {
  item: string;
  gathered: number;
  source: HarvestPlace & { id: string; name: string };
  last_drop?: HarvestPlace & { count: number };
}

function harvestPlace(b: Belief, pos: Vec3): HarvestPlace {
  const [x, , z] = pos, r = b.reference;
  if (!r || r.unit <= 0) return { x, z };
  const offsets = { north: r.origin[1] - z, south: z - r.origin[1], east: x - r.origin[0], west: r.origin[0] - x };
  return { x, z, map: r.axes.map((axis) => (offsets[axis] / r.unit).toFixed(1)).join(" ") };
}

export interface HarvestFind extends HarvestYield { carrying: number }

function harvestFinds(b: Belief, ...work: unknown[]): HarvestFind[] {
  return work.flatMap((p) => Object.values((p as { finds?: Record<string, HarvestYield> } | undefined)?.finds ?? {}))
    .map((f) => ({ ...f, carrying: b.count(f.item) }));
}

function describeFinds(finds: HarvestFind[]): string {
  const place = (at: HarvestPlace) => at.map ? `map ${at.map}` : `world ${Math.round(at.x)}, ${Math.round(at.z)}`;
  return finds.map((f) => `Gathered ${f.gathered} ${f.item}, last from ${f.source.name} at ${place(f.source)}. Carrying ${f.carrying} ${f.item}.${f.last_drop ? ` Last dropped ${f.last_drop.count} ${f.item} at ${place(f.last_drop)}.` : ""}`).join(" ");
}

function addGained(p: Record<string, unknown>, o: Outcome | undefined): number {
  const got = (o?.detail?.gained ?? {}) as Record<string, number>;
  const total = ((p.gained ??= {}) as Record<string, number>);
  let n = 0;
  for (const [k, v] of Object.entries(got)) (total[k] = (total[k] ?? 0) + v), (n += v);
  return n;
}

/** Takes an item in hand. Slots move when a stack runs out, so the outcome's item is checked, and a stale view of the
 * inventory is waited out before trying again. */
export function* hold(ctx: SkillContext, item: string): Run<boolean> {
  const b = ctx.belief;
  if (b.self?.held?.item === item) return true;
  for (let i = 0; i < 3; i++) {
    const slot = b.slotOf(item);
    if (slot === null) return false;
    const [o] = yield* ctx.body.settle(ctx.body.act([{ control: "select", slot }], `hold ${item}`), 2000);
    if (o?.status === "completed" && o.detail?.item === item) return true;
    const since = b.inventoryAt;
    yield { until: () => b.inventoryAt > since, ms: 1500 };
  }
  return false;
}

export function* holdBest(ctx: SkillContext, tools: string[]): Run<string | null> {
  for (const tool of tools) if (ctx.belief.slotOf(tool) !== null && (yield* hold(ctx, tool))) return tool;
  return null;
}

/** A look round, for appearance: the character already knows what is about it (its senses reach all round). */
function* lookAround(ctx: SkillContext): Run<SkillResult> {
  yield* ctx.body.scan();
  const kinds = new Map<string, number>();
  for (const t of ctx.belief.things.values()) kinds.set(t.type, (kinds.get(t.type) ?? 0) + 1);
  return { status: "done", summary: `I see ${[...kinds].map(([k, n]) => `${n} ${k}`).join(", ") || "nothing"}`, data: Object.fromEntries(kinds) };
}

/** Remembered dangers as costs on the ground near them: a way that keeps clear of them is worth some extra metres. */
export function dangerCosts(b: Belief): Danger[] {
  // 35 m: wider than a hunter notices a body (about 20 m for a raptor), so a way round is not a way into it.
  const seen = [...b.dangers.values()].filter((d) => b.now - d.t < 120000).map((d) => ({ pos: d.pos, radius: 35, cost: 40 }));
  // What the team marked as danger, or an enemy's place, is kept clear of as well.
  const marked = b.marks.filter((m) => m.kind === "danger" || m.kind === "enemy").map((m) => ({ pos: [m.x, 0, m.z] as Vec3, radius: 40, cost: 40 }));
  return [...seen, ...marked];
}

/** Metres of a route by kind, as words: "180 m: 140 ground, 40 bridge". */
function describeRoute(r: Route): string {
  const parts = Object.entries(r.metres).sort((a, b) => b[1] - a[1]).map(([k, m]) => `${m} ${k}`);
  return `${r.length} m (${parts.join(", ")})`;
}

function destination(b: Belief, args: Record<string, unknown>): { point: () => Vec3 | null; to: string | null; label: string } {
  // The owner, seen or where the map shows them; a mark on the map; or a place as the map screen's two numbers name it.
  // An owner named by id, out of sight, is tracked as the owner is: the id's last place goes stale.
  const named = typeof args.to === "string" ? b.things.get(args.to) : undefined;
  const ownerById = typeof args.to === "string" && (named ? !!named.name && b.owners.some((o) => o.toLowerCase() === named.name!.toLowerCase()) && b.age(named.seen) > 3000 : b.ownerIds.has(args.to));
  if (args.to === "owner" || ownerById) {
    const o = b.owner();
    return { point: () => b.owner()?.pos ?? null, to: o?.seen ? o.id! : null, label: o?.name ?? "my owner" };
  }
  if (typeof args.pin === "string") {
    const m = b.marks.find((k) => k.id === args.pin);
    return { point: () => (m ? [m.x, 0, m.z] : null), to: null, label: m ? `the ${m.kind} pin${m.label ? ` "${m.label}"` : ""}` : String(args.pin) };
  }
  if (Array.isArray(args.map) && args.map.length === 2) {
    const at = b.fromMapRef(Number(args.map[0]), Number(args.map[1]));
    return { point: () => at, to: null, label: `${args.map[0]} ${args.map[1]} on the map` };
  }
  const to = typeof args.to === "string" ? args.to : null;
  const point = to ? () => b.things.get(to)?.pos ?? null : () => [Number(args.x), 0, Number(args.z)] as Vec3;
  return { point, to, label: to ? (b.things.get(to)?.name ?? to) : `${Number(args.x)}, ${Number(args.z)}` };
}

/** An errand: somewhere it knows, by the best way it knows. */
/** Why it cannot set off: rooted by what it carries. */
function heavy(b: Belief): SkillResult | null {
  return b.self?.status.includes("overloaded") ? { status: "blocked", summary: "I carry too much to move: put some down (game_do give or stash, or drop it) first", data: { reason: "weight" } } : null;
}

function pilotable(b: Belief, ride: Remembered): boolean {
  return !!(b.assists?.kinds.includes("pilot") && ride.tags?.includes("pilot"));
}

/** Metres a second a suit's trained flyer makes over a city route, its rests and climbs counted, and seconds to set off and land. */
const SUIT_PACE = 15, SUIT_OFF = 4;

/**
 * Hands the steering to the game's pilot (a ride's, or the suit's trained flyer) for `destination`, and watches: a place
 * in the suit goes with its height, so a roof is landed on. The pilot finds its own way and corrects as it goes.
 */
function* pilot(ctx: SkillContext, target: string, destination: string | Vec3, reach: number, suit = false): Run<SkillResult> {
  const to = typeof destination === "string" ? destination : suit ? destination : [destination[0], destination[2]] as [number, number];
  const b = ctx.belief;
  const at = () => (typeof destination === "string" ? b.things.get(destination)?.pos : destination);
  // The assist does not always say it arrived: end it when the survivor has been within reach and still for 5 s.
  let still = { pos: b.pos, since: b.now };
  const settled = () => {
    if (Math.hypot(b.pos[0] - still.pos[0], b.pos[1] - still.pos[1], b.pos[2] - still.pos[2]) > 0.5) still = { pos: b.pos, since: b.now };
    const p = at();
    return !!p && Math.hypot(p[0] - b.pos[0], p[2] - b.pos[2]) <= reach && b.now - still.since > 5000;
  };
  const request = ctx.body.act([{ control: "assist", kind: "pilot", target, destination: to, within: reach }], "pilot to destination");
  // It checks in every few seconds and says how far is left as that falls; the pilot needs nothing from it meanwhile.
  let told = Infinity;
  try {
    for (const end = b.now + 310_000; !request.state.done && !settled() && b.now < end;) {
      yield { until: () => request.state.done || settled(), ms: 5000 };
      const p = at();
      const left = p ? Math.round(Math.hypot(p[0] - b.pos[0], p[2] - b.pos[2])) : 0;
      if (left < told * 0.66 && left > 30) ctx.note(`${(told = left)} m to go`);
    }
  } finally {
    if (!request.state.done) ctx.body.stop("pilot to destination");
  }
  if (!request.state.done && settled()) return { status: "done", summary: "arrived" };
  const outcome = request.state.outcomes[0];
  if (outcome?.status === "completed" && outcome.detail?.result === "arrived") return { status: "done", summary: "arrived" };
  const reason = outcome?.status === "interrupted" ? "interrupted" : outcome?.detail?.result ?? outcome?.code ?? "blocked";
  return { status: "blocked", summary: String(outcome?.detail?.reason ?? `travel ${reason}`), data: { reason } };
}

export function* walkTo(ctx: SkillContext, args: Record<string, unknown>): Run<SkillResult> {
  const b = ctx.belief;
  const stuck = heavy(b);
  if (stuck) return stuck;
  const { point, to, label } = destination(b, args);
  const reach = typeof args.reach === "number" ? args.reach : to ? 2.5 : 1.5;
  const goal = point();
  if (!goal) return { status: "failed", summary: `I don't know where ${to} is` };
  if (b.self?.steering === false && b.self.mount) return { status: "blocked", summary: "I am in a passenger seat", data: { reason: "passenger" } };
  const ride = b.self?.mount ? b.things.get(b.self.mount) : undefined;
  if (ride && pilotable(b, ride)) {
    const result = yield* pilot(ctx, ride.id, to ?? goal, reach);
    return result.status === "done" ? { status: "done", summary: `I'm at ${label}` } : result;
  }
  const r = yield* ctx.body.goTo(point, reach, { ...(to ? { ignore: to } : {}), sprint: !!args.run, dangers: () => dangerCosts(b) });
  if (r === "arrived") return { status: "done", summary: `I'm at ${label}` };
  return { status: "blocked", summary: r === "lost" ? `I lost sight of ${to}` : r === "unreachable" ? `I know no way to ${label}` : "something is in the way and I can't get round it", data: { reason: r } };
}

interface Way {
  id: string;
  how: string;
  seconds: number;
  ride?: Remembered;
  kind?: RideKind;
  /** Last place the ride can reach before the final walk. */
  stop?: Vec3;
  /** Flying in a tek suit. */
  suit?: "equipped" | "element";
}

/** A tek suit's flight: its speed, and a unit of element every two seconds aloft. */
const SUIT: RideKind = { on: "air", speed: 16 };
const SUIT_BURN_S = 2;

/** The ways the character could go: on foot, or on each ride it knows of near enough, each timed as a whole (walking
 * to it, the ride, walking on from where it must stop, mounting, climbing and landing). */
function ways(b: Belief, goal: Vec3): Way[] {
  const out: Way[] = [];
  const nav = b.nav;
  const walk = nav.w ? nav.route(b.pos, goal, WALK, dangerCosts(b)) : null;
  out.push({ id: "walk", how: "on foot", seconds: Math.round(walk ? walk.cost / 3.5 : (b.distance(goal) / 3.5) * 1.3) });
  const riding = b.self?.mount ?? null;
  for (const r of b.find((t) => !!t.tags?.includes("rideable") && b.distance(t.pos) < 200)) {
    if (r.id === riding && b.self?.steering === false) continue;
    const kind = rideKind(r.type, r.tags);
    const how = `the ${r.type} ${r.id}${r.id === riding ? " (riding it)" : ""}`;
    const overhead = kind.on === "air" ? 16 : 2;
    if (!nav.w) {
      if (pilotable(b, r)) {
        const toIt = r.id === riding ? 0 : b.distance(r.pos) / 3.5 + 4;
        const seconds = toIt + Math.hypot(goal[0] - r.pos[0], goal[2] - r.pos[2]) / kind.speed + overhead;
        out.push({ id: `ride:${r.id}`, how, seconds: Math.round(seconds), ride: r, kind });
      }
      continue;
    }
    const toIt = r.id === riding ? 0 : (nav.route(b.pos, r.pos, WALK)?.cost ?? Infinity) / 3.5 + 4;
    const ridden = nav.route(r.pos, goal, costsFor(kind), kind.on === "air" ? [] : dangerCosts(b));
    if (!ridden || !isFinite(toIt)) continue;
    const end = ridden.points.at(-1) ?? r.pos;
    const rest = ridden.near ? (nav.route(end, goal, WALK)?.cost ?? Infinity) / 3.5 + 4 : 0;
    const seconds = toIt + ridden.cost / 3.5 + rest + overhead;
    if (isFinite(seconds)) out.push({ id: `ride:${r.id}`, how, seconds: Math.round(seconds), ride: r, kind, ...(ridden.near ? { stop: end } : {}) });
  }
  // Some games power a suit from its own reserve. Others burn element carried by the rider.
  if (b.assists?.kinds.includes("pilot") && b.self?.status.includes("flight_suit_ready")) {
    out.push({ id: "suit", how: "the tek suit", seconds: Math.round(b.distance(goal) / SUIT_PACE + SUIT_OFF), kind: SUIT, suit: "equipped" });
  } else if (nav.w && (b.count("tek_suit") > 0 || b.self?.status.includes("tek_suit"))) {
    const flown = nav.route(b.pos, goal, costsFor(SUIT), []);
    if (flown) {
      const aloft = flown.cost / 3.5 + 10;
      const burn = Math.ceil(aloft / SUIT_BURN_S) + 2;
      if (b.count("element") >= burn) out.push({ id: "suit", how: `the tek suit (${burn} element)`, seconds: Math.round(aloft + 6), kind: SUIT, suit: "element" });
    }
  }
  return out.sort((x, y) => x.seconds - y.seconds);
}

function* dismount(ctx: SkillContext): Run<boolean> {
  const b = ctx.belief, id = b.self?.mount;
  if (!id) return true;
  if (b.self?.status.includes("airborne")) return false;
  yield* ctx.body.settle(ctx.body.act([{ control: "interact", target: id, verb: "dismount" }], "dismount"), 2000);
  yield { until: () => !b.self?.mount, ms: 1500 };
  return !b.self?.mount;
}

/** Gets on a ride: walks to it, faces it, mounts; a flyer climbs to where cliffs are below it. */
export function* board(ctx: SkillContext, ride: Remembered, kind: RideKind): Run<boolean> {
  const b = ctx.belief;
  const assisted = pilotable(b, ride);
  if (b.self?.mount !== ride.id) {
    if (!(yield* dismount(ctx))) return false;
    if (!assisted) {
      const r = yield* ctx.body.goTo(() => b.things.get(ride.id)?.pos ?? null, 2.6, { ignore: ride.id, dangers: () => dangerCosts(b) });
      if (r !== "arrived" || !(yield* ctx.body.face(ride.id))) return false;
    }
    // A pilotable ride handles the approach to its boarding point.
    const outcome = yield* ctx.body.perform({ control: "interact", target: ride.id, verb: "mount" }, `mount ${ride.id}`, assisted ? 60_000 : 2000);
    if (outcome?.status !== "completed") return false;
    yield { until: () => b.self?.mount === ride.id, ms: 1500 };
    if (b.self?.mount !== ride.id) return false;
  }
  if (assisted) return b.self?.steering !== false;
  if (kind.on === "air") {
    for (let i = 0; i < 12 && (b.self?.pos[1] ?? 0) < 45; i++) yield* ctx.body.settle(ctx.body.act([{ control: "jump", hold_ms: 2000 }], "climb"), 3000);
  }
  return true;
}

function* land(ctx: SkillContext): Run {
  const b = ctx.belief;
  yield* ctx.body.settle(ctx.body.act([{ control: "crouch", on: true }], "descend"), 1000);
  yield { until: () => (b.self?.pos[1] ?? 0) < 1.2, ms: 25000 };
  yield* ctx.body.settle(ctx.body.act([{ control: "crouch", on: false }], "landed"), 1000);
}

/** Gets on a mount or into a vehicle by id or name (walking to it), or off it. */
function* mountUp(ctx: SkillContext, args: Record<string, unknown>): Run<SkillResult> {
  const b = ctx.belief;
  const id = typeof args.target === "string" ? (b.things.has(args.target) ? args.target : b.find((t) => !!t.tags?.includes("rideable") && (t.name ?? t.type).toLowerCase() === String(args.target).toLowerCase())[0]?.id) : b.find((t) => !!t.tags?.includes("rideable"))[0]?.id;
  const ride = id ? b.things.get(id) : undefined;
  if (!ride) return { status: "failed", summary: `there is no ${String(args.target ?? "mount")} about to ride` };
  if (!(yield* board(ctx, ride, rideKind(ride.type, ride.tags)))) return { status: "blocked", summary: `I couldn't get on the ${ride.type}` };
  return { status: "done", summary: `I'm on the ${ride.type} ${ride.id}` };
}

function* getOff(ctx: SkillContext): Run<SkillResult> {
  return (yield* dismount(ctx)) ? { status: "done", summary: "I'm on foot" } : { status: "blocked", summary: "I couldn't get off here" };
}

/** A trek: a long way, over the map, by the quickest way the character has (on foot, or a ride it knows of),
 * keeping clear of known danger, and saying how the way goes. */
function* travel(ctx: SkillContext, args: Record<string, unknown>): Run<SkillResult> {
  const b = ctx.belief, p = ctx.progress;
  const stuck = heavy(b);
  if (stuck) return stuck;
  const { point, to, label } = destination(b, args);
  const goal = point();
  if (!goal) return { status: "failed", summary: `I don't know where ${to} is` };
  const start = b.pos, t0 = b.now;
  let told = Infinity, detours = Number(p.detours ?? 0);
  // How to go: asked for, or the quickest of the ways it has.
  const all = ways(b, goal);
  const asked = typeof args.by === "string" ? all.find((w) => w.id === `ride:${args.by}` || w.id === args.by) : undefined;
  const choice = asked?.id ?? (yield* ctx.decide("travel.mode", all.map((w) => w.id), { options: all.map((w) => ({ id: w.id, how: w.how, seconds: w.seconds, personal: !w.ride || w.ride.tags?.includes("personal") === true })) }));
  const way = all.find((w) => w.id === choice) ?? all[0]!;
  if (all.length > 1 && !p.way) ctx.note(`going ${way.how}, about ${way.seconds} s${all.length > 1 ? ` (${all.filter((w) => w !== way).map((w) => `${w.how} ${w.seconds} s`).join(", ")})` : ""}`);
  p.way = way.id;
  let costs: Costs = WALK;
  const suitPilot = way.suit === "equipped";
  const pilotId = way.ride && pilotable(b, way.ride) ? way.ride.id : suitPilot ? b.self!.id : null;
  if (way.ride && way.kind) {
    if (!(yield* board(ctx, way.ride, way.kind))) return { status: "blocked", summary: `I couldn't get on the ${way.ride.type}`, data: { reason: "board" } };
    costs = costsFor(way.kind);
  } else if (way.suit && !suitPilot) {
    if (b.self?.mount && !(yield* dismount(ctx))) return { status: "blocked", summary: "I need to land before using my suit" };
    // Into the suit (if it is in the bag), and up.
    if (!b.self?.status.includes("tek_suit")) {
      const slot = b.slotOf("tek_suit");
      if (slot !== null) yield* ctx.body.settle(ctx.body.act([{ control: "items", op: "equip", slot }], "put on the tek suit"), 1500);
      yield { until: () => !!b.self?.status.includes("tek_suit"), ms: 1000 };
    }
    for (let i = 0; i < 12 && (b.self?.pos[1] ?? 0) < 40; i++) yield* ctx.body.settle(ctx.body.act([{ control: "jump", hold_ms: 2000 }], "climb"), 3000);
    costs = costsFor(SUIT);
  } else if (b.self?.mount && !(yield* dismount(ctx))) return { status: "blocked", summary: "I need to land before changing rides" };
  const air = way.kind?.on === "air";
  const reach = typeof args.reach === "number" ? args.reach : 3;
  let r: Arrival;
  if (pilotId) {
    const dest = way.stop ?? to ?? point();
    if (!dest) return { status: "blocked", summary: `I lost track of ${label}`, data: { reason: "lost" } };
    const carried = yield* pilot(ctx, pilotId, dest, reach, suitPilot);
    if (carried.status !== "done") return carried;
    r = way.stop ? "near" : "arrived";
  } else {
    r = yield* ctx.body.goTo(point, reach, {
      ...(to ? { ignore: to } : {}), sprint: !!args.run, costs, ...(air ? {} : { dangers: () => dangerCosts(b) }),
      onRoute: (route, replans, why) => {
        const said: Record<string, string> = {
          bumped: "something the map does not show is in the way", "blocked ahead": "the way ahead turned out blocked",
          "worse ground ahead": "the ground ahead is not what the map shows (water where a bridge was, or worse)",
          "danger ahead": "I saw danger near the way", "target moved": `${label} moved`,
        };
        if (replans === 0 && !p.route) ctx.note(`on my way to ${label}: ${describeRoute(route)}`);
        else if (replans > 0 && route.length >= 5) (p.detours = ++detours), ctx.note(`${said[why ?? "bumped"]}; new way: ${describeRoute(route)} from here`);
        p.route = describeRoute(route);
      },
      onLeg: (left) => {
        if (left < told * 0.66 && left > 30) {
          told = left;
          ctx.note(`${left} m to go to ${label}`);
        }
      },
    });
    if (air) yield* land(ctx);
  }
  // A ride that stops short (a boat at the shore): off, and on foot the rest of the way.
  if (r === "near" && way.ride) {
    if (!(yield* dismount(ctx))) return { status: "blocked", summary: "I could not get off for the last walk", data: { reason: "dismount" } };
    r = yield* ctx.body.goTo(point, reach, { dangers: () => dangerCosts(b) });
  }
  if (r === "arrived" && args.dismount && !(yield* dismount(ctx))) return { status: "blocked", summary: "I arrived but could not get off here", data: { reason: "dismount" } };
  const walked = Math.round(Math.hypot(b.pos[0] - start[0], b.pos[2] - start[2]));
  const time = Math.round((b.now - t0) / 1000);
  const by = way.ride ? ` by ${way.how}${b.self?.mount ? " (still on it)" : ""}` : suitPilot ? " by the tek suit" : way.suit ? ` by the tek suit (${b.count("element")} element left)` : "";
  if (r === "arrived") return { status: "done", summary: `I'm at ${label}${by}, after ${time} s${detours ? ` and ${detours} detour${detours > 1 ? "s" : ""}` : ""}`, data: { seconds: time, detours, way: way.id } };
  if (r === "unreachable") return { status: "blocked", summary: `I know no way to ${label} from here (${walked} m from where I set out): explore toward it, or another way of travelling`, data: { reason: "unreachable" } };
  return { status: "blocked", summary: r === "lost" ? `I lost track of ${label}` : `I can't get through to ${label}`, data: { reason: r, detours } };
}

const DIRS: Record<string, [number, number]> = {
  north: [0, -1], "north-east": [0.71, -0.71], east: [1, 0], "south-east": [0.71, 0.71],
  south: [0, 1], "south-west": [-0.71, 0.71], west: [-1, 0], "north-west": [-0.71, -0.71],
};
const EXPLORE: Costs = { ...WALK, unknown: 1.05 };

/** Exploring: into ground it does not know, a stretch at a time toward the goal, stopping to report the moment
 * anything hostile comes within its senses (which reach all round: no stopping to look). */
function* explore(ctx: SkillContext, args: Record<string, unknown>): Run<SkillResult> {
  const b = ctx.belief, p = ctx.progress;
  const start = (p.start ??= b.pos) as Vec3;
  const dir = typeof args.toward === "string" ? DIRS[args.toward] : undefined;
  const far = typeof args.distance === "number" ? args.distance : 120;
  const goal: Vec3 | null = dir ? [start[0] + dir[0] * far, 0, start[2] + dir[1] * far]
    : typeof args.x === "number" && typeof args.z === "number" ? [args.x, 0, args.z] : null;
  if (!goal) return { status: "failed", summary: `explore takes toward (${Object.keys(DIRS).join(", ")}) or x and z` };
  // What was known before the exploring began, kept with the task, so a find is still a find after a pause.
  const known0 = new Set((p.known0 ??= [...b.things.keys()]) as string[]);
  const found = () => [...b.things.values()].filter((t) => !known0.has(t.id) && (t.kind === "creature" || t.kind === "player" || t.kind === "structure" || t.kind === "vehicle" || t.kind === "container"));
  const tell = (list: ReturnType<typeof found>) => list.map((t) => `${t.type}${t.name ? ` ${t.name}` : ""} ${t.id} ${Math.round(Math.hypot(t.pos[0] - start[0], t.pos[2] - start[2]))} m ${compass(Math.atan2(t.pos[0] - start[0], -(t.pos[2] - start[2])))} of where I set out${t.disposition === "hostile" ? " (hostile)" : ""}`).join("; ");
  // New trees, rocks and bushes by node name: count and position of the nearest.
  const nodes = () => {
    const by = new Map<string, { name: string; type: string; n: number; x: number; z: number }>();
    for (const t of b.find((r) => r.kind === "resource" && !known0.has(r.id))) {
      const name = t.name ?? t.type, had = by.get(name);
      if (had) had.n++;
      else by.set(name, { name, type: t.type, n: 1, x: Math.round(t.pos[0]), z: Math.round(t.pos[2]) });
    }
    return [...by.values()];
  };
  const land = () => {
    const list = nodes();
    return list.length ? `; nodes: ${list.map((n) => `${n.n} ${n.name} (nearest at ${n.x}, ${n.z})`).join(", ")}` : "";
  };
  for (let leg = 0; leg < 40; leg++) {
    const hostile = found().filter((t) => t.disposition === "hostile");
    if (hostile.length) return { status: "blocked", summary: `stopped exploring: ${tell(hostile)}. Also found: ${tell(found().filter((t) => t.disposition !== "hostile")) || "nothing else"}${land()}`, data: { reason: "hostile", found: found().map((t) => t.id), nodes: nodes() } };
    if (b.distance(goal) < 6) break;
    const route = b.nav.route(b.pos, goal, EXPLORE, dangerCosts(b));
    if (!route) return { status: "blocked", summary: `no way on that I can see; found: ${tell(found()) || "nothing"}${land()}`, data: { reason: "unreachable", found: found().map((t) => t.id), nodes: nodes() } };
    // The next stretch of the route, about 25 m: then the way on is chosen again from what is known by then.
    let acc = 0, stop = route.points.at(-1)!, prev = b.pos;
    for (const pt of route.points) {
      acc += Math.hypot(pt[0] - prev[0], pt[2] - prev[2]);
      prev = pt;
      if (acc >= 25) {
        stop = pt;
        break;
      }
    }
    const r = yield* ctx.body.goTo(() => stop, 2, { costs: EXPLORE, dangers: () => dangerCosts(b), until: () => found().some((t) => t.disposition === "hostile") });
    if (r === "unreachable") continue;
    if (r === "stopped") continue;
  }
  const went = Math.round(Math.hypot(b.pos[0] - start[0], b.pos[2] - start[2]));
  const data = { found: found().map((t) => t.id), nodes: nodes(), went, from: [start[0], start[2]], to: [b.pos[0], b.pos[2]] };
  // Not at the goal after all legs: report blocked, not done.
  if (b.distance(goal) >= 12) return { status: "blocked", summary: `stopped after ${went} m, could not reach ${dir ? args.toward : "the point"}; found: ${tell(found()) || "nothing of note"}${land()}`, data: { ...data, reason: "unreachable" } };
  return { status: "done", summary: `explored ${went} m ${dir ? `${args.toward}` : "toward the point"}; found: ${tell(found()) || "nothing of note"}${land()}`, data };
}

/** Drops surplus supplies one stack at a time, waiting for the bag and load to reflect each drop. */
export function* lighten(ctx: SkillContext, excess: (item: string) => number, loaded: () => boolean): Run<Record<string, number>> {
  const b = ctx.belief;
  const left: Record<string, number> = {};
  while (loaded()) {
    const supplies = (b.inventory?.slots ?? []).filter((s) => s.kind === "resource" || s.kind === "food");
    const next = supplies.map((slot) => ({ slot, count: Math.min(slot.count, excess(slot.item)) }))
      .filter((entry) => entry.count > 0).sort((a, b) => b.count - a.count)[0];
    if (!next) break;
    const { slot, count } = next;
    const remaining = b.count(slot.item) - count;
    const [o] = yield* ctx.body.settle(ctx.body.act([{ control: "items", op: "drop", slot: slot.slot, count }], `lighten ${slot.item}`), 5000);
    if (o?.status !== "completed") break;
    left[slot.item] = (left[slot.item] ?? 0) + count;
    const since = b.selfAt;
    yield { until: () => b.count(slot.item) <= remaining && b.selfAt > since, ms: 2000 };
    if (b.count(slot.item) > remaining) break;
  }
  return left;
}

/**
 * Drops some of one item at the survivor's feet, in a bag memory keeps to come back for. Exactly one of: `count` (that
 * many), `keep` (down to that many), `share` (that share of what is carried, 0.5 for half), or `until` ("walk": until
 * the survivor can walk; a number: until the load is under that share of the limit).
 */
function* drop(ctx: SkillContext, args: Record<string, unknown>): Run<SkillResult> {
  const b = ctx.belief;
  const item = typeof args.item === "string" ? args.item : "";
  const have = b.count(item);
  if (!item || have === 0) return { status: "failed", summary: item ? `I carry no ${item}` : "name the item to drop" };
  const num = (k: string) => (typeof args[k] === "number" && Number.isFinite(args[k]) ? (args[k] as number) : undefined);
  const [count, keep, share] = [num("count"), num("keep"), num("share")];
  const until = args.until === "walk" ? "walk" : num("until");
  if ([count, keep, share, until].filter((x) => x !== undefined).length !== 1) return { status: "failed", summary: "give exactly one of count, keep, share or until" };
  const loaded = until === undefined ? () => true : () => (until === "walk" ? !!heavy(b) : b.weightFraction() >= until);
  // With `until`, a tenth of what is carried at a time, so it stops near the line rather than far under it.
  const target = until !== undefined ? have
    : count !== undefined ? Math.min(have, Math.max(0, Math.floor(count)))
    : keep !== undefined ? Math.max(0, have - Math.max(0, Math.floor(keep)))
    : Math.floor(have * Math.min(1, Math.max(0, share!)));
  const piece = until !== undefined ? Math.max(1, Math.ceil(have / 10)) : Infinity;
  let dropped = 0;
  while (dropped < target && loaded()) {
    const slot = (b.inventory?.slots ?? []).filter((x) => x.item === item).sort((x, y) => y.count - x.count)[0];
    if (!slot) break;
    const n = Math.min(slot.count, target - dropped, piece);
    const before = b.count(item), since = b.selfAt;
    const [o] = yield* ctx.body.settle(ctx.body.act([{ control: "items", op: "drop", slot: slot.slot, count: n }], `drop ${n} ${item}`), 5000);
    if (o?.status !== "completed") break;
    yield { until: () => b.count(item) <= before - n && b.selfAt > since, ms: 2000 };
    if (b.count(item) > before - n) break;
    dropped += n;
  }
  if (!dropped) return { status: "blocked", summary: `dropped no ${item}`, data: { reason: "nothing" } };
  return { status: "done", summary: `dropped ${dropped} ${item} at ${b.self?.map_ref ?? b.pos.map(Math.round).join(", ")}; ${b.count(item)} left in the bag; load ${Math.round(b.weightFraction() * 100)}%`, data: { left: { [item]: dropped }, at: [...b.pos] } };
}

/** Leave bulky raw supplies in a recoverable bag when the survivor cannot walk. */
function* unload(ctx: SkillContext, args: Record<string, unknown> = {}): Run<SkillResult> {
  const b = ctx.belief;
  const reserve: Record<string, number> = { stone: 8, wood: 12, thatch: 16, fiber: 16, flint: 4 };
  // `below`: drop until the load is under this share of the limit. Default: until the survivor can walk.
  const below = typeof args.below === "number" ? args.below : null;
  const stuck = () => !!heavy(b) || (below !== null && b.weightFraction() >= below);
  // Bulk materials keep a starter supply. Any other resource or food keeps 20. `keep` lists what the plan needs:
  // those go last, only once everything else is down and the survivor still cannot walk.
  const keep = args.keep && typeof args.keep === "object" ? (args.keep as Record<string, number>) : {};
  let left = yield* lighten(ctx, (item) => b.count(item) - Math.max(reserve[item] ?? 20, keep[item] ?? 0), stuck);
  // What the plan needs goes only when the survivor cannot walk at all, not merely to make room.
  if (heavy(b) && Object.keys(keep).length) {
    const more = yield* lighten(ctx, (item) => b.count(item) - (reserve[item] ?? 20), stuck);
    for (const [i, n] of Object.entries(more)) left = { ...left, [i]: (left[i] ?? 0) + n };
  }
  if (stuck()) return { status: "blocked", summary: "My remaining gear is too heavy to walk with.", data: { reason: "weight", left } };
  return { status: "done", summary: `I can walk with this load. Left at ${b.self?.map_ref ?? b.pos.join(", ")}: ${Object.entries(left).map(([i, n]) => `${n} ${i}`).join(", ") || "nothing"}.`, data: { left, at: [...b.pos] } };
}

/** Gathers from trees, rocks or bushes near where it started, until none is left there or it has enough. */
export function* harvest(ctx: SkillContext, args: Record<string, unknown>, satisfied?: () => boolean): Run<SkillResult> {
  const b = ctx.belief, p = ctx.progress;
  // The kind of the target, when one is named and the kind is not.
  const kind = String(args.kind ?? (typeof args.target === "string" ? b.things.get(args.target)?.type : undefined) ?? "tree");
  if (!(kind in YIELD)) return { status: "failed", summary: `I can't harvest ${kind}` };
  // Just the one, until it is gone: a rock in the way of a build.
  const only = args.only === true && typeof args.target === "string" ? args.target : null;
  const radius = typeof args.radius === "number" ? args.radius : 25;
  const want = typeof args.count === "number" ? args.count : null;
  // `until`: inventory counts to reach (gather's way of asking), where `count` is what this task gains of the yield.
  const until = args.until && typeof args.until === "object" ? (args.until as Record<string, number>) : null;
  const item = YIELD[kind]!;
  // `node` limits harvesting to nodes of that name. `keep` lists items it must not drop.
  const named = typeof args.node === "string" ? args.node : null;
  const kept = args.keep && typeof args.keep === "object" ? (args.keep as Record<string, number>) : {};
  // Where it works: the target asked for, else here, else (none of the kind near) the nearest one it knows of.
  if (!p.anchor) {
    const asked0 = typeof args.target === "string" ? b.things.get(args.target) : undefined;
    const known = b.find((r) => r.type === kind && (!named || r.name === named));
    p.anchor = asked0?.pos ?? (known.some((r) => b.distance(r.pos) <= radius) || !known.length ? b.pos : known[0]!.pos);
  }
  let anchor = p.anchor as [number, number, number];
  const unreachable = new Set((p.unreachable ??= []) as string[]);
  const have = () => ((p.gained as Record<string, number> | undefined)?.[item] ?? 0);
  const enough = () => satisfied?.() || (want !== null && have() >= want) || (!!until && Object.entries(until).every(([i, n]) => b.count(i) >= n));
  const touched = (p.touched ??= []) as string[];
  const start = (p.startingItems ??= Object.fromEntries((b.inventory?.slots ?? []).map((s) => [s.item, b.count(s.item)]))) as Record<string, number>;
  const loaded = () => b.weightFraction() > 0.95 || !!heavy(b);
  const finds = (p.finds ??= {}) as Record<string, HarvestYield>;
  function* record(node: Remembered, o: Outcome | undefined): Run<number> {
    const got = addGained(p, o);
    if (!got) return 0;
    if (!touched.includes(node.id)) touched.push(node.id);
    for (const [item, n] of Object.entries((o?.detail?.gained ?? {}) as Record<string, number>)) {
      if (n <= 0 || gatherSource(item) !== kind) continue;
      const source = { id: node.id, name: node.name ?? kind, ...harvestPlace(b, node.pos) };
      const find = finds[item] ??= { item, gathered: 0, source };
      find.gathered += n;
      find.source = source;
    }
    if (until || want !== null) {
      const since = b.now;
      yield { until: () => b.selfAt > since && b.inventoryAt > since, ms: 1500 };
      const left = yield* lighten(ctx, (name) => {
        if (!(name in (p.gained as Record<string, number>))) return 0;
        const keep = Math.max(start[name] ?? 0, until?.[name] ?? 0, kept[name] ?? 0, name === item && want !== null ? (start[name] ?? 0) + want : 0);
        return b.count(name) - keep;
      }, loaded);
      if (Object.keys(left).length) {
        const words = Object.entries(left).map(([name, n]) => `${n} ${name}`).join(", ");
        const at = harvestPlace(b, b.pos);
        for (const [item, count] of Object.entries(left)) if (finds[item]) finds[item]!.last_drop = { ...at, count };
        ((p.drops ??= []) as unknown[]).push({ x: at.x, z: at.z, items: left });
        ctx.note(`I left ${words} at ${b.self?.map_ref ?? b.pos.join(", ")} to carry what was requested`, { left, at: [...b.pos], ...(at.map ? { map: at.map } : {}) });
      }
    }
    return got;
  }
  let moves = 0;
  // What is about the character is known all at once: no looking round before deciding there is none near.
  // What it could not get at is said, so "done" is never taken for "none left".
  const summary = () => {
    const yields = Object.entries((p.gained ?? {}) as Record<string, number>).map(([name, n]) => `${n} ${name}`).join(", ");
    const missed = [...unreachable].filter((id) => b.things.has(id));
    const nodes = touched.length === 1 ? kind : kind === "bush" ? "bushes" : `${kind}s`;
    return `gathered ${yields || "nothing"} from ${touched.length} ${nodes}${missed.length ? `; ${missed.length} I could not get at (${missed.join(", ")})` : ""}`;
  };
  const done = (words: string, reason?: string): SkillResult => {
    const finds = harvestFinds(b, p);
    const extra = describeFinds(finds.filter((f) => f.last_drop || f.item === "ore" || f.item === "metal" || f.item === "obsidian"));
    return { status: "done", summary: extra ? `${words}. ${extra}` : words, data: { gained: p.gained, finds, ...(reason ? { reason } : {}) } };
  };
  p.targets ??= 0;
  const tool = kind === "bush" ? null : yield* holdBest(ctx, TOOLS[kind]!);
  const first = typeof args.target === "string" && !p.first_done ? args.target : null;
  while (true) {
    if (only && p.first_done && !b.things.has(only)) return done(`the ${kind} ${only} is gone; ${summary()}`);
    if (enough() && !heavy(b)) return done(summary());
    if (loaded()) return { status: "blocked", summary: `too heavy to carry more; ${summary()}`, data: { gained: p.gained, reason: "weight" } };
    const short = until ? Object.entries(until).filter(([name, n]) => b.count(name) < n) : [];
    const goal = want !== null || short.some(([name]) => name === item) ? item : short[0]?.[0];
    if (goal && ["flint", "ore", "obsidian"].includes(goal) && (!tool || !ROLES.pick.includes(tool))) {
      return { status: "blocked", summary: `I need a working pick to get ${goal} from a rock; ${summary()}`, data: { reason: "tool", gained: p.gained } };
    }
    const canYield = (r: Remembered) => r.type === kind && !unreachable.has(r.id) && (!named || r.name === named) &&
      !((goal === "ore" || goal === "obsidian") && r.name === "rubble") && !(goal === "obsidian" && r.name === "rock");
    const near = b.find((r) => canYield(r) && Math.hypot(r.pos[0] - anchor[0], r.pos[2] - anchor[2]) <= radius);
    if (goal === "ore" || goal === "obsidian") near.sort((a, b) => Number(b.name === "metal_rock") - Number(a.name === "metal_rock"));
    if (!near.length) {
      // None left here but some known elsewhere, and more wanted: move on to the nearest patch.
      const other = b.find((r) => canYield(r) && b.distance(r.pos) < 150)[0];
      if (other && (want !== null || until) && moves < 3) {
        moves++;
        anchor = p.anchor = other.pos;
        continue;
      }
      const shortOf = until ? Object.entries(until).filter(([i, n]) => b.count(i) < n).map(([i, n]) => `${n - b.count(i)} ${i}`).join(", ") : want !== null ? `${want - have()} ${item}` : "";
      const why = shortOf ? `no ${kind}s left that I know of; ${summary()}, short of ${shortOf}` : summary();
      return shortOf ? { status: "blocked", summary: why, data: { gained: p.gained, reason: "none_near" } } : done(why, "none_near");
    }
    const candidates = near.map((r) => {
      const danger = b.dangerNear(r.pos);
      return { id: r.id, distance: Math.round(b.distance(r.pos) * 10) / 10, danger_m: danger ? Math.round(danger.distance) : null };
    });
    const asked = only ?? (first && near.some((r) => r.id === first) ? first : null);
    p.first_done = true;
    const target = asked ?? (yield* ctx.decide("harvest.target", [...near.map((r) => r.id), "stop"], { kind, tool, candidates }));
    if (target === "stop") {
      const d = b.dangerNear(near[0]!.pos)!;
      return { status: "blocked", summary: `every ${kind} left is near the ${d?.type ?? "danger"} I saw ${Math.round((d?.age ?? 0) / 1000)} s ago; ${summary()}`, data: { gained: p.gained, reason: "danger", danger: d } };
    }
    // With the game's harvest assist, near is enough: the assist closes in and faces the thing itself.
    const assisted = !!b.assists?.kinds.includes("harvest");
    const node = b.things.get(target);
    if (!node) return { status: "blocked", summary: `I lost sight of ${target}; ${summary()}` };
    const there = node.pos;
    if (!assisted || b.distance(there) > 12) {
      const arrival = yield* ctx.body.walkTo(() => b.things.get(target)?.pos ?? null, assisted ? 6 : kind === "rock" ? 2.2 : 1.8, { ignore: target });
      if (arrival === "lost") continue;
      if (arrival === "blocked" || (!assisted && !(yield* ctx.body.face(target)))) {
        unreachable.add(target);
        (p.unreachable as string[]).push(target);
        continue;
      }
    }
    let misses = 0;
    // The game's assist works the hands: one action takes the thing (or as much as is wanted), at the tool's pace.
    if (b.assists?.kinds.includes("harvest")) {
      const left = want !== null ? want - have() : until && goal ? until[goal]! - b.count(goal) : undefined;
      const [o] = yield* ctx.body.settle(ctx.body.act([{ control: "assist", kind: "harvest", target, ...(left !== undefined ? { until: { item: goal, count: Math.max(1, left) } } : {}) }], `harvest ${target}`), 120_000);
      yield* record(node, o);
      const res = (o?.detail as { result?: string } | undefined)?.result;
      if (res === "obstructed" || res === "out_of_reach" || res === "lost") unreachable.add(target), (p.unreachable = [...unreachable]);
      if (res === "weight" && loaded()) return { status: "blocked", summary: `too heavy to carry more; ${summary()}`, data: { gained: p.gained, reason: "weight" } };
      if (!b.things.has(target)) p.targets = Number(p.targets) + 1;
      if (o?.status === "interrupted") return { status: "blocked", summary: `interrupted; ${summary()}`, data: { gained: p.gained, reason: "interrupted" } };
      continue;
    }
    while (b.things.has(target) && !enough()) {
      const action = kind === "bush"
        ? { control: "interact" as const, target, verb: "harvest", hold_ms: 2000 }
        : { control: "use" as const, hand: "primary" as const, hold_ms: 1800 };
      const [o] = yield* ctx.body.settle(ctx.body.act([action], `harvest ${target}`), 4000);
      const got = yield* record(node, o);
      misses = got ? 0 : misses + 1;
      if (o?.status === "failed" && o.code === "out_of_reach" && !(yield* ctx.body.face(target))) break;
      const next = yield* ctx.decide("harvest.next", ["continue", "next_target", "stop"], {
        kind, target, target_gone: !b.things.has(target), yield_last: got, misses, weight: Math.round(b.weightFraction() * 100) / 100, gained: { ...((p.gained ?? {}) as object) },
      });
      if (next === "stop") return done(`stopped: ${summary()}`);
      if (next === "next_target") break;
    }
    if (!b.things.has(target)) p.targets = Number(p.targets) + 1;
  }
}

/** Runs from a threat until it is far, or out of sight long enough. */
function* flee(ctx: SkillContext, args: Record<string, unknown>): Run<SkillResult> {
  const b = ctx.belief;
  const from = typeof args.from === "string" ? args.from : null;
  const heardYaw = typeof args.yaw === "number" ? args.yaw : null;
  const start = b.now;
  let safeSince = -1;
  while (b.now - start < 30000) {
    const t = from ? b.things.get(from) : undefined;
    const d = t ? b.distance(t.pos) : Infinity;
    const safe = !t ? b.now - start > 4000 : d > 30 || (b.age(t.seen) > 4000 && d > 15);
    if (safe) {
      if (safeSince < 0) safeSince = b.now;
      if (b.now - safeSince > 2000) {
        ctx.body.stop("safe");
        return { status: "done", summary: t ? `got away; the ${t.type} is ${Math.round(d)} m off` : "nothing followed me" };
      }
    } else safeSince = -1;
    const away = t ? b.yawTo(t.pos) + Math.PI : heardYaw !== null ? heardYaw + Math.PI : (b.self?.yaw ?? 0);
    const yaw = Math.atan2(Math.sin(away), Math.cos(away));
    ctx.body.act([{ control: "look", yaw, pitch: 0 }, { control: "move", forward: 1, strafe: 0, sprint: true, duration_ms: 500 }], "flee");
    yield { ms: 200 };
  }
  ctx.body.stop("flee timed out");
  return { status: "blocked", summary: "I couldn't shake it off" };
}

/** Gathers until the inventory holds a whole list of materials: trees, then rocks, then bushes, as each is needed. */
export function* gather(ctx: SkillContext, args: Record<string, unknown>): Run<SkillResult> {
  const b = ctx.belief, p = ctx.progress;
  const items = (args.items && typeof args.items === "object" ? args.items : {}) as Record<string, number>;
  const unknown = Object.keys(items).filter((i) => !gatherSource(i));
  if (unknown.length || !Object.keys(items).length) return { status: "failed", summary: `I can gather ${Object.keys(SOURCE).join(", ")}, not ${unknown.join(", ") || "nothing"}` };
  const short = () => Object.entries(items).filter(([i, n]) => b.count(i) < n);
  for (const kind of ["tree", "rock", "bush"]) {
    const want = Object.fromEntries(Object.entries(items).filter(([i]) => gatherSource(i) === kind));
    if (!Object.keys(want).length || Object.entries(want).every(([i, n]) => b.count(i) >= n)) continue;
    const sub: SkillContext = { ...ctx, progress: ((p[kind] ??= {}) as Record<string, unknown>) };
    const r = yield* harvest(sub, { kind, until: want, ...(typeof args.radius === "number" ? { radius: args.radius } : {}), ...(args.keep ? { keep: args.keep } : {}) });
    if (r.status !== "done" && (r.data?.reason === "weight" || Object.entries(want).some(([i, n]) => b.count(i) < n))) return { status: "blocked", summary: `gathering from ${kind}s: ${r.summary}`, data: { reason: r.data?.reason ?? "none_near", ...(r.data?.danger ? { danger: r.data.danger } : {}), short: Object.fromEntries(short().map(([i, n]) => [i, n - b.count(i)])) } };
  }
  const left = short();
  if (left.length) return { status: "blocked", summary: `still short of ${left.map(([i, n]) => `${n - b.count(i)} ${i}`).join(", ")}`, data: { reason: "none_near" } };
  const finds = harvestFinds(b, p.tree, p.rock, p.bush);
  const extra = describeFinds(finds.filter((f) => !(f.item in items) || f.last_drop || f.item === "ore" || f.item === "obsidian"));
  const stock = Object.keys(items).map((i) => `${b.count(i)} ${i}`).join(", ");
  return { status: "done", summary: `I have ${stock}.${extra ? ` ${extra}` : ""}`, data: { items, finds } };
}

// --- Building: grunt/build.ts -------------------------------------------------------------------------------

function* levelUp(ctx: SkillContext, args: Record<string, unknown>): Run<SkillResult> {
  const stat = String(args.stat ?? "");
  const stats = ctx.belief.levelStats;
  if (!stats.length) return { status: "blocked", summary: "This survivor has no trainable attributes." };
  if (!stats.includes(stat)) return { status: "blocked", summary: `Choose a stat from ${stats.join(", ")}.` };
  const [outcome] = yield* ctx.body.settle(ctx.body.act([{ control: "level_up", stat }], `raise ${stat}`));
  if (outcome?.status === "completed") return { status: "done", summary: `Spent one stat point on ${stat}.`, data: { raised: stat } };
  const reason = outcome?.detail?.reason ?? outcome?.code ?? "no confirmation from the game";
  return { status: "blocked", summary: `Could not raise ${stat}: ${reason}.`, data: { reason } };
}

export function* craft(ctx: SkillContext, args: Record<string, unknown>): Run<SkillResult> {
  const item = String(args.item ?? ""), count = Math.max(1, Number(args.count ?? 1));
  const recipe = ctx.belief.inventory?.craftable.find((r) => r.item === item);
  if (!recipe) return { status: "failed", summary: `I don't know how to make ${item}` };
  if (recipe.level) return { status: "blocked", summary: `${item} is learned at level ${recipe.level}; I can't make it yet`, data: { reason: "level", level: recipe.level } };
  if (recipe.can < count) return { status: "blocked", summary: `I can make ${recipe.can} ${item}, not ${count}: it needs ${Object.entries(recipe.needs).map(([k, v]) => `${v} ${k}`).join(", ")} each`, data: { can: recipe.can, needs: recipe.needs } };
  const [o] = yield* ctx.body.settle(ctx.body.act([{ control: "craft", item, count }], `craft ${count} ${item}`), recipe.seconds * count * 1000 + 3000);
  if (o?.status === "completed") return { status: "done", summary: `made ${count} ${item}` };
  return { status: "failed", summary: `crafting ${item} ${o?.status ?? "never finished"}${o?.code ? `: ${o.code}` : ""}` };
}

/** Hands things to someone: walks up to them and lets the things fall at their feet, where they take them up. */
function* give(ctx: SkillContext, args: Record<string, unknown>): Run<SkillResult> {
  const b = ctx.belief;
  const want = args.items && typeof args.items === "object" && !Array.isArray(args.items) ? (args.items as Record<string, number>) : null;
  const names = Array.isArray(args.items) ? (args.items as string[]) : null;
  const surplus = (item: string) => names?.includes(item) ? 0 : b.count(item) - (want?.[item] ?? 0);
  const left = yield* lighten(ctx, surplus, () => !!heavy(b));
  const lightened = Object.entries(left).map(([k, v]) => `${v} ${k}`).join(", ");
  const leftAt = b.self?.map_ref ? `${b.self.map_ref} on the map` : `${Math.round(b.pos[0])}, ${Math.round(b.pos[2])}`;
  const dropAt = [b.pos[0], b.pos[2]];
  if (heavy(b)) return { status: "blocked", summary: `I carry too much to walk it over. Come and take some at ${leftAt}${lightened ? `; I put down ${lightened}` : ""}.`, data: { reason: "weight", left, at: dropAt } };
  const { point, to, label } = destination(b, { to: args.to ?? "owner" });
  if (!point()) return { status: "failed", summary: `I don't know where ${label} is` };
  const r = yield* ctx.body.goTo(point, 2.5, { ...(to ? { ignore: to } : {}), dangers: () => dangerCosts(b) });
  if (r !== "arrived") return { status: "blocked", summary: r === "lost" ? `I lost sight of ${label}` : `I couldn't get to ${label}`, data: { reason: r } };
  // What was asked for, or else what was gathered: resources, never the gear in use.
  const given: Record<string, number> = {};
  for (const slot of [...(b.inventory?.slots ?? [])]) {
    if (want ? want[slot.item] === undefined : names ? !names.includes(slot.item) : slot.kind !== "resource") continue;
    const left = want ? want[slot.item]! - (given[slot.item] ?? 0) : slot.count;
    const count = Math.min(slot.count, left);
    if (count <= 0) continue;
    const [o] = yield* ctx.body.settle(ctx.body.act([{ control: "items", op: "drop", slot: slot.slot, count }], `give ${count} ${slot.item}`), 5000);
    if (o?.status === "completed") given[slot.item] = (given[slot.item] ?? 0) + count;
  }
  const words = Object.entries(given).map(([k, v]) => `${v} ${k}`).join(", ");
  const behind = lightened ? `; ${lightened} I had to leave on the ground at ${leftAt} to be able to walk` : "";
  // Nothing was handed over, so this is not a delivery, even if surplus was dropped.
  if (!words) return { status: "blocked", summary: `${want || names ? "I carry none of that" : "I carry nothing gathered to give"}${behind}`, data: { reason: "nothing", left, ...(lightened ? { at: dropAt } : {}) } };
  return { status: "done", summary: `put ${words} at ${label}'s feet, for them to take up${behind}`, data: { given, ...(lightened ? { left, at: dropAt } : {}) } };
}

function* team(ctx: SkillContext, args: Record<string, unknown>): Run<SkillResult> {
  const op = args.op;
  if (op === "leave" || op === "accept" || op === "decline") {
    const [o] = yield* ctx.body.settle(ctx.body.act([{ control: "team", op }], `team ${op}`));
    return o?.status === "completed" ? { status: "done", summary: String(o.detail?.said ?? `${op} done`) } : { status: "blocked", summary: String(o?.detail?.reason ?? o?.code ?? "no answer from the game") };
  }
  if (op !== "create" && op !== "invite") return { status: "blocked", summary: "choose create, invite, accept, decline or leave" };
  const value = op === "create" ? args.name : args.who;
  const name = typeof value === "string" ? value.trim() : "";
  if (!name) return { status: "blocked", summary: op === "create" ? "give the tribe a name" : "name the survivor to invite" };
  const action = op === "create" ? { control: "team", op, name } as const : { control: "team", op, who: name } as const;
  const [outcome] = yield* ctx.body.settle(ctx.body.act([action], `team ${op} ${name}`));
  if (outcome?.status === "completed") {
    return { status: "done", summary: String(outcome.detail?.said ?? (op === "create" ? `founded ${name}` : `invited ${name}`)) };
  }
  return { status: "blocked", summary: String(outcome?.detail?.reason ?? outcome?.code ?? "no answer from the game") };
}

/** A mark on the map for the team: where it stands, or at x and z; or one taken away. */
function* pin(ctx: SkillContext, args: Record<string, unknown>): Run<SkillResult> {
  const b = ctx.belief;
  if (typeof args.remove === "string") {
    const [o] = yield* ctx.body.settle(ctx.body.act([{ control: "mark", op: "remove", id: args.remove }], "unpin"), 3000);
    return o?.status === "completed" ? { status: "done", summary: `took ${args.remove} off the map` } : { status: "failed", summary: `could not take ${args.remove} away${o?.code ? `: ${o.code}` : ""}` };
  }
  const kind = String(args.kind ?? "resource");
  const at: [number, number] = typeof args.x === "number" && typeof args.z === "number" ? [args.x, args.z] : [b.pos[0], b.pos[2]];
  const label = typeof args.label === "string" ? args.label.slice(0, 24) : undefined;
  const [o] = yield* ctx.body.settle(ctx.body.act([{ control: "mark", op: "add", kind, at, ...(label ? { label } : {}), shared: args.shared !== false }], `pin ${kind}`), 3000);
  return o?.status === "completed" ? { status: "done", summary: `put a ${kind} pin${label ? ` "${label}"` : ""} on the map at ${Math.round(at[0])}, ${Math.round(at[1])} for the team` } : { status: "failed", summary: `could not pin it${o?.code ? `: ${o.code}` : ""}` };
}

function* say(ctx: SkillContext, args: Record<string, unknown>): Run<SkillResult> {
  const text = String(args.text ?? "");
  const channel = (["local", "global", "group"].includes(String(args.channel)) ? args.channel : "local") as "local" | "global" | "group";
  yield* ctx.body.settle(ctx.body.act([{ control: "chat", channel, text }], "say"), 2000);
  return { status: "done", summary: `said "${text}"` };
}

export const SKILLS: Record<string, Skill> = {
  drink: { name: "drink", describe: "Drink from a filled vessel or find water on the map, walk to it, drink and refill a vessel.", params: { nearby: "only use water within 64 m" }, body: true, run: drink },
  forage: { name: "forage", describe: "Gather edible berries for a meal from known bushes, avoiding danger.", params: {}, body: true, run: forage },
  eat: { name: "eat", describe: "Eat safe food from the bag while travelling or working.", params: {}, body: false, run: eat },
  walk_to: {
    name: "walk_to", describe: "An errand: walk to a place (x, z) or a thing or person by id, nearby or in ground you know, by the best way you know.",
    params: { x: "number", z: "number", to: "entity id, or owner, in place of x and z", pin: "a map mark's id (game_look's pins)", map: "[first, second]: a place as players name it on the map screen", reach: "metres (default 1.5, or 2.5 to a thing)", run: "boolean: sprint" },
    body: true, run: walkTo,
  },
  travel: {
    name: "travel", describe: "A trek across the map by the quickest way the character has: on foot or a ride it knows of (it gets on, flies, drives or sails, and gets off where it must). Keeps clear of known danger, goes round what turns out blocked, and notes how it goes.",
    params: { x: "number", z: "number", to: "entity id, or owner, in place of x and z", pin: "a map mark's id (game_look's pins)", map: "[first, second]: a place as players name it on the map screen", reach: "metres (default 3)", run: "boolean: sprint where it can", by: "a ride's id, or walk (default: the quickest way it has)", dismount: "boolean: get off at the end" },
    body: true, run: travel,
  },
  explore: {
    name: "explore", describe: "Explore unknown or enemy ground toward a direction or point, stopping to report the moment anything hostile comes within its senses, and saying what it found.",
    params: { toward: "north | north-east | east | ... (or x and z)", x: "number", z: "number", distance: "metres (default 120)" },
    body: true, run: explore,
  },
  harvest: {
    name: "harvest", describe: "Gather from trees, rocks or bushes near where it starts (best tool in hand), until none is left near, or until `count` of the main yield.",
    params: { kind: "tree | rock | bush", target: "entity id (optional): the one to start with", only: "boolean: just the target, until it is gone (to clear it away)", count: "number (optional): stop once this many wood, stone or fiber ITEMS are gathered (a tree gives about 150 wood with a hatchet); leave it out to clear every one near", radius: "metres around the start (default 25)", until: "{item: count} (optional): stop when the inventory holds these", node: "only nodes of this name (metal_rock)", keep: "{item: count}: do not drop these to lose weight" },
    body: true, run: harvest,
  },
  gather: {
    name: "gather", describe: "Gather until the inventory holds a whole list of materials (wood, thatch, stone, flint, ore, obsidian, fiber, berries). A pick gets ore from metal rocks and sometimes ordinary rocks. The result gives observed sources, carry counts and surplus drops.",
    params: { items: "{material: count}, the totals to have", radius: "metres around each patch (default 25)", keep: "{item: count}: do not drop these to lose weight" }, body: true, run: gather,
  },
  flee: { name: "flee", describe: "Run from a threat until it is far or lost.", params: { from: "entity id", yaw: "the world yaw it was heard from" }, body: true, run: flee },
  hunt: { name: "hunt", describe: "Hunt nearby wild prey and harvest its carcass for meat and hide.", params: { target: "wild prey or animal carcass id (default: nearest)" }, body: true, run: hunt },
  tame: { name: "tame", describe: "Knock out a wild animal and supply its food. It eats while you work elsewhere.", params: { target: "wild creature id (default: nearby prey with food in your bag)" }, body: true, run: tame },
  fight: {
    name: "fight", describe: "Fight with what the character has: a bow from range (it keeps its distance, leads and looses) or the best blade. The game's assist works the hands; this chooses whom, with what and when to stop. all: clear every hostile creature about, one at a time.",
    params: { target: "entity id (or all)", all: "boolean: every hostile creature about, hunting and nearest first", retreat: "health fraction to break off at (default 0.3)" }, body: true, run: fight,
  },
  build: {
    name: "build", describe: "Build a base from the library (blueprint) or a layout you write (game_blueprints shows both): it checks the whole plan with the game, finds ground where it fits, crafts the pieces and places them section by section through the game's build helper. check: true only checks (fit, what is built, the bill). Stopped on a piece, it says which and why; take it up again with resume.",
    params: { blueprint: "a library name (or one captured)", layout: "a layout object, in place of blueprint", tier: "thatch | wood | stone | metal (default wood)", x: "number: where its middle goes (default: in front of you)", z: "number", facing: "n | e | s | w: the side its front faces (default: toward you)", base: "extend this base (its id, or any piece of it: a door you see): the layout on its grid", side: "n | e | s | w: with base, the layout goes flush against the base's side", at_cell: "[i, j]: with base, where on its grid the layout's 0, 0 goes", replace: "boolean: upgrade matching pieces in place where supported", strict: "boolean: fail rather than substitute what the game or tier lacks", check: "boolean: only check", batch: "number of missing pieces to build before returning for more", section: "pieces a step (default 30)" }, body: true, run: build,
  },
  level_up: { name: "level_up", describe: "Spend one available survivor stat point.", params: { stat: "an attribute from game_look's progression.level_stats" }, body: false, run: levelUp },
  craft: { name: "craft", describe: "Craft items from the inventory, by the recipes the inventory screen shows.", params: { item: "item name", count: "number" }, body: false, run: craft },
  say: { name: "say", describe: "Say a line in chat.", params: { text: "string", channel: "local | global | group" }, body: false, run: say },
  give: {
    name: "give", describe: "Hand things to someone: walk up to them and put the things at their feet, where they take them up. Default: to your owner, everything gathered (resources), never your gear.",
    params: { to: "a player's id, or owner (default)", items: "{item: count}, or a list of item names (default: every resource carried)" }, body: true, run: give,
  },
  respawn: {
    name: "respawn", describe: "Die where you stand and wake at a bed or a spawn. The way out when trapped. The bag stays in a cache here.",
    params: {}, body: true,
    run: function* (ctx) {
      const [o] = yield* ctx.body.settle(ctx.body.act([{ control: "respawn" }], "respawn"), 5000);
      return o?.status === "completed" ? { status: "done", summary: "I died to get out; my bag is in a cache here" } : { status: "blocked", summary: String(o?.detail?.reason ?? o?.code ?? "the game did not let me") };
    },
  },
  team: {
    name: "team", describe: "Found a tribe, invite a nearby survivor to yours, accept or decline an invite, or leave your tribe.",
    params: { op: "create | invite | accept | decline | leave", name: "tribe name for create", who: "survivor name for invite" }, body: false, run: team,
  },
  pin: {
    name: "pin", describe: "Put a mark on the map for your team (they see it on their map and compass): resource where things worth gathering are, danger, enemy, go, meet. Where you stand, or at x and z. remove takes one away.",
    params: { kind: "resource | danger | enemy | go | meet (default resource)", x: "number", z: "number", label: "a word or two", shared: "boolean (default true)", remove: "a pin's id" }, body: false, run: pin,
  },
  emote: {
    name: "emote", describe: "Play an emote the game has (game_look lists them): a gesture, a dance, a scary or idle move, by name or by tag (greeting, dance, fun, scary, rest...). A move for two (handshake, high_five, hug...) goes to a target: it asks them, or answers their ask. join: dance in step with someone dancing. stop: end the one playing.",
    params: { name: "an emote's name", tag: "or a tag: the game's first fitting one", target: "who a move for two is with (an id)", join: "an id: join their dance", seconds: "number: how long a loop plays", stop: "boolean" }, body: false, run: emote,
  },
  perform: {
    name: "perform", describe: `Play a routine, a little choreography of emotes and steps: ${ROUTINES.map((r) => `${r.name} (${r.about}${r.needs === "target" ? ", at a target" : ""})`).join("; ")}.`,
    params: { routine: "a routine's name", target: "who it is for (an id)" }, body: true, run: perform,
  },
  dismantle: {
    name: "dismantle", describe: "Take a base down (or the pieces named): picked up whole while the game allows (a full refund), else demolished for part; things and doors first, the top storey down.",
    params: { base: "base id", ids: "only these pieces", keep_things: "boolean: leave boxes, beds and stations" }, body: true, run: dismantle,
  },
  capture: {
    name: "capture", describe: "Read a standing base back as a layout, kept by a name: build it again elsewhere with game_do build {blueprint: name}.",
    params: { base: "base id", name: "what to call it" }, body: true, run: capture,
  },
  kit: { name: "kit", describe: "Make a basic loadout (a pick, a hatchet, a bow, 20 arrows, some food): what is missing, crafted in order, each one's materials gathered first.", params: {}, body: true, run: kit },
  loot: {
    name: "loot", describe: "Collect a delivery from a dropped bag, loot a named container, or search nearby bodies.",
    params: { target: "bag, container or body ID from game_look (default: nearby bodies)", items: "only these items", kinds: "only these kinds: resource, food, ammo, ...", counts: "{item: count}: take only this many of each" }, body: true, run: loot,
  },
  unload: { name: "unload", describe: "Set surplus resources and food at your feet until you can walk, keeping tools, a starter supply of materials and 20 of anything else.", params: { below: "drop until the load is under this share of the limit, 0 to 1 (default: until you can walk)", keep: "{item: count}: drop these last" }, body: true, run: unload },
  drop: {
    name: "drop", describe: "Drop some of one item at your feet, in a bag you can come back for. Give one of count, keep, share or until.",
    params: { item: "the item", count: "drop this many", keep: "drop down to this many", share: "drop this share of it: 0.5 for half", until: "\"walk\": until you can walk; or a number: until the load is under that share of the limit" },
    body: false, run: drop,
  },
  stash: {
    name: "stash", describe: "Put the bag's things in a box or vault (default: resources, food and pieces; never the gear in use).",
    params: { to: "container id or name (default: the nearest of ours)", items: "only these items", kinds: "only these kinds", keep: "{item: count} to keep in the bag" }, body: true, run: stash,
  },
  peek: { name: "peek", describe: "Open a box, vault or station and report what it holds.", params: { target: "container id or name" }, body: true, run: peek },
  light: { name: "light", describe: "Light a station (forge, fire) that has fuel in it, or put it out.", params: { target: "station id", out: "boolean: put it out" }, body: true, run: light },
  empty: {
    name: "empty", describe: "Empty a container or a carrying creature (a harvester) into the stores, trip after trip: vaults first, then boxes.",
    params: { from: "container or creature id or name", to: "container id or name (default: the stores about)", items: "only these items", kinds: "only these kinds (default resource, food)" }, body: true, run: empty,
  },
  organize: {
    name: "organize", describe: "Sort the containers about: each item goes to the one named for it or its kind (\"stone vault\", \"food box\"), else to the one already holding most of it.",
    params: { containers: "ids or names (default: every box and vault about)" }, body: true, run: organize,
  },
  migrate: {
    name: "migrate", describe: "Move a base's stores to another: everything in the containers about one place into those about another, trip after trip.",
    params: { from: "container ids or names, or {x, z, radius}", to: "container ids or names, or {x, z, radius}", kinds: "only these kinds" }, body: true, run: migrate,
  },
  follow: {
    name: "follow", describe: "Follow someone (or a creature) through the game's follow assist: keeps a natural distance, runs when left behind, glances about while waiting. Goes by the map when it loses them.",
    params: { target: "id or name", near: "metres (default 2.5)", far: "metres (default 6)", seconds: "how long (default 600)" }, body: true, run: follow,
  },
  escort: {
    name: "escort", describe: "Escort someone: follow, and fight whatever hostile comes within guard metres of them or you; done when they reach `to`.",
    params: { target: "id or name", to: "{x, z}: where they are going", guard: "metres (default 20)", seconds: "how long at most (default 900)" }, body: true, run: escort,
  },
  upkeep: {
    name: "upkeep", describe: "Look after the base in one go: repair what the game said was damaged (fetching materials from the stores if the bag is short), empty the harvesters into the stores, stash a heavy bag.",
    params: {}, body: true, run: upkeep,
  },
  repair: {
    name: "repair", describe: "Repair a base's damaged parts (the game tells of damage) through the repair assist, for half their recipe in what they lack.",
    params: { base: "base id (default: the one with damage)" }, body: true, run: repair,
  },
  mount: { name: "mount", describe: "Get on a mount or into a vehicle (walks to it); a flyer climbs. Fighting from a mount that fights (a tame raptor) is then its own.", params: { target: "id or name (default: the nearest)" }, body: true, run: mountUp },
  dismount: { name: "dismount", describe: "Get off the mount or out of the vehicle.", params: {}, body: true, run: getOff },
  look_around: { name: "look_around", describe: "Turn the whole way round, for appearance only: you already know everything about you that the senses reach.", params: {}, body: true, run: lookAround },
};
