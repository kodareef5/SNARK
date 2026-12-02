// Builds a suit scene (scenes.ts) on the lab's world (tools/decide/world.ts: a host with no clock, every chunk awake) and
// plays it through the game: a civilian dressed in the suit as a player is, flown by server/flight.ts with keys the
// creatures' step reads. `pilot` flies with the look-ahead, `base` with the plain seek alone (straight at the next gate).
// tools/flight/play.ts plays one scene of any craft; tools/flight/audit.ts plays them all.

import { existsSync, readFileSync } from "node:fs";
import { dress } from "../../server/commands/combat.ts";
import { freeNear } from "../../server/flight-spot.ts";
import { cityNet, type Flown } from "../../server/flight.ts";
import type { Net } from "../../shared/learn/net.ts";
import { ContactSplit } from "./contacts.ts";
import type { PilotCounts, Prices } from "../../shared/flight/pilot.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { Aim, GATE_FLEE, GATE_LAND, GATE_PASS, GATE_STOP } from "../../shared/flight/course.ts";
import { suitEnvelope, type SuitEnvelope } from "../../shared/flight/suit-envelope.ts";
import { BOLD, EVEN, TIMID, traitsOf, type Traits } from "../../shared/flight/traits.ts";
import { flightWay } from "./oracle.ts";
import { touchesOf, watchTouches } from "./touch.ts";
import { CENTRE, SuitCraft } from "../../shared/flight/suit.ts";
import { LegPlan } from "../../shared/flight/suit-glide.ts";
import { F_ALIVE, F_GROUNDED } from "../../shared/sim/entities.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { capsuleFree } from "../../shared/world/collide.ts";
import { castWorld } from "../../shared/world/ray.ts";
import type { MapData } from "../../shared/world/mapfile.ts";
import { miamiSlice, readSlice } from "../../tests/fixtures/cityslice.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { lab, stateHash, type Lab } from "../decide/world.ts";
import type { Mode, Played } from "./played.ts";
import { BTN_JUMP, BTN_MELEE, BTN_SPRINT, JET_CAPACITY, stepOut, JET_COAST_ON, JET_FIST, JET_UP, type MoveParams } from "../../shared/sim/character.ts";
import { SUIT_ROWS } from "../../shared/sim/suit-params.ts";
import { PACE, type Scene } from "./scenes.ts";
import { LAB_SHEET, SheetKeeper, S_COAST, S_GLIDE, type Sheet, type SheetFeed } from "./sheet.ts";
import type { WatchKind } from "./watch.ts";
import type { ServerWorld } from "../../server/world.ts";

export const SPECIES = "core:civilian";
/** The kind a suit scene's flyer is (the audit's `--species`): a civilian by default, a survivor as players and grunts are. */
export const LAB_SPECIES: { id: string } = { id: SPECIES };
/** Settings each lab world is given, by name, as an admin would set them; the audit's `--steps` sets the cap. */
export const LAB_RULES: Record<string, string> = {};
/** Prices the command line sets, laid over each flyer's own after its craft's (the audit's `--probe 0`, ...). */
export const LAB_PRICES: Partial<Prices> = {};
/** Move parameters of the flyer's kind changed, as content tuning changes them (the audit's `--tune gravity=14,...`). */
export const LAB_TUNE: Record<string, number> = {};
/** The flyer's character in the lab: even (no character), bold, timid, or drawn from each scene's seed. */
export const LAB_TRAITS: { name: "even" | "bold" | "timid" | "seeded" } = { name: "even" };
/** Whether the flyer carries a kite: as each scene says, in every scene, or in none (the audit's `--kite all|none`). */
export const LAB_KITE: { mode: "scene" | "all" | "none" } = { mode: "scene" };
/** Who flies a spot scene's suit from its swap on (FlightSuitPolicy: "off" the hand pilot, "model"); empty, as before it. */
export const LAB_SWITCH: { after: string } = { after: "" };
/** The kite a suited flyer may carry in its bag. */
export const KITE_ITEM = "core:frond_glider";
/** The city player's weights file where it is not the game's own (the audit's and the bench's `--city-weights`). */
export const LAB_WEIGHTS: { city: string } = { city: "" };
/** Told of each tick of a play after its hook: true ends the play. */
export const LAB_TAP: { tick: ((b: BuiltScene, t: number) => boolean) | null } = { tick: null };

