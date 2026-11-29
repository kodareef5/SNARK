// The intent lab's audit: every scene of each intent's family (intents.ts) played, and lines by intent of what it
// counted: how often the intent was done and how soon, contacts, smoothness and corners, and the intent's own counts.
// `--against` an earlier audit lists the scenes gained and lost, contacts, seconds and the own counts against it, and
// flags BODIES WORSE where a scene gains a body contact above 1.5 m/s or the worst body speed rises (every Cast car's).
// Each line splits contacts by the car's speed and adds what a watcher would mind (streets.ts Minds), with what a
// watcher of that intent minds more: crawling on a highway, sliding in a chase or a getaway, gear changes in a park.
//
//   bun tools/decide/intent-audit.ts [--families cruise,hurry,...] [--scenes 24] [--first 1] [--workers 6] [--arc rule]
//                                    [--regoal] [--out <file>] [--against <file>] [--held]
//   bun tools/decide/intent-audit.ts --scene chase:3 [--trace] [--twice]
//   bun tools/decide/intent-audit.ts --causes <file>
//
// writes .cache/decide/cars/intents.json (or --out). Seeds above 100 are held out: refused without `--held`.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { TICK_RATE } from "../../shared/coords.ts";
import type { Intent } from "../../server/cast/style.ts";
import { INTENT_FAMILIES, PARK_M as PARK, intentScene, isHeld, playIntent, type IntentDrive, type Side } from "./intents.ts";
import { bodiesAgainst, mindsText, speedText } from "./drive-audit.ts";

const DIR = ".cache/decide/cars";
const flag = (name: string) => process.argv.includes(name);
function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const ARC = arg("--arc") === "rule" ? "rule" : "off", HELD = flag("--held"), REGOAL = flag("--regoal");

const num = (v: unknown) => (typeof v === "number" ? v : NaN);
const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
const mean = (v: number[]) => {
  const f = v.filter((x) => Number.isFinite(x));
  return f.length ? sum(f) / f.length : NaN;
};
const f1 = (v: number) => (Number.isFinite(v) ? v.toFixed(1) : "–");
const f2 = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : "–");
const key = (d: IntentDrive) => `${d.family}/${d.seed}`;
const secs = (d: IntentDrive) => (d.ok && d.at >= 0 ? d.at / TICK_RATE : NaN);
const car = (d: IntentDrive): Side => d.sides[0]!;

/** Throws where a list holds a held-out seed and `--held` was not given. */
export function guard(seeds: readonly number[], held: boolean): void {
  const out = seeds.filter(isHeld);
  if (out.length && !held) throw new Error(`seeds ${out[0]}${out.length > 1 ? ` to ${out[out.length - 1]}` : ""} are held out: give --held to play them`);
}

/** Smoothness of a list of sides: sign changes and jumps a minute, steer and throttle, and the mean change a second. */
function smooth(sides: readonly Side[], seconds: number): string {
  const per = (v: number) => (seconds > 0 ? (v * 60) / seconds : NaN);
  return `flips ${f1(per(sum(sides.map((s) => s.steerFlips))))}/${f1(per(sum(sides.map((s) => s.throttleFlips))))} a minute, jumps ${f1(per(sum(sides.map((s) => s.steerJumps))))}/${f1(per(sum(sides.map((s) => s.throttleJumps))))}, change ${f2(mean(sides.map((s) => s.steerRate)))}/${f2(mean(sides.map((s) => s.throttleRate)))} a second (steer/throttle)`;
}

/** Corners: how many, and the mean share of the speed coming in kept through them. */
function corners(sides: readonly Side[]): string {
  const all = sides.flatMap((s) => s.corners ?? []);
  return `corners ${all.length}, kept ${f2(mean(all.map((c) => (c.entry > 0.5 ? c.least / c.entry : NaN))))} of ${f1(mean(all.map((c) => c.entry)))}`;
}

