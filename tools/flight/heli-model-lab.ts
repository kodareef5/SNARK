// How far the helicopter's model (shared/flight/heli-model.ts, heli-near.ts) is from the real rotor step, where the pilot
// flies. Each family's scenes are played by the pilot; every `--every` ticks, from the state it is in, every manoeuvre is
// flown ahead both ways for the look's horizon: by the real step and by the model, each with the reflex (closed loop),
// and the model again with the keys the real flight pressed (open loop). It counts how far the model's place and
// velocity are from the real ones at the horizon (where neither struck anything), whether both struck something or one
// alone, and what the model's choice would cost: two fresh pilots look from the same state, one stepping the real step,
// one the model, and the regret is the real price of the model's pick less the real best.
//
//   bun tools/flight/heli-model-lab.ts [--families slalom,pad] [--scenes 6] [--first 1] [--every 18] [--out <file>]

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { HURT_IMPACT, HURT_LANDING } from "../../server/urban.ts";
import { Aim, type Course } from "../../shared/flight/course.ts";
import { Ref, type Manoeuvre } from "../../shared/flight/craft.ts";
import { HELI_PRICES, HeliCraft, HeliCraftBase, heliKeys, HeliModelCraft, HeliState } from "../../shared/flight/heli.ts";
import { Budget, Crowd, Pilot } from "../../shared/flight/pilot.ts";
import { TICK_DT } from "../../shared/coords.ts";
import type { HelicopterInput } from "../../shared/sim/helicopter.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import { HeliBody, loadModel } from "../../shared/flight/heli-model.ts";
import { HeliNear } from "../../shared/flight/heli-near.ts";
import { helicopterWorld } from "../../shared/world/helicopter.ts";
import { buildHeli, labHeli, playBuiltHeli } from "./heli-lab.ts";
import { HELI_FAMILIES, heliScene, type HeliFamily } from "./heli-scenes.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const DEF = labHeli(), HURT = { impact: HURT_IMPACT, landing: HURT_LANDING };
const REAL = new HeliCraft(DEF, HURT), MODEL = new HeliModelCraft(DEF, HURT);
const HORIZON = 45;

/** What one manoeuvre flown both ways from one state came to. */
export interface Pair {
  /** Metres and metres a second between the model and the real at the horizon, closed and open loop; NaN where either struck. */
  place: number;
  speed: number;
  openPlace: number;
  openSpeed: number;
  /** The tick each struck something at (-1 for nothing) and the speed. */
  realHit: number;
  modelHit: number;
  realSpeed: number;
  modelSpeed: number;
  /** Over the poses the real flight passed through, ticks the real hull touched something there and the model's did, both, the real alone, the model alone. */
  poseBoth: number;
  poseReal: number;
  poseModel: number;
  /** Of the poses the model alone touched at, how many by each of its parts. */
  poseWhy: Record<string, number>;
}

export interface Sample {
  family: string;
  seed: number;
  tick: number;
  pairs: Pair[];
  /** Seconds the real look prices each manoeuvre at, and the model's; the regret of the model's pick. */
  real: number[];
  model: number[];
  regret: number;
}

const aim = new Aim(), ref = new Ref(), fair = { turn: 0 };

/** Flies `m` ahead from `s` for HORIZON ticks, with the reflex or with `given` keys; records the keys pressed into `keys`. */
function roll(w: CollisionWorld, craft: HeliCraftBase, s: HeliState, m: Manoeuvre, course: Course, gate0: number, keys: HelicopterInput[], given: boolean, poses?: number[], why: Record<string, number> = {}): { at: number; speed: number } {
  let gate = gate0, at = -1, speed = 0;
  const b = s.body;
  for (let k = 0; k < HORIZON; k++) {
    course.aim(gate, b, k * TICK_DT, aim);
    craft.program(m, k, s, aim, ref);
    if (!given) craft.reflex(s, ref, fair, keys[k]!);
    const x0 = b.x, y0 = b.y, z0 = b.z;
    const hit = craft.step(w, s, keys[k]!);
    if (poses && at < 0) {
      const [a, b] = pose(w, s);
      poses.push(a, b);
      if (b && !a) why[lastWhy] = (why[lastWhy] ?? 0) + 1;
      if (b && !a && process.env.POSE_DUMP && dumped++ < 6) console.error("DUMP", lastWhy, JSON.stringify(s.full));
    }
    if (hit > 0 && at < 0) {
      at = k;
      speed = hit;
    }
    while (course.passed(gate, x0, y0, z0, b, (k + 1) * TICK_DT)) gate++;
  }
  return { at, speed };
}

/** `s` as `craft` would load it from the real state of `from`. */
function fill(craft: HeliCraftBase, s: HeliState, from: HeliState): void {
  Object.assign(s.full, from.full);
  if (craft instanceof HeliModelCraft) loadModel(s.body, s.full);
  else REAL.copy(s, from);
  s.landing = from.landing;
}