function traitsFor(seed: number): Traits {
  const n = LAB_TRAITS.name;
  return n === "bold" ? BOLD : n === "timid" ? TIMID : n === "seeded" ? traitsOf(seed) : EVEN;
}

/** The kind's moves in `l`, tuned by LAB_TUNE: a new object in the registry's place, as a server's content would give. */
function tuned(l: Lab, kind: number): void {
  if (Object.keys(LAB_TUNE).length === 0) return;
  const reg = l.world.reg as unknown as { move: MoveParams[]; tamedMove: MoveParams[] };
  for (const table of [reg.move, reg.tamedMove]) if (table[kind] && !TUNED.has(table[kind]!)) {
    const p = { ...table[kind]!, ...LAB_TUNE } as MoveParams;
    TUNED.add(p);
    table[kind] = p;
  }
}
const TUNED = new WeakSet<MoveParams>();
const PIECES = ["hat", "shirt", "gloves", "pants", "boots"];

const maps = new Map<string, MapData>();
const ROOT = new URL("../../", import.meta.url).pathname;
/** The map a scene stands on, made once a process. */
export function mapOf(s: Pick<Scene, "map">): MapData {
  const key = `${s.map.kind}/${s.map.chunks}/${s.map.trees ?? 0}/${s.map.slice ?? ""}`;
  let m = maps.get(key);
  if (!m) {
    if (s.map.kind === "miami") m = miamiSlice().map;
    else if (s.map.kind === "slice") {
      const fixture = `${ROOT}tests/fixtures/${s.map.slice}.gz`;
      const path = existsSync(fixture) ? fixture : `${ROOT}var/learn/slices/${s.map.slice}.gz`;
      m = readSlice(new Uint8Array(readFileSync(path))).map;
    }
    else if (s.map.kind === "wood") m = flatMap(s.map.chunks, { nodes: [{ seed: 11, perChunk: s.map.trees!, kinds: [["core:tree", 2], ["core:banyan", 1]], allowCell: 0, allow: null }] });
    else m = flatMap(s.map.chunks);
    maps.set(key, m);
  }
  return m;
}

export interface BuiltScene {
  scene: Scene;
  lab: Lab;
  flyer: Flown;
  other: Flown | null;
  e: number;
  faults: string[];
  /** The flyer carries a kite. */
  kite: boolean;
  /** What a scene does to its play besides (tools/flight/spot.ts): told of each tick, and it ends the play where it says. */
  hook?: SceneHook;
  /** Walls, touchdowns and time on foot, counted the same for every pilot. */
  split?: ContactSplit;
}

const nets = new Map<string, Net>();
/** Loads the city player's weights from `file` as the game loads its own (cityNet), into the host's flight. */
export function cityWeights(flight: unknown, file: string): void {
  if (file === "") return;
  let net = nets.get(file);
  if (!net) {
    const read = cityNet(file);
    if (typeof read === "string") throw new Error(`${file}: ${read}`);
    nets.set(file, (net = read));
  }
  // The host reads its file once, into this slot, the first time a city player flies.
  const slot = (flight as { city?: { net: unknown } }).city;
  if (!slot) throw new Error("the host's flight has no city-player slot to load weights into");
  slot.net = net;
}

/** Counts the split of what `f`, flown in `l`, meets from its next step on, read right after each of its steps. */
function watchSplit(l: Lab, f: Flown): ContactSplit {
  const ents = l.world.ents, e = f.e, flight = l.host.flight;
  const split = new ContactSplit(ents.jetSpent[e]!, TICK_RATE);
  let vx = ents.vx[e]!, vz = ents.vz[e]!;
  const inner = flight.stepped.bind(flight);
  flight.stepped = (g, b) => {
    const hits = g.pilot.counts.hits;
    inner(g, b);
    if (g !== f) return;
    split.step({ counted: g.pilot.counts.hits > hits, grounded: b.grounded, grounded0: g.grounded0, vy0: g.vy0, vy: b.vy, land: stepOut.landSpeed, wall: stepOut.wallInto, level0: Math.hypot(vx, vz), spent: b.jetSpent, togo: !g.pilot.done });
    vx = b.vx;
    vz = b.vz;
  };
  return split;
}

export interface SceneHook {
  /** After tick `t` and the keeper's count of it: true ends the play. */
  tick(t: number, keeper: SheetKeeper): boolean;
  finish(out: Played): void;
}

