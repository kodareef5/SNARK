// Looks at the scenes before anything is trained on them: for each family, whether a whole-grid search finds a way at all
// (the oracle), how often today's code and the rule arrive and how long they take, and how often the ring is asked. A
// family the oracle cannot cross is impossible; one where today's code arrives and the ring is never asked teaches nothing.
//
//   bun tools/decide/audit.ts [--families trees,deadEnd,...] [--scenes 30] [--first 1] [--out <file>] [--against <file> [--unlike]]
//
// writes .cache/decide/audit.json (or --out), with the clips and revision it was made with, and prints a line a family;
// `--against` an earlier audit's file says, by family and by creature, which scenes each policy now arrives in that it did
// not, and which it no longer does, and refuses an audit made with other clips unless `--unlike`. Route sense is the
// mover's seconds over the oracle's at real pace: a route is sensible where it arrives within ROUTE_MARK of the oracle.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { corePack } from "../../tests/fixtures/pack.ts";
import { revision } from "./dataset.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { FAMILIES } from "./catalog.ts";
import { scenes, type Family, type Moves, type Scene } from "./random.ts";
import { MIND_HUNT } from "../../server/behavior.ts";
import { LEAVE } from "../../server/decide/decide.ts";
import { K } from "../../server/decide/nav.ts";
import { F_ALIVE } from "../../shared/sim/entities.ts";
import { build, healthShare, play } from "./setups.ts";

export interface Seen {
  family: string;
  seed: number;
  kind: string;
  /** Metres of the oracle's way once the scene is placed (setups.ts), NaN where no try found one, and the straight line. */
  way: number;
  line: number;
  /** For today's code and the rule: ticks to arrive (-1 for never), ticks stuck or pinned, answers of nav.ring, and in a pair whether it went round. */
  off: Played;
  rule: Played;
  /** In a chase, the rule for one body with the other on today's code: the hunter's, and the prey's. */
  hunter?: Played;
  prey?: Played;
  /** The oracle at real pace: its seconds and which way it takes. */
  seconds?: number;
  choice?: "cross" | "round";
  /** In a pair, the oracle's seconds by each way (NaN for none found). */
  round?: number;
  cross?: number;
  pair?: { id: number; side: number; fact: string };
  intent?: string;
  /** In a chase whose prey moves: how it moves, the prey, and the layout's number. */
  chase?: Moves & { id: number; prey: string };
}

/**
 * One policy's play. In a chase whose prey moves it plays on past the first bite until the hunt ends: `bites` landed inside
 * the hunt's time (each drop of the prey's health, or its death), and the tick its hunt ended with none, else -1.
 */
export interface Played {
  arrived: number;
  stuck: number;
  asked: number;
  round?: boolean;
  caught?: boolean;
  away?: number;
  apart?: number;
  slow?: number;
  bites?: number;
  unbitten?: number;
  /** Ticks the hunt was given, from the start of the play. */
  hunt?: number;
}

