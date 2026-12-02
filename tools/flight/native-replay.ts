// bun tools/flight/native-replay.ts --model actor.json --initial initial.json --set dev|confirm --out var/flight/native/score [--film replay.mp4] [--assets client/dist]
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { AnimState } from "../../shared/anim/pose.ts";
import { TICK_RATE, YAW_UNITS } from "../../shared/coords.ts";
import { BodyKeys } from "../../shared/flight/body.ts";
import { NATIVE_CONT, NATIVE_LAYOUT, NATIVE_TICKS, NativePlayer, nativeKeys } from "../../shared/flight/suit-native.ts";
import { readNet, type Net } from "../../shared/learn/net.ts";
import { Rng } from "../../shared/rng.ts";
import { BTN_JUMP, BTN_SPRINT, suitCoasting } from "../../shared/sim/character.ts";
import { NativeCourse, nativeBaseline } from "../learn/native-course.ts";

const stages = ["Straight flight", "Jump off a building", "Jump onto a building", "Jump between buildings", "Fly around a building"];
type Pilot = "random-keys" | "untrained" | "baseline" | "trained";
type SetName = "dev" | "confirm";

export function nativeReviewSeeds(set: SetName) {
  const first = set === "confirm" ? 70001 : 40001;
  return Array.from({ length: set === "confirm" ? 64 : 40 }, (_, i) => first + i);
}

/** The first seed stays in every film. Add the first missing street direction using geometry alone. */
export function nativeStreetClips(courses: readonly { seed: number; lane: NativeCourse["lane"] }[]): Set<number> {
  const first = courses[0];
  if (!first) return new Set();
  const result = new Set([first.seed]);
  for (const lane of ["left", "right"]) {
    const firstLane = courses.find(c => c.lane === lane);
    if (firstLane) result.add(firstLane.seed);
  }
  return result;
}

function weights(file: string) {
  const bytes = readFileSync(file);
  const net = readNet(JSON.parse(bytes.toString("utf8")), NATIVE_LAYOUT);
  if (typeof net === "string") throw Error(file + ": " + net);
  return { net, sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length };
}

interface Result {
  pilot: Pilot; stage: number; lane: NativeCourse["lane"]; crossedSide: NativeCourse["crossedSide"]; seed: number; success: boolean; reason: string; ticks: number;
  maxCrossTrack: number; buttonChanges: number; contacts: number; hardLandings: number; airTicks: number; distance: number; speedAtEnd: number;
}

export function summarizeNative(rows: readonly Result[]) {
  const clean = rows.filter((r) => r.success && !r.contacts && !r.hardLandings);
  function median(values: number[]) {
    if (!values.length) return null;
    values.sort((a, b) => a - b);
    return (values[Math.floor(values.length / 2)]! + values[Math.floor((values.length - 1) / 2)]!) / 2;
  }
  const routes = rows.filter(r => r.stage === 4);
  const flanked = routes.filter(r => r.lane !== "open");
  const crossings = routes.length ? {
    left: routes.filter(r => r.crossedSide === "left").length, right: routes.filter(r => r.crossedSide === "right").length,
    short: flanked.filter(r => r.crossedSide === r.lane).length,
    long: flanked.filter(r => r.crossedSide !== null && r.crossedSide !== r.lane).length,
    beforeCrossing: routes.filter(r => r.crossedSide === null).length,
  } : undefined;
  return { ...(crossings && { crossings }), attempts: rows.length, reached: rows.filter((r) => r.success).length, clean: clean.length,
    medianCleanSeconds: median(clean.map(r => r.ticks / TICK_RATE)), medianCleanButtonChanges: median(clean.map(r => r.buttonChanges)),
    medianCleanCrossTrackM: median(clean.map(r => r.maxCrossTrack)),
    contacts: rows.reduce((a, r) => a + r.contacts, 0), hardLandings: rows.reduce((a, r) => a + r.hardLandings, 0) };
}

