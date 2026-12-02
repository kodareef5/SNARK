// The flight lab's board: every family's scenes played by the pilot and by the baseline (the plain seek, straight at the
// next gate), with what each counts, by family. `--against` an earlier audit lists, scene by scene, the arrivals and
// gates the pilot gained and the earlier successes it lost, with contacts and seconds beside them: every change to the
// pilot is judged so, against the commit before it with the same configuration. Under each family's line, what a watcher
// would see of it (tools/flight/watch.ts), and against an earlier audit the scenes a watcher would find worse.
//
//   bun tools/flight/audit.ts [--craft suit] [--families slalom,window,...] [--scenes 20] [--first 1] [--workers 4] [--out <file>] [--against <file>]
//     [--rules SuitBoostSpeed=28,SuitBoostGrip=5] [--kite all|none] [--modes pilot|base|city-player] [--species core:survivor]
//     [--city-weights <actor.json[.gz]>]
//
// `--families city@<window>` flies the city test's routes on a map window of tests/fixtures (city.ts cityOn).
// `--city-weights` flies the city-player policy with another weights file, loaded as the game loads its own.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { TICK_RATE } from "../../shared/coords.ts";
import { LABS } from "./crafts.ts";
import type { Mode, Played } from "./played.ts";
import { PRICES } from "../../shared/flight/pilot.ts";
import { BURST, VIEW } from "../../shared/flight/suit.ts";
import { LAB_KITE, LAB_PRICES, LAB_RULES, LAB_SPECIES, LAB_TRAITS, LAB_TUNE, LAB_WEIGHTS } from "./lab.ts";
import { splitLine } from "./contacts.ts";
import { fightLine, switchLine, watchLine, watchVersus } from "./watch.ts";
import { CITY_ON, cityLine } from "./city.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

export interface Audit {
  craft: string;
  families: string[];
  scenes: number;
  first: number;
  pilot: Played[];
  base: Played[];
  "city-player": Played[];
}

const sign = (v: string): string => (v.startsWith("-") ? v : `+${v}`);
const mean = (v: number[]): number => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN);
const f1 = (v: number): string => (v === v ? v.toFixed(1) : "-");
const f2 = (v: number): string => (v === v ? v.toFixed(2) : "-");

/** A family's line for one mode: arrivals, gates, seconds against the bound, contacts, smoothness. */
export function line(all: readonly Played[]): string {
  // A scene with no way at all is the lab's, and is left out of what is counted.
  const list = all.filter((p) => !p.faults.includes("no way")), none = all.length - list.length;
  const n = list.length, arrived = list.filter((p) => p.arrived);
  const gates = list.reduce((a, p) => a + p.gates, 0), of = list.reduce((a, p) => a + p.of, 0);
  const timed = arrived.filter((p) => p.seconds === p.seconds && p.bound > 0);
  const contacts = list.reduce((a, p) => a + p.contacts, 0), worst = Math.max(0, ...list.map((p) => p.worst));
  const faults = list.filter((p) => p.faults.some((f) => !f.endsWith("moved") && f !== "no way")).length;
  return `arrived ${arrived.length}/${n}, gates ${gates}/${of}, seconds ${f1(mean(timed.map((p) => p.seconds)))} (bound ${f1(mean(timed.map((p) => p.bound)))}), contacts ${contacts} (in ${list.filter((p) => p.contacts > 0).length} scenes, worst ${f1(worst)} m/s), health ${f1(list.reduce((a, p) => a + p.health, 0))}, kept ${f2(mean(list.filter((p) => p.kept !== undefined).map((p) => p.kept!)))}, jerk ${Math.round(mean(list.filter((p) => p.jerk !== undefined).map((p) => p.jerk!)))} deg/s² ${f1(mean(list.filter((p) => p.paceJerk !== undefined).map((p) => p.paceJerk!)))} m/s³, reserve ${Math.round(mean(list.map((p) => p.reserve)))}, switches/s ${f2(mean(list.map((p) => p.switches)))}${list.some((p) => p.glided !== undefined) ? `, glided ${f1(mean(list.map((p) => p.glided ?? 0)))} s, rests ${f2(mean(list.map((p) => p.rests ?? 0)))}` : ""}${list.some((p) => p.miss !== undefined) ? `, short ${f1(mean(list.map((p) => p.miss ?? 0)))} m` : ""}${list.some((p) => p.low !== undefined) ? `, low ${f1(list.reduce((a, p) => a + (p.low ?? 0), 0))} s, hover ${f1(list.reduce((a, p) => a + (p.hover ?? 0), 0))} s` : ""}, turn ${Math.round(mean(list.map((p) => p.turn)))} deg/s, stopped ${f1(mean(list.map((p) => p.stopped)) / TICK_RATE)} s${pulsed(list)}${faults ? `, ${faults} with faults` : ""}${none ? `, ${none} with no way left out` : ""}`;
}