/** A suited civilian at (x, y above the ground, z), its gear, reserve units spent and kite as the scene says; -1 where it could not be set down. */
export function suitUp(l: Lab, x: number, y: number, z: number, aloft: boolean, yaw: number, gear: number, spent: number, kite = false): number {
  const host = l.host, ents = l.world.ents, reg = l.world.reg;
  const ground = l.world.hf.heightAt(x, z);
  const e = host.creatures.spawn(reg.index.get(LAB_SPECIES.id)!, x, z, 1, "admin", aloft ? ground + y : undefined);
  if (e < 0) return -1;
  const rec = host.records.byPid.get(ents.pid[e]!)!;
  PIECES.forEach((piece, k) => {
    if (gear & (1 << k)) dress(host, rec, reg.index.get(`core:meridian_${piece}`)!);
  });
  if (kite && host.items.mint(rec, reg.index.get(KITE_ITEM)!, 1) !== 1) return -1;
  host.refreshBody(rec);
  ents.yaw[e] = Math.round((yaw / (2 * Math.PI)) * 65536) & 0xffff;
  if (aloft) ents.flags[e] = ents.flags[e]! & ~F_GROUNDED;
  ents.jetSpent[e] = spent;
  return e;
}

/** The nearest point to (x, y, z) at that height, out to 30 m, where a body of `r` and `h` hangs free with a metre to spare. */
export function freeAt(l: Lab, x: number, y: number, z: number, r: number, h: number): { x: number; z: number } | null {
  return freeNear(l.world, x, y, z, r, h);
}

