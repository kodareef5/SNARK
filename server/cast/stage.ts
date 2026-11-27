// Cast's stage: the bodies of the stories players can see. A woken story's people come in from where no player is
// looking (outside every player's ring, the side away from them), walk to the scene and play their scripts (go, wait,
// face, emote, say, queue, serve, wait for each other), answer players by their reaction tables (step aside, wave back,
// say something, run), and leave toward where no one is, going from the world only once no player can see them. A body
// no player is near sleeps in the creature systems; the stage walks it itself then, in a straight line at its pace,
// since nobody is there to see it. Rules only, a few bodies a tick: never a model call here.

import { traitsFit, type Archetype, type Catalogue, type Response, type Scene, type Step, type Stimulus, type Target, type Traits } from "../../shared/cast/catalogue.ts";
import { Queue } from "../../shared/cast/queue.ts";
import type { Character, Part, Story } from "../../shared/cast/state.ts";
import { Rng } from "../../shared/rng.ts";
import { GROUND_CLASS } from "../../shared/world/vehicle-surface.ts";
import { COMPACT_SIZE, Driver, inCone, type CarState, type Quarry, type Spot } from "./drive.ts";
import type { Cast, Stage } from "./engine.ts";
import { styleOf, type Intent } from "./style.ts";
import type { CastPlayer, CastWorld } from "./world.ts";

/** Paces, as the body systems take them (server/behavior.ts GOAL_), and metres a second a sleeping body is walked at. */
export const PACE = { none: 0, stroll: 1, walk: 2, run: 3, stay: 4 } as const;
const SPEED = [0, 1.3, 2.5, 5.5];
/** Ticks between a body's turns: each body is looked at every third tick, a third of them each tick. */
const TURN = 3;
/** Seconds a step may take at most before it is let go (a goal it cannot reach, a partner who never came). */
const STEP_MOST = 120, SYNC_MOST = 45, QUEUE_MOST = 240;
/** People of a role who come in together from one place; a bigger role comes in as several such groups. */
const GROUP = 3;
/** Metres a player is noticed within, and the closeness that is "near". */
const NOTICE_M = 15, NEAR_M = 3;
/** Seconds between a body's reactions, and between the same reaction to the same player. */
const REACT_GAP = 4, REACT_AGAIN = 25;
/** Radians a player's look may be off a body and still be a stare, and the seconds it takes. */
const STARE_RAD = 0.2, STARE_S = 2;
const WAVES = new Set(["wave", "wave_big", "beckon", "salute", "thumbs_up"]);
/** Seconds a fight lasts at most, and metres a player gets away to end it: a scene's fight breaks off, never hounds. */
const FIGHT_MOST = 25, FIGHT_AWAY = 40;
/** Metres from where it gets out that a driver parks, and about it that it looks for a free place at the kerb. */
const PARK_M = 25, KERB_M = 14;
/** Metres a parked car keeps from the kerb; the most points of road about a goal it tries; how far along and across a
 * road it looks from one. */
const KERB_GAP = 0.3, KERB_TRIES = 4, ALONG_M = 12, ACROSS_M = 8;
/** Metres a chased survivor gets from a chase's route's end before it is routed again, and the least seconds between. */
const CHASE_M = 6, REROUTE_S = 1;
/** Metres a getaway drives from its pursuer, seconds before it picks its way again, and metres from whoever gave an
 * order that its driver is let go. */
const GETAWAY_M = 150, GETAWAY_S = 3, ORDER_M = 500;
/** Metres an officer of the stage's comes from when called. */
const COP_M = 140;
/** Trouble as people take it: how far off each kind is noticed, and as what. A runner's panic is trouble to those within
 * a few strides of it, so a crowd stampedes. */
export type IncidentKind = "fight" | "death" | "gunshot" | "explosion" | "panic";
const REACH: Record<IncidentKind, number> = { fight: 25, death: 40, gunshot: 60, explosion: 90, panic: 12 };
const SEEN_AS: Record<IncidentKind, Stimulus> = { fight: "fight", death: "fight", gunshot: "gunshot", explosion: "gunshot", panic: "danger" };
/** Lines said about one incident at most, all told: a few cries, not a chorus. */
const CRIES = 3;
/** Metres people run from trouble before they head off out of sight, and stand back to watch it. */
const FLEE_M = 35, WATCH_M = 18;

interface Incident {
  id: number;
  x: number;
  z: number;
  kind: IncidentKind;
  /** The survivor who caused it, if one did. */
  by: string | null;
  /** The story whose own fight it is: its people do not take fright at it. */
  story: string | null;
  t: number;
  /** Lines said about it, shared with the screams it spreads: one allowance for the whole of one disturbance. */
  cry: { n: number };
}

/** What the stage asks of the bodies in the world. The server's is server/cast/host.ts; a body is known by its pid. */
export interface CastBodies {
  /** A new body for a person at (x, z) facing yaw; its pid, or -1 if there is no room there. */
  spawn(c: Character, a: Archetype, x: number, z: number, yaw: number): number;
  remove(pid: number): void;
  alive(pid: number): boolean;
  at(pid: number): { x: number; y: number; z: number } | null;
  /** The creature systems step it (a player is near); otherwise the stage moves it. */
  awake(pid: number): boolean;
  /** Puts a sleeping body at (x, z), on the ground. */
  place(pid: number, x: number, z: number): void;
  goTo(pid: number, x: number, z: number, pace: number): void;
  arrived(pid: number, r: number): boolean;
  face(pid: number, x: number, z: number): void;
  emote(pid: number, id: string): boolean;
  stopEmote(pid: number): void;
  say(pid: number, name: string, text: string): void;
  /** A vehicle of a species at (x, z) facing yaw, nobody's; its pid, or -1. */
  spawnCar(kind: string, x: number, z: number, yaw: number): number;
  removeCar(car: number): void;
  /** Where a seat's door is: the driver's unless the passenger's is asked for. */
  door(car: number, seat?: "driver" | "passenger"): { x: number; z: number } | null;
  /** Begins getting in at the wheel, or beside it; false if it cannot. */
  board(pid: number, car: number, seat?: "driver" | "passenger"): boolean;
  seated(pid: number): boolean;
  /** Whether its getting in or out is still under way; a refused one is not. */
  boarding?(pid: number): boolean;
  alight(pid: number): boolean;
  car(car: number): CarState | null;
  drive(car: number, moveX: number, moveZ: number, handbrake: boolean): void;
  /** Takes an item it carries into its hand, or puts away what it holds (null). */
  hold(pid: number, item: string | null): void;
  /** Goes for a body (one of the stage's, by pid) or a survivor (by name), as a creature hunts. */
  attack(pid: number, target: { pid: number } | { player: string }): boolean;
  /** Stops a fight. */
  calm(pid: number): void;
  fighting(pid: number): boolean;
}

/** What an admin's cheat asks of a driver of the stage's (server/commands/castdrive.ts): it chases or runs from the
 * survivor who gave it, parks at a spot, or drives to a point. */
export interface Order {
  by: string;
  intent: Intent;
  to?: { x: number; z: number };
  spot?: Spot;
}

/** A player as the stage sees it: where it is, where it looks (radians, along (sin, cos)), the emote it plays. */
export interface StagePlayer extends CastPlayer {
  yaw?: number;
  emote?: string;
}

interface Body {
  pid: number;
  c: Character;
  story: Story | null;
  /** The story it came in for, kept after it is let go, so its person is freed only once its body is gone. */
  storyId: string | null;
  part: Part | null;
  /** The step's work was begun (its goal given, its emote asked for). */
  begun: boolean;
  /** Tick the current step is done waiting. */
  until: number;
  /** Where the current step goes, once worked out. */
  tx: number;
  tz: number;
  /** Seconds the stage walked it while it slept, carried between turns. */
  outX: number;
  outZ: number;
  out: boolean;
  /** A reaction under way: the step goes on after it. */
  aside: number;
  lastReact: number;
  reacted: Map<string, number>;
  stareSince: Map<string, number>;
  served: boolean;
  /** Its car, while it has one, and its driving. */
  car: number;
  drive: Driver;
  boarding: boolean;
  /** It rides in another's car, beside the driver. */
  passenger: boolean;
  /** Incidents it has taken in, and when it last made one (a fight it is in). */
  noticed: Set<number>;
  lastIncident: number;
  /** Running from trouble: the first stretch away from it, before it heads out of sight; it screamed (once). */
  fleeing: boolean;
  screamed: boolean;
  /** Cowering, then running from here; watching trouble from a way off, facing this. */
  fleeAfter: { x: number; z: number; cry: { n: number } } | null;
  watching: { x: number; z: number } | null;
  /** It ran from trouble, and from whom if a survivor made it: it drives off in a hurry, or gets away from that one. */
  fled: { by: string | null } | null;
  /** The intent its driver's style is for. */
  intent: Intent | null;
  /** An admin's order, and the survivor it chases or runs from as last seen. */
  order: Order | null;
  quarry: Quarry & { seen: boolean; t: number };
}

