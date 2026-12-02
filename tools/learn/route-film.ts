// Films a whole city route as the exam flies it, the hand pilot beside a city player, in the city-player film's style.
// The lab's sheet keeps each body every third tick; the film's poses are drawn between those.
//   bun tools/learn/route-film.ts --new A.json --window las-vegas-86-102 --seed 7 --out film.mp4 [--assets DIR]
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { TICK_RATE } from "../../shared/coords.ts";
import { BodyKeys } from "../../shared/flight/body.ts";
import { GATE_LAND } from "../../shared/flight/course.ts";
import { Body, JET_FULL_SUIT } from "../../shared/sim/character.ts";
import type { MapData } from "../../shared/world/mapfile.ts";
import { flightPose } from "../flight/native-replay.ts";
import { CITY_ON, cityOn } from "../flight/city.ts";
import { LABS } from "../flight/crafts.ts";
import { LAB_SHEET, S_GROUNDED, type Sheet } from "../flight/sheet.ts";
import { LAB_WEIGHTS, mapOf } from "../flight/lab.ts";
import { scene } from "../flight/scenes.ts";
import { CITY_STYLE } from "../../shared/flight/suit-city-player.ts";

const THRUST = [0, 1, 2, 3, 4, 5];

/** A clip of the play's sheet: a pose each tick, drawn between the sheet's rows, and the gate or landing made for. */
function clipOf(sheet: Sheet, stage: number, seed: number, title: string, arrived: boolean) {
  const rows = sheet.bodies[0]!.path, step = 3, frames = [], body = new Body(), keys = new BodyKeys();
  body.jetGear = JET_FULL_SUIT;
  const landing = sheet.marks?.find(m => m.role === "new landing")?.path[0];
  // A dinosaur met after the change: the ring marks where it is.
  const dino = sheet.marks?.find(m => m.role !== "new landing")?.path ?? [];
  const dinoAt = (t: number) => dino.reduce((best, q) => Math.abs(q[0]! - t) < Math.abs(best[0]! - t) ? q : best, dino[0]!);
  const hits = sheet.events.filter(e => e.what === "hit" && e.body === 0).map(e => e.t);
  let yaw = 0;
  for (let k = 0; k + 1 < rows.length; k++) {
    const a = rows[k]!, b = rows[k + 1]!;
    const vx = (b[1]! - a[1]!) * TICK_RATE / step, vz = (b[3]! - a[3]!) * TICK_RATE / step;
    if (Math.hypot(vx, vz) > 1) yaw = Math.atan2(vx, vz);
    for (let s = 0; s < step; s++) {
      const f = s / step, t = a[0]! + f * (b[0]! - a[0]!);
      body.x = a[1]! + f * (b[1]! - a[1]!);
      body.y = a[2]! + f * (b[2]! - a[2]!);
      body.z = a[3]! + f * (b[3]! - a[3]!);
      body.vx = vx; body.vz = vz; body.vy = a[6]!;
      body.grounded = (a[12]! & S_GROUNDED) !== 0;
      body.jetThrust = THRUST[a[11]!] ?? 0;
      body.yaw = Math.round(yaw * 65536 / (2 * Math.PI)) & 0xffff;
      const ticks = k * step + s, gate = Math.min(a[15]!, sheet.gates.length - 1), g = sheet.gates[gate]!;
      const moved = landing !== undefined && t >= landing[0]!, met = dino.length > 0 && t >= dino[0]![0]!;
      const q = met ? dinoAt(t) : null;
      const goal = q ? { x: q[1]!, y: q[2]!, z: q[3]! } : moved ? { x: landing![1]!, y: landing![2]!, z: landing![3]! } : { x: g.x, y: g.kind === GATE_LAND ? g.y : g.y - .9, z: g.z };
      const contacts = hits.filter(h => h <= t).length;
      frames.push({ ...flightPose({ body, ticks, contacts }, keys), heightAboveTerrain: a[7]!, leg: moved ? sheet.gates.length + 1 : gate + 1,
        goal, radius: moved || g.kind === GATE_LAND ? 3 : 1.5, goalKind: moved || g.kind === GATE_LAND ? "land" : "fly" });
    }
  }
  const goals = [...sheet.gates.map(g => ({ x: g.x, y: g.y, z: g.z })), ...(landing ? [{ x: landing[1]!, y: landing[2]!, z: landing[3]! }] : [])];
  const result = { clean: arrived, reason: arrived ? "arrived" : "did not arrive", ticks: frames.length - 1, contacts: hits.length,
    hardLandings: sheet.events.filter(e => e.what === "land" && e.body === 0 && (e.down ?? 0) > 4).length, legCount: sheet.gates.length + Number(!!landing) };
  return { stage, seed, title, tickRate: TICK_RATE, start: goals[0]!, goal: goals[0]!, radius: 1.5, buildings: [], goals, result, frames };
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { new: { type: "string" }, window: { type: "string" }, seed: { type: "string" }, out: { type: "string" },
    assets: { type: "string" }, title: { type: "string" }, labels: { type: "string" }, left: { type: "string" }, style: { type: "string" },
    swap: { type: "boolean" }, before: { type: "string" }, after: { type: "string" } } });
  if (!values.new || !values.window || !values.seed || !values.out) throw Error("give --new --window --seed --out");
  // "miami" is the city test's own window; any other is a fixture window.
  const miami = values.window === "miami";
  const seed = Number(values.seed), family = miami ? "city" : CITY_ON + values.window, title = values.title ?? `City route ${seed}`;
  const clips: ReturnType<typeof clipOf>[] = [];
  LAB_SHEET.on = true;
  try {
    for (const who of ["hand", "candidate"] as const) {
      // The left pilot is the hand pilot, or with --left an earlier city player.
      const left = who === "hand" && values.left !== undefined;
      LAB_WEIGHTS.city = who === "candidate" ? resolve(values.new) : left ? resolve(values.left!) : "";
      LAB_SHEET.last = null;
      CITY_STYLE.on = who === "candidate" ? values.style === "new" || values.style === "both" : values.style === "both";
      const p = LABS.suit!.play(family, seed, (who === "hand" && !left ? "pilot" : "city-player") as Parameters<NonNullable<typeof LABS.suit>["play"]>[2]);
      const sheet = LAB_SHEET.last as Sheet | null;
      if (!sheet) throw Error("no sheet for " + who);
      const clip = clipOf(sheet, 0, seed, title, p.arrived);
      // With --before and --after, each pilot's film runs from that many seconds before its own change to that many after.
      if (values.before !== undefined && sheet.swap) {
        const from = Math.max(0, Math.round((sheet.swap.t - Number(values.before)) * TICK_RATE));
        const to = from + Math.round((Number(values.before) + Number(values.after ?? 30)) * TICK_RATE);
        clip.frames = clip.frames.filter(f => f.tick >= from && f.tick <= to).map(f => ({ ...f, tick: f.tick - from }));
        clip.result = { ...clip.result, ticks: clip.frames.length - 1 };
      }
      clips.push(clip);
      console.log(`${who}: ${p.arrived ? `arrived ${p.seconds.toFixed(1)} s` : "did not arrive"}, contacts ${p.contacts}`);
    }
  } finally {
    LAB_SHEET.on = false;
    LAB_WEIGHTS.city = "";
    CITY_STYLE.on = false;
  }
  const map: MapData = mapOf(miami ? scene("city", seed) : cityOn(values.window, seed));
  const { nativeScreen } = await import("../flight/native-screen.ts");
  const assets = resolve(values.assets ?? "client/dist"), work = mkdtempSync(join(resolve(".cache"), "route-film-"));
  try {
    // --swap puts the city player on the left.
    const pair = values.swap ? { previous: clips[1]!, candidate: clips[0]! } : { previous: clips[0]!, candidate: clips[1]! };
    writeFileSync(join(work, "replay.json"), JSON.stringify({ labels: (values.labels ?? "Hand pilot,City player").split(","), clips: [pair] }));
    await nativeScreen(assets, [pair.previous], join(work, "previous"), map);
    await nativeScreen(assets, [pair.candidate], join(work, "candidate"), map);
    const render = Bun.spawn(["python3", resolve("tools/flight/city-player-film.py"), join(work, "replay.json"), work, resolve(values.out)], { stdout: "inherit", stderr: "inherit" });
    if (await render.exited !== 0) throw Error("film encoding failed");
    console.log(resolve(values.out));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.main) await main();
