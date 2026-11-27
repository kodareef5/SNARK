// The driving lab's audit: every scene of each family (streets.ts) driven by Cast's driver, and a line a family of what
// it counted. `--against` an earlier audit lists the scenes gained and lost, and contacts and seconds against it, which
// every change to the driver is judged by.
//
//   bun tools/decide/drive-audit.ts [--families straight,corner,...] [--scenes 12] [--first 1] [--workers 4]
//                                   [--out <file>] [--against <file>] [--arc rule]
//   bun tools/decide/drive-audit.ts --scene corner:3 [--trace] [--twice]
//   bun tools/decide/drive-audit.ts --causes <file>
//
// writes .cache/decide/cars/audit.json (or --out). `--scene` plays one, `--trace` prints it twice a second, `--twice`
// plays it again and says whether both end the same. `--causes` counts an audit's failures and contacts by kind.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { TICK_RATE } from "../../shared/coords.ts";
import { STREET_FAMILIES, play, streetScene, type Drive, type StreetFamily } from "./streets.ts";

const DIR = ".cache/decide/cars";
/** Who decides the steering point: `--arc rule`, or off. */
const ARC_POLICY = process.argv[process.argv.indexOf("--arc") + 1] === "rule" && process.argv.includes("--arc") ? "rule" : "off";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
const mean = (v: number[]) => (v.length ? sum(v) / v.length : NaN);
const f1 = (v: number) => (Number.isNaN(v) ? "–" : v.toFixed(1));
// Read back from a file, NaN is null.
const played = (d: Drive) => typeof d.way === "number" && Number.isFinite(d.way);
const arrived = (d: Drive) => played(d) && d.arrivedAt >= 0;

/** One line for a list of drives: played, arrived, seconds, contacts and the worst, stopped and backing, off the road, routes, speeds, cost. */
export function line(name: string, all: readonly Drive[]): string {
  const list = all.filter(played), got = list.filter(arrived);
  const corners = list.flatMap((d) => d.corners.filter((c) => typeof c === "number" && Number.isFinite(c)));
  const contacts = sum(list.map((d) => d.contacts)), worst = Math.max(0, ...list.map((d) => d.worst));
  const parts = [
    `${name}: ${list.length}/${all.length} played, arrived ${got.length} in ${f1(mean(got.map((d) => d.arrivedAt / TICK_RATE)))} s`,
    `contacts ${contacts} (built ${sum(list.map((d) => d.walls))}, cars ${sum(list.map((d) => d.cars))}, bodies ${sum(list.map((d) => d.bodies))}) worst at ${worst.toFixed(1)}`,
    `stopped ${f1(mean(list.map((d) => d.stopped / TICK_RATE)))} s, backing ${f1(mean(list.map((d) => d.backing / TICK_RATE)))} s`,
    `off road ${f1(mean(list.map((d) => d.offRoad)))} m, routes ${f1(mean(list.map((d) => d.routes)))}`,
    `top ${f1(mean(list.map((d) => d.top)))}, corners ${f1(mean(corners))}`,
    `${f1(sum(list.map((d) => d.micros)) / Math.max(1, sum(list.map((d) => d.turns))))} µs a turn`,
    ...(list.some((d) => d.arcs) ? [`arcs asked ${f1(mean(list.map((d) => d.arcs ?? 0)))} a scene`] : []),
  ];
  return parts.join("; ");
}

const key = (d: Drive) => `${d.family}/${d.seed}`;

/** What `now` gained and lost against `was`, scene by scene, and contacts and seconds where both played. */
export function against(was: readonly Drive[], now: readonly Drive[]): { gained: Drive[]; lost: Drive[]; contacts: number; was: number; seconds: number; common: number; lines: string[] } {
  const before = new Map(was.map((d) => [key(d), d]));
  const gained: Drive[] = [], lost: Drive[] = [], lines: string[] = [];
  let contacts = 0, wasContacts = 0, seconds = 0, common = 0;
  for (const d of now) {
    const b = before.get(key(d));
    if (!b || d.fact !== b.fact) continue;
    if (arrived(d) && !arrived(b)) gained.push(d);
    if (arrived(b) && !arrived(d)) lost.push(d);
    if (played(d) && played(b)) {
      contacts += d.contacts;
      wasContacts += b.contacts;
      if (d.contacts !== b.contacts) lines.push(`  contacts ${b.contacts} -> ${d.contacts}: ${key(d)} (${d.fact})`);
    }
    if (arrived(d) && arrived(b)) {
      seconds += (d.arrivedAt - b.arrivedAt) / TICK_RATE;
      common++;
    }
  }
  return { gained, lost, contacts, was: wasContacts, seconds, common, lines };
}

export function againstText(was: readonly Drive[], now: readonly Drive[]): string[] {
  const a = against(was, now), out: string[] = [];
  const by = (list: Drive[]) => [...new Set(list.map((d) => d.family))].map((f) => `${f} ${list.filter((d) => d.family === f).length}`).join(", ");
  out.push(`gained ${a.gained.length}${a.gained.length ? ` (${by(a.gained)})` : ""}, lost ${a.lost.length}${a.lost.length ? ` (${by(a.lost)})` : ""}; contacts ${a.was} -> ${a.contacts}; ${a.common} arrived in both, ${a.seconds >= 0 ? "+" : ""}${a.seconds.toFixed(1)} s all told`);
  for (const d of a.gained) out.push(`  + ${key(d)} (${d.fact}) in ${(d.arrivedAt / TICK_RATE).toFixed(1)} s`);
  for (const d of a.lost) out.push(`  - ${key(d)} (${d.fact}), ${d.left.toFixed(1)} m left`);
  out.push(...a.lines);
  return out;
}