export class CastStage implements Stage {
  private readonly cast: Cast;
  private readonly bodies: CastBodies;
  private readonly world: CastWorld;
  private readonly cat: Catalogue;
  private readonly byPid = new Map<number, Body>();
  /** The step's own list of the bodies it walks while some leave: filled anew at each walk. */
  private readonly stepping: Body[] = [];
  private readonly stories = new Set<Story>();
  private readonly queues = new Map<number, Queue>();
  private readonly synced = new Map<string, Set<string>>();
  /** Where each group of a story's roles comes in, while it is coming in (`story:role/group`). */
  private readonly entries = new Map<string, { x: number; z: number }>();
  private readonly heard: { speaker: string; x: number; z: number; text: string; t: number }[] = [];
  private readonly incidents: Incident[] = [];
  private nextIncident = 1;
  private readonly rng: Rng;
  /** Counts for the admin page and tests: bodies brought in, sent away, reactions, lines said; and every place a
   * body came into or left the world, with whether a player could see it (a test checks none could). */
  readonly counts = { entered: 0, left: 0, reactions: 0, said: 0, slept: 0, cars: 0, arrived: 0, incidents: 0, fled: 0, watched: 0, cowered: 0, calls: 0, cries: 0 };
  readonly log: { pid: number; what: "in" | "out"; x: number; z: number; seen: boolean; t: number }[] = [];
  /** Keep the log of comings and goings (tests); off in a server. */
  logging = false;
  /** The body whose car is being driven, and the players it sees: so its driver's look needs no function made each turn. */
  private driving: Body | null = null;
  private drivingPlayers: readonly StagePlayer[] = [];
  private readonly aheadOf = (car: CarState): boolean => this.ahead(this.driving!, car, this.drivingPlayers);

  constructor(cast: Cast, bodies: CastBodies, seed: number) {
    this.cast = cast;
    this.bodies = bodies;
    this.world = cast.world;
    this.cat = cast.cat;
    this.rng = new Rng(seed);
  }

  get count(): number {
    return this.byPid.size;
  }

  near(x: number, z: number, r: number): number {
    let n = 0;
    for (const b of this.byPid.values()) {
      const at = this.bodies.at(b.pid);
      if (at && Math.hypot(at.x - x, at.z - z) < r) n++;
    }
    return n;
  }

  /** Bodies within r metres: all of them, those the creature systems step, and of those, with drivers at the wheel,
   * the ones walking, driving, running or leaving. */
  census(x: number, z: number, r: number): { heads: number; awake: number; movers: number } {
    let heads = 0, awake = 0, movers = 0;
    const r2 = r * r;
    for (const b of this.byPid.values()) {
      const at = this.bodies.at(b.pid);
      if (!at || (at.x - x) ** 2 + (at.z - z) ** 2 >= r2) continue;
      heads++;
      const up = this.bodies.awake(b.pid);
      if (up) awake++;
      // One at the wheel is not stepped as a body, but its car moves.
      if ((up || (b.car >= 0 && !b.passenger && this.bodies.seated(b.pid))) && this.moving(b)) movers++;
    }
    return { heads, awake, movers };
  }

  /** Whether its step now takes it somewhere: a walk, a drive, running from trouble, or leaving. */
  private moving(b: Body): boolean {
    if (b.fleeing) return true;
    // A reaction holds its step: one that cowers stays put, one that goes to watch walks there.
    if (b.aside > this.world.tick()) return !!b.watching && !this.there(b, 2);
    const st = this.stepOf(b);
    return !st || st.do === "goto" || st.do === "drive" || st.do === "leave";
  }

  has(character: string): boolean {
    for (const b of this.byPid.values()) if (b.c.id === character) return true;
    return false;
  }

  *people(): Iterable<string> {
    for (const b of this.byPid.values()) yield b.c.id;
  }

  /** Bodies in the world now, with whose they are, for the admin page. */
  list(): { pid: number; character: string; story: string | null; step: string }[] {
    return [...this.byPid.values()].map((b) => ({ pid: b.pid, character: b.c.id, story: b.story?.id ?? null, step: b.order ? `${b.order.intent} for ${b.order.by}` : b.story && b.part ? (this.stepOf(b)?.do ?? "") : "leaving" }));
  }

  /** A driver's pid, its car's, its order and its driving (its style, quarry and spot): the drivers admins put. */
  orders(): { pid: number; car: number; order: Order; drive: Driver }[] {
    const out = [];
    for (const b of this.byPid.values()) if (b.order) out.push({ pid: b.pid, car: b.car, order: b.order, drive: b.drive });
    return out;
  }

  /** The driving of one of its bodies, for tests and the admin's look. */
  driverOf(pid: number): Driver | null {
    return this.byPid.get(pid)?.drive ?? null;
  }

  /**
   * A driver put by an admin's cheat: a new person of an archetype in a new car of a kind, at the first of `at` (a place
   * and a heading) both fit, getting in at its wheel, then doing as ordered. It is the stage's like any other, kept while
   * whoever gave the order is within ORDER_M, and leaves as anyone does after. Its pid, or why not.
   */
  order(o: Order, kind: string, archetype: string, at: readonly { x: number; z: number; yaw: number }[], traits?: Partial<Traits>): number | string {
    const a = this.cast.people.archetype(archetype);
    if (!a) return `no archetype ${archetype}`;
    const tick = this.world.tick();
    const c = this.cast.people.mint(archetype, this.cast.spots.regionAt(at[0]?.x ?? 0, at[0]?.z ?? 0), this.rng.int(0x7fffffff), tick);
    Object.assign(c.traits, traits);
    for (const p of at) {
      const car = this.bodies.spawnCar(kind, p.x, p.z, p.yaw);
      if (car < 0) continue;
      const door = this.bodies.door(car);
      const pid = door ? this.bodies.spawn(c, a, door.x, door.z, p.yaw) : -1;
      if (pid < 0) {
        this.bodies.removeCar(car);
        continue;
      }
      this.bodies.board(pid, car);
      const b = newBody(pid, c, null, null, car);
      b.order = o;
      this.byPid.set(pid, b);
      b.drive.spot = o.spot ?? null;
      this.intend(b, o.intent);
      this.counts.entered++;
      this.counts.cars++;
      return pid;
    }
    this.cast.people.byId.delete(c.id);
    return `no room for a ${kind} and its driver there`;
  }

  /** Takes the drivers an admin put (all of them without a name) from the world at once; how many. */
  stopOrders(by: string | null): number {
    const tick = this.world.tick();
    let n = 0;
    for (const b of [...this.byPid.values()]) {
      if (!b.order || (by !== null && b.order.by !== by)) continue;
      this.gone(b, tick);
      n++;
    }
    return n;
  }

  /** A body's person and what it is doing now, for the console's `cast who`; null for a body that is none of Cast's. */
  doing(pid: number): { c: Character; story: Story | null; role: string; choices: Record<string, string>; step: string } | null {
    const b = this.byPid.get(pid);
    if (!b) return null;
    const step = b.watching ? "watching trouble" : b.fleeing || b.fleeAfter ? "running from trouble" : !b.story ? "leaving" : stepWords(this.stepOf(b));
    return { c: b.c, story: b.story, role: b.part?.role ?? "", choices: { ...b.story?.choices, ...b.part?.choices }, step };
  }

  enter(story: Story): void {
    this.stories.add(story);
  }

  end(story: Story): void {
    this.stories.delete(story);
    for (const b of this.byPid.values()) if (b.story === story) this.release(b);
    for (const k of [...this.synced.keys()]) if (k.startsWith(`${story.id}:`)) this.synced.delete(k);
    for (const k of [...this.entries.keys()]) if (k.startsWith(`${story.id}:`)) this.entries.delete(k);
  }

  /** A survivor said a line: people near it, or named in it, hear it (a talk stimulus). */
  hear(speaker: string, x: number, z: number, text: string): void {
    this.heard.push({ speaker, x, z, text, t: this.world.tick() });
    if (this.heard.length > 32) this.heard.shift();
  }

