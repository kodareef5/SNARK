// How far the best steering arc beats the hand rule at answers of `drive.arc`, by forced replay. Each scene is played
// under the rule; up to `--answers` of its answers are taken, spread through it, and for each the scene is played again
// from its start once for each candidate open there, that candidate forced at that answer and the rule deciding the rest.
// A play costs its ticks to arrive, or two horizons where it never does, and CONTACT_TICKS a contact. The headroom is the
// mean of the rule's cost less the best candidate's, as a share of the median cost of the rule's plays. Each answer's
// table as it was filled is kept beside the costs, so the best candidate's columns can be set against the rule's pick.
//
//   bun tools/decide/arc-headroom.ts [--families parkedPass,...] [--scenes 8] [--first 1] [--answers 4] [--workers 5] [--out <file>]

import { readFileSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { LEAVE } from "../../server/decide/decide.ts";
import { ARCS } from "../../server/decide/drive-arc.ts";
import { ARC } from "../../shared/decide/profiles.ts";
import { play, streetScene, type Drive, type StreetFamily } from "./streets.ts";

const DIR = ".cache/decide/cars";
/** What a contact costs, in ticks: five seconds. */
export const CONTACT_TICKS = 150;
/** The families where something that moves or another car is on the way, which is when the point is asked. */
const FAMILIES: StreetFamily[] = ["junction", "parkedPass", "parkedBlock", "oncoming", "slower", "creatureCrossing", "personCrossing", "standing"];

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

export function cost(d: Drive): number {
  return (d.arrivedAt >= 0 ? d.arrivedAt : 2 * d.horizon) + CONTACT_TICKS * d.contacts;
}

export interface Answer {
  family: string;
  seed: number;
  /** Answers in the rule's play, the one forced, the rule's pick there and its cost. */
  answers: number;
  at: number;
  rule: number;
  ruleCost: number;
  /** Each candidate's cost when forced there; null where it was masked. */
  costs: (number | null)[];
  /** The table as filled: its state, each candidate's row, its mask. */
  state: number[];
  rows: number[][];
  mask: number[];
}

/** The answers of one scene: its rule play, then a play for each open candidate at each answer taken. */
function scene(family: StreetFamily, seed: number, most: number): Answer[] {
  const s = streetScene(family, seed), tables = new Map<number, { state: number[]; rows: number[][]; mask: number[] }>();
  const first = play(s, { arc: "rule" }).drive;
  if (!(typeof first.way === "number" && Number.isFinite(first.way)) || first.arcs === 0) return [];
  const take = [...new Set(Array.from({ length: Math.min(most, first.arcs) }, (_, k) => Math.floor(((k + 0.5) * first.arcs) / Math.min(most, first.arcs))))];
  const base = play(s, {
    arc: "rule",
    seen: (n, t) => {
      if (!take.includes(n)) return;
      tables.set(n, { state: Array.from(t.state), rows: Array.from({ length: t.k }, (_, i) => Array.from(t.rows.subarray(i * t.width, (i + 1) * t.width))), mask: Array.from(t.mask.subarray(0, t.k)) });
    },
  }).drive;
  const out: Answer[] = [];
  for (const at of take) {
    const tb = tables.get(at);
    if (!tb) continue;
    const rule = base.picks[at]!, costs: (number | null)[] = [];
    for (let i = 0; i < ARCS; i++) {
      if (i === rule) {
        costs.push(cost(base));
        continue;
      }
      if (tb.mask[i]) {
        costs.push(null);
        continue;
      }
      costs.push(cost(play(s, { arc: "rule", force: (n) => (n === at ? i : LEAVE) }).drive));
    }
    out.push({ family, seed, answers: base.arcs, at, rule, ruleCost: cost(base), costs, ...tb });
  }
  return out;
}

export function report(all: Answer[]): string[] {
  const out: string[] = [];
  const med = [...all.map((o) => o.ruleCost)].sort((a, b) => a - b)[all.length >> 1] ?? NaN;
  const best = (o: Answer) => Math.min(...o.costs.filter((c): c is number => c !== null));
  const regret = all.map((o) => o.ruleCost - best(o)), mean = regret.reduce((a, b) => a + b, 0) / Math.max(1, regret.length);
  out.push(`${all.length} answers of ${new Set(all.map((o) => `${o.family}/${o.seed}`)).size} scenes; the rule's median cost ${(med / 30).toFixed(1)} s; the best candidate beats it by ${(mean / 30).toFixed(2)} s on average: headroom ${((100 * mean) / med).toFixed(1)}% of the median`);
  out.push(`the best is the rule's own pick in ${regret.filter((r) => r <= 0).length}; better by over a second in ${regret.filter((r) => r > 30).length}`);
  for (const f of [...new Set(all.map((o) => o.family))]) {
    const of = all.filter((o) => o.family === f), r = of.map((o) => o.ruleCost - best(o));
    out.push(`  ${f}: ${of.length} answers, mean regret ${(r.reduce((a, b) => a + b, 0) / of.length / 30).toFixed(2)} s, worst ${(Math.max(...r) / 30).toFixed(1)} s`);
  }
  // The best candidate's columns against the rule's pick's, where the best beats it by over a second.
  const won = all.filter((o) => o.ruleCost - best(o) > 30);
  out.push(`columns where the best beat the rule by over a second (${won.length} answers): the best's mean, the rule's pick's`);
  ARC.columns.forEach((name, c) => {
    const b = won.map((o) => o.rows[o.costs.indexOf(best(o))]![c]!), r = won.map((o) => o.rows[o.rule]![c]!);
    const m = (v: number[]) => (v.reduce((a, x) => a + x, 0) / Math.max(1, v.length)).toFixed(2);
    out.push(`  ${name.padEnd(9)} ${m(b)}  ${m(r)}`);
  });
  const picks = (f: (o: Answer) => number) => [...new Set(all.map(f))].sort((a, b) => a - b).map((p) => `${p}:${all.filter((o) => f(o) === p).length}`).join(" ");
  out.push(`the rule's picks ${picks((o) => o.rule)}; the best ${picks((o) => o.costs.indexOf(best(o)))}`);
  return out;
}

if (import.meta.main) {
  const part = arg("--list"), most = Number(arg("--answers") ?? 4);
  if (part !== undefined) {
    const got = part ? part.split(",").flatMap((p) => {
      const [f, s] = p.split(":");
      return scene(f as StreetFamily, Number(s), most);
    }) : [];
    writeFileSync(arg("--part-out")!, JSON.stringify(got));
  } else if (arg("--report")) {
    for (const l of report(JSON.parse(readFileSync(arg("--report")!, "utf8")) as Answer[])) console.log(l);
  } else {
    const families = (arg("--families")?.split(",") ?? FAMILIES) as StreetFamily[];
    const n = Number(arg("--scenes") ?? 8), first = Number(arg("--first") ?? 1), workers = Number(arg("--workers") ?? 1);
    const list = families.flatMap((f) => Array.from({ length: n }, (_, i) => `${f}:${first + i}`));
    mkdirSync(`${DIR}/parts`, { recursive: true });
    const runs = Array.from({ length: workers }, (_, i) => {
      const file = `${DIR}/parts/head-${process.pid}-${i}.json`;
      const p = Bun.spawn(["bun", import.meta.path, "--list", list.filter((_, k) => k % workers === i).join(","), "--part-out", file, "--answers", String(most)], { stdout: "inherit", stderr: "inherit" });
      return p.exited.then(() => {
        const got = JSON.parse(readFileSync(file, "utf8")) as Answer[];
        rmSync(file);
        return got;
      });
    });
    const all = (await Promise.all(runs)).flat();
    for (const l of report(all)) console.log(l);
    writeFileSync(arg("--out") ?? `${DIR}/headroom.json`, JSON.stringify(all));
  }
}