/** A craft's pulses of pace a second and seconds standing still, where its lab counts them. */
function pulsed(list: readonly Played[]): string {
  const counted = list.filter((p) => p.pulses !== undefined);
  if (counted.length === 0) return "";
  return `, pulses ${f2(mean(counted.map((p) => p.pulses!)))}/s, still ${f1(counted.reduce((a, p) => a + p.still!, 0))} s (in ${counted.filter((p) => p.still! > 0).length} scenes)`;
}

function key(p: Played): string {
  return `${p.family}/${p.seed}`;
}

/** Scene by scene, what `now` gained and lost against `then` for one mode. */
export function versus(now: readonly Played[], then: readonly Played[]): string[] {
  const was = new Map(then.map((p) => [key(p), p]));
  const out: string[] = [];
  const by = new Map<string, { gained: string[]; lost: string[]; gates: number; contacts: number; walls: number; hard: number; split: boolean; stopped: number; seconds: number[]; jerk: number[]; switches: number[]; pulses: number[]; still: number; low: number; hover: number }>();
  for (const p of now) {
    const q = was.get(key(p));
    if (!q || p.faults.includes("no way") || q.faults.includes("no way")) continue;
    const f = by.get(p.family) ?? { gained: [], lost: [], gates: 0, contacts: 0, walls: 0, hard: 0, split: false, stopped: 0, seconds: [], jerk: [], switches: [], pulses: [], still: 0, low: 0, hover: 0 };
    by.set(p.family, f);
    if (p.arrived && !q.arrived) f.gained.push(String(p.seed));
    if (!p.arrived && q.arrived) f.lost.push(String(p.seed));
    f.gates += p.gates - q.gates;
    f.contacts += p.contacts - q.contacts;
    if (p.split && q.split) {
      f.split = true;
      f.walls += p.split.walls - q.split.walls;
      f.hard += p.split.down[1] + p.split.down[2] - q.split.down[1] - q.split.down[2];
    }
    f.stopped += p.stopped - q.stopped;
    f.low += (p.low ?? 0) - (q.low ?? 0);
    f.hover += (p.hover ?? 0) - (q.hover ?? 0);
    if (p.arrived && q.arrived && p.seconds === p.seconds && q.seconds === q.seconds) f.seconds.push(p.seconds - q.seconds);
    if (p.jerk !== undefined && q.jerk !== undefined) f.jerk.push(p.jerk - q.jerk);
    f.switches.push(p.switches - q.switches);
    if (p.pulses !== undefined && q.pulses !== undefined) {
      f.pulses.push(p.pulses - q.pulses);
      f.still += p.still! - q.still!;
    }
  }
  let gained = 0, lost = 0, contacts = 0, stopped = 0, still = 0, counted = false;
  for (const [fam, f] of by) {
    gained += f.gained.length;
    lost += f.lost.length;
    contacts += f.contacts;
    stopped += f.stopped;
    still += f.still;
    counted ||= f.pulses.length > 0;
    const pulses = f.pulses.length ? `, pulses/s ${(mean(f.pulses) >= 0 ? "+" : "") + mean(f.pulses).toFixed(2)}, still ${f.still >= 0 ? "+" : ""}${f.still.toFixed(1)} s` : "";
    out.push(`  ${fam}: gained ${f.gained.length}${f.gained.length ? ` (${f.gained.join(" ")})` : ""}, lost ${f.lost.length}${f.lost.length ? ` (${f.lost.join(" ")})` : ""}, gates ${f.gates >= 0 ? "+" : ""}${f.gates}, contacts ${f.contacts >= 0 ? "+" : ""}${f.contacts}${f.split ? `, walls ${f.walls >= 0 ? "+" : ""}${f.walls}, hard touchdowns ${f.hard >= 0 ? "+" : ""}${f.hard}` : ""}, stopped ${sign((f.stopped / TICK_RATE).toFixed(1))} s, seconds where both arrived ${f.seconds.length ? (mean(f.seconds) >= 0 ? "+" : "") + mean(f.seconds).toFixed(2) : "-"}, jerk ${f.jerk.length ? (mean(f.jerk) >= 0 ? "+" : "") + Math.round(mean(f.jerk)) : "-"}, switches/s ${(mean(f.switches) >= 0 ? "+" : "") + mean(f.switches).toFixed(2)}${pulses}${f.low || f.hover ? `, low ${f.low >= 0 ? "+" : ""}${f.low.toFixed(1)} s, hover ${f.hover >= 0 ? "+" : ""}${f.hover.toFixed(1)} s` : ""}`);
  }
  out.unshift(`gained ${gained}, lost ${lost}, contacts ${contacts >= 0 ? "+" : ""}${contacts}, stopped ${sign((stopped / TICK_RATE).toFixed(1))} s${counted ? `, still ${still >= 0 ? "+" : ""}${still.toFixed(1)} s` : ""}`);
  return out;
}