  /** Called every tick: brings in the people of woken stories, then works a third of the bodies. */
  step(players: readonly StagePlayer[]): void {
    const tick = this.world.tick();
    for (const s of this.stories) this.bringIn(s, tick, players);
    const bodies = this.stepping;
    bodies.length = 0;
    for (const b of this.byPid.values()) bodies.push(b);
    for (let k = 0, n = bodies.length; k < n; k++) {
      const b = bodies[k]!;
      if (b.order) this.track(b, b.order.by, players);
      if ((b.pid + tick) % TURN !== 0) continue;
      if (!this.bodies.alive(b.pid)) {
        this.died(b, tick);
        continue;
      }
      if (b.story && b.part) this.react(b, tick, players);
      if (!b.order) this.witness(b, tick);
      this.work(b, tick, players);
    }
    bodies.length = 0;
    const old = tick - 5 * this.world.rate;
    while (this.heard.length && this.heard[0]!.t < old) this.heard.shift();
    while (this.incidents.length && this.incidents[0]!.t < tick - 3 * this.world.rate) this.incidents.shift();
  }

  // --- Coming and going ---------------------------------------------------------------------------------------------

  /** A woken story's people who have no body yet get one, a few a tick, each where no player can see. */
  private bringIn(s: Story, tick: number, players: readonly StagePlayer[]): void {
    let made = 0;
    const sc = this.cast.scenes.get(s.scene)!;
    const now = !!s.asked?.now;
    for (const part of s.parts) {
      if (part.pid !== undefined || part.gone || made >= (now ? 12 : 4)) continue;
      if (part.enterAt !== undefined && part.enterAt > tick) continue;
      const c = this.cast.people.byId.get(part.character);
      const a = c && this.cast.people.archetype(c.archetype);
      if (!c || !a) {
        part.gone = true;
        continue;
      }
      const k = s.parts.indexOf(part);
      const first = sc.script[part.role]![this.next(sc, s, part, -1)]!;
      // A few of a role come in together, from one place; a crowd's groups from about the compass.
      const group = `${part.role}/${Math.floor(s.parts.filter((q) => q.role === part.role).indexOf(part) / GROUP)}`;
      let at = this.entries.get(`${s.id}:${group}`);
      if (!at) {
        const found = (now && first.do !== "drive" ? this.about(s, k) : null) ?? this.hidden(s.x, s.z, players, first.do === "drive" ? 3 : 0.35, this.bearing(group));
        if (!found) return;
        this.entries.set(`${s.id}:${group}`, (at = found));
      }
      // One that drives comes in its car: the car out of sight, the person at its door, getting in.
      let car = -1;
      if (first.do === "drive") {
        const kinds = sc.vehicles?.length ? sc.vehicles : ["core:compact"];
        const yaw = Math.atan2(s.x - at.x, s.z - at.z);
        // Cars of one role side by side, each where no player can see it.
        const side = s.parts.filter((q) => q.role === part.role).indexOf(part);
        const cx = at.x + side * 7 * Math.cos(yaw), cz = at.z - side * 7 * Math.sin(yaw);
        car = this.world.seen(cx, cz) ? -1 : this.bodies.spawnCar(kinds[this.rng.int(kinds.length)]!, cx, cz, yaw);
        if (car >= 0) {
          const d = this.bodies.door(car);
          if (!d || this.world.seen(d.x, d.z)) {
            this.bodies.removeCar(car);
            car = -1;
          }
        }
        if (car < 0) {
          if (tick - s.since > STEP_MOST * this.world.rate) part.gone = true;
          continue;
        }
        this.counts.cars++;
      }
      const door = car >= 0 ? this.bodies.door(car) : null;
      let x = door ? door.x : at.x + (k % 3) * 0.9, z = door ? door.z : at.z + (Math.floor(k / 3) % 3) * 0.9;
      // Never where a player can see (but for an admin's `now`): that place, else a few metres about.
      const hide = !now || car >= 0;
      if (now && car < 0) ({ x, z } = this.about(s, k) ?? { x, z });
      let pid = hide && this.world.seen(x, z) ? -1 : this.bodies.spawn(c, a, x, z, Math.atan2(s.x - x, s.z - z));
      // No room just there (a bin, a parked car): a few metres about, still out of sight.
      for (let tries = 0; pid < 0 && car < 0 && tries < 4; tries++) {
        const jx = at.x + this.rng.range(-6, 6), jz = at.z + this.rng.range(-6, 6);
        if (hide && this.world.seen(jx, jz)) continue;
        x = jx;
        z = jz;
        pid = this.bodies.spawn(c, a, x, z, Math.atan2(s.x - x, s.z - z));
      }
      if (pid < 0) {
        if (car >= 0) this.bodies.removeCar(car);
        if (tick - s.since > STEP_MOST * this.world.rate) part.gone = true;
        continue;
      }
      made++;
      part.pid = pid;
      part.since = tick;
      part.step = this.next(sc, s, part, -1);
      if (car >= 0) this.bodies.board(pid, car);
      this.byPid.set(pid, newBody(pid, c, s, part, car));
      this.counts.entered++;
      if (this.logging) this.log.push({ pid, what: "in", x, z, seen: this.world.seen(x, z), t: tick });
    }
    if (s.phase === "entering" && s.parts.every((p) => p.pid !== undefined || p.gone)) {
      s.phase = "active";
      s.since = tick;
      for (const key of [...this.entries.keys()]) if (key.startsWith(`${s.id}:`)) this.entries.delete(key);
    }
  }

  /** A bearing for a group of a role to come in from: the first from away from players, the rest about the compass. */
  private bearing(group: string): number | undefined {
    const n = Number(group.slice(group.lastIndexOf("/") + 1));
    return n === 0 ? undefined : n * 2.39996;
  }

  /** A free place about a story's own for its k-th person, for one an admin asked to be there at once. */
  private about(s: Story, k: number): { x: number; z: number } | null {
    for (let tries = 0; tries < 6; tries++) {
      const r = 2 + 1.6 * Math.sqrt(k + 1) + tries * 2, a = k * 2.39996 + tries;
      const x = s.x + Math.sin(a) * r, z = s.z + Math.cos(a) * r;
      if (this.world.ground(x, z) >= 0 && this.world.water(x, z) <= 0.2 && !this.world.blocked(x, z)) return { x, z };
    }
    return null;
  }

  /** The nearest dry, open place from (x, z) that no player can see, searched outward, the side away from players
   * first; null if there is none within a kilometre. */
  hidden(x: number, z: number, players: readonly CastPlayer[], room = 0.35, turn?: number): { x: number; z: number } | null {
    let ax = 0, az = 0;
    for (const p of players) {
      const d = Math.hypot(x - p.x, z - p.z) || 1;
      ax += (x - p.x) / d;
      az += (z - p.z) / d;
    }
    const away = (ax === 0 && az === 0 ? this.rng.float() * Math.PI * 2 : Math.atan2(ax, az)) + (turn ?? 0);
    const w = this.world;
    for (let r = 40; r <= 1000; r += 24) {
      for (let k = 0; k < 12; k++) {
        const a = away + (k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 6);
        const px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r;
        if (px < 4 || pz < 4 || px > w.sizeX - 4 || pz > w.sizeZ - 4) continue;
        if (w.seen(px, pz) || w.ground(px, pz) < 0 || w.water(px, pz) > 0.2 || w.blocked(px, pz, room)) continue;
        return { x: px, z: pz };
      }
    }
    return null;
  }

  /** The body has nothing more to do here: it leaves toward where no one is. */
  private release(b: Body): void {
    b.story = null;
    b.part = null;
    b.begun = false;
    b.out = false;
  }

  private gone(b: Body, tick: number): void {
    const at = this.bodies.at(b.pid);
    if (this.logging && at) this.log.push({ pid: b.pid, what: "out", x: at.x, z: at.z, seen: this.world.seen(at.x, at.z), t: tick });
    this.bodies.remove(b.pid);
    this.byPid.delete(b.pid);
    if (b.car >= 0 && !b.passenger) {
      // Its passengers go with its car.
      for (const o of [...this.byPid.values()]) if (o.passenger && o.car === b.car) this.gone(o, tick);
      this.bodies.removeCar(b.car);
    }
    if (b.c.story === b.storyId) delete b.c.story;
    for (const q of this.queues.values()) q.leave(b.c.id);
    if (b.part) {
      b.part.gone = true;
      delete b.part.pid;
    }
    this.counts.left++;
    if (b.story && b.story.parts.every((p) => p.gone)) this.cast.finish(b.story, tick);
  }

