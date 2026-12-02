// A flight scene as a file tools/flight/sheet.py draws: each flown body ten times a second (where it is, its pace, its
// height over what is under it, its reserve, its jet mode, the manoeuvre in hand, its keys and its turn), what it met, and
// the ground and what is built about its way, read from what the pilot and the body already keep. Each craft's lab keeps
// a SheetKeeper on every play for the audit's counts (watch.ts); `play.ts --sheet <folder>` and `loop.ts --sheet <folder>`
// write the sheets themselves.

import type { Course } from "../../shared/flight/course.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { castWorld, rayHit, HIT_NONE, HIT_TERRAIN } from "../../shared/world/ray.ts";
import type { ServerWorld } from "../../server/world.ts";
import type { Played } from "./played.ts";
import type { Flown } from "../../server/flight.ts";
import { BTN_CROUCH, BTN_JUMP, BTN_SPRINT } from "../../shared/sim/character.ts";
import { GATE_CATCH, GATE_FLEE, GATE_PASS } from "../../shared/flight/course.ts";
import { FightWatcher, legsOf, Watcher, type Fighter, type Frame, type SwitchWatcher, type Watched, type WatchKind } from "./watch.ts";

/** Whether the labs keep a sheet of what they play, and the last one kept. */
export const LAB_SHEET: { on: boolean; last: Sheet | null } = { on: false, last: null };

/** Ticks between samples, metres of ground drawn beyond the ways, and the most cells a side of the ground. */
const EVERY = 3, PAD = 12, MOST_CELLS = 300;

/** Bits of a sample's flags. */
export const S_GROUNDED = 1, S_DONE = 2, S_RESTING = 4, S_COAST = 8, S_GLIDE = 16;

/**
 * One body's samples, each `[t, x, y, z, speed, level, vy, over, under, energy, stamina, mode, flags, hand, rate, gate,
 * charge, ...keys]`: seconds; metres; m/s; metres over what is below its feet and the top of what is under it; its reserve
 * left, 0 to 1 (-1 for none), and stamina points; its mode (Sheet.modes) as the window's strongest; S_ bits; the
 * manoeuvre in hand (Sheet.bodies[].hands, -1 none); the view's turn, degrees a second, signed; the gate made for; a
 * punch's wind, 0 to 1; each key of Sheet.keys, 0 to 100, the most it was pressed in the window.
 */
export interface SheetBody {
  role: string;
  hands: string[];
  path: number[][];
}

export interface Sheet {
  title: string;
  craft: string;
  family: string;
  seed: number;
  modes: string[];
  keys: string[];
  bodies: SheetBody[];
  /** Gates as the flyer's course had them at the start: kind, middle, facing, half sizes and radius. */
  gates: { kind: number; x: number; y: number; z: number; nx: number; nz: number; hw: number; hh: number; radius: number }[];
  /** A change of course in mid-flight (tools/flight/spot.ts): when, what was seen and where the flyer was, and the plan's seconds. */
  swap?: { t: number; kind: string; species: string; x: number; y: number; z: number; plan: number };
  /** Bodies nobody flies for the sheet, ten times a second: `[t, x, y, z]`. */
  marks?: { role: string; path: number[][] }[];
  /** The point the flyer's course made for after the swap, ten times a second: `[t, x, y, z]`. */
  aims?: number[][];
  /** Contacts, gates passed, landings (`down` m/s and level `level` m/s), each by body index. */
  events: { t: number; body: number; what: "hit" | "gate" | "land"; x: number; y: number; z: number; speed?: number; down?: number; level?: number }[];
  /** The ground about the ways: its corner, cell, size, the terrain's height and the top of what is built (-99 none), each a decimetre, a row a z. */
  x0: number;
  z0: number;
  cell: number;
  cols: number;
  rows: number;
  terrain: number[];
  built: number[];
  played?: Partial<Played>;
  /** The suit's leg plans (shared/flight/suit-glide.ts): made at `t` from (x, y, z) for gate `gate`, their seconds, and by point seconds on, level metres on and feet's height. */
  plans?: { t: number; x: number; y: number; z: number; gate: number; seconds: number; flown: number; pts: number[][] }[];
}

/** What the sheet reads of a pilot (shared/flight/pilot.ts): the manoeuvre in hand, its tick, and what it flies as now. */
export interface SheetPilot {
  readonly craft: { readonly manoeuvres: readonly { readonly id: number; readonly name: string }[]; alike?(m: never, t: number, s: never, passing: boolean): number };
  readonly course: Course;
  readonly now: unknown;
  readonly gate: number;
  readonly hand: number;
  readonly handT: number;
  readonly done: boolean;
  readonly resting: boolean;
  contact: ((speed: number) => void) | null;
}