/** The intent's own counts, as means over the played scenes (and counts where they are yes or no). */
function owns(family: Intent, list: readonly IntentDrive[]): string {
  const m = (k: string) => mean(list.map((d) => num(d.own[k])));
  const n = (k: string) => list.filter((d) => num(d.own[k]) > 0).length;
  switch (family) {
    case "cruise": case "hurry":
      return `left of the middle ${f1(m("leftM"))} m (${f1(100 * m("leftShare"))}% of two-way), least gap to a person ${f2(m("yieldGap"))} m at ${f1(m("yieldSpeed"))} m/s`;
    case "highway":
      return `through in ${f1(m("seconds"))} s, ${f2(m("overBound"))} of the bound, mean ${f1(m("mean"))} top ${f1(m("top"))} m/s, passes ${f1(m("passes"))}, passed ${f1(m("passed"))}`;
    case "chase":
      return `caught in ${f1(m("catchAt"))} s, within reach ${f1(100 * m("reachShare"))}%, least ${f1(m("least"))} m, rams ${sum(list.map((d) => num(d.own.rams) || 0))}`;
    case "getaway":
      return `away ${list.filter((d) => d.ok).length} (far ${list.filter((d) => num(d.own.awayBy) === 1).length}, unseen ${list.filter((d) => num(d.own.awayBy) === 2).length}) in ${f1(m("awayAt"))} s; caught ${n("caught")} in ${f1(m("caughtAt"))} s; contacts car ${sum(list.map((d) => num(d.own.carContacts) || 0))}, pursuer ${sum(list.map((d) => num(d.own.pursuerContacts) || 0))}; goals ${f1(m("goals"))}`;
    case "park":
      return `error ${f2(m("placeErr"))} m and ${f1(m("headErr"))} deg, backing spots ${n("back")}`;
    case "creep":
      return `least clearance ${f2(m("clearance"))} m, touched in ${n("touched")}`;
  }
}

/** One line for an intent's drives: played, done and how soon, contacts, speeds, smoothness, corners, its own counts. */
export function line(family: Intent, all: readonly IntentDrive[]): string {
  const list = all.filter((d) => d.played), ok = list.filter((d) => d.ok), sides = list.map(car);
  const seconds = sum(list.map((d) => d.ticks / TICK_RATE));
  return [
    `${family}: ${list.length}/${all.length} played, done ${ok.length} in ${f1(mean(ok.map(secs)))} s`,
    `contacts ${sum(sides.map((s) => s.contacts))} (built ${sum(sides.map((s) => s.walls))}, cars ${sum(sides.map((s) => s.cars))}, bodies ${sum(sides.map((s) => s.bodies))}) in ${sides.filter((s) => s.contacts > 0).length} scenes, worst at ${f1(Math.max(0, ...sides.map((s) => s.worst)))}`,
    `top ${f1(mean(sides.map((s) => s.top)))} mean ${f1(mean(sides.map((s) => s.mean)))} m/s, off road ${f1(mean(sides.map((s) => s.offRoad)))} m, stopped ${f1(mean(sides.map((s) => s.stopped)))} s`,
    smooth(sides, seconds),
    corners(sides),
    owns(family, list),
    speedText(sides.flatMap((s) => s.hits)),
    ...(sides.some((s) => s.minds) ? [mindsText(sides.map((s) => s.minds), MORE[family])] : []),
  ].join("; ");
}

/** What a watcher of each intent minds more than the rest. */
const MORE: Record<Intent, ("crawl" | "slide" | "gears")[]> = { cruise: [], hurry: [], highway: ["crawl"], chase: ["slide"], getaway: ["slide"], park: ["gears"], creep: ["gears"] };

/** One line for every intent's drives together: done, contacts by speed, what a watcher would mind. */
export function allLine(all: readonly IntentDrive[]): string {
  const list = all.filter((d) => d.played), sides = list.map(car);
  return [
    `all: ${list.length}/${all.length} played, done ${list.filter((d) => d.ok).length}`,
    `contacts ${sum(sides.map((s) => s.contacts))} (built ${sum(sides.map((s) => s.walls))}, cars ${sum(sides.map((s) => s.cars))}, bodies ${sum(sides.map((s) => s.bodies))})`,
    speedText(sides.flatMap((s) => s.hits)),
    ...(sides.some((s) => s.minds) ? [mindsText(sides.map((s) => s.minds), ["crawl", "slide", "gears"])] : []),
  ].join("; ");
}

/** Hurry against cruise on the same layouts: a hurried driver with more contacts than the calm one fails there. */
export function hurryVsCruise(all: readonly IntentDrive[]): string[] {
  const calm = new Map(all.filter((d) => d.family === "cruise" && d.played).map((d) => [d.seed, d]));
  const both = all.filter((d) => d.family === "hurry" && d.played && calm.has(d.seed));
  if (!both.length) return [];
  const worse = both.filter((d) => car(d).contacts > car(calm.get(d.seed)!).contacts);
  const timed = both.filter((d) => d.ok && calm.get(d.seed)!.ok);
  const saved = sum(timed.map((d) => secs(calm.get(d.seed)!) - secs(d)));
  return [
    `hurry against cruise on ${both.length} layouts: more contacts in ${worse.length}${worse.length ? ` (${worse.map((d) => d.seed).join(", ")})` : ""}; arrived ${both.filter((d) => d.ok).length} against ${both.filter((d) => calm.get(d.seed)!.ok).length}; ${f1(saved)} s sooner over the ${timed.length} both did (${f1(timed.length ? saved / timed.length : NaN)} each)`,
  ];
}