  private died(b: Body, tick: number): void {
    b.c.dead = true;
    this.cast.people.remember(b.c, `died at tick ${tick}`, tick, true);
    this.byPid.delete(b.pid);
    if (b.c.story === b.storyId) delete b.c.story;
    for (const q of this.queues.values()) q.leave(b.c.id);
    if (b.part) {
      b.part.gone = true;
      delete b.part.pid;
    }
    if (b.story) {
      b.story.importance = Math.min(1, b.story.importance + 0.5);
      b.story.history.push(`${b.c.name} died`);
      if (b.story.parts.every((p) => p.gone)) this.cast.finish(b.story, tick);
    }
  }

  // --- Scripts ------------------------------------------------------------------------------------------------------

  /** The index of the part's next step after `from` that its own choices, then its story's, allow. */
  private next(sc: Scene, s: Story, part: Part, from: number): number {
    const steps = sc.script[part.role]!;
    for (let i = from + 1; i < steps.length; i++) {
      const w = steps[i]!.when;
      if (!w || Object.entries(w).every(([k, v]) => (part.choices?.[k] ?? s.choices[k]) === v)) return i;
    }
    return steps.length - 1;
  }

  private stepOf(b: Body): Step | null {
    if (!b.story || !b.part) return null;
    return this.cast.scenes.get(b.story.scene)!.script[b.part.role]![b.part.step] ?? null;
  }

  private advance(b: Body, tick: number): void {
    const s = b.story!, part = b.part!, sc = this.cast.scenes.get(s.scene)!;
    part.step = this.next(sc, s, part, part.step);
    part.since = tick;
    b.begun = false;
    b.until = 0;
    if (s.phase === "active" && s.parts.every((p) => p.gone || sc.script[p.role]![p.step]!.do === "leave")) {
      s.phase = "leaving";
      s.since = tick;
    }
  }

  private work(b: Body, tick: number, players: readonly StagePlayer[]): void {
    if (b.order) return this.follow(b, tick, players);
    if (b.aside > tick) {
      // Watching from a way off: there, it turns to the trouble and gets its phone out.
      if (b.watching && this.there(b, 2) && !b.begun) {
        this.stand(b);
        this.bodies.face(b.pid, b.watching.x, b.watching.z);
        this.bodies.emote(b.pid, this.rng.float() < 0.5 ? "phone" : "point");
        b.begun = true;
      }
      return;
    }
    if (b.aside !== 0) {
      b.aside = 0;
      b.begun = false;
      if (this.bodies.fighting(b.pid)) this.bodies.calm(b.pid);
      // After the fright: one that cowered runs now; one that watched goes on its way out.
      if (b.fleeAfter) {
        const from = b.fleeAfter;
        b.fleeAfter = null;
        return this.run(b, tick, { name: "", x: from.x, z: from.z }, from.cry);
      }
      if (b.watching) {
        b.watching = null;
        this.bodies.stopEmote(b.pid);
        if (b.part && b.story) b.part.step = this.cast.scenes.get(b.story.scene)!.script[b.part.role]!.length - 1;
      }
    }
    const st = this.stepOf(b);
    if (!st || st.do === "leave") return this.leave(b, tick, players, st?.do === "leave" ? st.pace : undefined);
    const s = b.story!, part = b.part!;
    const age = (tick - part.since) / this.world.rate;
    // A walk is given as long as its distance needs at its pace, with time to spare; anything else its fixed most.
    if (st.do === "goto" ? b.begun && tick > b.until : age > (st.do === "queue" ? QUEUE_MOST : st.do === "sync" ? SYNC_MOST : STEP_MOST)) return this.advance(b, tick);
    switch (st.do) {
      case "goto": {
        const live = typeof st.to === "object" && "role" in st.to || st.to === "player";
        if (!b.begun || (live && age % 1 < TURN / this.world.rate)) {
          const t = this.target(b, st.to, players);
          b.tx = t.x;
          b.tz = t.z;
          this.walk(b, PACE[st.pace ?? "walk"]);
          if (!b.begun) {
            const here = this.bodies.at(b.pid);
            const d = here ? Math.hypot(t.x - here.x, t.z - here.z) : 0;
            b.until = tick + Math.round(Math.max(STEP_MOST, (1.6 * d) / SPEED[PACE[st.pace ?? "walk"]]! + 30) * this.world.rate);
          }
          b.begun = true;
        }
        if (this.there(b, live ? 2.5 : 1.2)) this.advance(b, tick);
        else this.carry(b, PACE[st.pace ?? "walk"]);
        return;
      }
      case "wait":
        if (!b.begun) this.hold(b, tick, this.rng.range(st.s[0], st.s[1]));
        if (tick >= b.until) this.advance(b, tick);
        return;
      case "face":
        if (!b.begun) {
          const t = this.target(b, st.to, players);
          this.stand(b);
          this.bodies.face(b.pid, t.x, t.z);
          b.until = tick + Math.round(0.6 * this.world.rate);
          b.begun = true;
        }
        if (tick >= b.until) this.advance(b, tick);
        return;
      case "emote":
        if (!b.begun) {
          this.stand(b);
          if (!this.bodies.emote(b.pid, st.emote) && age < 3) return;
          b.until = tick + Math.round((st.s ? this.rng.range(st.s[0], st.s[1]) : 3) * this.world.rate);
          b.begun = true;
        }
        if (tick >= b.until) {
          this.bodies.stopEmote(b.pid);
          this.advance(b, tick);
        }
        return;
      case "say":
        if (!b.begun) {
          this.speak(b, st.line);
          b.until = tick + Math.round(1.2 * this.world.rate);
          b.begun = true;
        }
        if (tick >= b.until) this.advance(b, tick);
        return;
      case "queue": {
        const q = this.queueAt(s);
        if (!b.begun) {
          q.join(b.c.id);
          b.served = false;
          b.begun = true;
        }
        if (b.served || q.place(b.c.id) < 0) return this.advance(b, tick);
        const slot = q.slot(q.place(b.c.id));
        if (Math.abs(slot.x - b.tx) + Math.abs(slot.z - b.tz) > 0.3) {
          b.tx = slot.x;
          b.tz = slot.z;
          this.walk(b, PACE.walk);
        }
        this.carry(b, PACE.walk);
        return;
      }
      case "serve": {
        const q = this.queueAt(s), spot = this.cast.spots.all[s.spot];
        if (!b.begun) {
          this.hold(b, tick, this.rng.range(st.s[0], st.s[1]));
          b.tx = tick;
          b.begun = true;
        }
        const every = (spot?.queue?.serve ?? 8) * this.world.rate;
        if (tick - b.tx >= every && q.length) {
          b.tx = tick;
          const head = q.serve();
          for (const o of this.byPid.values()) if (o.c.id === head) o.served = true;
        }
        if (tick >= b.until) this.advance(b, tick);
        return;
      }
      case "sync": {
        const key = `${s.id}:${st.name}`;
        let got = this.synced.get(key);
        if (!got) this.synced.set(key, (got = new Set()));
        if (!b.begun) {
          got.add(b.c.id);
          this.stand(b);
          b.begun = true;
        }
        const waiting = s.parts.filter((p) => !p.gone && !got!.has(p.character));
        if (!waiting.length) this.advance(b, tick);
        return;
      }
      case "drive":
        return this.driveTo(b, tick, players, this.target(b, st.to, players), st.stay ? "stay" : "alight", st.fast);
      case "ride": {
        const drv = s.parts.find((p) => p.role === st.with && p.pid !== undefined);
        const db = drv ? this.byPid.get(drv.pid!) : undefined;
        if (!db || db.car < 0) return this.advance(b, tick);
        if (!b.begun) {
          b.car = db.car;
          b.passenger = true;
          b.begun = true;
        }
        if (this.bodies.seated(b.pid)) {
          b.boarding = false;
          return this.advance(b, tick);
        }
        if (b.boarding) return;
        const door = this.bodies.door(b.car, "passenger"), at = this.bodies.at(b.pid);
        if (door && at && Math.hypot(door.x - at.x, door.z - at.z) < 2.5) b.boarding = this.bodies.board(b.pid, b.car, "passenger");
        else if (door) this.bodies.goTo(b.pid, door.x, door.z, PACE.walk);
        return;
      }
      case "hold":
        if (!b.begun) {
          this.bodies.hold(b.pid, st.item);
          b.until = tick + Math.round(0.8 * this.world.rate);
          b.begun = true;
        }
        if (tick >= b.until) this.advance(b, tick);
        return;
      case "attack":
        return this.fight(b, tick, players, st.target);
      case "again": {
        const loops = (part.loops ??= {});
        loops[part.step] ??= Math.round(this.rng.range(st.times[0], st.times[1]));
        if (loops[part.step]! <= 0) return this.advance(b, tick);
        loops[part.step]!--;
        const sc = this.cast.scenes.get(s.scene)!;
        part.step = this.next(sc, s, part, st.from - 1);
        part.since = tick;
        b.begun = false;
        b.until = 0;
        return;
      }
      default:
        return this.advance(b, tick);
    }
  }