/** Why a drive failed, from its counts: no route from the start, none later, backing away for good, stuck again and again, or slow. */
export function failure(d: Drive): string {
  if (d.routes >= 100) return d.top < 0.5 ? "no route from the start, asked every turn" : "lost its route, asked every turn";
  if (d.backing >= 10 * TICK_RATE && d.routes <= 3) return "backing away and never stopping";
  if (d.routes >= 3) return "stuck, backed off and stuck again";
  return "too slow or stopped short";
}

/** What a contact was: with what, and whether the car was backing, turning hard or going straight. */
export function contactKind(h: Drive["hits"][number]): string {
  return `${h.what} ${h.back ? "backing" : Math.abs(h.steer) >= 40 ? "turning" : "straight on"}`;
}

/** Lines counting failures by cause and family, and contacts by kind, all of them and the first of each scene. */
export function causes(all: readonly Drive[]): string[] {
  const out: string[] = [], count = (keys: string[]) => [...new Set(keys)].map((k) => [k, keys.filter((x) => x === k).length] as const).sort((a, b) => b[1] - a[1]);
  const failed = all.filter((d) => played(d) && !arrived(d));
  out.push(`failures: ${failed.length} of ${all.filter(played).length}`);
  for (const [k, n] of count(failed.map(failure))) out.push(`  ${n} ${k}: ${count(failed.filter((d) => failure(d) === k).map((d) => d.family)).map(([f, m]) => `${f} ${m}`).join(", ")}`);
  const hits = all.filter(played).flatMap((d) => d.hits ?? []);
  out.push(`contacts: ${hits.length}`);
  for (const [k, n] of count(hits.map(contactKind))) out.push(`  ${n} ${k}`);
  const firsts = all.filter(played).flatMap((d) => (d.hits?.length ? [d.hits[0]!] : []));
  out.push(`scenes with a contact: ${firsts.length}; the first of each`);
  for (const [k, n] of count(firsts.map(contactKind))) out.push(`  ${n} ${k}: ${count(all.filter((d) => played(d) && d.hits?.length && contactKind(d.hits[0]!) === k).map((d) => d.family)).map(([f, m]) => `${f} ${m}`).join(", ")}`);
  return out;
}

/** Plays the drives of `list` in `workers` processes, each its share, and gathers them in order. */
async function inWorkers(list: [StreetFamily, number][], workers: number): Promise<Drive[]> {
  mkdirSync(`${DIR}/parts`, { recursive: true });
  const runs = Array.from({ length: workers }, (_, i) => {
    const file = `${DIR}/parts/${process.pid}-${i}.json`;
    const mine = list.filter((_, k) => k % workers === i).map(([f, s]) => `${f}:${s}`).join(",");
    const p = Bun.spawn(["bun", import.meta.path, "--list", mine, "--part-out", file, "--arc", ARC_POLICY], { stdout: "inherit", stderr: "inherit" });
    return p.exited.then((code) => {
      if (code !== 0) throw new Error(`a worker ended with ${code}`);
      const got = JSON.parse(readFileSync(file, "utf8")) as Drive[];
      rmSync(file);
      return got;
    });
  });
  const all = (await Promise.all(runs)).flat();
  const order = new Map(list.map(([f, s], i) => [`${f}/${s}`, i]));
  return all.sort((a, b) => order.get(key(a))! - order.get(key(b))!);
}

if (import.meta.main) {
  const one = arg("--scene"), part = arg("--list"), why = arg("--causes");
  if (why) {
    for (const l of causes(JSON.parse(readFileSync(why, "utf8")) as Drive[])) console.log(l);
  } else if (one) {
    const [f, s] = one.split(":");
    const scene = streetScene(f as StreetFamily, Number(s));
    const a = play(scene, { trace: process.argv.includes("--trace"), arc: ARC_POLICY });
    console.log(JSON.stringify(scene));
    for (const t of a.trace) console.log(t);
    console.log(JSON.stringify(a.drive));
    if (process.argv.includes("--twice")) {
      const b = play(scene, { arc: ARC_POLICY });
      console.log(`twice: ${JSON.stringify({ ...a.drive, micros: 0 }) === JSON.stringify({ ...b.drive, micros: 0 }) ? "the same" : "different"} (hash ${a.drive.hash} and ${b.drive.hash})`);
    }
  } else if (part !== undefined) {
    const out = part ? part.split(",").map((p) => {
      const [f, s] = p.split(":");
      return play(streetScene(f as StreetFamily, Number(s)), { arc: ARC_POLICY }).drive;
    }) : [];
    writeFileSync(arg("--part-out")!, JSON.stringify(out));
  } else {
    const families = (arg("--families")?.split(",") ?? [...STREET_FAMILIES]) as StreetFamily[];
    const n = Number(arg("--scenes") ?? 12), first = Number(arg("--first") ?? 1), workers = Number(arg("--workers") ?? 1);
    const list: [StreetFamily, number][] = families.flatMap((f) => Array.from({ length: n }, (_, i) => [f, first + i] as [StreetFamily, number]));
    const from = performance.now();
    const all = workers > 1 ? await inWorkers(list, workers) : list.map(([f, s]) => play(streetScene(f, s), { arc: ARC_POLICY }).drive);
    for (const f of families) console.log(line(f, all.filter((d) => d.family === f)));
    console.log(line("all", all));
    console.log(`${((performance.now() - from) / 1000).toFixed(0)} s in ${workers} worker${workers > 1 ? "s" : ""}`);
    mkdirSync(DIR, { recursive: true });
    writeFileSync(arg("--out") ?? `${DIR}/audit.json`, JSON.stringify(all, null, 1));
    const was = arg("--against");
    if (was) for (const l of againstText(JSON.parse(readFileSync(was, "utf8")) as Drive[], all)) console.log(l);
  }
}