/** One scene seen by the oracle and played under today's code and the rule. */
export function see(s: Scene): Seen {
  const b = build(s), ents = b.lab.world.ents, way = b.way;
  const line = Math.hypot(b.goal.x - ents.x[b.mover]!, b.goal.z - ents.z[b.mover]!);
  b.lab.host.shutdown();
  const run = (policy: "off" | "rule", spare?: "prey" | "mover") => {
    const w = build(s), ents = w.lab.world.ents, k = K;
    // In an escape, how squarely each heading the ring picks runs from the threat.
    let away = 0, picks = 0;
    const answered = (_n: number, _tick: number, pick: number) => {
      if (pick >= 0 && w.threat) {
        const dx = ents.x[w.mover]! - w.threat.x, dz = ents.z[w.mover]! - w.threat.z, d = Math.hypot(dx, dz) || 1, a = (pick / k) * 2 * Math.PI;
        away += (Math.sin(a) * dx + Math.cos(a) * dz) / d;
        picks++;
      }
      return LEAVE;
    };
    const hunted = moving ? huntWatch(w) : null;
    const t = play(w, { point: "nav.ring", policy, answered, ...(spare ? { spare } : {}), ...(hunted ? { beyond: true, stop: hunted.stop } : {}) });
    const apart = w.threat ? Math.hypot(ents.x[w.mover]! - w.threat.x, ents.z[w.mover]! - w.threat.z) : NaN;
    w.lab.host.shutdown();
    return { arrived: t.arrivedAt, stuck: t.stuckTicks, asked: t.answers, ...(s.pair ? { round: t.round } : {}), ...(s.intent?.kind === "escape" ? { caught: w.caught, away: picks ? away / picks : NaN, apart } : {}), ...(hunted ? hunted.read() : {}) };
  };
  const moving = s.intent?.moves !== undefined;
  const seen: Seen = { family: s.family, seed: s.seed, kind: s.kind, way, line, off: run("off"), rule: run("rule") };
  if (b.oracle) Object.assign(seen, { seconds: b.oracle.seconds, choice: b.oracle.choice, ...(s.pair ? { round: b.oracle.round, cross: b.oracle.cross } : {}) });
  for (const p of ["off", "rule"] as const) seen[p].slow = slowness(seen, p);
  if (s.pair) seen.pair = { id: s.pair.id, side: s.pair.side, fact: s.pair.fact };
  if (s.intent) seen.intent = s.intent.kind;
  if (s.intent?.moves) {
    seen.chase = { ...s.intent.moves, id: s.intent.id, prey: s.intent.prey! };
    // The two sides apart: the rule for the hunter with the prey on today's code, and for the prey with the hunter on it.
    seen.hunter = run("rule", "prey");
    seen.prey = run("rule", "mover");
  }
  return seen;
}

/** Watches a hunt on a built chase: counts the bites landed inside its time, and stops the play once it is over. */
function huntWatch(w: ReturnType<typeof build>): { stop(tick: number): boolean; read(): Pick<Played, "bites" | "unbitten" | "hunt"> } {
  const ents = w.lab.world.ents, mind = w.lab.host.creatures.mind, tick0 = w.lab.world.tick, ends = mind.goalEnds(w.mover), gen = ents.gen[w.prey]!;
  let bites = 0, unbitten = -1, last = healthShare(w, w.prey), alive = true;
  return {
    stop(tick) {
      if (tick >= ends) {
        if (bites === 0) unbitten = ends - tick0;
        return true;
      }
      if (alive && ((ents.flags[w.prey]! & F_ALIVE) === 0 || ents.gen[w.prey] !== gen)) {
        alive = false;
        // A bite that kills outright leaves no drop to see.
        if (last > 0) bites++;
      } else if (alive) {
        const now = healthShare(w, w.prey);
        if (now < last) bites++;
        last = now;
      }
      if (mind.mind[w.mover] === MIND_HUNT) return false;
      if (bites === 0) unbitten = tick - tick0;
      return true;
    },
    read: () => ({ bites, unbitten, hunt: ends - tick0 }),
  };
}

/** A route is sensible where the mover arrives within this many times the oracle's seconds at real pace. */
export const ROUTE_MARK = 1.5;

/** The mover's seconds over the oracle's at real pace: Infinity where it never arrived, NaN where there is no way or no price. */
export function slowness(s: Seen, policy: "off" | "rule"): number {
  if (s.way === null || Number.isNaN(s.way) || !(s.seconds! > 0)) return NaN;
  return s[policy].arrived >= 0 ? s[policy].arrived / TICK_RATE / s.seconds! : Infinity;
}

/** Whether `policy` arrived within ROUTE_MARK of the oracle's seconds. */
export function sensible(s: Seen, policy: "off" | "rule"): boolean {
  return slowness(s, policy) <= ROUTE_MARK;
}