  /**
   * A scripted fight: goes for another role's body or the story's player (only at hostility 2, the scene having been
   * cast for it), until the target is down or out of reach, or the fight has run its time; then the script goes on.
   */
  private fight(b: Body, tick: number, players: readonly StagePlayer[], t: Target): void {
    const s = b.story!;
    if (!b.begun) {
      let target: { pid: number } | { player: string } | null = null;
      if (t === "player") {
        if (this.cast.settings.hostility >= 2) {
          const at = this.bodies.at(b.pid);
          let best: StagePlayer | null = null;
          // Never one just risen or at home, whoever the scene was woken for.
          for (const p of players) if (s.for.includes(p.name) && !this.cast.spared(p.name, tick) && at && (!best || Math.hypot(p.x - at.x, p.z - at.z) < Math.hypot(best.x - at.x, best.z - at.z))) best = p;
          if (best) target = { player: best.name };
        }
      } else if (t === "culprit") {
        // Whoever started the trouble a police response answers: it struck first, so no grace spares it.
        const who = s.slots.culprit;
        if (who && this.cast.settings.hostility >= 1 && players.some((p) => p.name === who)) target = { player: who };
      } else if (typeof t === "object" && "role" in t) {
        const o = s.parts.find((p) => p.role === t.role && p.pid !== undefined && !p.gone);
        if (o) target = { pid: o.pid! };
      }
      if (!target || !this.bodies.attack(b.pid, target)) return this.advance(b, tick);
      s.history.push(`${b.c.name} went for ${"player" in target ? target.player : "a rival"}`);
      s.importance = Math.min(1, s.importance + 0.3);
      b.begun = true;
      b.tx = tick;
      return;
    }
    const at = this.bodies.at(b.pid);
    // A fight is trouble to everyone near it, told again every few seconds while it goes on.
    if (at && tick - b.lastIncident > 4 * this.world.rate) {
      b.lastIncident = tick;
      this.incident(at.x, at.z, "fight", null, s.id);
    }
    const away = (t === "player" || t === "culprit") && at && !players.some((p) => (s.for.includes(p.name) || p.name === s.slots.culprit) && Math.hypot(p.x - at.x, p.z - at.z) < FIGHT_AWAY);
    if (!this.bodies.fighting(b.pid) || away || tick - b.tx > FIGHT_MOST * this.world.rate) {
      this.bodies.calm(b.pid);
      this.advance(b, tick);
    }
  }

  /** One of the stage's people was hurt, by a survivor (by name) or not: it reacts by its table. */
  attacked(pid: number, by: string | null, players: readonly StagePlayer[]): void {
    const b = this.byPid.get(pid);
    if (!b || !b.story || !b.part) return;
    const tick = this.world.tick();
    const p = (by && players.find((q) => q.name === by)) || null;
    if (p) {
      this.cast.people.met(b.c, p.name, -0.6, `${p.name} attacked me`, tick);
      this.cast.people.remember(b.c, `${p.name} attacked me`, tick, true);
      if (!b.story.engaged.includes(p.name)) b.story.engaged.push(p.name);
      b.story.importance = 1;
      this.cast.engaged(b.story);
    }
    const at = this.bodies.at(pid);
    if (at) this.respond(b, "attacked", p ?? { name: "", x: at.x, z: at.z }, tick, at, true);
  }

  /**
   * Trouble at a place: a fight, a death, a shot, a blast, or people running and screaming. Everyone of the stage near
   * enough takes it in on its next turn and reacts by its table (runs, cowers, watches from a way off, calls the police,
   * steps in); the street round it goes quiet for a while, and for shots, a death or a blast someone always calls the
   * police, who come.
   */
  incident(x: number, z: number, kind: IncidentKind, by: string | null, story: string | null = null, cry: { n: number } = { n: 0 }): void {
    const tick = this.world.tick();
    this.incidents.push({ id: this.nextIncident++, x, z, kind, by, story, t: tick, cry });
    this.counts.incidents++;
    if (kind === "panic") return;
    this.cast.alarm(x, z, tick);
    if (kind !== "fight") this.cast.respond(x, z, by, tick);
  }

  /** Takes in the trouble near it, the first it has not taken in yet. People in the fight, and its own story's, do not
   * take fright at it; one already running only runs harder. */
  private witness(b: Body, tick: number): void {
    if (!this.incidents.length || this.bodies.fighting(b.pid)) return;
    const at = this.bodies.at(b.pid);
    if (!at) return;
    for (const inc of this.incidents) {
      if (b.noticed.has(inc.id)) continue;
      b.noticed.add(inc.id);
      if (inc.story !== null && inc.story === b.storyId) continue;
      if (Math.hypot(at.x - inc.x, at.z - inc.z) > REACH[inc.kind]) continue;
      if (!b.story || !b.part || b.fleeing || b.fleeAfter || b.fled) {
        // Already on its way out: it hurries.
        if (!b.fleeing && !b.passenger && !this.bodies.seated(b.pid)) this.run(b, tick, { name: "", x: inc.x, z: inc.z }, inc.cry);
        return;
      }
      this.respond(b, SEEN_AS[inc.kind], { name: inc.by ?? "", x: inc.x, z: inc.z }, tick, at, true, inc);
      return;
    }
  }

  /** Leaves toward where no player is; gone from the world once no player can see it. */
  private leave(b: Body, tick: number, players: readonly StagePlayer[], pace?: string): void {
    const at = this.bodies.at(b.pid);
    if (!at) return this.gone(b, tick);
    // A passenger goes where its car goes, and from the world with it once out of sight.
    if (b.passenger) {
      const car = this.bodies.seated(b.pid) ? this.bodies.car(b.car) : null;
      if (car) {
        if (!this.world.seen(car.x, car.z)) this.gone(b, tick);
        return;
      }
      b.passenger = false;
      b.car = -1;
    }
    if (!this.world.seen(at.x, at.z)) return this.gone(b, tick);
    // Running from trouble: the first stretch straight away from it, then off out of sight like anyone.
    if (b.fleeing) {
      if (this.there(b, 3)) {
        b.fleeing = false;
        b.out = false;
      } else {
        this.carry(b, PACE.run);
        return;
      }
    }
    // Out by car where it has one: back to it, in, and away; gone once the car is out of every player's sight.
    const car = b.car >= 0 ? this.bodies.car(b.car) : null;
    if (car) {
      if (!this.world.seen(car.x, car.z) && (this.bodies.seated(b.pid) || !this.world.seen(at.x, at.z))) return this.gone(b, tick);
      if (!b.out) {
        const out = this.hidden(car.x, car.z, players, 3) ?? { x: car.x, z: car.z };
        b.tx = out.x;
        b.tz = out.z;
        b.out = true;
        b.drive.reset();
        b.drive.spot = null;
      }
      // Off from trouble it ran from: it gets away from whoever made it while that one is about, else it hurries.
      if (b.fled) b.drive.quarry = b.fled.by !== null && this.track(b, b.fled.by, players) ? b.quarry : null;
      this.driveTo(b, tick, players, { x: b.tx, z: b.tz }, "none");
      return;
    }
    if (!b.out) {
      const out = this.hidden(at.x, at.z, players) ?? { x: at.x, z: at.z };
      b.tx = out.x;
      b.tz = out.z;
      b.out = true;
      this.walk(b, pace === "run" || b.screamed ? PACE.run : pace === "stroll" ? PACE.stroll : PACE.walk);
    }
    // Arrived and still seen (a player followed it): it goes on, further out.
    if (this.there(b, 2)) b.out = false;
    else this.carry(b, pace === "run" ? PACE.run : PACE.walk);
  }