/** What a craft's lab tells the sheet of one body: its entity, pilot, keys (0 to 1 each, Sheet.keys' order), mode, and the rest. */
export interface SheetFeed {
  role: string;
  e: number;
  pilot: SheetPilot;
  keys: () => number[];
  mode?: () => number;
  /** Reserve left, 0 to 1, or none. */
  energy?: () => number;
  /** S_COAST and S_GLIDE as they are now. */
  flags?: () => number;
  charge?: () => number;
  /** The view's yaw in radians; the entity's own when not given. */
  yaw?: () => number;
  /** Its punches, for a two-body scene's counts. */
  fighter?: Fighter;
}

/** How a lab's keeper counts: the burst modes and what the craft has. */
export interface KeeperOptions {
  /** Modes at it or over it are bursts, which a sample shows over the held mode. */
  burstFrom?: number;
  kind: WatchKind;
  /** Ticks after a lunge leaves in which a blow that took health has landed. */
  land?: number;
}

const r1 = (v: number): number => Math.round(v * 10) / 10;
const r2 = (v: number): number => Math.round(v * 100) / 100;
const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** Metres down from (x, y, z) to the first solid, out to `far`. */
function downTo(w: ServerWorld, x: number, y: number, z: number, far: number): number {
  return castWorld(w, x, y, z, 0, -1, 0, far, true) === HIT_NONE ? far : rayHit.t;
}

/**
 * Reads every flown body of a play each tick into a Frame, counts the frames (watch.ts) for the audit, and, when
 * LAB_SHEET.on, samples them for the sheet: the counts and the sheet read the same frames.
 */
export class SheetKeeper {
  readonly sheet: Sheet;
  private readonly w: ServerWorld;
  private readonly feeds: SheetFeed[];
  private readonly on: boolean;
  private readonly keysMost: number[][];
  private readonly modeMost: number[];
  private readonly yaws: number[][];
  private readonly lastGate: number[];
  private readonly burstFrom: number;
  private readonly watchers: Watcher[];
  private readonly fight: FightWatcher | null;
  private readonly land: number;
  private frames: (Frame | null)[];
  /** Counts of a change of course in mid-flight, which the play's own lab feeds (tools/flight/spot.ts). */
  swap: SwitchWatcher | null = null;

  constructor(w: ServerWorld, title: string, craft: string, family: string, seed: number, modes: string[], keys: string[], feeds: SheetFeed[], course: Course, o: KeeperOptions) {
    this.w = w;
    this.feeds = feeds;
    this.on = LAB_SHEET.on;
    this.burstFrom = o.burstFrom ?? Infinity;
    this.land = o.land ?? 15;
    this.sheet = {
      title, craft, family, seed, modes, keys, events: [], x0: 0, z0: 0, cell: 1, cols: 0, rows: 0, terrain: [], built: [],
      bodies: feeds.map((f) => ({ role: f.role, hands: f.pilot.craft.manoeuvres.map((m) => m.name), path: [] })),
      gates: Array.from({ length: course.n }, (_, i) => ({ kind: course.kind[i]!, x: r2(course.gx[i]!), y: r2(course.gy[i]!), z: r2(course.gz[i]!), nx: r2(course.nx[i]!), nz: r2(course.nz[i]!), hw: r2(course.hw[i]!), hh: r2(course.hh[i]!), radius: r2(course.radius[i]!) })),
    };
    // A course that moves (a chase, a flight) has no legs to make good along.
    const fixed = this.sheet.gates.length > 0 && this.sheet.gates.every((g) => g.kind !== GATE_CATCH && g.kind !== GATE_FLEE);
    const legs = fixed ? legsOf(w.ents.x[feeds[0]!.e]!, w.ents.z[feeds[0]!.e]!, this.sheet.gates, GATE_PASS) : null;
    this.watchers = feeds.map(() => new Watcher(o.kind, legs));
    this.fight = feeds.length === 2 && feeds.every((f) => f.fighter) ? new FightWatcher(feeds.map((f) => f.fighter!)) : null;
    this.frames = feeds.map(() => null);
    this.keysMost = feeds.map(() => keys.map(() => 0));
    this.modeMost = feeds.map(() => 0);
    this.yaws = feeds.map((f) => Array.from({ length: EVERY + 1 }, () => this.yawOf(f)));
    this.lastGate = feeds.map((f) => f.pilot.gate);
    if (this.on) feeds.forEach((f, i) => {
      const prior = f.pilot.contact;
      f.pilot.contact = (speed) => {
        prior?.(speed);
        const ents = w.ents;
        this.sheet.events.push({ t: r2(this.t / TICK_RATE), body: i, what: "hit", x: r1(ents.x[f.e]!), y: r1(ents.y[f.e]!), z: r1(ents.z[f.e]!), speed: r2(speed) });
      };
    });
  }