export function flightPose(c: Pick<NativeCourse, "body" | "ticks" | "contacts">, keys: BodyKeys) {
  const b = c.body;
  const anim = new AnimState();
  anim.grounded = b.grounded;
  anim.stance = b.stance;
  anim.setMotion(b.vx, b.vz, b.yaw * 2 * Math.PI / YAW_UNITS, keys.pitch * 2 * Math.PI / YAW_UNITS, b.vy);
  anim.setJet(b.jetThrust, b.jetGear);
  anim.setCoast(suitCoasting(b));
  anim.setWind(b.jetCharge, c.ticks);
  return { tick: c.ticks, anim: anim.pack(), cue: anim.packCue(), vx: b.vx, vz: b.vz, x: b.x, y: b.y, z: b.z, yaw: b.yaw, grounded: b.grounded, thrust: b.jetThrust,
    speed: Math.hypot(b.vx, b.vy, b.vz), moveX: keys.moveX, moveZ: keys.moveZ, jump: !!(keys.buttons & BTN_JUMP),
    sprint: !!(keys.buttons & BTN_SPRINT), contacts: c.contacts };
}

function episode(c: NativeCourse, stage: number, seed: number, pilot: Pilot, net: Net | null, film: boolean, timings: number[]) {
  c.reset(stage, seed, stage === 4);
  const keys = new BodyKeys(), player = net ? new NativePlayer(net) : null;
  const rng = new Rng(seed ^ (stage + 1) * 0x517cc1b7);
  const randomStick = new Float32Array(NATIVE_CONT);
  let pitch = 0, randomButtons = 0;
  const dx = c.goal.x - c.start.x, dz = c.goal.z - c.start.z, length = Math.hypot(dx, dz);
  let maxCrossTrack = 0, buttonChanges = 0, lastButtons = 0;
  const poses = film ? [flightPose(c, keys)] : [];
  while (!c.done) {
    let action: BodyKeys;
    if (player) {
      const begin = performance.now();
      action = player.keys(c.world, c.body, c.goal, pitch, c.ticks);
      // One sample per full decision, excluding each cold episode's first call.
      if (c.ticks > 0 && c.ticks % NATIVE_TICKS === 0) timings.push((performance.now() - begin) * 1000);
    } else if (pilot === "baseline") {
      nativeBaseline(c, keys);
      action = keys;
    } else {
      if (c.ticks % NATIVE_TICKS === 0) {
        for (let i = 0; i < randomStick.length; i++) randomStick[i] = rng.range(-1, 1);
        randomButtons = rng.int(4);
      }
      action = nativeKeys(c.body, pitch, randomStick, randomButtons, keys);
    }
    if (action.buttons !== lastButtons) buttonChanges++;
    lastButtons = action.buttons;
    pitch = action.pitch;
    c.step(action);
    const crossTrack = Math.abs((c.body.x - c.start.x) * dz - (c.body.z - c.start.z) * dx) / Math.max(1e-9, length);
    maxCrossTrack = Math.max(maxCrossTrack, crossTrack);
    if (film) poses.push(flightPose(c, action));
  }
  const b = c.body;
  const result: Result = { pilot, stage, lane: c.lane, crossedSide: c.crossedSide, seed, success: c.success, reason: c.reason, ticks: c.ticks,
    maxCrossTrack, buttonChanges, contacts: c.contacts, hardLandings: c.hardLandings, airTicks: c.airborneTicks, distance: c.distance, speedAtEnd: Math.hypot(b.vx, b.vy, b.vz) };
  const title = stage === 4 && c.lane !== "open" ? stages[stage] + " · " + c.lane + " lane" : stages[stage];
  const clip = film ? { stage, title, seed, tickRate: TICK_RATE, buildings: c.buildings.map((box) => ({ ...box })),
    start: { ...c.start }, goal: { ...c.goal }, radius: c.radius, result, frames: poses } : null;
  return { result, clip };
}

export type NativeClip = NonNullable<ReturnType<typeof episode>["clip"]>;