  /**
   * Drives its car to a point: to the car and in first if it is out of it, then along a route with a driver's keys, out
   * of the car at the end when `alight`. A car stuck (barely moved for two seconds) backs off a moment and finds its way
   * again. With no car it walks. It drives as it means to: in a hurry to a police call, getting away after trouble it
   * ran from, parking where it stops, else cruising; an admin's driver as it was ordered.
   */
  private driveTo(b: Body, tick: number, players: readonly StagePlayer[], t: { x: number; z: number }, then: "alight" | "stay" | "none", fast = false): void {
    const alight = then === "alight";
    const car = b.car >= 0 ? this.bodies.car(b.car) : null;
    if (!car) {
      // No car (none could be made): on foot, running if it is in a hurry.
      if (!b.begun) {
        b.tx = t.x;
        b.tz = t.z;
        this.walk(b, fast ? PACE.run : PACE.walk);
        b.begun = true;
      }
      if (this.there(b, 1.5)) this.advance(b, tick);
      else this.carry(b, fast ? PACE.run : PACE.walk);
      return;
    }
    if (!this.bodies.seated(b.pid)) {
      // Getting in; once refused (its way to the door blocked), it tries again.
      if (b.boarding && (this.bodies.boarding?.(b.pid) ?? true)) return;
      b.boarding = false;
      // Out of it: walk to its door and get in.
      const door = this.bodies.door(b.car);
      const at = this.bodies.at(b.pid);
      if (door && at && Math.hypot(door.x - at.x, door.z - at.z) < 2.5) {
        b.boarding = this.bodies.board(b.pid, b.car);
        return;
      }
      if (door) this.bodies.goTo(b.pid, door.x, door.z, PACE.walk);
      return;
    }
    b.boarding = false;
    let to = t;
    if (b.order) this.intend(b, b.order.intent);
    else if (then !== "none" && Math.hypot(t.x - car.x, t.z - car.z) < PARK_M) {
      // Where it stops it parks: the free place at the kerb nearest its goal, else at the goal as it faces.
      if (!b.drive.spot) {
        b.drive.spot = kerbSpot(this.world, t.x, t.z, car) ?? { x: t.x, z: t.z, yaw: car.yaw, back: false };
        if (Math.hypot(b.drive.spot.x - t.x, b.drive.spot.z - t.z) > 2) b.drive.reset();
      }
      to = b.drive.spot;
      this.intend(b, "park");
    } else this.intend(b, fast ? "hurry" : b.fled ? (b.drive.quarry ? "getaway" : "hurry") : "cruise");
    this.driving = b;
    this.drivingPlayers = players;
    const turn = b.drive.turn(this.world, tick, car, to.x, to.z, this.aheadOf);
    if (turn === "none") {
      // No way by road: it gets out and goes on foot.
      if (alight && this.bodies.alight(b.pid)) {
        b.drive.spot = null;
        this.advance(b, tick);
      }
      return;
    }
    this.bodies.drive(b.car, b.drive.moveX, b.drive.moveZ, b.drive.handbrake);
    if (turn !== "done" || then === "none") return;
    if (then === "stay") {
      // There, at the wheel: the script goes on from the car (a pick-up).
      this.counts.arrived++;
      b.drive.reset();
      b.drive.spot = null;
      this.advance(b, tick);
      return;
    }
    this.counts.arrived++;
    if (this.bodies.alight(b.pid) || !this.bodies.seated(b.pid)) {
      b.drive.reset();
      b.drive.spot = null;
      this.advance(b, tick);
    }
  }

  /** Its driver's style for what it is doing now, made again only when that changes. */
  private intend(b: Body, intent: Intent): void {
    if (b.intent === intent) return;
    b.intent = intent;
    b.drive.style = styleOf(intent, b.c.seed, b.c.traits);
  }

  /** Where the survivor of a name is and how fast it goes, into the body's quarry; false if it is not about. */
  private track(b: Body, name: string, players: readonly StagePlayer[]): boolean {
    const q = b.quarry;
    let p: StagePlayer | null = null;
    for (const o of players) if (o.name === name) p = o;
    if (!p) return (q.seen = false);
    const tick = this.world.tick(), dt = (tick - q.t) / this.world.rate;
    if (q.seen && dt === 0) return true;
    // Its velocity from where it was, smoothed: a car or a survivor on foot alike.
    if (q.seen && dt < 1) {
      q.vx = 0.5 * q.vx + (0.5 * (p.x - q.x)) / dt;
      q.vz = 0.5 * q.vz + (0.5 * (p.z - q.z)) / dt;
    } else q.vx = q.vz = 0;
    q.x = p.x;
    q.z = p.z;
    q.t = tick;
    q.seen = true;
    return true;
  }

  /** An admin's driver: it chases or runs from whoever ordered it, parks or drives to a point, while that one is near;
   * then it is let go and leaves as anyone does. */
  private follow(b: Body, tick: number, players: readonly StagePlayer[]): void {
    const o = b.order!, at = this.bodies.at(b.pid), car = b.car >= 0 ? this.bodies.car(b.car) : null;
    let by: StagePlayer | null = null;
    for (const p of players) if (p.name === o.by) by = p;
    if (!at || !car || !by || Math.hypot(by.x - at.x, by.z - at.z) > ORDER_M) {
      b.order = null;
      b.drive.quarry = null;
      b.drive.spot = null;
      b.drive.reset();
      return this.release(b);
    }
    const cx = car.x, cz = car.z, q = b.quarry, w = this.world;
    b.drive.quarry = (o.intent === "chase" || o.intent === "getaway") && q.seen ? q : null;
    let tx = cx, tz = cz;
    if (o.intent === "chase") {
      tx = q.x;
      tz = q.z;
      // Routed again once what it chases is well away from where its route ends.
      const r = b.drive.route, n = r ? r.x.length - 1 : -1;
      if (r && Math.hypot(r.x[n]! - tx, r.z[n]! - tz) > CHASE_M && tick - b.until >= REROUTE_S * w.rate) {
        b.drive.reset();
        b.until = tick;
      }
    } else if (o.intent === "getaway") {
      // A way off from its pursuer, through where it is: picked again when there, when no route is found, or when the
      // pursuer has come round.
      const away = Math.atan2(cx - q.x, cz - q.z), toward = Math.atan2(b.tx - cx, b.tz - cz);
      const lost = !b.drive.route && b.drive.retryAt > tick;
      if (!b.begun || lost || Math.hypot(b.tx - cx, b.tz - cz) < 15 || (tick - b.until >= GETAWAY_S * w.rate && Math.abs(angle(toward - away)) > 0.8)) {
        const a = away + (lost ? this.rng.range(-1.2, 1.2) : 0);
        b.tx = Math.min(w.sizeX - 8, Math.max(8, cx + Math.sin(a) * GETAWAY_M));
        b.tz = Math.min(w.sizeZ - 8, Math.max(8, cz + Math.cos(a) * GETAWAY_M));
        b.until = tick;
        b.begun = true;
        b.drive.reset();
      }
      tx = b.tx;
      tz = b.tz;
    } else if (o.spot) {
      tx = o.spot.x;
      tz = o.spot.z;
    } else if (o.to) {
      tx = o.to.x;
      tz = o.to.z;
    }
    this.driveTo(b, tick, players, { x: tx, z: tz }, "none");
  }

  /** Someone, or another of the stage's bodies, in front of the car within its stopping distance. */
  private ahead(b: Body, car: CarState, players: readonly StagePlayer[]): boolean {
    for (const p of players) if (inCone(car, p.x, p.z)) return true;
    for (const o of this.byPid.values()) {
      if (o === b || (o.car >= 0 && o.car === b.car) || this.bodies.seated(o.pid)) continue;
      const at = this.bodies.at(o.pid);
      if (at && inCone(car, at.x, at.z)) return true;
    }
    return false;
  }

  private walk(b: Body, pace: number): void {
    this.bodies.stopEmote(b.pid);
    this.bodies.goTo(b.pid, b.tx, b.tz, pace);
  }

  /** A sleeping body is walked by the stage, straight, at its pace: nobody is there to see it. */
  private carry(b: Body, pace: number): void {
    if (this.bodies.awake(b.pid) || (b.car >= 0 && this.bodies.seated(b.pid))) return;
    const at = this.bodies.at(b.pid);
    if (!at) return;
    const dx = b.tx - at.x, dz = b.tz - at.z, d = Math.hypot(dx, dz);
    if (d < 0.5) return;
    const step = Math.min(d, (SPEED[pace] ?? 2.5) * (TURN / this.world.rate));
    this.bodies.place(b.pid, at.x + (dx / d) * step, at.z + (dz / d) * step);
    this.counts.slept++;
  }

  private there(b: Body, r: number): boolean {
    const at = this.bodies.at(b.pid);
    return !!at && Math.hypot(at.x - b.tx, at.z - b.tz) <= r;
  }

  /** Stands where it is, and stays: no wandering off while it waits, serves or emotes. */
  private stand(b: Body): void {
    const at = this.bodies.at(b.pid);
    if (at) this.bodies.goTo(b.pid, at.x, at.z, PACE.stay);
  }

