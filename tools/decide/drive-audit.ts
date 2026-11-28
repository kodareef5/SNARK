// The driving lab's audit: every scene of each family (streets.ts) driven by Cast's driver, and a line a family of what
// it counted. `--against` an earlier audit lists the scenes gained and lost, and contacts and seconds against it, which
// every change to the driver is judged by.
//
//   bun tools/decide/drive-audit.ts [--families straight,corner,...] [--set streets|surfaces|encounter] [--scenes 12] [--first 1]
//                                   [--workers 4] [--out <file>] [--against <file>] [--arc rule] [--style timid|bold|calm|wild] [--held]
//   bun tools/decide/drive-audit.ts --scene corner:3 [--trace] [--twice]
//   bun tools/decide/drive-audit.ts --causes <file>
//   bun tools/decide/drive-audit.ts --report <file>
//
// writes .cache/decide/cars/audit.json (or --out). The street families are played unless `--set surfaces` or
// `--families` says otherwise. `--scene` plays one, `--trace` prints it twice a second, `--twice` plays it again and says
// whether both end the same. `--causes` counts an audit's failures and contacts by kind; `--report` prints an audit's
// lines again. Surface families are printed by family, by class, by setting and by kind, and their pairs; the encounter
// by shape. Every line splits contacts by the car's speed and adds what a watcher would mind (streets.ts Minds).
// `--against` flags BODIES WORSE where a scene gains a body contact above BODY_SLOW or the worst body speed rises.
// Encounter seeds above 100 are held out for a final comparison: refused without `--held`.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { TICK_RATE } from "../../shared/coords.ts";
import { styleOf, type Traits } from "../../server/cast/style.ts";
import { BACK_FAST, ENCOUNTER_FAMILIES, ENCOUNTER_SHAPES, STILL_M, STOP_FOR, STREET_FAMILIES, SURFACE_FAMILIES, TIGHT_M, isEncounterFamily, isSurfaceFamily, playLab, streetScene, type Drive, type LabFamily, type Minds } from "./streets.ts";

const DIR = ".cache/decide/cars";
/** Who decides the steering point: `--arc rule`, or off. */
const ARC_POLICY = process.argv[process.argv.indexOf("--arc") + 1] === "rule" && process.argv.includes("--arc") ? "rule" : "off";
/** A character to drive every scene with, `--style timid|bold|calm|wild`: its traits, and each scene's seed its own. */
const STYLE = process.argv.includes("--style") ? process.argv[process.argv.indexOf("--style") + 1]! : "";
const CHARACTERS: Record<string, Traits> = {
  timid: { calm: 0.9, social: 0.5, bold: 0.1, playful: 0.2 },
  bold: { calm: 0.2, social: 0.5, bold: 0.9, playful: 0.6 },
  calm: { calm: 0.9, social: 0.5, bold: 0.5, playful: 0.2 },
  wild: { calm: 0.1, social: 0.5, bold: 0.8, playful: 0.9 },
};
if (STYLE && !CHARACTERS[STYLE]) throw new Error(`no character ${STYLE}: ${Object.keys(CHARACTERS).join(", ")}`);
const OPTS = { arc: ARC_POLICY, ...(STYLE ? { style: (seed: number) => styleOf("cruise", seed, CHARACTERS[STYLE]) } : {}) } as const;
const HELD = process.argv.includes("--held");