/** Lines on route sense of `all` by family, then by creature: sensible routes, arrivals over the mark, and the median ratio of those that arrived. */
export function routeText(all: readonly Seen[]): string[] {
  const priced = all.filter((s) => !Number.isNaN(slowness(s, "off")));
  const of = (list: Seen[], p: "off" | "rule") => {
    const r = list.map((s) => slowness(s, p)), got = r.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
    const median = got.length ? got[Math.floor(got.length / 2)]!.toFixed(2) : "–";
    return `${r.filter((v) => v <= ROUTE_MARK).length} sensible, ${got.filter((v) => v > ROUTE_MARK).length} arrive over ${ROUTE_MARK}x, median ${median}`;
  };
  const out = [`routes (mover seconds over the oracle's at real pace, ${priced.length} scenes with a priced way):`];
  for (const [name, key] of [["family", (s: Seen) => s.family], ["creature", (s: Seen) => s.kind.replace("core:", "")]] as const) {
    for (const k of [...new Set(priced.map(key))].sort()) {
      const list = priced.filter((s) => key(s) === k);
      out.push(`  ${name} ${k} (${list.length}): today ${of(list, "off")}; the rule ${of(list, "rule")}`);
    }
  }
  return out;
}

/** A family's line: impossible, trivial, and each policy's arrivals and mean ticks to arrive. */
export function summary(all: readonly Seen[]): string {
  const impossible = all.filter((s) => Number.isNaN(s.way)).length, list = all.filter((s) => !Number.isNaN(s.way));
  const n = list.length, pct = (k: number) => `${Math.round((100 * k) / n)}%`;
  const trivial = list.filter((s) => s.off.arrived >= 0 && s.rule.asked === 0).length;
  const asked = list.filter((s) => s.rule.asked > 0).length;
  const anyone = list.filter((s) => s.off.arrived >= 0 || s.rule.arrived >= 0).length;
  const mean = (v: number[]) => (v.length ? (v.reduce((a, b) => a + b, 0) / v.length / TICK_RATE).toFixed(1) : "–");
  const arrived = (p: "off" | "rule") => list.filter((s) => s[p].arrived >= 0);
  return `${all[0]?.family}: ${all.length} scenes, ${impossible} with no way at all; of the ${n} played: trivial ${pct(trivial)}, ring asked ${pct(asked)}; today arrives ${pct(arrived("off").length)} in ${mean(arrived("off").map((s) => s.off.arrived))} s, the rule ${pct(arrived("rule").length)} in ${mean(arrived("rule").map((s) => s.rule.arrived))} s, either ${pct(anyone)}`;
}

/** How much slower the other way must be than the oracle's on each side of a pair kept. */
export const PAIR_MARGIN = 1.1;

/** Whether the oracle's way on a side beats the other by PAIR_MARGIN, or the other was not found. */
function clear(s: Seen): boolean {
  const mine = s.choice === "round" ? s.round : s.cross, other = s.choice === "round" ? s.cross : s.round;
  return mine === undefined || other === undefined || other === null || Number.isNaN(other) || other >= PAIR_MARGIN * mine;
}

/** A pair's two sides, kept only where both have a way and the oracle takes a different way on each, by a clear margin. */
export function pairsOf(all: readonly Seen[]): [Seen, Seen][] {
  const by = new Map<string, Seen[]>();
  for (const s of all) if (s.pair) by.set(`${s.family}/${s.pair.id}`, [...(by.get(`${s.family}/${s.pair.id}`) ?? []), s]);
  return [...by.values()].flatMap((v) => {
    const [a, b] = [v.find((s) => s.pair!.side === 0), v.find((s) => s.pair!.side === 1)];
    return a && b && !Number.isNaN(a.way) && !Number.isNaN(b.way) && a.choice !== b.choice && clear(a) && clear(b) ? [[a, b] as [Seen, Seen]] : [];
  });
}

/** Whether `policy` took the oracle's way on a side and arrived. */
export function rightSide(s: Seen, policy: "off" | "rule"): boolean {
  return s[policy].arrived >= 0 && (s[policy].round ? "round" : "cross") === s.choice;
}