/** The pilot's prices and the look-ahead's cap as the command line sets them, in every worker alike. */
function tune(): void {
  for (const name of Object.keys(PRICES) as (keyof typeof PRICES)[]) {
    const v = arg(`--${name}`);
    if (v !== undefined) PRICES[name] = LAB_PRICES[name] = Number(v);
  }
  if (arg("--steps")) LAB_RULES.FlightStepsPerTick = arg("--steps")!;
  for (const pair of arg("--rules")?.split(",") ?? []) LAB_RULES[pair.split("=")[0]!] = pair.split("=")[1]!;
  if (arg("--traits")) LAB_TRAITS.name = arg("--traits") as typeof LAB_TRAITS.name;
  if (arg("--kite")) LAB_KITE.mode = arg("--kite") as typeof LAB_KITE.mode;
  for (const pair of arg("--tune")?.split(",") ?? []) LAB_TUNE[pair.split("=")[0]!] = Number(pair.split("=")[1]);
  if (arg("--heliSteps")) LAB_RULES.FlightHeliStepsPerTick = arg("--heliSteps")!;
  if (arg("--burst")) BURST.price = Number(arg("--burst"));
  for (const pair of arg("--view")?.split(",") ?? []) VIEW[pair.split("=")[0] as keyof typeof VIEW] = Number(pair.split("=")[1]);
  if (arg("--city-weights")) LAB_WEIGHTS.city = arg("--city-weights")!;
  if (arg("--species")) LAB_SPECIES.id = arg("--species")!;
}

/** What starts a worker's line of results, among whatever else the host prints. */
const MARK = "@flight ";

/** Plays `list` (family/seed/mode triples) in this process, a JSON line each. */
function work(list: string[]): void {
  tune();
  for (const item of list) {
    const [craft, family, seed, mode] = item.split("/");
    const p = LABS[craft!]!.play(family!, Number(seed), mode as Mode);
    process.stdout.write(`${MARK}${JSON.stringify(p)}\n`);
  }
}