/** Throws where a list holds an encounter seed above 100 and `held` is not given. */
export function guardHeld(list: readonly [LabFamily, number][], held: boolean): void {
  const out = list.filter(([f, s]) => isEncounterFamily(f) && s > 100);
  if (out.length && !held) throw new Error(`encounter seeds ${out[0]![1]}${out.length > 1 ? ` to ${out[out.length - 1]![1]}` : ""} are held out: give --held to play them`);
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
const mean = (v: number[]) => (v.length ? sum(v) / v.length : NaN);
const f1 = (v: number) => (Number.isNaN(v) ? "–" : v.toFixed(1));
const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** A contact as both labs keep it: with what, the car's speed over the ground, whether it was backing, the closing speed. */
export interface HitLike {
  what: string;
  speed: number;
  back: boolean;
  close?: number;
}

/** Body contacts are split by the car's speed at these: to BODY_SLOW, to BODY_FAST, above. */
export const BODY_SLOW = 1.5, BODY_FAST = 4;

/** Contacts with `what` by the car's speed: [forward, backing] to BODY_SLOW, to BODY_FAST and above; how many above BODY_SLOW; the worst, whether backing, and its closing speed. */
export function bySpeed(hits: readonly HitLike[], what: string): { bins: [number, number][]; over: number; overBack: number; worst: number; worstBack: boolean; worstClose: number } {
  const bins: [number, number][] = [[0, 0], [0, 0], [0, 0]];
  let over = 0, overBack = 0, worst = 0, worstBack = false, worstClose = NaN;
  for (const h of hits) {
    if (h.what !== what) continue;
    bins[h.speed <= BODY_SLOW ? 0 : h.speed <= BODY_FAST ? 1 : 2]![h.back ? 1 : 0]++;
    if (h.speed > BODY_SLOW) {
      over++;
      if (h.back) overBack++;
    }
    if (h.speed > worst) [worst, worstBack, worstClose] = [h.speed, h.back, fin(h.close) ? h.close : NaN];
  }
  return { bins, over, overBack, worst, worstBack, worstClose };
}

/** Contacts by speed in words: bodies by bin forward+backing and the worst, cars and built things above BODY_SLOW and their worst. */
export function speedText(hits: readonly HitLike[]): string {
  const b = bySpeed(hits, "body"), c = bySpeed(hits, "car"), w = bySpeed(hits, "built"), bin = (k: number) => `${b.bins[k]![0]}+${b.bins[k]![1]}b`;
  const worst = (x: ReturnType<typeof bySpeed>) => (x.worst > 0 ? `worst ${x.worst.toFixed(1)}${x.worstBack ? " backing" : ""}${fin(x.worstClose) ? ` (closing ${x.worstClose.toFixed(1)})` : ""}` : "none");
  return `bodies by the car's m/s: to ${BODY_SLOW} ${bin(0)}, to ${BODY_FAST} ${bin(1)}, over ${BODY_FAST} ${bin(2)} (forward+backing), ${worst(b)}; cars over ${BODY_SLOW} ${c.over} (${c.overBack} backing), ${worst(c)}; built over ${BODY_SLOW} ${w.over} (${w.overBack} backing), ${worst(w)}`;
}

/** What a watcher would mind, over drives: means a scene and the most, of those that kept them; `more` adds crawl or slide. */
export function mindsText(all: readonly (Minds | undefined)[], more: readonly ("crawl" | "slide" | "gears")[] = []): string {
  const list = all.filter((m): m is Minds => !!m);
  if (!list.length) return "";
  const mean = (k: keyof Minds) => {
    const v = list.map((m) => m[k]).filter(fin);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN;
  };
  const most = (k: keyof Minds) => Math.max(0, ...list.map((m) => m[k]).filter(fin));
  const least = (k: keyof Minds) => Math.min(...list.map((m) => m[k]).filter(fin));
  const total = (k: keyof Minds) => list.map((m) => m[k]).filter(fin).reduce((a, b) => a + b, 0);
  const words: Record<string, string> = { crawl: `under 5 m/s ${f1(mean("crawl"))} s`, slide: `sliding over 2 m/s ${f1(mean("slide"))} s (most ${f1(most("slide"))})`, gears: `gear changes ${f1(mean("gears"))} (most ${most("gears")})` };
  return [
    `watcher: backing top ${f1(mean("backTop"))} (most ${f1(most("backTop"))}), over ${BACK_FAST} m/s ${f1(mean("backFast"))} s`,
    `still with ${STILL_M} m clear ${f1(mean("stillClear"))} s (most ${f1(most("stillClear"))})`,
    `passes ${f1(mean("passes"))}, least gap ${mean("passGap").toFixed(2)} m (least ${Number.isFinite(least("passGap")) ? least("passGap").toFixed(2) : "–"}), under ${TIGHT_M} m ${total("tight")}`,
    `lurches ${f1(mean("lurches"))}`,
    `near a body at ${f1(mean("near2"))} m/s within 2 m (most ${f1(most("near2"))}), ${f1(mean("near1"))} within 1 m (most ${f1(most("near1"))})`,
    ...more.map((k) => words[k]!),
  ].join(", ");
}

/** Body contacts above BODY_SLOW and the worst body speed, before and after, over scenes played in both; worse where a scene gains one above BODY_SLOW or the worst rises. */
export function bodiesAgainst(pairs: readonly { key: string; was: readonly HitLike[]; now: readonly HitLike[] }[]): { lines: string[]; worse: boolean } {
  let was = 0, now = 0, wasWorst = 0, nowWorst = 0;
  const more: string[] = [], other = { car: [0, 0], built: [0, 0] };
  for (const p of pairs) {
    const a = bySpeed(p.was, "body"), b = bySpeed(p.now, "body");
    was += a.over;
    now += b.over;
    wasWorst = Math.max(wasWorst, a.worst);
    nowWorst = Math.max(nowWorst, b.worst);
    if (b.over > a.over) more.push(`${p.key} ${a.over}->${b.over}`);
    for (const k of ["car", "built"] as const) {
      other[k][0] += bySpeed(p.was, k).over;
      other[k][1] += bySpeed(p.now, k).over;
    }
  }
  const raised = nowWorst > wasWorst, worse = more.length > 0 || raised;
  const why = [...(more.length ? [`more above ${BODY_SLOW} in ${more.length}`] : []), ...(raised ? ["worst body speed raised"] : [])];
  return {
    worse,
    lines: [
      `bodies above ${BODY_SLOW} m/s ${was} -> ${now}, worst body speed ${wasWorst.toFixed(1)} -> ${nowWorst.toFixed(1)}; cars above ${BODY_SLOW} ${other.car[0]} -> ${other.car[1]}, built ${other.built[0]} -> ${other.built[1]}${worse ? `; BODIES WORSE (${why.join(", ")})` : ""}`,
      ...more.map((m) => `  bodies above ${BODY_SLOW}: ${m}`),
    ],
  };
}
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

    ...(list.some((d) => d.steerRate !== undefined) ? [`flips ${f1(mean(list.map((d) => ((d.steerFlips ?? 0) * 60 * TICK_RATE) / Math.max(1, d.arrivedAt >= 0 ? d.arrivedAt : d.horizon))))}/${f1(mean(list.map((d) => ((d.throttleFlips ?? 0) * 60 * TICK_RATE) / Math.max(1, d.arrivedAt >= 0 ? d.arrivedAt : d.horizon))))} a minute, change ${mean(list.map((d) => d.steerRate ?? 0)).toFixed(2)}/${mean(list.map((d) => d.throttleRate ?? 0)).toFixed(2)} a second (steer/throttle)`] : []),
    ...(list.some((d) => typeof d.followGap === "number" && Number.isFinite(d.followGap)) ? [`least follow gap ${f1(mean(list.flatMap((d) => (typeof d.followGap === "number" && Number.isFinite(d.followGap) ? [d.followGap] : []))))} m`] : []),
    speedText(list.flatMap((d) => d.hits ?? [])),
    ...(list.some((d) => d.minds) ? [mindsText(list.map((d) => d.minds), ["gears"])] : []),
  ];
  return parts.join("; ");
}