/** Lines on the pairs of `all`: how many differ, and for each fact how often each policy is right on both sides. */
export function pairText(all: readonly Seen[]): string[] {
  const kept = pairsOf(all), out: string[] = [];
  const ids = new Set(all.filter((s) => s.pair).map((s) => `${s.family}/${s.pair!.id}`));
  out.push(`pairs: ${kept.length} of ${ids.size} have a way on both sides that differs by ${PAIR_MARGIN} at least`);
  for (const fact of [...new Set(kept.map(([a]) => a.pair!.fact))].sort()) {
    const of = kept.filter(([a]) => a.pair!.fact === fact);
    const both = (p: "off" | "rule") => of.filter(([a, b]) => rightSide(a, p) && rightSide(b, p)).length;
    const sides = (p: "off" | "rule") => of.reduce((n, [a, b]) => n + (rightSide(a, p) ? 1 : 0) + (rightSide(b, p) ? 1 : 0), 0);
    out.push(`  ${of[0]![0].family} ${fact}: the rule right on both sides in ${both("rule")} of ${of.length} (${sides("rule")} of ${2 * of.length} sides), today in ${both("off")} (${sides("off")} sides)`);
  }
  for (const [a, b] of kept) {
    const side = (s: Seen) => `${s.kind.replace("core:", "")} oracle ${s.choice} ${s.seconds?.toFixed(0)} s; today ${s.off.arrived >= 0 ? (s.off.round ? "round" : "cross") : "no"}, rule ${s.rule.arrived >= 0 ? (s.rule.round ? "round" : "cross") + " " + (s.rule.arrived / TICK_RATE).toFixed(0) + " s" : "no"}`;
    out.push(`  ${a.family} ${a.pair!.id} ${a.pair!.fact}: [${side(a)}] | [${side(b)}]`);
  }
  return out;
}

/** Lines on the intent families of `all`: for each family and intent, who arrives (bites, gets clear), how fast, and who was caught. */
export function intentText(all: readonly Seen[]): string[] {
  const out: string[] = [];
  for (const family of [...new Set(all.filter((s) => s.intent && !s.chase).map((s) => s.family))]) {
    for (const intent of ["walk", "chase", "escape"]) {
      const list = all.filter((s) => s.family === family && s.intent === intent && !Number.isNaN(s.way));
      if (!list.length) continue;
      const of = (p: "off" | "rule") => {
        const got = list.filter((s) => s[p].arrived >= 0), caught = list.filter((s) => s[p].caught).length;
        const mean = got.length ? (got.reduce((a, s) => a + s[p].arrived, 0) / got.length / TICK_RATE).toFixed(1) : "–";
        const apart = list.map((s) => s[p].apart ?? NaN).filter((v) => !Number.isNaN(v));
        return `${got.length} in ${mean} s${intent === "escape" ? `, caught ${caught}, ${(apart.reduce((a, v) => a + v, 0) / (apart.length || NaN)).toFixed(1)} m from the threat at the end` : ""}`;
      };
      const asked = list.filter((s) => s.rule.asked > 0).length;
      const aways = list.map((s) => s.rule.away ?? NaN).filter((v) => !Number.isNaN(v));
      const away = intent === "escape" && aways.length ? `; the ring's picks run from the threat by a cosine of ${(aways.reduce((a, v) => a + v, 0) / aways.length).toFixed(2)} on average` : "";
      out.push(`${family} ${intent}: ${list.length} played, ring asked in ${asked}; today ${of("off")}; the rule ${of("rule")}${away}`);
    }
  }
  return out;
}

/** Whether `policy` landed its first bite inside the hunt's time. */
/** Who decided a play: today's code, the rule, or in a chase the rule for the hunter alone or the prey alone. */
export type Arm = "off" | "rule" | "hunter" | "prey";

export function bitInHunt(s: Seen, policy: Arm): boolean {
  const p = s[policy];
  return p !== undefined && p.arrived >= 0 && p.arrived < (p.hunt ?? Infinity);
}

