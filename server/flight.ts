// Bodies the server flies (shared/flight): a suited body nobody drives, given a course, is flown by a pilot that presses a
// player's keys. This row runs just before the creatures step: each flyer's state is loaded, the pilot takes its look
// ahead if one is due and the tick has room for it, and the keys it chose wait for the creatures' step, which steps the
// body with them as a player's (server/creatures.ts asks `keysFor`). After that step `stepped` hears what the body met.
//
// It is a system beside the decider, not one of its points: a point answers one table of candidates in a tick and acts
// once, where a flight is a program of keys over many ticks, scored by stepping the game itself. It shares the decider's
// ways: a cap on the look-ahead's steps a tick, the lane's say on work that can wait, a cut that keeps what is in hand,
// counts an admin can read (/admin/ticks.json, `flight`), and nothing at all done where nothing flies.

import { join } from "node:path";
import { weightBytes } from "./weight-file.ts";
import { TICK_RATE } from "../shared/coords.ts";
import type { Net } from "../shared/learn/net.ts";
import { CityPlayer, newTold, playerTold, readCityNet } from "../shared/flight/suit-city-player.ts";
import { Course, GATE_CATCH, GATE_FLEE, GATE_STOP } from "../shared/flight/course.ts";
import { creatureEnvelope } from "../shared/flight/creature-measure.ts";
import { Budget, Crowd, Pilot } from "../shared/flight/pilot.ts";
import { traitsOf } from "../shared/flight/traits.ts";
import type { BodyCraft, BodyKeys, BodyState } from "../shared/flight/body.ts";
import { CreatureCraft } from "../shared/flight/creature.ts";
import { GliderCraft } from "../shared/flight/glider.ts";
import { SuitCraft } from "../shared/flight/suit.ts";
import { JET_CAPACITY, JET_CUIRASS, type Body, type MoveParams } from "../shared/sim/character.ts";
import { F_ALIVE, F_AWAKE, F_PLAYER } from "../shared/sim/entities.ts";
import type { Lane } from "./lane.ts";
import type { ServerWorld } from "./world.ts";

/** Settings rows FlightReactionTicks, FlightTurnRate, FlightStepsPerTick and FlightSuitPolicy (server/settings/rows-server.ts). */
export interface FlightSettings {
  /** Ticks before a body newly seen, or a body's move, may change a plan. */
  reaction: number;
  /** The most a flyer's view turns, degrees a second; 0 for no limit. */
  turnRate: number;
  /** Look-ahead steps all flyers together may take in a tick. */
  steps: number;
  /** Who flies a suit: city-player (the trained city player, on player keys) or off (the hand pilot). */
  policy?: string;
}

/** The city player's weights, beside this file; without them the hand pilot flies. */
export const CITY_PLAYER_WEIGHTS = join(import.meta.dir, "flight-weights", "suit-city-player.json.gz");
/** Metres from a body chased where the city player hands its keys to the hand pilot to punch, and takes them back. */
const STRIKE_NEAR = 3, STRIKE_LEAVE = 6;