  private t = 0;

  private yawOf(f: SheetFeed): number {
    return f.yaw ? f.yaw() : (this.w.ents.yaw[f.e]! / 65536) * 2 * Math.PI;
  }

  /** The manoeuvre the pilot flies now: the one in hand, or the one it flies as once its own part is over (Craft.alike). */
  private flying(p: SheetPilot): number {
    if (p.hand < 0 || !p.craft.alike) return p.hand;
    const list = p.craft.manoeuvres, as = p.craft.alike(list[p.hand] as never, p.handT, p.now as never, p.course.kind[p.gate] === GATE_PASS);
    return as < 0 ? p.hand : list.findIndex((m) => m.id === as);
  }

  /** The flyer as the last tick left it. */
  get flyer(): Frame | null {
    return this.frames[0] ?? null;
  }

  /** Whether this tick is one the sheet samples. */
  get sampled(): boolean {
    return this.on && this.t % EVERY === 0;
  }

  /** One body as this tick left it. */
  private frame(f: SheetFeed, i: number): Frame {
    const ents = this.w.ents, e = f.e, vx = ents.vx[e]!, vy = ents.vy[e]!, vz = ents.vz[e]!, flags = f.flags ? f.flags() : 0, keys = f.keys();
    const ring = this.yaws[i]!, yaw = this.yawOf(f);
    ring.push(yaw);
    const rate = (wrapAngle(yaw - ring.shift()!) * 180 / Math.PI) * (TICK_RATE / EVERY);
    return {
      t: this.t, x: ents.x[e]!, y: ents.y[e]!, z: ents.z[e]!, vx, vy, vz, yaw, speed: Math.hypot(vx, vy, vz), level: Math.hypot(vx, vz),
      grounded: (ents.flags[e]! & F_GROUNDED) !== 0, done: f.pilot.done, resting: f.pilot.resting, mode: f.mode ? f.mode() : 0,
      coast: (flags & S_COAST) !== 0, glide: (flags & S_GLIDE) !== 0, energy: f.energy ? f.energy() : -1, stamina: ents.stamina[e]! / 1000,
      charge: f.charge ? f.charge() : 0, rate, gate: f.pilot.gate, hand: this.flying(f.pilot), keys,
      ahead: (keys[0] ?? 0) - (keys[2] ?? 0), right: (keys[3] ?? 0) - (keys[1] ?? 0),
      far: f.pilot.done ? 0 : Math.hypot(f.pilot.course.gx[f.pilot.gate]! - ents.x[e]!, f.pilot.course.gz[f.pilot.gate]! - ents.z[e]!),
    };
  }

  /** Called after each tick `t` of the play. */
  tick(t: number): void {
    this.t = t + 1;
    const sec = this.t / TICK_RATE, was = this.frames;
    this.frames = this.feeds.map((f, i) => this.frame(f, i));
    this.frames.forEach((fr, i) => this.watchers[i]!.tick(fr!));
    if (this.fight) this.fight.tick(this.frames[0]!, this.frames[1]!, this.land);
    if (!this.on) return;
    this.frames.forEach((fr, i) => {
      const most = this.keysMost[i]!;
      for (let k = 0; k < most.length; k++) most[k] = Math.max(most[k]!, Math.round(Math.max(0, Math.min(1, fr!.keys[k] ?? 0)) * 100));
      const held = this.modeMost[i]!;
      this.modeMost[i] = held >= this.burstFrom ? held : fr!.mode;
      if (fr!.gate !== this.lastGate[i]) {
        if (fr!.gate > this.lastGate[i]!) this.sheet.events.push({ t: r2(sec), body: i, what: "gate", x: r1(fr!.x), y: r1(fr!.y), z: r1(fr!.z) });
        this.lastGate[i] = fr!.gate;
      }
      const w0 = was[i];
      if (w0 && fr!.grounded && !w0.grounded) this.sheet.events.push({ t: r2(sec), body: i, what: "land", x: r1(fr!.x), y: r1(fr!.y), z: r1(fr!.z), down: r2(-w0.vy), level: r2(w0.level) });
    });
    if (this.t % EVERY !== 0) return;
    this.frames.forEach((fr, i) => {
      const { x, y, z } = fr!, from = y + 60, over = downTo(this.w, x, y + 0.05, z, 200) - 0.05, under = from - downTo(this.w, x, from, z, from + 50);
      const flags = (fr!.grounded ? S_GROUNDED : 0) | (fr!.done ? S_DONE : 0) | (fr!.resting ? S_RESTING : 0) | (fr!.coast ? S_COAST : 0) | (fr!.glide ? S_GLIDE : 0);
      this.sheet.bodies[i]!.path.push([
        r2(sec), r2(x), r2(y), r2(z), r2(fr!.speed), r2(fr!.level), r2(fr!.vy), r2(over), r2(under),
        r2(fr!.energy), r1(fr!.stamina), this.modeMost[i]!, flags, fr!.hand, Math.round(fr!.rate), fr!.gate, r2(fr!.charge), ...this.keysMost[i]!,
      ]);
      this.keysMost[i]!.fill(0);
      this.modeMost[i] = 0;
    });
  }

