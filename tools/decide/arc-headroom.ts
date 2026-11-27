// How far the best steering arc beats the hand rule at one answer of `drive.arc`, by forced replay. Each scene is played
// under the rule; one of its answers is drawn from its seed, and the scene is played again from its start once for each
// candidate open there, that candidate forced at that answer and the rule deciding the rest. A play costs its ticks to
// arrive, or two horizons where it never does, and CONTACT_TICKS a contact. The headroom is the mean of the rule's cost
// less the best candidate's, as a share of the median cost of the rule's plays.
//
//   bun tools/decide/arc-headroom.ts [--families parkedPass,...] [--scenes 8] [--first 1] [--workers 5] [--out <file>]

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { Rng } from "../../shared/rng.ts";
import { LEAVE } from "../../server/decide/decide.ts";
import { ARCS } from "../../server/decide/drive-arc.ts";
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

interface One {
  family: string;
  seed: number;
  /** Answers in the rule's play, the one forced, and the rule's pick there. */
  answers: number;
  at: number;
  rule: number;
  ruleCost: number;
  /** Each candidate's cost when forced there; NaN where it was masked. */
  costs: number[];
}

/** One scene: its rule play, then a play for each open candidate at one answer drawn from the seed. */
function one(family: StreetFamily, seed: number): One | null {
  const s = streetScene(family, seed), base = play(s, { arc: "rule" }).drive;
  if (!(typeof base.way === "number" && Number.isFinite(base.way)) || base.arcs === 0) return null;
  const at = new Rng(seed * 92821 + 7).int(base.arcs), rule = base.picks[at]!;
  const costs: number[] = [];
  for (let i = 0; i < ARCS; i++) {
    if (i === rule) {
      costs.push(cost(base));
      continue;
    }
    let masked = false;
    const d = play(s, {
      arc: "rule",
      force: (n, _pick, mask) => {
        if (n !== at) return LEAVE;
        masked = mask[i] !== 0;
        return masked ? LEAVE : i;
      },
      stop: () => masked,
    }).drive;
    costs.push(masked ? NaN : cost(d));
  }
  return { family, seed, answers: base.arcs, at, rule, ruleCost: cost(base), costs };
}

function report(all: One[]): string[] {
  const out: string[] = [];
  const med = [...all.map((o) => o.ruleCost)].sort((a, b) => a - b)[all.length >> 1] ?? NaN;
  const regret = all.map((o) => o.ruleCost - Math.min(...o.costs.filter((c) => !Number.isNaN(c))));
  const mean = regret.reduce((a, b) => a + b, 0) / Math.max(1, regret.length);
  out.push(`${all.length} answers, one a scene; the rule's median cost ${(med / 30).toFixed(1)} s; the best candidate beats it by ${(mean / 30).toFixed(2)} s on average: headroom ${((100 * mean) / med).toFixed(1)}% of the median`);
  out.push(`the best is the rule's own pick in ${regret.filter((r) => r <= 0).length}; better by over a second in ${regret.filter((r) => r > 30).length}`);
  for (const f of [...new Set(all.map((o) => o.family))]) {
    const of = all.filter((o) => o.family === f), r = of.map((o) => o.ruleCost - Math.min(...o.costs.filter((c) => !Number.isNaN(c))));
    out.push(`  ${f}: ${of.length} answers, mean regret ${(r.reduce((a, b) => a + b, 0) / of.length / 30).toFixed(2)} s, worst ${(Math.max(...r) / 30).toFixed(1)} s`);
  }
  return out;
}

if (import.meta.main) {
  const part = arg("--list");
  if (part !== undefined) {
    const got = part ? part.split(",").flatMap((p) => {
      const [f, s] = p.split(":");
      const o = one(f as StreetFamily, Number(s));
      return o ? [o] : [];
    }) : [];
    writeFileSync(arg("--part-out")!, JSON.stringify(got));
  } else {
    const families = (arg("--families")?.split(",") ?? FAMILIES) as StreetFamily[];
    const n = Number(arg("--scenes") ?? 8), first = Number(arg("--first") ?? 1), workers = Number(arg("--workers") ?? 1);
    const list = families.flatMap((f) => Array.from({ length: n }, (_, i) => `${f}:${first + i}`));
    mkdirSync(`${DIR}/parts`, { recursive: true });
    const runs = Array.from({ length: workers }, (_, i) => {
      const file = `${DIR}/parts/head-${process.pid}-${i}.json`;
      const p = Bun.spawn(["bun", import.meta.path, "--list", list.filter((_, k) => k % workers === i).join(","), "--part-out", file], { stdout: "inherit", stderr: "inherit" });
      return p.exited.then(() => {
        const got = JSON.parse(readFileSync(file, "utf8")) as One[];
        rmSync(file);
        return got;
      });
    });
    const all = (await Promise.all(runs)).flat();
    for (const l of report(all)) console.log(l);
    writeFileSync(arg("--out") ?? `${DIR}/headroom.json`, JSON.stringify(all, null, 1));
  }
}