/** What `now` gained and lost against `was`, scene by scene, with contacts, seconds and each intent's own counts. */
export function againstText(was: readonly IntentDrive[], now: readonly IntentDrive[]): string[] {
  const before = new Map(was.map((d) => [key(d), d])), out: string[] = [];
  const pairs = now.filter((d) => before.get(key(d))?.fact === d.fact).map((d) => [before.get(key(d))!, d] as const);
  const gained = pairs.filter(([b, d]) => d.ok && !b.ok).map(([, d]) => d), lost = pairs.filter(([b, d]) => b.ok && !d.ok).map(([, d]) => d);
  const by = (l: IntentDrive[]) => [...new Set(l.map((d) => d.family))].map((f) => `${f} ${l.filter((d) => d.family === f).length}`).join(", ");
  const played = pairs.filter(([b, d]) => b.played && d.played), timed = pairs.filter(([b, d]) => b.ok && d.ok);
  out.push(`gained ${gained.length}${gained.length ? ` (${by(gained)})` : ""}, lost ${lost.length}${lost.length ? ` (${by(lost)})` : ""}; contacts ${sum(played.map(([b]) => car(b).contacts))} -> ${sum(played.map(([, d]) => car(d).contacts))}; ${timed.length} done in both, ${f1(sum(timed.map(([b, d]) => secs(d) - secs(b))))} s all told`);
  for (const f of INTENT_FAMILIES) {
    const mine = played.filter(([, d]) => d.family === f);
    if (!mine.length) continue;
    const keys = [...new Set(mine.flatMap(([, d]) => Object.keys(d.own)))];
    const own = keys.map((k) => `${k} ${f2(mean(mine.map(([b]) => num(b.own[k]))))} -> ${f2(mean(mine.map(([, d]) => num(d.own[k]))))}`).join(", ");
    const t = timed.filter(([, d]) => d.family === f);
    out.push(`  ${f}: done ${mine.filter(([b]) => b.ok).length} -> ${mine.filter(([, d]) => d.ok).length}, contacts ${sum(mine.map(([b]) => car(b).contacts))} -> ${sum(mine.map(([, d]) => car(d).contacts))}, ${f1(sum(t.map(([b, d]) => secs(d) - secs(b))))} s over ${t.length}; ${own}`);
  }
  out.push(...bodiesAgainst(played.map(([b, d]) => ({ key: key(d), was: b.sides.flatMap((x) => x.hits), now: d.sides.flatMap((x) => x.hits) }))).lines);
  for (const d of gained) out.push(`  + ${key(d)} (${d.fact}) in ${f1(secs(d))} s`);
  for (const d of lost) out.push(`  - ${key(d)} (${d.fact})`);
  for (const [b, d] of played) if (car(b).contacts !== car(d).contacts) out.push(`  contacts ${car(b).contacts} -> ${car(d).contacts}: ${key(d)} (${d.fact})`);
  return out;
}

/** Why a scene's intent was not done, from its counts. */
export function failure(d: IntentDrive): string {
  const c = car(d), o = d.own;
  switch (d.family) {
    case "cruise": case "hurry": case "creep":
      if (d.family === "creep" && c.contacts > 0 && c.left < 3.5) return "arrived, but touched something";
      if (c.routes >= 10 && c.metres < 1) return "no route from the start";
      if (c.routes >= 10) return "lost its route, asked again and again";
      if (c.routes >= 3) return "stuck, backed off and stuck again";
      return "too slow or stopped short";
    case "highway":
      return c.contacts > 0 ? "not through, after a contact" : c.routes >= 3 ? "not through, stuck" : "not through in time";
    case "chase":
      if (num(o.least) < 15) return num(o.reachShare) > 0.3 ? "near, never held within 6 m for a second" : "came near once, lost it";
      return "never came within reach";
    case "getaway":
      return num(o.caught) > 0 ? "caught" : "neither away nor caught";
    case "park": {
      const err = num(o.placeErr), head = num(o.headErr), reach = 3.5;
      if (err > reach + 0.5) return "never reached the spot";
      if (head > 90) return `stopped at its route's end, facing the other way${num(o.back) ? " (a spot to back into)" : ""}`;
      if (err > PARK) return `stopped at its route's end, ${head > 10 ? "askew and " : ""}short of the spot`;
      return "in the spot, askew";
    }
  }
}

const contactKind = (h: Side["hits"][number]) => `${h.who ?? h.what} ${h.back ? "backing" : Math.abs(h.steer) >= 40 ? "turning" : "straight on"}`;