  /** The counts of the play, put in `played` (Played.watch); with LAB_SHEET.on, the sheet too, its ground filled about every way and gate. */
  finish(played: Partial<Played>): Watched {
    const fr = this.frames[0], watch = this.watchers[0]!.finish(fr?.x ?? 0, fr?.z ?? 0, fr?.gate ?? 0);
    if (this.fight) Object.assign(watch, this.fight.finish());
    if (this.swap) watch.swap = this.swap.finish();
    played.watch = watch;
    if (this.on) LAB_SHEET.last = this.drawn(played);
    return watch;
  }

  private drawn(played: Partial<Played>): Sheet {
    const s = this.sheet, w = this.w;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity, top = 10;
    const take = (x: number, y: number, z: number): void => {
      [x0, z0, x1, z1, top] = [Math.min(x0, x), Math.min(z0, z), Math.max(x1, x), Math.max(z1, z), Math.max(top, y)];
    };
    for (const b of s.bodies) for (const q of b.path) take(q[1]!, q[2]!, q[3]!);
    for (const q of [...(s.marks ?? []).flatMap((m) => m.path), ...(s.aims ?? [])]) take(q[1]!, q[2]!, q[3]!);
    for (const g of s.gates) take(g.x, g.y + g.hh, g.z);
    if (x0 === Infinity) take(0, 0, 0);
    const cell = Math.max(0.5, Math.ceil((Math.max(x1 - x0, z1 - z0) + 2 * PAD) / MOST_CELLS * 2) / 2);
    s.x0 = Math.floor((x0 - PAD) / cell) * cell;
    s.z0 = Math.floor((z0 - PAD) / cell) * cell;
    s.cell = cell;
    s.cols = Math.ceil((x1 + PAD - s.x0) / cell);
    s.rows = Math.ceil((z1 + PAD - s.z0) / cell);
    const from = top + 40;
    for (let j = 0; j < s.rows; j++) for (let i = 0; i < s.cols; i++) {
      const x = s.x0 + (i + 0.5) * cell, z = s.z0 + (j + 0.5) * cell, ground = w.hf.heightAt(x, z);
      const kind = castWorld(w, x, from, z, 0, -1, 0, from - ground + 1, true);
      s.terrain.push(Math.round(ground * 10));
      s.built.push(kind === HIT_NONE || kind === HIT_TERRAIN ? -99 : Math.round((from - rayHit.t) * 10));
    }
    const { arrived, seconds, bound, gates, of, contacts, worst, reserve, stopped, switches, turn, jerk, paceJerk, kept, caught, unseen, glided, rests, held, watch } = played;
    s.played = { arrived, seconds, bound, gates, of, contacts, worst, reserve, stopped, switches, turn, jerk, paceJerk, kept, caught, unseen, glided, rests, held, watch };
    return s;
  }
}

/** Keys of a body flown by keys (server/flight.ts), as a sheet names them for a glider or a creature. */
export const BODY_KEYS = ["W", "A", "S", "D", "Space", "Shift", "Crouch"];

/** What a sheet reads of a glider or a creature flown by `f`: its keys, and `mode` and `flags` as its craft has them. */
export function flownFeed(role: string, f: Flown, mode?: () => number, flags?: () => number): SheetFeed {
  return {
    role, e: f.e, pilot: f.pilot, mode, flags,
    keys: () => [f.moveZ / 127, -f.moveX / 127, -f.moveZ / 127, f.moveX / 127, f.buttons & BTN_JUMP ? 1 : 0, f.buttons & BTN_SPRINT ? 1 : 0, f.buttons & BTN_CROUCH ? 1 : 0],
  };
}