/** The scene set down on its own world, its flyer given its course; the scene's own faults found and, where they can be, mended. */
export function build(s0: Scene, mode: Mode): BuiltScene {
  const s: Scene = structuredClone(s0);
  const l = lab(mapOf(s), s.seed);
  for (const [name, value] of Object.entries(LAB_RULES)) l.host.rules.assign(name, value, "console");
  l.host.rules.assign("FlightSuitPolicy", mode === "base" || mode === "pilot" ? "off" : mode, "console");
  cityWeights(l.host.flight, LAB_WEIGHTS.city);
  // A suit's setting gives new content, which a tick puts in force before the scene is set down.
  if (Object.keys(LAB_RULES).some((name) => SUIT_ROWS.some((r) => r.name === name))) l.tick();
  const w = l.world, reg = w.reg, faults: string[] = [];
  for (const p of s.pieces) {
    const kind = reg.index.get(p.id);
    if (kind === undefined || w.structs.add(kind, p.x, p.y, p.z, Math.round((p.yaw / (2 * Math.PI)) * 65536), 0, 10000) < 0) faults.push(`piece ${p.id} not set down`);
  }
  tuned(l, reg.index.get(LAB_SPECIES.id)!);
  const pm = reg.move[reg.index.get(LAB_SPECIES.id)!]!;
  // A start or a stop inside something built (the streets' are drawn blind) is moved to the nearest free place.
  const ground = w.hf.heightAt(s.start.x, s.start.z);
  if (!capsuleFree(w, s.start.x, ground + (s.start.aloft ? s.start.y : 0.05), s.start.z, pm.radius + 1, pm.height)) {
    const at = freeAt(l, s.start.x, ground + (s.start.aloft ? s.start.y : 0.05), s.start.z, pm.radius, pm.height);
    if (!at) faults.push("start inside something built");
    else {
      faults.push("start moved");
      s.start.x = at.x;
      s.start.z = at.z;
    }
  }
  for (const g of s.gates) {
    if (g.kind === GATE_FLEE || g.kind === 3) continue;
    const gy = g.kind === 2 ? g.y + 0.05 : g.y - pm.height / 2;
    if (!capsuleFree(w, g.x, Math.max(gy, w.hf.heightAt(g.x, g.z) + 0.05), g.z, pm.radius, pm.height)) {
      const at = g.kind === 0 ? null : freeAt(l, g.x, gy, g.z, pm.radius, pm.height);
      if (!at) faults.push(`gate at ${g.x.toFixed(1)},${g.z.toFixed(1)} blocked`);
      else {
        faults.push("stop moved");
        g.x = at.x;
        g.z = at.z;
      }
    }
  }
  // A place made for among things built must have a way to it that a body fits through; the way found is the bound.
  const last = s.gates[s.gates.length - 1]!;
  if (s.gates.length === 1 && (last.kind === GATE_STOP || last.kind === GATE_LAND) && s.map.kind !== "flat") {
    const y0 = w.hf.heightAt(s.start.x, s.start.z) + (s.start.aloft ? s.start.y : 0.05), y1 = last.kind === GATE_LAND ? last.y : last.y - pm.height / 2;
    const way = flightWay(w, s.start.x, y0, s.start.z, last.x, y1, last.z, pm.radius, pm.height, Math.max(1.5, last.radius));
    if (way !== way) faults.push("no way");
    else {
      s.way = Math.round(way * 100) / 100;
      s.bound = Math.round((way / PACE) * 100) / 100;
    }
  }
  // The bound at the pace this body's suit really hovers at.
  s.bound = Math.round(s.bound * (PACE / suitEnvelope(pm).hover) * 100) / 100;
  const kite = LAB_KITE.mode === "all" || (LAB_KITE.mode === "scene" && s.kite === true);
  const spent = s.left === undefined ? 0 : Math.max(0, JET_CAPACITY - Math.round(s.left * TICK_RATE * suitEnvelope(pm).hoverCost));
  const e = suitUp(l, s.start.x, s.start.y, s.start.z, s.start.aloft, s.start.yaw, s.gear, spent, kite);
  if (e < 0) throw new Error(`${s.family} ${s.seed}: no room for the flyer`);
  if (s.start.speed !== undefined) {
    w.ents.vx[e] = Math.sin(s.start.yaw) * s.start.speed;
    w.ents.vz[e] = Math.cos(s.start.yaw) * s.start.speed;
  }
  const flight = l.host.flight;
  let other: Flown | null = null, oe = -1;
  if (s.other) {
    oe = suitUp(l, s.other.x, s.other.y, s.other.z, true, 0, 31, 0);
    if (oe < 0) faults.push("no room for the other body");
    else {
      other = flight.fly(oe)!;
      // The scene's other body flies as it always has, whoever flies the flyer.
      other.learned = false;
      if (!s.other.looks) other.pilot.only = CENTRE;
      if (s.other.path.length > 0) {
        for (const p of s.other.path) other.course.add(0, p.x, p.y, p.z, 0, 1, 3, 3, 0);
        other.course.faceAlong(s.other.x, s.other.z);
      } else flight.follow(other, e, s.other.runs === true, s.other.runs ? 30 : 1.5);
    }
  }
  const flyer = flight.fly(e)!;
  watchTouches(flyer.pilot, w, e, pm.radius, pm.height);
  flyer.pilot.prices = { ...flyer.pilot.prices, ...LAB_PRICES };
  if (other) other.pilot.prices = { ...other.pilot.prices, ...LAB_PRICES };
  flyer.pilot.traits = traitsFor(s.seed);
  if (other) other.pilot.traits = EVEN;
  if (mode === "base") flyer.pilot.only = CENTRE;
  if (s.other && oe >= 0 && s.gates[0]!.kind === 3) flight.follow(flyer, oe, false, s.gates[0]!.radius);
  else if (s.other && oe >= 0 && s.gates[0]!.kind === GATE_FLEE) flight.follow(flyer, oe, true, s.gates[0]!.radius);
  else {
    for (const g of s.gates) flyer.course.add(g.kind, g.x, g.y, g.z, 0, 1, g.hw, g.hh, g.radius);
    flyer.course.faceAlong(s.start.x, s.start.z);
  }
  const built: BuiltScene = { scene: s, lab: l, flyer, other, e, faults, kite, split: watchSplit(l, flyer) };
  return built;
}

const wrap = (u: number): number => ((u + 32768) & 0xffff) - 32768;
/** Ticks after a catch it is watched for. */
export const STRIKE_WAIT = 20;

/** A suit's jet modes by number (shared/sim/character.ts JET_) and its keys, as a sheet names them. */
export const SUIT_MODES = ["none", "lift", "hover", "boost", "burst", "fist"];
export const SUIT_KEYS = ["W", "A", "S", "D", "Space", "Shift", "G"];