async function main(): Promise<void> {
  if (process.argv.includes("--worker")) return work(arg("--worker")!.split(","));
  const craft = arg("--craft") ?? "suit", lab = LABS[craft];
  if (!lab) throw new Error(`no craft ${craft}; one of ${Object.keys(LABS).join(", ")}`);
  const families = arg("--families")?.split(",") ?? [...lab.families];
  for (const f of families) if (!lab.families.includes(f) && !(craft === "suit" && f.startsWith(CITY_ON))) throw new Error(`no family ${f}`);
  const n = Number(arg("--scenes") ?? 10), first = Number(arg("--first") ?? 1), workers = Math.max(1, Math.min(6, Number(arg("--workers") ?? 4)));
  const modes: Mode[] = (arg("--modes")?.split(",") as Mode[] | undefined) ?? ["pilot", "base"];
  const items: string[] = [];
  for (const f of families) for (let k = 0; k < n; k++) for (const m of modes) items.push(`${craft}/${f}/${first + k}/${m}`);
  const chunks: string[][] = Array.from({ length: workers }, () => []);
  items.forEach((it, i) => chunks[i % workers]!.push(it));
  const results: Played[] = [];
  await Promise.all(chunks.filter((c) => c.length).map(async (c) => {
    const proc = Bun.spawn(["bun", import.meta.path, ...process.argv.slice(2), "--worker", c.join(",")], { stdout: "pipe", stderr: "inherit" });
    const text = await new Response(proc.stdout).text();
    if ((await proc.exited) !== 0) throw new Error("a worker failed");
    for (const l of text.split("\n")) if (l.startsWith(MARK)) results.push(JSON.parse(l.slice(MARK.length)) as Played);
  }));
  const order = (a: Played, b: Played) => families.indexOf(a.family) - families.indexOf(b.family) || a.seed - b.seed;
  const audit: Audit = { craft, families, scenes: n, first, pilot: results.filter((p) => p.mode === "pilot").sort(order), base: results.filter((p) => p.mode === "base").sort(order), "city-player": results.filter((p) => p.mode === "city-player").sort(order) };
  // Each family's line, then what a watcher would see of it (watch.ts), and its fights where it has two sides.
  const lines = (name: string, m: Mode, list: Played[]): void => {
    console.log(`${name.padEnd(8)} ${m.padEnd(5)} ${line(list)}`);
    const seen = watchLine(list), fought = fightLine(list), swapped = switchLine(list), city = cityLine(list), split = splitLine(list);
    if (split) console.log(`${name.padEnd(8)} ${m.padEnd(5)} split ${split}`);
    if (seen) console.log(`${name.padEnd(8)} ${m.padEnd(5)} watch ${seen}`);
    if (fought) console.log(`${name.padEnd(8)} ${m.padEnd(5)} fight ${fought}`);
    if (swapped) console.log(`${name.padEnd(8)} ${m.padEnd(5)} switch ${swapped}`);
    if (city) console.log(`${name.padEnd(8)} ${m.padEnd(5)} city ${city}`);
  };
  for (const f of families) for (const m of modes) lines(f, m, audit[m]!.filter((p) => p.family === f));
  for (const m of modes) lines("all", m, audit[m]!);
  if (modes.includes("pilot") && modes.includes("base")) {
    console.log("the pilot against the baseline:");
    for (const l of versus(audit.pilot, audit.base)) console.log(l);
  }
  const out = arg("--out") ?? ".cache/flight/audit.json";
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(audit, null, 1));
  const against = arg("--against");
  if (against) {
    const then = JSON.parse(readFileSync(against, "utf8")) as Audit;
    for (const m of modes) {
      // The trained reflex is judged against the earlier audit's own mode, or its pilot where it has none.
      const was = then[m]?.length ? then[m]! : then.pilot;
      console.log(`${m} against ${against}${was === then[m] ? "" : " (its pilot)"}:`);
      for (const l of versus(audit[m]!, was)) console.log(l);
      for (const l of watchVersus(audit[m]!, was)) console.log(l);
    }
  }
}

if (import.meta.main) await main();