  private hold(b: Body, tick: number, seconds: number): void {
    this.stand(b);
    b.until = tick + Math.round(seconds * this.world.rate);
    b.begun = true;
  }

  private queueAt(s: Story): Queue {
    let q = this.queues.get(s.spot);
    if (!q) {
      const spot = this.cast.spots.all[s.spot];
      q = new Queue({ x: spot?.x ?? s.x, z: spot?.z ?? s.z, yaw: spot?.queue?.yaw ?? 0, spacing: spot?.queue?.spacing ?? 0.9 }, 24);
      this.queues.set(s.spot, q);
    }
    return q;
  }

  /** Where a target is for this body: the scene's place (each a little apart), a free slot about it, the nearest of
   * the story's players, another role's first body, a spot of a kind nearby, or the way out. */
  private target(b: Body, t: Target, players: readonly CastPlayer[]): { x: number; z: number } {
    const s = b.story!;
    const k = s.parts.indexOf(b.part!);
    const at = this.bodies.at(b.pid) ?? { x: s.x, z: s.z };
    if (t === "place") return k === 0 ? { x: s.x, z: s.z } : { x: s.x + Math.sin(k * 2.4) * 1.3, z: s.z + Math.cos(k * 2.4) * 1.3 };
    if (t === "slot") {
      const r = 1.6 * Math.sqrt(k + 1);
      return { x: s.x + Math.sin(k * 2.39996) * r, z: s.z + Math.cos(k * 2.39996) * r };
    }
    if (t === "player" || t === "culprit") {
      let best: CastPlayer | null = null;
      for (const p of players) if ((t === "culprit" ? p.name === s.slots.culprit : s.for.includes(p.name) || s.engaged.includes(p.name)) && (!best || Math.hypot(p.x - at.x, p.z - at.z) < Math.hypot(best.x - at.x, best.z - at.z))) best = p;
      if (!best) return { x: s.x, z: s.z };
      const d = Math.hypot(at.x - best.x, at.z - best.z) || 1;
      return { x: best.x + ((at.x - best.x) / d) * 2.5, z: best.z + ((at.z - best.z) / d) * 2.5 };
    }
    if (t === "out") return this.hidden(at.x, at.z, players) ?? at;
    if ("role" in t) {
      for (const p of s.parts) {
        if (p.role !== t.role || p.pid === undefined) continue;
        const o = this.bodies.at(p.pid);
        if (o) return { x: o.x + 1.2, z: o.z };
      }
      return { x: s.x, z: s.z };
    }
    const spots = this.cast.spots.tagged(s.region, [t.spot]);
    let best = -1, bestD = Infinity;
    for (const i of spots) {
      const sp = this.cast.spots.all[i]!, d = Math.hypot(sp.x - at.x, sp.z - at.z);
      if (d > 8 && d < bestD) (best = i), (bestD = d);
    }
    return best >= 0 ? this.cast.spots.all[best]! : { x: s.x, z: s.z };
  }

  /** Says a line of a kind: the planner's own for this story if it wrote one, else one of the archetype's or the scene's. */
  private speak(b: Body, key: string): boolean {
    const a = this.cast.people.archetype(b.c.archetype)!;
    const sc = b.story ? this.cast.scenes.get(b.story.scene) : undefined;
    const own = b.story?.slots[`line.${key}`];
    const pool = [...(a.lines[key] ?? []), ...(sc?.lines?.[key] ?? [])];
    const text = own ?? pool[this.rng.int(pool.length)];
    if (!text) return false;
    this.bodies.say(b.pid, b.c.name, text);
    this.counts.said++;
    return true;
  }

  // --- Reactions ----------------------------------------------------------------------------------------------------

  private react(b: Body, tick: number, players: readonly StagePlayer[]): void {
    if (tick - b.lastReact < REACT_GAP * this.world.rate || b.aside > tick) return;
    const at = this.bodies.at(b.pid);
    if (!at) return;
    const firstName = b.c.name.split(" ").at(-1)!.toLowerCase();
    for (const p of players) {
      const d = Math.hypot(p.x - at.x, p.z - at.z);
      let on: Stimulus | null = null;
      const talk = this.heard.find((h) => h.speaker === p.name && (Math.hypot(h.x - at.x, h.z - at.z) <= NOTICE_M || h.text.toLowerCase().includes(firstName)));
      if (talk) on = "talk";
      else if (d > NOTICE_M) {
        b.stareSince.delete(p.name);
        continue;
      } else if (p.emote && WAVES.has(p.emote)) on = "wave";
      else {
        const looking = p.yaw !== undefined && Math.abs(angle(p.yaw - Math.atan2(at.x - p.x, at.z - p.z))) < STARE_RAD;
        if (looking) {
          const since = b.stareSince.get(p.name) ?? tick;
          b.stareSince.set(p.name, since);
          if (tick - since >= STARE_S * this.world.rate) on = "stare";
        } else b.stareSince.delete(p.name);
        if (!on && d <= NEAR_M) on = "near";
      }
      if (!on) continue;
      const key = `${p.name}:${on}`;
      if (tick - (b.reacted.get(key) ?? -Infinity) < REACT_AGAIN * this.world.rate) continue;
      b.reacted.set(key, tick);
      if (talk) this.heard.splice(this.heard.indexOf(talk), 1);
      this.respond(b, on, p, tick, at);
      return;
    }
  }

  private respond(b: Body, on: Stimulus, p: StagePlayer, tick: number, at: { x: number; z: number }, urgent = false, inc?: Incident): void {
    if (urgent) b.lastReact = -Infinity;
    const a = this.cast.people.archetype(b.c.archetype)!;
    const table = this.cat.reactions.find((t) => t.id === a.reactions);
    const row = table?.rows.find((r) => r.on === on && traitsFit(b.c.traits, r.if) && (r.chance === undefined || this.rng.float() < r.chance));
    if (!row) return;
    b.lastReact = tick;
    this.counts.reactions++;
    const s = b.story!;
    // Engaging a person makes it someone: featured, and it remembers the player.
    if (on === "talk" || on === "wave" || on === "stare") {
      const warmth = on === "stare" ? -0.02 : 0.05;
      this.cast.people.met(b.c, p.name, warmth, `${p.name} ${on === "talk" ? "spoke to me" : on === "wave" ? "waved" : "stared"}; I ${describe(row.do)}`, tick);
      if (!s.engaged.includes(p.name)) s.engaged.push(p.name);
      s.importance = Math.min(1, s.importance + 0.1);
      this.cast.engaged(s);
    }
    this.act(b, row.do, row.line, p, tick, at, inc);
  }

  private act(b: Body, r: Response, line: string | undefined, p: StagePlayer, tick: number, at: { x: number; z: number }, inc?: Incident): void {
    const aside = (s: number) => (b.aside = tick + Math.round(s * this.world.rate));
    switch (r) {
      case "ignore":
        return;
      case "glance":
        this.stand(b);
        this.bodies.face(b.pid, p.x, p.z);
        aside(1.5);
        break;
      case "wave":
        this.stand(b);
        this.bodies.face(b.pid, p.x, p.z);
        this.bodies.emote(b.pid, "wave");
        aside(2.5);
        break;
      case "say":
        this.stand(b);
        this.bodies.face(b.pid, p.x, p.z);
        aside(2);
        break;
      case "step_aside": {
        const dx = at.x - p.x, dz = at.z - p.z, d = Math.hypot(dx, dz) || 1;
        // Out of the player's way, to its side.
        this.bodies.goTo(b.pid, at.x + (-dz / d) * 1.8 + (dx / d) * 0.6, at.z + (dx / d) * 1.8 + (dz / d) * 0.6, PACE.walk);
        aside(2);
        break;
      }
      case "cower":
        // Frozen a moment, then it runs (from trouble), or gets up and goes on.
        this.stand(b);
        this.bodies.emote(b.pid, "cower");
        this.counts.cowered++;
        if (inc) b.fleeAfter = { x: inc.x, z: inc.z, cry: inc.cry };
        aside(4 + this.rng.float() * 3);
        break;
      case "watch":
        this.watch(b, tick, at, inc ? { x: inc.x, z: inc.z } : p, WATCH_M);
        break;
      case "fight":
        // Goes for the survivor who did it, unless the server wants no fights at all; a fight breaks off as a scene's does.
        if (this.cast.settings.hostility >= 1 && p.name && this.bodies.attack(b.pid, { player: p.name })) {
          aside(FIGHT_MOST);
          break;
        }
        // Trouble with nobody to go for (a brawl of the world's own): an officer stands over it and clears the area.
        if (inc && b.c.archetype === "cast:cop") {
          this.watch(b, tick, at, inc, 8);
          break;
        }
        this.run(b, tick, p, inc?.cry);
        break;
      case "call_cop": {
        // The nearest officer of the stage's comes for whoever did it, police are called to the place; the caller runs.
        let cop: Body | null = null, best = COP_M;
        for (const o of this.byPid.values()) {
          if (o === b || o.c.archetype !== "cast:cop") continue;
          const oa = this.bodies.at(o.pid);
          const d = oa ? Math.hypot(oa.x - at.x, oa.z - at.z) : Infinity;
          if (d < best) (cop = o), (best = d);
        }
        if (cop && p.name && this.cast.settings.hostility >= 1 && this.bodies.attack(cop.pid, { player: p.name })) {
          cop.aside = tick + Math.round(FIGHT_MOST * this.world.rate);
          this.cast.people.remember(cop.c, `came when ${b.c.name} called about ${p.name}`, tick, true);
        }
        this.counts.calls++;
        this.cast.respond(p.x, p.z, p.name || null, tick);
        this.run(b, tick, p, inc?.cry);
        break;
      }
      case "flee":
        this.run(b, tick, p, inc?.cry);
        break;
    }
    // A few cries per incident, not a chorus.
    if (line && inc) {
      if (inc.cry.n >= CRIES) return;
      inc.cry.n++;
      this.counts.cries++;
    }
    if (line) this.speak(b, line);
  }