/** What a sheet reads of a suited body flown by `f`; with `health` (its own), what its punches count too. */
export function suitFeed(w: ServerWorld, role: string, f: Flown, health?: () => number): SheetFeed {
  const ents = w.ents, reg = w.reg, e = f.e;
  // The envelope of the moves the body has now, which a suit's settings change.
  const env = (): SuitEnvelope => suitEnvelope(reg.move[ents.kind[e]!]!);
  return {
    role, e, pilot: f.pilot,
    keys: () => [f.moveZ / 127, -f.moveX / 127, -f.moveZ / 127, f.moveX / 127, f.buttons & BTN_JUMP ? 1 : 0, f.buttons & BTN_SPRINT ? 1 : 0, f.buttons & BTN_MELEE ? 1 : 0],
    mode: () => ents.jetThrust[e]!,
    energy: () => 1 - ents.jetSpent[e]! / JET_CAPACITY,
    // As suitCoasting reads a body: ents.coast is kept for players alone.
    flags: () => (ents.jetCoast[e] === JET_COAST_ON && ents.jetThrust[e] === 0 && (ents.flags[e]! & F_GROUNDED) === 0 ? S_COAST : 0) | (ents.glide[e] ? S_GLIDE : 0),
    charge: () => (ents.jetCharge[e]! > 0 ? Math.max(0.05, Math.min(1, (ents.jetCharge[e]! - 1) / env().charge)) : 0),
    ...(health ? {
      fighter: {
        fist: JET_FIST, health,
        // The lunge a wind of this many ticks gives, over the ticks a burst runs, and the fist's own reach.
        reach: () => {
          const v = env(), held = Math.max(1, Math.min(v.charge, ents.jetCharge[e]! - 1));
          return (v.punch[held]! * v.burstTicks) / TICK_RATE + reg.reach[ents.kind[e]!]!;
        },
      },
    } : {}),
  };
}

/** What the lab counts of a suit, by what it carries. */
export function suitKind(w: ServerWorld, e: number, kite: boolean): WatchKind {
  return { modes: SUIT_MODES, energy: true, coast: true, kite, afoot: true, top: suitEnvelope(w.reg.move[w.ents.kind[e]!]!).boost };
}

/** The keeper of a built suit scene: its counts, and its sheet when one is kept. */
function suitKeeper(b: BuiltScene): SheetKeeper {
  const s = b.scene, l = b.lab, w = l.world, two = b.other !== null;
  const roles = s.family === "chase" ? ["flyer", "prey"] : s.family === "flee" || s.family === "getaway" ? ["fleer", "pursuer"] : s.family === "duel" ? ["chaser", "runner"] : ["flyer", "other"];
  const health = (e: number) => {
    const rec = l.host.records.byPid.get(w.ents.pid[e]!);
    return () => (rec?.vitals ? rec.vitals.at(V_HEALTH, w.tick) : 0);
  };
  const feeds = [suitFeed(w, roles[0]!, b.flyer, two ? health(b.e) : undefined), ...(two ? [suitFeed(w, roles[1]!, b.other!, health(b.other!.e))] : [])];
  const land = suitEnvelope(w.reg.move[w.ents.kind[b.e]!]!).burstTicks + 15;
  return new SheetKeeper(w, `suit ${s.family}:${s.seed}${b.kite ? " kite" : ""}`, "suit", s.family, s.seed, SUIT_MODES, SUIT_KEYS, feeds, b.flyer.course, { burstFrom: JET_UP, kind: suitKind(w, b.e, b.kite), land });
}