const key = (d: Drive) => `${d.family}/${d.seed}`;
const good = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** A surface family's line for a list of drives: arrived and in what time, contacts and the first, sliding, off the way, overshoot, corners and their grip. */
export function surfaceLine(name: string, all: readonly Drive[]): string {
  const list = all.filter(played), got = list.filter(arrived), firsts = list.map((d) => d.firstContact).filter((t) => t >= 0);
  const over = list.map((d) => d.overshoot).filter(good), corners = list.flatMap((d) => d.corners.filter(good)), grips = list.flatMap((d) => (d.cornerGrip ?? []).filter(good));
  return [
    `${name}: ${list.length}/${all.length} played${all.some((d) => d.unplayable) ? ` (${all.filter((d) => d.unplayable).length} not drivable)` : ""}, arrived ${got.length} in ${f1(mean(got.map((d) => d.arrivedAt / TICK_RATE)))} s`,
    `contacts ${sum(list.map((d) => d.contacts))} (built ${sum(list.map((d) => d.walls))}, cars ${sum(list.map((d) => d.cars))}, bodies ${sum(list.map((d) => d.bodies))}) in ${firsts.length}, first at ${f1(mean(firsts))} s`,
    `slide top ${f1(mean(list.map((d) => d.slideTop)))} (most ${f1(Math.max(0, ...list.map((d) => d.slideTop)))}), sliding ${f1(mean(list.map((d) => d.sliding / TICK_RATE)))} s`,
    `off way ${f1(mean(list.map((d) => d.offWay)))} m (most out ${f1(Math.max(0, ...list.map((d) => d.outMost)))})`,
    ...(over.length ? [`overshoot ${f1(mean(over))} m (most ${f1(Math.max(...over))})`] : []),
    `stopped ${f1(mean(list.map((d) => d.stopped / TICK_RATE)))} s, top ${f1(mean(list.map((d) => d.top)))}`,
    `least wheel on ${Object.entries(list.reduce<Record<string, number>>((a, d) => { for (const [k, v] of Object.entries(d.onSurface ?? {})) a[k] = (a[k] ?? 0) + v / list.length; return a; }, {})).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v.toFixed(0)}`).join(", ")} m`,
    ...(corners.length ? [`corners ${f1(mean(corners))} on grip ${f1(mean(grips))}`] : []),
    speedText(list.flatMap((d) => d.hits ?? [])),
    ...(list.some((d) => d.minds) ? [mindsText(list.map((d) => d.minds), ["slide"])] : []),
  ].join("; ");
}

/** The right way of a pair's side: the faster of its walled plays, and whether it beats the other by PAIR_MARGIN (or the other never arrived). */
export function rightWay(d: Drive): { way: string; clear: boolean } | null {
  const times = Object.entries(d.oracle ?? {}).filter(([, t]) => t >= 0).sort((a, b) => a[1] - b[1]);
  if (!times.length) return null;
  const other = Object.entries(d.oracle ?? {}).filter(([w]) => w !== times[0]![0]).map(([, t]) => t);
  return { way: times[0]![0], clear: other.every((t) => t < 0 || t >= PAIR_MARGIN * times[0]![1]) };
}

/** As the walking lab's ford pairs are counted (audit.ts): the slower way of a side at least this many times the faster. */
export const PAIR_MARGIN = 1.1;

/** Pairs whose two sides' right ways differ, each by PAIR_MARGIN; and of those, the ones where the free play took the right way and arrived on both. */
export function pairCount(all: readonly Drive[]): { pairs: number; kept: [Drive, Drive][]; right: [Drive, Drive][] } {
  const by = new Map<string, Drive[]>();
  for (const d of all) if (d.pair && played(d)) by.set(`${d.family}/${d.pair.id}`, [...(by.get(`${d.family}/${d.pair.id}`) ?? []), d]);
  const kept: [Drive, Drive][] = [];
  for (const v of by.values()) {
    const a = v.find((d) => d.pair!.side === 0), b = v.find((d) => d.pair!.side === 1);
    if (!a || !b) continue;
    const ra = rightWay(a), rb = rightWay(b);
    if (ra && rb && ra.clear && rb.clear && ra.way !== rb.way) kept.push([a, b]);
  }
  const ok = (d: Drive) => arrived(d) && d.via === rightWay(d)!.way;
  return { pairs: by.size, kept, right: kept.filter(([a, b]) => ok(a) && ok(b)) };
}

/** Lines for the pairs: how many differ, how many the driver got right on both sides, by fact, and each pair. */
export function pairLines(all: readonly Drive[]): string[] {
  const { pairs, kept, right } = pairCount(all), out: string[] = [];
  if (!pairs) return out;
  out.push(`pairs: ${kept.length} of ${pairs} have right ways that differ by ${PAIR_MARGIN} on both sides; right on both ${right.length}`);
  // Every side whose right way is clear, flipped or not: how often the free play took it.
  const clear = all.filter((d) => d.pair && played(d) && rightWay(d)?.clear);
  out.push(`  sides with a clear right way: ${clear.length}, taken and arrived in ${clear.filter((d) => arrived(d) && d.via === rightWay(d)!.way).length} (short right in ${clear.filter((d) => rightWay(d)!.way === "short").length}, taken in ${clear.filter((d) => rightWay(d)!.way === "short" && arrived(d) && d.via === "short").length})`);
  for (const fact of [...new Set(kept.map(([a]) => a.pair!.fact))].sort()) out.push(`  ${fact}: right on both ${right.filter(([a]) => a.pair!.fact === fact).length} of ${kept.filter(([a]) => a.pair!.fact === fact).length}`);
  const side = (d: Drive) => `oracle ${Object.entries(d.oracle ?? {}).map(([w, t]) => `${w} ${t.toFixed(1)}`).join(" ")}; took ${d.via || "neither"} ${arrived(d) ? `${(d.arrivedAt / TICK_RATE).toFixed(1)} s` : "and did not arrive"}`;
  for (const d of all.filter((d) => d.pair && d.pair.side === 0)) {
    const b = all.find((e) => e.pair && e.family === d.family && e.pair.id === d.pair!.id && e.pair.side === 1);
    out.push(`  ${d.pair!.id} ${d.pair!.fact}${kept.some(([a]) => a === d) ? "" : " (not kept)"}: [${side(d)}] | [${b ? side(b) : "-"}]`);
  }
  return out;
}

/** An encounter's line: got out and how soon, looked, backing, and the stepper: set off, stood behind the car, stopped for. */
export function encounterLine(name: string, all: readonly Drive[]): string {
  const list = all.filter((d) => played(d) && d.encounter), e = list.map((d) => d.encounter!), out = e.filter((x) => x.out);
  const behind = e.filter((x) => fin(x.nearest)), then = behind.map((x) => x.speedThen);
  return [
    `${name}: ${list.length}/${all.length} played, out ${out.length} in ${f1(mean(out.map((x) => x.outIn)))} s, looked ${e.filter((x) => x.looked).length}`,
    `backing top ${f1(mean(e.map((x) => x.backTop)))} (most ${f1(Math.max(0, ...e.map((x) => x.backTop)))})`,
    `stepper set off in ${e.filter((x) => x.stepAt >= 0).length}, stood behind it in ${behind.length}, stopped for (under ${STOP_FOR} m/s) in ${behind.filter((x) => x.stopped).length}`,
    `speed when nearest ${f1(mean(then))} (most ${f1(Math.max(0, ...then))}), nearest ${behind.length ? mean(behind.map((x) => x.nearest)).toFixed(2) : "–"} m (least ${behind.length ? Math.min(...behind.map((x) => x.nearest)).toFixed(2) : "–"})`,
  ].join("; ");
}

/** An audit's lines: a line a family, and for surface families lines by class, setting and kind, and the pairs; the encounter by shape. */
export function report(all: readonly Drive[]): string[] {
  const out: string[] = [], families = [...new Set(all.map((d) => d.family))];
  const streets = families.filter((f) => !isSurfaceFamily(f) && !isEncounterFamily(f)), surfaces = families.filter(isSurfaceFamily), meets = families.filter(isEncounterFamily);
  for (const f of streets) out.push(line(f, all.filter((d) => d.family === f)));
  if (streets.length) out.push(line("all", all.filter((d) => (streets as string[]).includes(d.family))));
  for (const f of meets) {
    const mine = all.filter((d) => d.family === f);
    out.push(line(f, mine), encounterLine(f, mine));
    for (const shape of ENCOUNTER_SHAPES) {
      const of = mine.filter((d) => d.fact.startsWith(`${shape}:`));
      if (of.length) out.push(`  ${line(shape, of)}`, `  ${encounterLine(shape, of)}`);
    }
  }
  if (!surfaces.length) return out;
  const surf = all.filter((d) => isSurfaceFamily(d.family));
  for (const f of surfaces) out.push(surfaceLine(f, surf.filter((d) => d.family === f)));
  out.push(surfaceLine("all surfaces", surf));
  for (const [what, of] of [["class", (d: Drive) => d.surface], ["setting", (d: Drive) => d.setting], ["kind", (d: Drive) => d.kind.replace("core:", "")]] as const) {
    out.push(`by ${what}:`);
    for (const k of [...new Set(surf.map(of))].sort()) out.push(`  ${surfaceLine(k, surf.filter((d) => of(d) === k))}`);
  }
  out.push(...pairLines(surf));
  return out;
}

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
  const before = new Map(was.map((d) => [key(d), d])), both = now.filter((d) => played(d) && before.get(key(d))?.fact === d.fact && played(before.get(key(d))!));
  out.push(...bodiesAgainst(both.map((d) => ({ key: key(d), was: before.get(key(d))!.hits ?? [], now: d.hits ?? [] }))).lines);
  const meets = both.filter((d) => d.encounter && before.get(key(d))!.encounter);
  if (meets.length) {
    const n = (l: Drive[], f: (e: NonNullable<Drive["encounter"]>) => boolean) => l.filter((d) => f(d.encounter!)).length, old = meets.map((d) => before.get(key(d))!);
    out.push(`encounter: out ${n(old, (e) => e.out)} -> ${n(meets, (e) => e.out)}, looked ${n(old, (e) => e.looked)} -> ${n(meets, (e) => e.looked)}, stopped for the stepper ${n(old, (e) => e.stopped)} -> ${n(meets, (e) => e.stopped)} of ${meets.length}`);
  }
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
async function inWorkers(list: [LabFamily, number][], workers: number): Promise<Drive[]> {
  mkdirSync(`${DIR}/parts`, { recursive: true });
  const runs = Array.from({ length: workers }, (_, i) => {
    const file = `${DIR}/parts/${process.pid}-${i}.json`;
    const mine = list.filter((_, k) => k % workers === i).map(([f, s]) => `${f}:${s}`).join(",");
    const p = Bun.spawn(["bun", import.meta.path, "--list", mine, "--part-out", file, "--arc", ARC_POLICY, ...(STYLE ? ["--style", STYLE] : []), ...(HELD ? ["--held"] : [])], { stdout: "inherit", stderr: "inherit" });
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
  const one = arg("--scene"), part = arg("--list"), why = arg("--causes"), again = arg("--report");
  if (again) {
    for (const l of report(JSON.parse(readFileSync(again, "utf8")) as Drive[])) console.log(l);
  } else if (why) {
    for (const l of causes(JSON.parse(readFileSync(why, "utf8")) as Drive[])) console.log(l);
  } else if (one) {
    const [f, s] = one.split(":");
    guardHeld([[f as LabFamily, Number(s)]], HELD);
    const scene = streetScene(f as LabFamily, Number(s));
    const a = playLab(scene, { ...OPTS, trace: process.argv.includes("--trace") });
    console.log(JSON.stringify(scene));
    for (const t of a.trace) console.log(t);
    console.log(JSON.stringify(a.drive));
    if (process.argv.includes("--twice")) {
      const b = playLab(scene, OPTS);
      console.log(`twice: ${JSON.stringify({ ...a.drive, micros: 0 }) === JSON.stringify({ ...b.drive, micros: 0 }) ? "the same" : "different"} (hash ${a.drive.hash} and ${b.drive.hash})`);
    }
  } else if (part !== undefined) {
    const out = part ? part.split(",").map((p) => {
      const [f, s] = p.split(":");
      guardHeld([[f as LabFamily, Number(s)]], HELD);
      return playLab(streetScene(f as LabFamily, Number(s)), OPTS).drive;
    }) : [];
    writeFileSync(arg("--part-out")!, JSON.stringify(out));
  } else {
    const set = arg("--set"), families = (arg("--families")?.split(",") ?? (set === "surfaces" ? [...SURFACE_FAMILIES] : set === "encounter" ? [...ENCOUNTER_FAMILIES] : [...STREET_FAMILIES])) as LabFamily[];
    const n = Number(arg("--scenes") ?? 12), first = Number(arg("--first") ?? 1), workers = Number(arg("--workers") ?? 1);
    const list: [LabFamily, number][] = families.flatMap((f) => Array.from({ length: n }, (_, i) => [f, first + i] as [LabFamily, number]));
    try {
      guardHeld(list, HELD);
    } catch (e) {
      console.error((e as Error).message);
      process.exit(2);
    }
    const from = performance.now();
    const all = workers > 1 ? await inWorkers(list, workers) : list.map(([f, s]) => playLab(streetScene(f, s), OPTS).drive);
    for (const l of report(all)) console.log(l);
    console.log(`${((performance.now() - from) / 1000).toFixed(0)} s in ${workers} worker${workers > 1 ? "s" : ""}`);
    mkdirSync(DIR, { recursive: true });
    writeFileSync(arg("--out") ?? `${DIR}/audit.json`, JSON.stringify(all, null, 1));
    const was = arg("--against");
    if (was) for (const l of againstText(JSON.parse(readFileSync(was, "utf8")) as Drive[], all)) console.log(l);
  }
}