/** Lines on the chases whose prey moves, by family and layout: bites inside the hunt, mean seconds to the first, bites landed, and hunts that ended unbitten. */
export function chaseText(all: readonly Seen[]): string[] {
  const out: string[] = [];
  for (const family of [...new Set(all.filter((s) => s.chase).map((s) => s.family))]) {
    for (const layout of ["open", "wood", "wall", "all"]) {
      const of = all.filter((s) => s.family === family && s.chase && (layout === "all" || s.chase.layout === layout));
      const list = of.filter((s) => !Number.isNaN(s.way));
      if (!list.length) continue;
      const line = (p: Arm) => {
        const bit = list.filter((s) => bitInHunt(s, p)), mean = bit.length ? (bit.reduce((a, s) => a + s[p]!.arrived, 0) / bit.length / TICK_RATE).toFixed(1) : "–";
        const landed = list.reduce((a, s) => a + (s[p]?.bites ?? 0), 0), ended = list.filter((s) => (s[p]?.unbitten ?? -1) >= 0), early = ended.filter((s) => s[p]!.unbitten! < s[p]!.hunt! - 1).length;
        return `${bit.length} bite inside the hunt, first in ${mean} s, ${landed} bites landed, ${ended.length} hunts ended unbitten (${early} given up early)`;
      };
      out.push(`${family} ${layout}: ${list.length} played (${of.length - list.length} with no way); today ${line("off")}; the rule ${line("rule")}`);
      // A scene per side: the hunter's bites and the prey's escapes, each under the rule with the other on today's code.
      if (list.some((s) => s.hunter && s.prey)) {
        const bites = (p: Arm) => list.filter((s) => bitInHunt(s, p)).length;
        out.push(`  ${family} ${layout} sides: the hunter's rule bites in ${bites("hunter")} (today ${bites("off")}); the prey's rule escapes in ${list.length - bites("prey")} (today ${list.length - bites("off")}); both under the rule bite in ${bites("rule")}`);
      }
    }
  }
  return out;
}

/** Scenes played in both audits that `policy` now arrives in and did not (gained), and arrived in before and now does not (lost). */
export function against(was: readonly Seen[], now: readonly Seen[], policy: Arm): { gained: Seen[]; lost: Seen[] } {
  const before = new Map(was.map((s) => [`${s.family}/${s.seed}`, s]));
  const gained: Seen[] = [], lost: Seen[] = [];
  for (const s of now) {
    const b = before.get(`${s.family}/${s.seed}`);
    if (!b || b.kind !== s.kind) continue;
    const a0 = !Number.isNaN(b.way) && (b[policy]?.arrived ?? -1) >= 0, a1 = !Number.isNaN(s.way) && (s[policy]?.arrived ?? -1) >= 0;
    if (a1 && !a0) gained.push(s);
    if (a0 && !a1) lost.push(s);
  }
  return { gained, lost };
}

/** Scenes played in both audits whose route under `policy` became sensible (gained) or stopped being so (lost). */
export function againstRoutes(was: readonly Seen[], now: readonly Seen[], policy: "off" | "rule"): { gained: Seen[]; lost: Seen[] } {
  const before = new Map(was.map((s) => [`${s.family}/${s.seed}`, s]));
  const gained: Seen[] = [], lost: Seen[] = [];
  for (const s of now) {
    const b = before.get(`${s.family}/${s.seed}`);
    if (!b || b.kind !== s.kind) continue;
    const a0 = sensible(b, policy), a1 = sensible(s, policy);
    if (a1 && !a0) gained.push(s);
    if (a0 && !a1) lost.push(s);
  }
  return { gained, lost };
}

/** Lines saying what `against` found: totals, then each scene gained or lost with its family, seed and creature; then the same of sensible routes. */
export function againstText(was: readonly Seen[], now: readonly Seen[]): string[] {
  const out: string[] = [];
  const sides = was.some((s) => s.hunter) && now.some((s) => s.hunter);
  const arms: (readonly [Arm, "arrivals" | "routes"])[] = [["rule", "arrivals"], ["off", "arrivals"], ["rule", "routes"], ["off", "routes"], ...(sides ? ([["hunter", "arrivals"], ["prey", "arrivals"]] as const) : [])];
  const name: Record<Arm, string> = { rule: "the rule", off: "today", hunter: "the rule for the hunter alone, bites", prey: "the rule for the prey alone, bites (a loss is the prey's escape)" };
  for (const [p, what] of arms) {
    const { gained, lost } = what === "arrivals" ? against(was, now, p) : againstRoutes(was, now, p as "off" | "rule");
    const by = (list: Seen[], key: (s: Seen) => string) => [...new Set(list.map(key))].map((k) => `${k} ${list.filter((s) => key(s) === k).length}`).join(", ");
    out.push(`${name[p]}${what === "routes" ? `, sensible routes (within ${ROUTE_MARK}x)` : ""}: gained ${gained.length}, lost ${lost.length}`);
    if (gained.length) out.push(`  gained by family: ${by(gained, (s) => s.family)}; by creature: ${by(gained, (s) => s.kind)}`);
    if (lost.length) out.push(`  lost by family: ${by(lost, (s) => s.family)}; by creature: ${by(lost, (s) => s.kind)}`);
    const ratio = (s: Seen) => (what === "routes" ? ` ${slowness(s, p as "off" | "rule").toFixed(2)}x` : "");
    for (const s of gained) out.push(`  + ${s.family} ${s.seed} ${s.kind}${ratio(s)}`);
    for (const s of lost) out.push(`  - ${s.family} ${s.seed} ${s.kind}${ratio(s)}`);
  }
  return out;
}