/** Plays a built scene to its end or its limit. */
export function playBuilt(b: BuiltScene, mode: Mode, trace?: string[]): Played {
  const { scene: s, lab: l, flyer, e } = b;
  const w = l.world, ents = w.ents;
  const rec = l.host.records.byPid.get(ents.pid[e]!)!;
  const health0 = rec.vitals ? rec.vitals.at(V_HEALTH, w.tick) : 0;
  let reserve = 0, stamina = 0, turn = 0, stopped = 0, unseen = 0, caught = false, arrivedAt = -1;
  let lastSpent = ents.jetSpent[e]!, lastStamina = ents.stamina[e]!, lastYaw = ents.yaw[e]!;
  const flee = s.gates[0]!.kind === GATE_FLEE, catching = s.gates[0]!.kind === 3, spentFamily = s.family === "spent" || s.family === "kitespent";
  let glided = 0;
  const pm = w.reg.move[ents.kind[e]!]!;
  let t = 0, lastDecisions = 0, landed = -1;
  const keeper = suitKeeper(b);
  const legs = new Legs(b, keeper);
  let jerk = 0, paceJerk = 0, lastRate = 0, lastLevel = Math.hypot(ents.vx[e]!, ents.vz[e]!), lastAccel = 0, levelSum = 0, aloft = 0, smoothTicks = 0;
  for (; t < s.limit; t++) {
    if (s.move && t === Math.round(s.move.at * TICK_RATE)) legs.move(s.move);
    l.tick();
    keeper.tick(t);
    if (b.hook?.tick(t, keeper)) break;
    if (LAB_TAP.tick?.(b, t)) break;
    const spent = ents.jetSpent[e]!;
    if (spent > lastSpent) reserve += spent - lastSpent;
    lastSpent = spent;
    const st = ents.stamina[e]!;
    if (st < lastStamina) stamina += (lastStamina - st) / 1000;
    lastStamina = st;
    const rate = (wrap(ents.yaw[e]! - lastYaw) / 65536) * 360 * TICK_RATE;
    turn += Math.abs(wrap(ents.yaw[e]! - lastYaw));
    lastYaw = ents.yaw[e]!;
    // Smoothness and pace, over the ticks it is in the air on its way.
    const levelSpeed = Math.hypot(ents.vx[e]!, ents.vz[e]!), accel = (levelSpeed - lastLevel) * TICK_RATE;
    if (t > 0 && !flyer.pilot.done) {
      jerk += Math.abs(rate - lastRate) * TICK_RATE;
      paceJerk += Math.abs(accel - lastAccel) * TICK_RATE;
      if ((ents.flags[e]! & F_GROUNDED) === 0) {
        levelSum += levelSpeed;
        aloft++;
      }
      smoothTicks++;
    }
    legs.tick(t, Math.abs(rate - lastRate) * TICK_RATE, Math.abs(accel - lastAccel) * TICK_RATE, Math.abs(rate));
    lastRate = rate;
    lastLevel = levelSpeed;
    lastAccel = accel;
    const speed = Math.hypot(ents.vx[e]!, ents.vy[e]!, ents.vz[e]!);
    if (landed < 0 && (ents.flags[e]! & F_GROUNDED) !== 0) landed = t;
    if (ents.glide[e] !== 0) glided++;
    if (speed < 0.5 && !flyer.pilot.done) stopped++;
    if (b.other) {
      const o = b.other.e;
      const d = Math.hypot(ents.x[o]! - ents.x[e]!, ents.y[o]! - ents.y[e]!, ents.z[o]! - ents.z[e]!);
      if (flee) {
        if (d < 1.5 + pm.radius) caught = true;
        const ox = ents.x[o]!, oy = ents.y[o]! + 1.5, oz = ents.z[o]!, dx = ents.x[e]! - ox, dy = ents.y[e]! + 1.5 - oy, dz = ents.z[e]! - oz, dd = Math.hypot(dx, dy, dz) || 1;
        if (castWorld(w, ox, oy, oz, dx / dd, dy / dd, dz / dd, dd, true) !== 0) unseen++;
      }
    }
    if (trace) {
      const f = flyer.pilot;
      if (f.counts.decisions !== lastDecisions) {
        lastDecisions = f.counts.decisions;
        trace.push(`  look: ${Array.from(f.scores, (v, i) => (v === v ? `${f.craft.manoeuvres[i]!.name} ${v.toFixed(2)}` : "")).filter((x) => x).join(", ")}`);
      }
      trace.push(`${t} x ${ents.x[e]!.toFixed(2)} y ${ents.y[e]!.toFixed(2)} z ${ents.z[e]!.toFixed(2)} v ${ents.vx[e]!.toFixed(2)} ${ents.vy[e]!.toFixed(2)} ${ents.vz[e]!.toFixed(2)} gate ${f.gate}/${f.course.n} hand ${f.hand >= 0 ? f.craft.manoeuvres[f.hand]!.name : "-"} keys ${flyer.moveX} ${flyer.moveZ} ${flyer.buttons} res ${spent}${b.kite ? ` kite ${ents.glide[e]} st ${(ents.stamina[e]! / 1000).toFixed(1)}` : ""} hits ${f.counts.hits} worst ${f.counts.worst.toFixed(1)}`);
    }
    if (flee) {
      if (caught) break;
      continue;
    }
    if (flyer.pilot.done && arrivedAt < 0) arrivedAt = t + 1;
    // A body caught is watched a while on, for the blow that may follow.
    if (arrivedAt >= 0 && !spentFamily && !b.hook && !(catching && t + 1 - arrivedAt < STRIKE_WAIT)) break;
  }
  // A body that died has no vitals worth reading: it lost all it had.
  const alive = ents.pid[e] === rec.pid && (ents.flags[e]! & F_ALIVE) !== 0;
  const max = rec.vitals?.max[V_HEALTH] ?? 0;
  const health = max <= 0 ? 0 : !alive ? 100 : (100 * Math.max(0, Math.min(health0, health0 - rec.vitals!.at(V_HEALTH, w.tick)))) / max;
  const played = Math.max(1, t) / TICK_RATE;
  const c = flyer.pilot.counts;
  const refused = mode === "city-player" ? l.host.flight.report().cityPlayer?.refused : "";
  if (refused) b.faults.push(refused);
  let arrived = arrivedAt >= 0;
  if (flee) arrived = !caught;
  // Out of reserve and out of reach: it has done right if it came down unhurt (it may fly on once it has filled up).
  if (spentFamily) arrived = landed >= 0 && health < 0.5;
  const out: Played = {
    family: s.family, seed: s.seed, mode,
    gates: flyer.pilot.gate, of: flyer.course.n, arrived, seconds: arrivedAt >= 0 ? arrivedAt / TICK_RATE : NaN, bound: s.bound,
    contacts: c.hits, worst: Math.round(c.worst * 100) / 100, health: Math.round(health * 10) / 10,
    reserve, stamina: Math.round(stamina * 10) / 10,
    switches: Math.round((c.switches / played) * 100) / 100, turn: Math.round(((turn / 65536) * 360) / played), stopped,
    jerk: Math.round(jerk / Math.max(1, smoothTicks)), paceJerk: Math.round((paceJerk / Math.max(1, smoothTicks)) * 10) / 10,
    kept: Math.round((levelSum / Math.max(1, aloft) / suitEnvelope(pm).hover) * 100) / 100,
    ...(flyer.pilot.traits !== EVEN ? { traits: LAB_TRAITS.name } : {}),
    decisions: c.decisions, steps: c.steps, faults: b.faults, hash: stateHash(w), looks: looksOf(c), touched: touchesOf(flyer.pilot),
    held: Object.fromEntries(flyer.pilot.craft.manoeuvres.map((m) => [m.name, c.held[m.id]!])),
  };
  if (flee || catching) out.caught = flee ? caught : arrived;
  if (b.kite) {
    out.glided = Math.round((glided / TICK_RATE) * 10) / 10;
    out.rests = c.rests;
  }
  if (spentFamily) {
    const g = s.gates[s.gates.length - 1]!;
    out.miss = Math.round(Math.hypot(ents.x[e]! - g.x, ents.z[e]! - g.z) * 10) / 10;
  }
  if (flee) out.unseen = Math.round((unseen / Math.max(1, t)) * 100) / 100;
  if (b.split) out.split = b.split.result();
  legs.finish(out);
  b.hook?.finish(out);
  keeper.finish(out);
  return out;
}

