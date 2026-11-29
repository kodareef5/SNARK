// What a skate audit (tools/flight/audit.ts --craft skate --out <file>) counts that the audit's own lines leave out: bails,
// the speed kept, points and grades by family, and against an earlier audit, scene by scene, arrivals gained and lost
// with bails, contacts, seconds standing still with somewhere to go, and seconds beside them.
//
//   bun tools/flight/skate-report.ts <audit.json> [--against <earlier.json>]

import { readFileSync } from "node:fs";
import type { Audit } from "./audit.ts";
import type { Played } from "./played.ts";

const sum = (list: readonly Played[], f: (p: Played) => number): number => list.reduce((a, p) => a + f(p), 0);
const mean = (v: number[]): number => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN);
const f1 = (v: number): string => (v === v ? v.toFixed(1) : "-");

/** A family's line for one mode. */
export function skateLine(list: readonly Played[]): string {
  const arrived = list.filter((p) => p.arrived);
  const grades = [0, 1, 2].map((i) => sum(list, (p) => p.grades?.[i] ?? 0));
  return `arrived ${arrived.length}/${list.length}, seconds ${f1(mean(arrived.map((p) => p.seconds)))} (bound ${f1(mean(arrived.map((p) => p.bound)))}), bails ${sum(list, (p) => p.bails ?? 0)} (in ${list.filter((p) => (p.bails ?? 0) > 0).length}), contacts ${sum(list, (p) => p.contacts)} (in ${list.filter((p) => p.contacts > 0).length}), speed ${f1(mean(list.map((p) => p.speedKept ?? NaN)))} m/s of ${f1(mean(list.map((p) => p.speedTop ?? NaN)))}, kept ${mean(list.map((p) => p.kept ?? NaN)).toFixed(2)}, jerk ${Math.round(mean(list.map((p) => p.jerk ?? NaN)))} deg/s² ${f1(mean(list.map((p) => p.paceJerk ?? NaN)))} m/s³, switches/s ${mean(list.map((p) => p.switches)).toFixed(2)}, points ${sum(list, (p) => p.points ?? 0)}, perfect/clean/sloppy ${grades.join("/")}, steps/decision ${Math.round(sum(list, (p) => p.steps) / Math.max(1, sum(list, (p) => p.decisions)))}`;
}

/** Scene by scene, what `now` gained and lost against `then`, with bails, contacts and seconds. */
export function skateVersus(now: readonly Played[], then: readonly Played[]): string[] {
  const was = new Map(then.map((p) => [`${p.family}/${p.seed}`, p]));
  const fams = new Map<string, { gained: string[]; lost: string[]; bails: number; contacts: number; seconds: number[]; points: number; still: number; stiller: string[] }>();
  for (const p of now) {
    const q = was.get(`${p.family}/${p.seed}`);
    if (!q) continue;
    let f = fams.get(p.family);
    if (!f) fams.set(p.family, (f = { gained: [], lost: [], bails: 0, contacts: 0, seconds: [], points: 0, still: 0, stiller: [] }));
    // Standing still with somewhere to go, judged as contacts are: half a second more in a scene is named.
    const still = (p.stopped - q.stopped) / 30;
    f.still += still;
    if (still > 0.5) f.stiller.push(String(p.seed));
    if (p.arrived && !q.arrived) f.gained.push(String(p.seed));
    if (!p.arrived && q.arrived) f.lost.push(String(p.seed));
    f.bails += (p.bails ?? 0) - (q.bails ?? 0);
    f.contacts += p.contacts - q.contacts;
    f.points += (p.points ?? 0) - (q.points ?? 0);
    if (p.arrived && q.arrived) f.seconds.push(p.seconds - q.seconds);
  }
  const sign = (v: number): string => (v >= 0 ? "+" : "") + v;
  const out: string[] = [];
  let gained = 0, lost = 0, bails = 0, contacts = 0, still = 0, stiller = 0;
  for (const [fam, f] of fams) {
    still += f.still;
    stiller += f.stiller.length;
    gained += f.gained.length;
    lost += f.lost.length;
    bails += f.bails;
    contacts += f.contacts;
    const s = mean(f.seconds);
    out.push(`  ${fam}: gained ${f.gained.length}${f.gained.length ? ` (${f.gained.join(" ")})` : ""}, lost ${f.lost.length}${f.lost.length ? ` (${f.lost.join(" ")})` : ""}, bails ${sign(f.bails)}, contacts ${sign(f.contacts)}, points ${sign(f.points)}, still ${sign(Math.round(f.still * 10) / 10)} s${f.stiller.length ? ` (${f.stiller.join(" ")})` : ""}, seconds where both arrived ${s === s ? (s >= 0 ? "+" : "") + s.toFixed(2) : "-"}`);
  }
  out.unshift(`gained ${gained}, lost ${lost}, bails ${sign(bails)}, contacts ${sign(contacts)}, still ${sign(Math.round(still * 10) / 10)} s (more in ${stiller} scenes)`);
  return out;
}

if (import.meta.main) {
  const file = process.argv[2]!;
  const audit = JSON.parse(readFileSync(file, "utf8")) as Audit;
  for (const f of audit.families) for (const m of ["pilot", "base"] as const) console.log(`${f.padEnd(8)} ${m.padEnd(5)} ${skateLine(audit[m].filter((p) => p.family === f))}`);
  for (const m of ["pilot", "base"] as const) console.log(`${"all".padEnd(8)} ${m.padEnd(5)} ${skateLine(audit[m])}`);
  console.log("the pilot against the baseline:");
  for (const l of skateVersus(audit.pilot, audit.base)) console.log(l);
  const i = process.argv.indexOf("--against");
  if (i > 0) {
    const then = JSON.parse(readFileSync(process.argv[i + 1]!, "utf8")) as Audit;
    for (const m of ["pilot", "base"] as const) {
      console.log(`${m} against ${process.argv[i + 1]}:`);
      for (const l of skateVersus(audit[m], then[m])) console.log(l);
    }
  }
}