const poseBody = new HeliBody(), poseNear = new HeliNear(MODEL.shapes), poseOut = { blocked: null as string | null, impactSpeed: 0, rotorHit: false, landSpeed: 0 };

/** Whether the real hull at the real state of `s` touches anything where it stands, and whether the model's does. */
let lastWhy = "", dumped = 0;

function pose(w: CollisionWorld, s: HeliState): [number, number] {
  const real = helicopterWorld(w).blocked(s.full, s.full, DEF) !== null ? 1 : 0;
  loadModel(poseBody, s.full);
  poseNear.ensure(w, poseBody.x, poseBody.y, poseBody.z, 0, 0);
  poseOut.blocked = null;
  poseOut.impactSpeed = 0;
  poseOut.rotorHit = false;
  poseNear.strike(poseBody, poseOut);
  lastWhy = poseOut.blocked ?? "";
  return [real, poseOut.blocked !== null ? 1 : 0];
}

/** A fresh pilot of `craft` on `course` at gate `gate`, looking once from the solver's state `full`: its scores. */
function scores(w: CollisionWorld, craft: HeliCraftBase, course: Course, gate: number, full: HeliState, traits: Pilot<HeliState, HelicopterInput>["traits"], tick: number): number[] {
  const p = new Pilot(craft, course, craft.env.radius, craft.env.height);
  p.prices = HELI_PRICES;
  p.traits = traits;
  (p as unknown as { seen: number }).seen = course.version;
  p.gate = gate;
  fill(craft, p.now, full);
  p.now.landing = full.landing;
  const budget = new Budget();
  p.tick(w, tick, new Crowd(), budget);
  return Array.from(p.scores);
}

/** Every pair and both looks from the state the flying pilot is in now. */
function sample(w: CollisionWorld, pilot: Pilot<HeliState, HelicopterInput>, family: string, seed: number, tick: number): Sample {
  const real = new HeliState(), model = new HeliState(), open = new HeliState(), from = new HeliState();
  Object.assign(from.full, pilot.now.full);
  from.landing = pilot.now.landing;
  from.traits = real.traits = model.traits = open.traits = pilot.traits;
  const pairs: Pair[] = [];
  for (const m of REAL.manoeuvres) {
    const keys = Array.from({ length: HORIZON }, heliKeys);
    fill(REAL, real, from);
    fill(MODEL, model, from);
    fill(MODEL, open, from);
    const poses: number[] = [], poseWhy: Record<string, number> = {};
    const r = roll(w, REAL, real, m, pilot.course, pilot.gate, keys, false, poses, poseWhy);
    let poseBoth = 0, poseReal = 0, poseModel = 0;
    for (let i = 0; i < poses.length; i += 2) {
      if (poses[i] && poses[i + 1]) poseBoth++;
      else if (poses[i]) poseReal++;
      else if (poses[i + 1]) poseModel++;
    }
    const mk = Array.from({ length: HORIZON }, heliKeys);
    const c = roll(w, MODEL, model, m, pilot.course, pilot.gate, mk, false);
    const o = roll(w, MODEL, open, m, pilot.course, pilot.gate, keys, true);
    const struck = r.at >= 0 || c.at >= 0;
    const d = (a: HeliState, b: HeliState): number => Math.hypot(a.body.x - b.body.x, a.body.y - b.body.y, a.body.z - b.body.z);
    const v = (a: HeliState, b: HeliState): number => Math.hypot(a.body.vx - b.body.vx, a.body.vy - b.body.vy, a.body.vz - b.body.vz);
    pairs.push({
      place: struck ? NaN : d(model, real), speed: struck ? NaN : v(model, real),
      openPlace: r.at >= 0 || o.at >= 0 ? NaN : d(open, real), openSpeed: r.at >= 0 || o.at >= 0 ? NaN : v(open, real),
      realHit: r.at, modelHit: c.at, realSpeed: r.speed, modelSpeed: c.speed, poseBoth, poseReal, poseModel, poseWhy,
    });
  }
  const rs = scores(w, REAL, pilot.course, pilot.gate, from, pilot.traits, tick), ms = scores(w, MODEL, pilot.course, pilot.gate, from, pilot.traits, tick);
  const best = Math.min(...rs.filter((x) => x === x)), pick = ms.indexOf(Math.min(...ms.filter((x) => x === x)));
  return { family, seed, tick, pairs, real: rs, model: ms, regret: rs[pick]! - best };
}

/** Plays one scene, sampling every `every` ticks. */
export function measureScene(family: HeliFamily, seed: number, every: number): Sample[] {
  const built = buildHeli(heliScene(family, seed), "pilot"), urban = built.lab.host.urban, out: Sample[] = [];
  const flies = urban.autopilot!;
  let n = 0;
  urban.autopilot = (e, b) => {
    const keys = flies(e, b);
    if (keys && e === built.e && n++ % every === 0 && !built.flyer.pilot.done) out.push(sample(built.lab.world, built.flyer.pilot, family, seed, built.lab.world.tick));
    return keys;
  };
  try {
    playBuiltHeli(built, "pilot");
  } finally {
    built.lab.host.shutdown();
  }
  return out;
}