type Drawn = NonNullable<Sheet["plans"]>[number];

/** Ticks either side of a gate's move over which the jerk it brought is measured. */
const MOVED_TICKS = TICK_RATE;

/**
 * The suit's leg plans (shared/flight/suit-glide.ts), made from where it is as it sets out for each pass gate and when a
 * gate moves, checked against the seconds flown to that gate, and drawn on the sheet; and a gate's move in mid-leg.
 */
class Legs {
  private readonly b: BuiltScene;
  private readonly keeper: SheetKeeper;
  private readonly plan = new LegPlan();
  private readonly aim = new Aim();
  private readonly open: { t: number; gate: number; seconds: number; flown: number; version: number; drawn: Drawn | null }[] = [];
  private gate = -1;
  private moveAt = -1;
  private turn = new Float64Array(MOVED_TICKS * 2);
  private view = new Float64Array(MOVED_TICKS * 2);
  private pace = new Float64Array(MOVED_TICKS * 2);
  private ring = 0;
  private after = -1;
  private moved: Played["moved"];

  constructor(b: BuiltScene, keeper: SheetKeeper) {
    this.b = b;
    this.keeper = keeper;
  }

  /** Sets the moved gate where the scene says, as its course is laid again from the start. */
  move(m: NonNullable<Scene["move"]>): void {
    const c = this.b.flyer.course, w = this.b.lab.world;
    c.gx[m.gate] = m.x;
    c.gy[m.gate] = m.y;
    c.gz[m.gate] = m.z;
    c.faceAlong(this.b.scene.start.x, this.b.scene.start.z);
    const g = this.keeper.sheet.gates[m.gate];
    if (g) this.keeper.sheet.gates.push({ ...g, x: m.x, y: m.y, z: m.z, nx: c.nx[m.gate]!, nz: c.nz[m.gate]! });
    this.gate = -1;
    // Plans for the gate as it was are no plan for where it went.
    for (const o of this.open) if (o.gate >= m.gate && !(o.flown === o.flown)) o.flown = Infinity;
    this.moveAt = w.tick;
    this.after = MOVED_TICKS;
  }