  /** Runs from trouble: a stretch straight away from it, then out of sight; its story is over for it. Running from a
   * fight, a shot or a blast, it screams, and those a few strides off take fright too. */
  private run(b: Body, tick: number, from: StagePlayer, cry?: { n: number }): void {
    if (b.part && b.story) b.part.step = this.cast.scenes.get(b.story.scene)!.script[b.part.role]!.length - 1;
    const at = this.bodies.at(b.pid);
    if (!at) return;
    b.fled = { by: from.name || b.fled?.by || null };
    b.begun = false;
    this.counts.fled++;
    if (b.car >= 0 && !b.passenger && this.bodies.seated(b.pid)) {
      // At its own wheel it drives off, out of sight, rather than running from the car.
      b.out = false;
      b.drive.spot = null;
    } else {
      let dx = at.x - from.x, dz = at.z - from.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.5) {
        const a = this.rng.float() * Math.PI * 2;
        dx = Math.sin(a);
        dz = Math.cos(a);
      } else {
        dx /= d;
        dz /= d;
      }
      b.tx = Math.min(this.world.sizeX - 4, Math.max(4, at.x + dx * FLEE_M));
      b.tz = Math.min(this.world.sizeZ - 4, Math.max(4, at.z + dz * FLEE_M));
      b.out = true;
      b.fleeing = true;
      this.bodies.stopEmote(b.pid);
      this.bodies.goTo(b.pid, b.tx, b.tz, PACE.run);
    }
    if (!b.screamed) {
      b.screamed = true;
      this.incident(at.x, at.z, "panic", null, null, cry ?? { n: CRIES });
    }
  }

  /** Keeps back from trouble and watches: to a place `keep` metres off it on its own side, then facing it, its phone out,
   * for a while; then it goes on its way out. */
  private watch(b: Body, tick: number, at: { x: number; z: number }, from: { x: number; z: number }, keep: number): void {
    const dx = at.x - from.x, dz = at.z - from.z, d = Math.hypot(dx, dz) || 1;
    const r = Math.max(keep, d);
    b.tx = from.x + (dx / d) * r;
    b.tz = from.z + (dz / d) * r;
    b.watching = { x: from.x, z: from.z };
    b.begun = false;
    this.bodies.stopEmote(b.pid);
    this.bodies.goTo(b.pid, b.tx, b.tz, PACE.walk);
    b.aside = tick + Math.round((12 + this.rng.float() * 8) * this.world.rate);
    this.counts.watched++;
  }
}


function stepWords(st: Step | null): string {
  if (!st) return "";
  if (st.do === "emote") return `emote ${st.emote}`;
  if (st.do === "say") return `saying a ${st.line} line`;
  if (st.do === "goto" || st.do === "drive") return `${st.do} ${typeof st.to === "string" ? st.to : "role" in st.to ? st.to.role : st.to.spot}`;
  return st.do;
}

/** Asphalt as a wheel meets it: a road piece's, or the ground's. */
function road(w: CastWorld, x: number, z: number): boolean {
  if (w.water(x, z) > 0) return false;
  return w.surface ? w.surface(x, z).id === "asphalt" : w.ground(x, z) === GROUND_CLASS.ASPHALT;
}

/** Metres of road from (x, z) along (dx, dz), in steps, up to `most`. */
function roadRun(w: CastWorld, x: number, z: number, dx: number, dz: number, step: number, most: number): number {
  let d = 0;
  while (d < most && road(w, x + dx * (d + step), z + dz * (d + step))) d += step;
  return d;
}

/**
 * The free place at the kerb nearest (x, z) that the car fits: on a road, along the way it runs (its longest stretch
 * through the point), by the edge nearer, facing whichever way along it is nearer the car's heading, with nothing built
 * and no car where it would stand. Null if there is none within KERB_M.
 */
export function kerbSpot(w: CastWorld, x: number, z: number, car: CarState): Spot | null {
  const size = car.size ?? COMPACT_SIZE, hw = size.halfWidth, hl = size.halfLength;
  let tried = 0;
  for (let r = 0; r <= KERB_M; r += 2) {
    const n = r === 0 ? 1 : Math.ceil(Math.PI * r);
    for (let k = 0; k < n; k++) {
      const a = (k / n) * 2 * Math.PI, px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r;
      if (!road(w, px, pz)) continue;
      if (++tried > KERB_TRIES) return null;
      let axis = 0, longest = -1;
      for (let j = 0; j < 8; j++) {
        const ya = (j / 8) * Math.PI, sx = Math.sin(ya), sz = Math.cos(ya);
        const len = roadRun(w, px, pz, sx, sz, 2, ALONG_M) + roadRun(w, px, pz, -sx, -sz, 2, ALONG_M);
        if (len > longest) (axis = ya), (longest = len);
      }
      const fx = Math.sin(axis), fz = Math.cos(axis), nx = fz, nz = -fx;
      const right = roadRun(w, px, pz, nx, nz, 0.25, ACROSS_M), left = roadRun(w, px, pz, -nx, -nz, 0.25, ACROSS_M);
      if (right + left < 2 * (hw + KERB_GAP)) continue;
      const side = right <= left ? 1 : -1, off = Math.min(right, left) - hw - KERB_GAP;
      const sx = px + side * nx * off, sz = pz + side * nz * off;
      let fits = true;
      for (let e = -1; e <= 1 && fits; e++) fits = road(w, sx + fx * hl * e, sz + fz * hl * e) && !w.blocked(sx + fx * (hl - hw) * e, sz + fz * (hl - hw) * e, hw);
      if (!fits) continue;
      for (const m of w.movers?.(sx, sz, hl + 6, car.self ?? -1) ?? []) {
        const along = (m.x - sx) * fx + (m.z - sz) * fz, across = (m.x - sx) * nx + (m.z - sz) * nz;
        if (m.car && Math.abs(along) < hl + m.halfLength + 0.5 && Math.abs(across) < hw + m.r + KERB_GAP) fits = false;
      }
      if (!fits) continue;
      return { x: sx, z: sz, yaw: Math.abs(angle(axis - car.yaw)) <= Math.PI / 2 ? axis : angle(axis + Math.PI), back: false };
    }
  }
  return null;
}

function newBody(pid: number, c: Character, story: Story | null, part: Part | null, car: number): Body {
  return {
    pid, c, story, storyId: story?.id ?? null, part, begun: false, until: 0, tx: 0, tz: 0, outX: 0, outZ: 0, out: false, aside: 0, lastReact: -Infinity,
    reacted: new Map(), stareSince: new Map(), served: false, car, drive: new Driver(), boarding: car >= 0, passenger: false, noticed: new Set(),
    lastIncident: -Infinity, fleeing: false, screamed: false, fleeAfter: null, watching: null, fled: null, intent: null, order: null,
    quarry: { x: 0, z: 0, vx: 0, vz: 0, seen: false, t: 0 },
  };
}

function angle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function describe(r: Response): string {
  return { ignore: "ignored them", watch: "watched from a way off", glance: "looked over", wave: "waved back", step_aside: "stepped aside", say: "answered", flee: "ran", cower: "cowered", fight: "squared up", call_cop: "called the police" }[r];
}