/** The city player's network from `file`, or in words why there is none. */
export function cityNet(file = CITY_PLAYER_WEIGHTS): Net | string {
  try {
    return readCityNet(JSON.parse(weightBytes(file).toString("utf8")));
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/** The crafts flown on foot, by name: each made for the moves of a kind. A new one is a line here. */
export const BODY_CRAFTS: Readonly<Record<string, (p: MoveParams) => BodyCraft>> = {
  suit: (p) => new SuitCraft(p),
  glider: (p) => new GliderCraft(p),
  creature: (p) => new CreatureCraft(p),
};

/** A course fitted to a flyer of moves `p` and its craft's pace. */
export function fitted(c: Course, p: MoveParams, craft: BodyCraft): Course {
  return c.fit(p.radius, p.height, craft.cruise, craft.climb, craft.accel, Infinity, craft.fast, craft.fastAccel, craft.fastTurn);
}

/** The craft a flying kind flies by its own flight: the one craft flown for a body of any team. */
const OWN_FLIGHT = "creature";

/** The most ticks a reaction may be, and the metres round a flyer it looks for bodies in. */
export const REACTION_MOST = 15;
const SEEN = 24;
/** What is noted of a target a tick: its middle, its velocity and the share of its suit's reserve left. */
const SEEN_SLOTS = 7;
/** Ticks between the looks of a flight for cover, and the share of the reserve by which a pursuer with less is outlasted in the open. */
const COVER_EVERY = 10, OUTLAST = 0.15;

/** A body being flown: its pilot, its keys as the creatures' step reads them, and what it sees, a reaction behind. */
export class Flown {
  readonly e: number;
  readonly gen: number;
  readonly pilot: Pilot<BodyState, BodyKeys>;
  /** The keys of this tick, and those pressed this tick (for actions), as a player's. */
  moveX = 0;
  moveZ = 0;
  yaw = 0;
  pitch = 0;
  buttons = 0;
  pressed = 0;
  /** Flown again from its first gate each time it reaches its last. */
  loop = false;
  /** A body chased or fled (by entity and generation), or -1. */
  target = -1;
  targetGen = 0;
  /** What it saw each of the last ticks, a ring by tick. */
  readonly seen: Crowd[];
  readonly targetSeen: Float64Array;
  /** The last tick it was flown, and before the step its vertical speed and whether it stood, for what the step met. */
  lastTick = -2;
  /** The charge of its last flying punch to leave, and the tick it left (stepOut.punch), for its blow's damage. */
  punch = 0;
  punchAt = -1e9;
  vy0 = 0;
  grounded0 = false;

  /** The craft it is flown as, made anew when its moves change (Flight.retable). */
  craft: BodyCraft;
  /** May the city player fly it, where the server says (off for the lab's other bodies, kept as they were). */
  learned = true;
  /** A per-flyer override of the server's FlightSuitPolicy. */
  policy = "";
  /** The city player flying it; null for the hand pilot. */
  player: CityPlayer | null = null;
  /** Whether the hand pilot has a city player's keys to punch the body it chases. */
  striking = false;

  constructor(e: number, gen: number, craft: BodyCraft, pilot: Pilot<BodyState, BodyKeys>) {
    this.e = e;
    this.gen = gen;
    this.craft = craft;
    this.pilot = pilot;
    this.seen = Array.from({ length: REACTION_MOST + 1 }, () => new Crowd());
    this.targetSeen = new Float64Array((REACTION_MOST + 1) * SEEN_SLOTS);
  }

  get course(): Course {
    return this.pilot.course;
  }
}

export interface FlightReport {
  flyers: number;
  decisions: number;
  steps: number;
  /** Looks a probe ended, and runs given up as worse than the best. */
  probes: number;
  pruned: number;
  /** Looks cut by the cap and by the lane, which kept the manoeuvre in hand. */
  cutCap: number;
  cutLane: number;
  /** Steps of the last tick and the most in one tick. */
  lastSteps: number;
  mostSteps: number;
  settings: FlightSettings;
  /** By craft: flyers, look-ahead steps, looks and probes, over every tick. */
  crafts: Record<string, { flyers: number; steps: number; decisions: number; probes: number }>;
  /** The city player's ticks flown and decisions, and why its weights were refused; absent until it is first asked for. */
  cityPlayer?: { activeTicks: number; decisions: number; refused: string };
  list: { e: number; craft: string; gate: number; gates: number; hand: string; reserve: number; hits: number; decisions: number; switches: number; steps: number; probes: number }[];
}

export class Flight {
  private readonly world: ServerWorld;
  private readonly lane: Lane;
  private readonly settings: () => FlightSettings;
  private readonly flown = new Map<number, Flown>();
  /** The same flyers in a list, which each tick is walked from a different one, so that none always has the budget first. */
  private readonly order: Flown[] = [];
  /** Crafts by name and by the moves of the kind that flies them, made once. */
  private readonly crafts = new Map<string, Map<MoveParams, BodyCraft>>();
  readonly budget = new Budget();
  private lastSteps = 0;
  private mostSteps = 0;
  private settled: FlightSettings = { reaction: 6, turnRate: 720, steps: 300 };
  /** The city player's network, read the first time it is asked for, or why it was refused; its ticks and decisions. */
  private readonly city: { net: Net | string | null; activeTicks: number; decisions: number } = { net: null, activeTicks: 0, decisions: 0 };
  /** Metres a second down a body of a kind may land at unhurt (Survival.safeLanding), told to each craft's state. */
  safeLanding: (kind: number) => number = () => Infinity;
  /** The moves the creatures' step steps `e` by (Creatures.movesOf), which a flying kind's own flight is flown by. */
  moves: (e: number) => MoveParams | null = (e) => this.world.reg.move[this.world.ents.kind[e]!] ?? null;

  constructor(world: ServerWorld, lane: Lane, settings: () => FlightSettings) {
    this.world = world;
    this.lane = lane;
    this.settings = settings;
    this.budget.may = () => this.lane.may();
  }

  get count(): number {
    return this.flown.size;
  }

  /**
   * Flies `e` from now on by craft `name` (BODY_CRAFTS) with an empty course (it holds where it is); null for a body that is
   * not alive, a craft there is none of, or a body the creatures' step does not move by its plain moves (a player, a
   * vehicle, a tame or a young one, a fighting kind). A flying kind flown by its own flight (OWN_FLIGHT) may be a tame.
   * Its course is the caller's to set.
   */
  fly(e: number, name = "suit"): Flown | null {
    const ents = this.world.ents, reg = this.world.reg, kind = ents.kind[e]!, own = name === OWN_FLIGHT;
    if ((ents.flags[e]! & (F_ALIVE | F_PLAYER)) !== F_ALIVE || reg.vehicle[kind] || reg.combat[kind] || (ents.team[e] !== 0 && !own) || (own && !reg.flies[kind]) || ents.grown[e] !== 0) return null;
    const had = this.flown.get(e);
    if (had && had.gen === ents.gen[e] && had.craft.name === name) return had;
    const p = own ? this.moves(e) : this.world.reg.move[ents.kind[e]!];
    const craft = p ? this.craftFor(name, p, kind) : null;
    if (!p || !craft) return null;
    const course = fitted(new Course(), p, craft);
    const f = new Flown(e, ents.gen[e]!, craft, new Pilot(craft, course, p.radius, p.height));
    // Its character from who it is, so that no two fly alike.
    f.pilot.traits = traitsOf(ents.pid[e]!);
    if (had) this.drop(had);
    this.flown.set(e, f);
    this.order.push(f);
    return f;
  }

  /** The craft `name` for moves `p` of kind `kind`, made once; null where there is no such craft. */
  private craftFor(name: string, p: MoveParams, kind: number): BodyCraft | null {
    const make = BODY_CRAFTS[name];
    if (!make) return null;
    let byMove = this.crafts.get(name);
    if (!byMove) this.crafts.set(name, (byMove = new Map()));
    let craft = byMove.get(p);
    if (!craft) {
      byMove.set(p, (craft = make(p)));
      // A suit's punch is thrown to land within the reach of the kind's hands.
      if (craft instanceof SuitCraft) craft.reach = this.world.reg.reach[kind] ?? craft.reach;
    }
    return craft;
  }

  /**
   * The registry was replaced (a setting changed the content, so every kind's moves are new): each flyer takes the craft
   * made for its moves now, measured anew, and flies on along its own course from the gate it had reached.
   */
  retable(): void {
    this.crafts.clear();
    const ents = this.world.ents;
    for (const f of this.order) {
      const e = f.e;
      if (ents.gen[e] !== f.gen || (ents.flags[e]! & F_ALIVE) === 0) continue;
      const name = f.craft.name, p = name === OWN_FLIGHT ? this.moves(e) : this.world.reg.move[ents.kind[e]!];
      const craft = p ? this.craftFor(name, p, ents.kind[e]!) : null;
      if (!p || !craft || craft === f.craft) continue;
      f.craft = craft;
      fitted(f.course, p, craft);
      f.pilot.recraft(craft, p.radius, p.height);
    }
  }

  /** Lets `e` go: it moves by its mind again. */
  stop(e: number): void {
    const f = this.flown.get(e);
    if (f) this.drop(f);
  }

  private drop(f: Flown): void {
    if (this.flown.get(f.e) === f) this.flown.delete(f.e);
    const i = this.order.indexOf(f);
    if (i >= 0) this.order.splice(i, 1);
  }

  get(e: number): Flown | undefined {
    const f = this.flown.get(e);
    return f && f.gen === this.world.ents.gen[e] ? f : undefined;
  }

  /** Chase (`flee` false) or get away from body `target`, `radius` metres from it. */
  follow(f: Flown, target: number, flee: boolean, radius: number): void {
    const ents = this.world.ents;
    f.target = target;
    f.targetGen = ents.gen[target]!;
    f.course.clear();
    f.course.minX = f.course.minZ = 0;
    f.course.maxX = this.world.hf.sizeX;
    f.course.maxZ = this.world.hf.sizeZ;
    f.course.add(flee ? GATE_FLEE : GATE_CATCH, ents.x[target]!, ents.y[target]! + 1, ents.z[target]!, 0, 1, 2, 2, radius);
    // A body in a suit is flown as this one is, by its reserve and its pilot: no guide prices that fight.
    f.course.guide = (ents.jetGear[target]! & JET_CUIRASS) === 0;
    // What a player knows of a pursuer by its kind: how fast it goes at its best and gains it, whether it flies, and how near it strikes.
    const p = flee && f.course.guide ? this.moves(target) : null;
    if (p) {
      f.course.pursuerFlies = p.flies === true;
      f.course.pursuerTop = p.flies ? creatureEnvelope(p).sprint : p.walkSpeed * p.sprintMul;
      f.course.pursuerAccel = p.flies ? creatureEnvelope(p).accel : p.accelGround;
      f.course.pursuerReach = f.course.r + p.radius + (this.world.reg.reach[ents.kind[target]!] ?? 0);
    }
    for (let k = 0; k <= REACTION_MOST; k++) this.note(f, k);
  }

  /** The keys the creatures' step flies `e` with this tick, or null for a body nobody flies. */
  keysFor(e: number): Flown | null {
    if (this.flown.size === 0) return null;
    const f = this.flown.get(e);
    // One given its pilot since the flight's row moves by its mind until the pilot has chosen its keys.
    return f && f.gen === this.world.ents.gen[e] && f.lastTick >= 0 ? f : null;
  }

  /** After the creatures' step of a flown body: whether it struck something. */
  stepped(f: Flown, b: Body): void {
    const now = f.pilot.now;
    now.body.copy(b);
    f.pilot.struck(f.craft.after(now, f.buttons, f.vy0, f.grounded0));
  }

  step(tick: number): void {
    if (this.flown.size === 0) return;
    const ents = this.world.ents, budget = this.budget;
    const s = this.settings();
    this.settled = s;
    const reaction = Math.max(0, Math.min(REACTION_MOST, Math.round(s.reaction)));
    const turn = s.turnRate > 0 ? Math.max(1, Math.round(((s.turnRate / 360) * 65536) / TICK_RATE)) : 0;
    budget.left = budget.full = Math.max(0, s.steps);
    const before = budget.steps;
    const order = this.order, n = order.length;
    for (let k = 0; k < n; k++) {
      const f = order[(tick + k) % n]!;
      const e = f.e;
      if (ents.gen[e] !== f.gen || (ents.flags[e]! & F_ALIVE) === 0) continue;
      if ((ents.flags[e]! & F_AWAKE) === 0) continue;
      const pilot = f.pilot;
      if (f.loop && pilot.done) f.course.version++;
      ents.loadBody(e, pilot.now.body);
      pilot.now.safeLanding = this.safeLanding(ents.kind[e]!);
      f.vy0 = pilot.now.body.vy;
      f.grounded0 = pilot.now.body.grounded;
      pilot.fair.turn = turn;
      let policy = f.policy || (s.policy ?? "off");
      // The hand pilot flies what the city player never learned: a hover, a punch, and all without its weights.
      if (policy === "city-player" && (typeof this.cityModel() === "string" || this.handBack(f))) policy = "off";
      const wasDirect = pilot.directKeys !== null;
      this.hand(f, policy === "city-player" && f.learned && f.craft instanceof SuitCraft);
      if (!pilot.directKeys) {
        if (f.lastTick !== tick - 1 || wasDirect) this.forget(f, tick);
        this.look(f, tick);
      } else {
        // The city player sees only its target, kept as any pilot keeps it.
        if (f.lastTick !== tick - 1 || !wasDirect) this.forget(f, tick);
        this.note(f, tick);
      }
      f.lastTick = tick;
      const ring = REACTION_MOST + 1;
      const crowd = f.seen[(tick - reaction + ring * 1024) % ring]!;
      pilot.crowdAge = reaction / TICK_RATE;
      if (f.target >= 0 && !this.alive(f.target, f.targetGen)) {
        // What it chased or fled is gone: it holds where it is.
        f.target = -1;
        f.course.clear().add(GATE_STOP, ents.x[e]!, ents.y[e]! + 1.5, ents.z[e]!, 0, 1, 2, 2, 1.5);
      }
      // The city player is told its target through the same gate, a reaction late.
      if (f.target >= 0) this.targetAt(f, tick, reaction);
      const keys = pilot.tick(this.world, tick, crowd, budget);
      f.pressed = keys.buttons & ~f.buttons;
      f.moveX = keys.moveX;
      f.moveZ = keys.moveZ;
      f.yaw = keys.yaw;
      f.pitch = keys.pitch;
      f.buttons = keys.buttons;
    }
    for (let k = order.length - 1; k >= 0; k--) {
      const f = order[k]!;
      if (ents.gen[f.e] !== f.gen || (ents.flags[f.e]! & F_ALIVE) === 0) this.drop(f);
    }
    this.lastSteps = budget.steps - before;
    if (this.lastSteps > this.mostSteps) this.mostSteps = this.lastSteps;
  }

  /** Whether `f` hovers, or is near enough the body it chases to punch it (nearer to start than to stop). */
  private handBack(f: Flown): boolean {
    const c = f.course, b = f.pilot.now.body, i = f.pilot.gate;
    if (c.n > 0 && c.kind[Math.min(i, c.n - 1)] === GATE_STOP) return true;
    if (f.target < 0 || c.done(i) || c.kind[i] !== GATE_CATCH) return (f.striking = false);
    const d = Math.hypot(c.gx[i]! - b.x, c.gy[i]! - b.y, c.gz[i]! - b.z);
    return (f.striking = d < (f.striking ? STRIKE_LEAVE : STRIKE_NEAR));
  }

  /** Gives `f`'s keys to the city player where `city` says, else back to the hand pilot. */
  private hand(f: Flown, city: boolean): void {
    const pilot = f.pilot;
    if (!city) {
      pilot.directKeys = null;
      f.player = null;
      return;
    }
    if (pilot.directKeys && f.player) return;
    const net = this.cityModel(), counts = this.city;
    const player = f.player = typeof net === "string" ? null : new CityPlayer(net);
    const goal = newTold();
    pilot.directKeys = (w, s, course, gate, tick, keys) => {
      // A flight from a body or a chase is told as any gate: the body, where it was seen a reaction ago, in the other-body inputs.
      if (!player || course.n === 0) {
        keys.moveX = keys.moveZ = keys.buttons = 0;
        keys.yaw = s.body.yaw;
        keys.pitch = s.pitch;
        return;
      }
      // Past its last gate it holds where that gate was.
      const landing = playerTold(w, course, gate, s.body, goal, 0);
      s.landing = landing && Math.hypot(goal.x - s.body.x, goal.z - s.body.z) <= (course.done(gate) ? 3 : course.radius[gate]!);
      const before = player.decisions;
      Object.assign(keys, player.keys(w, s.body, goal, s.pitch, tick, pilot.fair.turn));
      s.pitch = keys.pitch;
      counts.activeTicks++;
      counts.decisions += player.decisions - before;
    };
  }

  /** The city player's network, read once (again with `retry` after a refusal), or why it was refused. */
  cityModel(retry = false): Net | string {
    const c = this.city;
    if (c.net === null || (retry && typeof c.net === "string")) c.net = cityNet();
    return c.net;
  }

  /** What `f` sees this tick, into its ring: the bodies within SEEN metres, and its target. */
  private look(f: Flown, tick: number): void {
    const ring = REACTION_MOST + 1, crowd = f.seen[tick % ring]!;
    const ents = this.world.ents, reg = this.world.reg, dims = this.world.dims;
    crowd.clear();
    const x = ents.x[f.e]!, z = ents.z[f.e]!;
    const size = this.world.hf.sizeX / dims.chunksX;
    const c0x = Math.max(0, Math.floor((x - SEEN) / size)), c1x = Math.min(dims.chunksX - 1, Math.floor((x + SEEN) / size));
    const c0z = Math.max(0, Math.floor((z - SEEN) / size)), c1z = Math.min(dims.chunksZ - 1, Math.floor((z + SEEN) / size));
    for (let cz = c0z; cz <= c1z; cz++) {
      for (let cx = c0x; cx <= c1x; cx++) {
        for (let o = ents.chunkHead[cz * dims.chunksX + cx]!; o >= 0; o = ents.next[o]!) {
          if (o === f.e || (o === f.target && ents.gen[o] === f.targetGen) || (ents.flags[o]! & F_ALIVE) === 0) continue;
          const dx = ents.x[o]! - x, dz = ents.z[o]! - z;
          if (dx * dx + dz * dz > SEEN * SEEN) continue;
          const p = reg.move[ents.kind[o]!];
          if (!p) continue;
          crowd.near(dx * dx + dz * dz, ents.x[o]!, ents.y[o]!, ents.z[o]!, ents.vx[o]!, ents.vy[o]!, ents.vz[o]!, p.radius, p.height);
        }
      }
    }
    this.note(f, tick);
  }

  private alive(e: number, gen: number): boolean {
    const ents = this.world.ents;
    return ents.gen[e] === gen && (ents.flags[e]! & F_ALIVE) !== 0;
  }

  /** Empties what `f` saw, and notes its target where it is now in every slot. */
  private forget(f: Flown, tick: number): void {
    for (const c of f.seen) c.clear();
    for (let k = 0; k <= REACTION_MOST; k++) this.note(f, tick + k);
  }

  /** Notes where `f`'s target is at `tick`, into its ring. */
  private note(f: Flown, tick: number): void {
    const t = f.target, ents = this.world.ents;
    if (t < 0 || ents.gen[t] !== f.targetGen || (ents.flags[t]! & F_ALIVE) === 0) return;
    const at = (tick % (REACTION_MOST + 1)) * SEEN_SLOTS, ts = f.targetSeen;
    ts[at] = ents.x[t]!;
    ts[at + 1] = ents.y[t]! + (this.world.reg.move[ents.kind[t]!]?.height ?? 1.8) * 0.5;
    ts[at + 2] = ents.z[t]!;
    ts[at + 3] = ents.vx[t]!;
    ts[at + 4] = ents.vy[t]!;
    ts[at + 5] = ents.vz[t]!;
    ts[at + 6] = 1 - ents.jetSpent[t]! / JET_CAPACITY;
  }

  /**
   * Moves `f`'s catch or flight gate to where its target was a reaction ago, carried on by the velocity it had. A flight
   * makes for cover from a pursuer as fresh as it is, and stays in the open to outlast one with less reserve left.
   */
  private targetAt(f: Flown, tick: number, reaction: number): void {
    const ring = REACTION_MOST + 1, at = ((tick - reaction + ring * 1024) % ring) * SEEN_SLOTS, ts = f.targetSeen, age = reaction / TICK_RATE;
    const c = f.course;
    const vx = ts[at + 3]!, vy = ts[at + 4]!, vz = ts[at + 5]!;
    const px = ts[at]! + vx * age, py = ts[at + 1]! + vy * age, pz = ts[at + 2]! + vz * age;
    c.move(0, px, py, pz, vx, vy, vz);
    if (c.kind[0] !== GATE_FLEE || (tick + f.e) % COVER_EVERY !== 0) return;
    const ents = this.world.ents, e = f.e;
    if (ts[at + 6]! < 1 - ents.jetSpent[e]! / JET_CAPACITY - OUTLAST) c.coverX = c.coverY = c.coverZ = NaN;
    else c.findCover(this.world, ents.x[e]!, ents.y[e]! + c.h * 0.5, ents.z[e]!, px, py, pz);
  }

  report(): FlightReport {
    const b = this.budget, list: FlightReport["list"] = [], crafts: FlightReport["crafts"] = {};
    for (const f of this.flown.values()) {
      const p = f.pilot, c = p.counts, name = f.craft.name;
      list.push({ e: f.e, craft: name, gate: p.gate, gates: p.course.n, hand: p.hand >= 0 ? p.craft.manoeuvres[p.hand]!.name : "", reserve: p.now.body.jetSpent, hits: c.hits, decisions: c.decisions, switches: c.switches, steps: c.steps, probes: c.probes });
      const k = (crafts[name] ??= { flyers: 0, steps: 0, decisions: 0, probes: 0 });
      k.flyers++;
      k.steps += c.steps;
      k.decisions += c.decisions;
      k.probes += c.probes;
    }
    const { net, activeTicks, decisions } = this.city;
    const cityPlayer = net === null ? undefined : { activeTicks, decisions, refused: typeof net === "string" ? net : "" };
    return { ...(cityPlayer ? { cityPlayer } : {}), flyers: this.flown.size, decisions: b.decisions, steps: b.steps, probes: b.probes, pruned: b.pruned, cutCap: b.cutCap, cutLane: b.cutLane, lastSteps: this.lastSteps, mostSteps: this.mostSteps, settings: this.settled, crafts, list };
  }
}