function writeJson(file: string, data: unknown) {
  const tmp = file + ".tmp-" + process.pid;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n");
  renameSync(tmp, file);
}

async function run() {
  const { values } = parseArgs({ options: { model: { type: "string" }, initial: { type: "string" }, set: { type: "string", default: "dev" },
    out: { type: "string", default: "var/flight/native/score" }, film: { type: "string" }, assets: { type: "string" } } });
  if (!values.model || (values.set !== "dev" && values.set !== "confirm")) throw Error("supply --model and --set dev or confirm");
  const model = weights(values.model), initial = values.initial ? weights(values.initial) : null;
  const seeds = nativeReviewSeeds(values.set), pilots: Pilot[] = initial ? ["random-keys", "untrained", "baseline", "trained"] : ["random-keys", "baseline", "trained"];
  const out = resolve(values.out!), course = new NativeCourse();
  const rows: Result[] = [], clips = [], times: number[] = [];
  const streetClips = values.film ? nativeStreetClips(seeds.map(seed => {
    course.reset(4, seed, true);
    return { seed, lane: course.lane };
  })) : new Set<number>();
  mkdirSync(out, { recursive: true });
  for (const pilot of pilots) {
    const net = pilot === "trained" ? model.net : pilot === "untrained" ? initial!.net : null;
    for (let stage = 0; stage < stages.length; stage++) {
      for (const seed of seeds) {
        const record = !!values.film && pilot === "trained" && (stage === 4 ? streetClips.has(seed) : seed === seeds[0]);
        const { result, clip } = episode(course, stage, seed, pilot, net, record, pilot === "trained" ? times : []);
        rows.push(result);
        if (clip) clips.push(clip);
      }
    }
  }
  const scorePilots = (results: Result[]) => Object.fromEntries(pilots.map(pilot => [pilot, summarizeNative(results.filter(r => r.pilot === pilot))]));
  const stagesScored = stages.map((name, stage) => {
    const results = rows.filter(row => row.stage === stage);
    const lanes = stage === 4 ? Object.fromEntries(["open", "left", "right"].map(lane => [lane, scorePilots(results.filter(r => r.lane === lane))])) : undefined;
    return { stage, name, pilots: scorePilots(results), lanes };
  });
  times.sort((a, b) => a - b);
  const quantile = (q: number) => times.length ? times[Math.floor(q * (times.length - 1))] : null;
  const score = { set: values.set, seeds, modelSha256: model.sha256, modelBytes: model.bytes, layers: model.net.sizes,
    parameters: model.net.weights.reduce((a, w, i) => a + w.length + model.net.biases[i]!.length, 0), initialSha256: initial?.sha256 ?? null,
    tickRate: TICK_RATE, stages: stagesScored, decisions: { samples: times.length, unit: "microseconds of wall time including observation and controller",
      warmP50: quantile(.5), warmP95: quantile(.95), warmP99: quantile(.99) }, rows };
  writeJson(join(out, "scorecard.json"), score);
  if (values.film) {
    const trace = { modelSha256: model.sha256, set: values.set, clips };
    const work = mkdtempSync(join(tmpdir(), "native-flight-"));
    try {
      writeJson(join(work, "replay.json"), trace);
      writeJson(join(out, "replay.json"), trace);
      const assets = values.assets ?? (existsSync(".cache/flight/film-dist/assets/manifest.json") ? ".cache/flight/film-dist" : "client/dist");
      const { nativeScreen } = await import("./native-screen.ts");
      await nativeScreen(resolve(assets), clips, work);
      const args = ["python3", join(import.meta.dir, "native-film.py"), join(work, "replay.json"), resolve(values.film), work];
      const render = Bun.spawn(args, { stdout: "inherit", stderr: "inherit" });
      if (await render.exited !== 0) throw Error("native replay encoding failed");
    } finally {
      rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }
  console.log(JSON.stringify({ set: values.set, sha256: model.sha256, stages: stagesScored, scorecard: join(out, "scorecard.json") }));
}

if (import.meta.main) await run();