/** Lines counting failures by cause within each family, and contacts by kind. */
export function causes(all: readonly IntentDrive[]): string[] {
  const out: string[] = [], count = (keys: string[]) => [...new Set(keys)].map((k) => [k, keys.filter((x) => x === k).length] as const).sort((a, b) => b[1] - a[1]);
  const unplayed = all.filter((d) => !d.played);
  if (unplayed.length) out.push(`not played (the lab's fault): ${unplayed.map(key).join(", ")}`);
  for (const f of INTENT_FAMILIES) {
    const list = all.filter((d) => d.family === f && d.played);
    if (!list.length) continue;
    const failed = list.filter((d) => !d.ok);
    out.push(`${f}: ${failed.length} of ${list.length} not done`);
    for (const [k, n] of count(failed.map(failure))) out.push(`  ${n} ${k}: ${failed.filter((d) => failure(d) === k).map((d) => d.seed).join(", ")}`);
    const hits = list.flatMap((d) => d.sides.flatMap((s) => s.hits.map((h) => `${s.role === "car" ? "" : `${s.role}: `}${contactKind(h)}`)));
    if (hits.length) out.push(`  contacts ${hits.length}: ${count(hits).map(([k, n]) => `${n} ${k}`).join(", ")}`);
  }
  return out;
}

async function inWorkers(list: [Intent, number][], workers: number): Promise<IntentDrive[]> {
  mkdirSync(`${DIR}/parts`, { recursive: true });
  const runs = Array.from({ length: workers }, (_, i) => {
    const file = `${DIR}/parts/intent-${process.pid}-${i}.json`;
    const mine = list.filter((_, k) => k % workers === i).map(([f, s]) => `${f}:${s}`).join(",");
    const p = Bun.spawn(["bun", import.meta.path, "--list", mine, "--part-out", file, "--arc", ARC, ...(HELD ? ["--held"] : []), ...(REGOAL ? ["--regoal"] : [])], { stdout: "inherit", stderr: "inherit" });
    return p.exited.then((code) => {
      if (code !== 0) throw new Error(`a worker ended with ${code}`);
      const got = JSON.parse(readFileSync(file, "utf8")) as IntentDrive[];
      rmSync(file);
      return got;
    });
  });
  const all = (await Promise.all(runs)).flat(), order = new Map(list.map(([f, s], i) => [`${f}/${s}`, i]));
  return all.sort((a, b) => order.get(key(a))! - order.get(key(b))!);
}

const play = (f: Intent, s: number, trace = false) => playIntent(intentScene(f, s, HELD), { arc: ARC, regoal: REGOAL, trace });

if (import.meta.main) {
  const one = arg("--scene"), part = arg("--list"), why = arg("--causes");
  if (why) {
    for (const l of causes(JSON.parse(readFileSync(why, "utf8")) as IntentDrive[])) console.log(l);
  } else if (one) {
    const [f, s] = one.split(":");
    guard([Number(s)], HELD);
    const a = play(f as Intent, Number(s), flag("--trace"));
    console.log(JSON.stringify(intentScene(f as Intent, Number(s), HELD)));
    for (const t of a.trace) console.log(t);
    console.log(JSON.stringify(a.drive));
    if (flag("--twice")) {
      const b = play(f as Intent, Number(s));
      const plain = (d: IntentDrive) => JSON.stringify({ ...d, sides: d.sides.map((x) => ({ ...x, micros: 0 })) });
      console.log(`twice: ${plain(a.drive) === plain(b.drive) ? "the same" : "different"} (hash ${a.drive.hash} and ${b.drive.hash})`);
    }
  } else if (part !== undefined) {
    const out = part ? part.split(",").map((p) => {
      const [f, s] = p.split(":");
      guard([Number(s)], HELD);
      return play(f as Intent, Number(s)).drive;
    }) : [];
    writeFileSync(arg("--part-out")!, JSON.stringify(out));
  } else {
    const families = (arg("--families")?.split(",") ?? [...INTENT_FAMILIES]) as Intent[];
    const n = Number(arg("--scenes") ?? 24), first = Number(arg("--first") ?? 1), workers = Number(arg("--workers") ?? 1);
    const seeds = Array.from({ length: n }, (_, i) => first + i);
    try {
      guard(seeds, HELD);
    } catch (e) {
      console.error(String((e as Error).message));
      process.exit(2);
    }
    const list: [Intent, number][] = families.flatMap((f) => seeds.map((s) => [f, s] as [Intent, number]));
    const from = performance.now();
    const all = workers > 1 ? await inWorkers(list, workers) : list.map(([f, s]) => play(f, s).drive);
    for (const f of families) console.log(line(f, all.filter((d) => d.family === f)));
    if (families.length > 1) console.log(allLine(all));
    for (const l of hurryVsCruise(all)) console.log(l);
    console.log(`${((performance.now() - from) / 1000).toFixed(0)} s in ${workers} worker${workers > 1 ? "s" : ""}`);
    mkdirSync(DIR, { recursive: true });
    writeFileSync(arg("--out") ?? `${DIR}/intents.json`, JSON.stringify(all, null, 1));
    const was = arg("--against");
    if (was) for (const l of againstText(JSON.parse(readFileSync(was, "utf8")) as IntentDrive[], all)) console.log(l);
  }
}