const q = (v: number[], f: number): number => {
  // NaN comes back from a worker's JSON as null: neither is counted.
  const a = v.filter((x) => typeof x === "number" && x === x).sort((x, y) => x - y);
  return a.length ? a[Math.min(a.length - 1, Math.floor(f * (a.length - 1) + 0.5))]! : NaN;
};
const f2 = (v: number): string => (typeof v === "number" && v === v ? v.toFixed(2) : "-");

function whys(pairs: Pair[]): string {
  const all: Record<string, number> = {};
  for (const p of pairs) for (const [k, v] of Object.entries(p.poseWhy ?? {})) all[k] = (all[k] ?? 0) + v;
  return Object.entries(all).map(([k, v]) => `${k} ${v}`).join(", ");
}

/** A family's line: errors at the horizon, strikes agreed, picks agreed, regret. */
export function summary(list: Sample[]): string {
  const pairs = list.flatMap((s) => s.pairs);
  const both = pairs.filter((p) => p.realHit >= 0 && p.modelHit >= 0).length, realOnly = pairs.filter((p) => p.realHit >= 0 && p.modelHit < 0).length, modelOnly = pairs.filter((p) => p.realHit < 0 && p.modelHit >= 0).length;
  const pb = pairs.reduce((a, p) => a + p.poseBoth, 0), pr = pairs.reduce((a, p) => a + p.poseReal, 0), pm = pairs.reduce((a, p) => a + p.poseModel, 0);
  const same = list.filter((s) => s.regret <= 0).length, regret = list.map((s) => s.regret);
  return `samples ${list.length}, closed place ${f2(q(pairs.map((p) => p.place), 0.5))} m (90th ${f2(q(pairs.map((p) => p.place), 0.9))}, worst ${f2(q(pairs.map((p) => p.place), 1))}), velocity ${f2(q(pairs.map((p) => p.speed), 0.5))} m/s (worst ${f2(q(pairs.map((p) => p.speed), 1))}); open place ${f2(q(pairs.map((p) => p.openPlace), 0.5))} m (worst ${f2(q(pairs.map((p) => p.openPlace), 1))}), velocity ${f2(q(pairs.map((p) => p.openSpeed), 0.5))} (worst ${f2(q(pairs.map((p) => p.openSpeed), 1))}); strikes both ${both}, real only ${realOnly}, model only ${modelOnly} of ${pairs.length}; poses touching both ${pb}, real only ${pr}, model only ${pm} (${whys(pairs)}); same pick ${same}/${list.length}, regret median ${f2(q(regret, 0.5))} s, 90th ${f2(q(regret, 0.9))}, worst ${f2(q(regret, 1))}`;
}

async function main(): Promise<void> {
  const families = (arg("--families")?.split(",") ?? [...HELI_FAMILIES]) as HeliFamily[];
  const n = Number(arg("--scenes") ?? 6), first = Number(arg("--first") ?? 1), every = Number(arg("--every") ?? 18);
  if (process.argv.includes("--worker")) {
    for (const item of arg("--worker")!.split(",")) {
      const [f, seed] = item.split("/");
      for (const s of measureScene(f as HeliFamily, Number(seed), every)) process.stdout.write(`@sample ${JSON.stringify(s)}\n`);
    }
    return;
  }
  const workers = Math.max(1, Math.min(3, Number(arg("--workers") ?? 3)));
  const items: string[] = [];
  for (const f of families) for (let k = 0; k < n; k++) items.push(`${f}/${first + k}`);
  const chunks: string[][] = Array.from({ length: workers }, () => []);
  items.forEach((it, i) => chunks[i % workers]!.push(it));
  const all: Sample[] = [];
  await Promise.all(chunks.filter((c) => c.length).map(async (c) => {
    const args = process.argv.slice(2).filter((_, i, a) => a[i - 1] !== "--workers" && a[i] !== "--workers");
    const proc = Bun.spawn(["bun", import.meta.path, ...args, "--worker", c.join(",")], { stdout: "pipe", stderr: "inherit" });
    const text = await new Response(proc.stdout).text();
    if ((await proc.exited) !== 0) throw new Error("a worker failed");
    for (const l of text.split("\n")) if (l.startsWith("@sample ")) all.push(JSON.parse(l.slice(8)) as Sample);
  }));
  for (const f of families) console.log(`${f.padEnd(7)} ${summary(all.filter((s) => s.family === f))}`);
  console.log(`${"all".padEnd(7)} ${summary(all)}`);
  const out = arg("--out") ?? ".cache/flight/heli-model-lab.json";
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(all));
}

if (import.meta.main) await main();