/** What an audit's numbers rest on besides the code: the clips its bodies move and bite by, and the revision. */
export interface Made {
  /** The core pack's clips: how many, and the hash the server and clients agree on. Without the built art there are fewer. */
  clips: number;
  clipHash: number;
  /** What `bun run media art` last installed, or null for none. */
  art: string | null;
  revision: string;
}

/** An audit's file: what it was made with, and its scenes. */
export interface AuditFile {
  made: Made;
  scenes: Seen[];
}

/** What this process plays with. */
export function madeNow(): Made {
  const clips = corePack().clips, art = "assets/.art-installed";
  return { clips: clips.clips.length, clipHash: clips.hash, art: existsSync(art) ? readFileSync(art, "utf8").trim() : null, revision: revision() };
}

/** An audit's file; one written before audits said what they were made with has `made` null. */
export function readAudit(file: string): { made: Made | null; scenes: Seen[] } {
  const raw = JSON.parse(readFileSync(file, "utf8")) as AuditFile | Seen[];
  return Array.isArray(raw) ? { made: null, scenes: raw } : raw;
}

/** Why two audits' arrivals cannot be compared, if they cannot: their clips differ, or one does not say. Empty where they can. */
export function unlike(was: Made | null, now: Made | null): string {
  if (!was || !now) return "one audit does not say what clips it played with";
  if (was.clipHash !== now.clipHash || was.clips !== now.clips) return `their clips differ (${was.clips} clips, hash ${was.clipHash}, against ${now.clips}, hash ${now.clipHash}): hunts and flights move by them`;
  return "";
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

if (import.meta.main) {
  const families = (arg("--families")?.split(",") ?? [...FAMILIES, "miami"]) as Family[];
  const n = Number(arg("--scenes") ?? 30), first = Number(arg("--first") ?? 1);
  const all: Seen[] = [];
  for (const f of families) {
    const seen = scenes([f], n, first).map(see);
    all.push(...seen);
    console.log(summary(seen));
  }
  const made = madeNow();
  console.log(`made with ${made.clips} clips (hash ${made.clipHash}), art ${made.art ?? "not installed"}, revision ${made.revision}`);
  mkdirSync(".cache/decide", { recursive: true });
  writeFileSync(arg("--out") ?? ".cache/decide/audit.json", JSON.stringify({ made, scenes: all } satisfies AuditFile, null, 1));
  if (all.some((s) => s.pair)) for (const line of pairText(all)) console.log(line);
  if (all.some((s) => s.intent && !s.chase)) for (const line of intentText(all)) console.log(line);
  if (all.some((s) => s.chase)) for (const line of chaseText(all)) console.log(line);
  for (const line of routeText(all)) console.log(line);
  const was = arg("--against");
  if (was) {
    const old = readAudit(was), why = unlike(old.made, made);
    // Numbers made with other clips are no measure of a change: refused unless asked for.
    if (why && !process.argv.includes("--unlike")) {
      console.log(`NOT COMPARED with ${was}: ${why}. Pass --unlike to compare anyway.`);
      process.exitCode = 2;
    } else {
      if (why) console.log(`WARNING, compared anyway: ${why}`);
      if (old.made && old.made.revision !== made.revision) console.log(`against revision ${old.made.revision}, this is ${made.revision}`);
      for (const line of againstText(old.scenes, all)) console.log(line);
    }
  }
}