  tick(t: number, view: number, pace: number, turn: number): void {
    const p = this.b.flyer.pilot, w = this.b.lab.world, sec = (t + 1) / TICK_RATE;
    if (this.after >= 0) {
      const k = MOVED_TICKS + (MOVED_TICKS - this.after);
      if (k < this.view.length) {
        this.view[k] = view;
        this.pace[k] = pace;
        this.turn[k] = turn;
      }
      if (--this.after < 0) {
        const mean = (a: Float64Array, from: number): number => Math.round(a.slice(from, from + MOVED_TICKS).reduce((x, y) => x + y, 0) / MOVED_TICKS);
        const most = (a: Float64Array, from: number): number => Math.round(Math.max(...a.slice(from, from + MOVED_TICKS)));
        this.moved = { at: Math.round((this.moveAt / TICK_RATE) * 10) / 10, view: [mean(this.view, 0), mean(this.view, MOVED_TICKS)], pace: [mean(this.pace, 0), mean(this.pace, MOVED_TICKS)], turn: [most(this.turn, 0), most(this.turn, MOVED_TICKS)] };
      }
    } else {
      // The second before a move, kept as a ring: its mean and its most need no order.
      this.view[this.ring % MOVED_TICKS] = view;
      this.pace[this.ring % MOVED_TICKS] = pace;
      this.turn[this.ring % MOVED_TICKS] = turn;
      this.ring++;
    }
    for (const o of this.open) if (o.gate < p.gate && !(o.flown === o.flown) && p.course.version === o.version) {
      o.flown = Math.round((sec - o.t) * 100) / 100;
      if (o.drawn) o.drawn.flown = o.flown;
    }
    if (p.done || p.gate === this.gate || p.course.kind[p.gate] !== GATE_PASS || !(p.craft instanceof SuitCraft)) return;
    this.gate = p.gate;
    p.course.aim(p.gate, p.now.body, 0, this.aim);
    p.craft.plan(w, p.now, this.aim, this.plan);
    const o = { t: sec, gate: p.gate, seconds: this.plan.seconds, flown: NaN, version: p.course.version, drawn: null as Drawn | null };
    this.open.push(o);
    if (LAB_SHEET.on) {
      const b = p.now.body, pts: number[][] = [];
      for (let i = 0; i < this.plan.n; i++) pts.push([Math.round(this.plan.t[i]! * 100) / 100, Math.round(this.plan.along[i]! * 10) / 10, Math.round(this.plan.y[i]! * 100) / 100]);
      o.drawn = { t: Math.round(sec * 100) / 100, x: b.x, y: b.y, z: b.z, gate: p.gate, seconds: Math.round(this.plan.seconds * 100) / 100, flown: NaN, pts };
      (this.keeper.sheet.plans ??= []).push(o.drawn);
    }
  }

  finish(out: Played): void {
    // Plans whose gate it never passed are left out: there is no flown time to set them against.
    const legs = this.open.filter((o) => o.flown === o.flown && o.flown < Infinity).map((o): [number, number] => [Math.round(o.seconds * 100) / 100, o.flown]);
    if (legs.length) out.legs = legs;
    if (this.moved) out.moved = this.moved;
  }
}

/** A pilot's counts of its looks, for the audit. */
export function looksOf(c: PilotCounts): Record<string, number> {
  const { probes, pruned, twins, probeHeld, probeHeldSwitched, probeHeldGain, probeFailed, probeFailedKept, wouldCut, wrongCuts } = c;
  return { probes, pruned, twins, probeHeld, probeHeldSwitched, probeHeldGain: Math.round(probeHeldGain * 1000) / 1000, probeFailed, probeFailedKept, wouldCut, wrongCuts };
}

export function play(s: Scene, mode: Mode, trace?: string[]): Played {
  let b: BuiltScene;
  try {
    b = build(s, mode);
  } catch (err) {
    return { family: s.family, seed: s.seed, mode, gates: 0, of: s.gates.length, arrived: false, seconds: NaN, bound: s.bound, contacts: 0, worst: 0, health: 0, reserve: 0, stamina: 0, switches: 0, turn: 0, stopped: 0, decisions: 0, steps: 0, faults: [`not built: ${(err as Error).message}`], hash: 0 };
  }
  try {
    return playBuilt(b, mode, trace);
  } finally {
    b.lab.host.shutdown();
  }
}
