// The city player's exam: a candidate network scored beside the hand pilot and the shipped city player on long city
// routes, creature moments and Codex's frozen sets, with what eight and thirty-two flyers cost a tick. The candidate
// flies through the game's own city-player policy with its weights file swapped (lab.ts cityWeights).
//
//   bun tools/flight/exam.ts --new <actor.json[.gz]> --out <dir> [--sets dev|held] [--quick] [--film <dir>] [--workers 6] [--no-cost]
//   bun tools/flight/exam.ts --yields [--from 1] [--to 120]
//
// dev: Miami city seeds 1-60, the Las Vegas window's routes, the 60 spot scenes, Codex's procedural dev set.
// held: Miami seeds 401-460, the San Francisco window's routes, Codex's confirm and district sets. Run it once a round.
// --quick: the two route sets of the set alone, with no cost. Writes <out>/scorecard.md and scorecard.json; each child's
// output is kept in <out>/logs. --yields counts the city routes each window of tests/fixtures yields.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { CITY_PLAYER_WEIGHTS } from "../../server/flight.ts";
import { weightBytes } from "../../server/weight-file.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import type { Audit } from "./audit.ts";
import type { Played } from "./played.ts";

const ROOT = resolve(import.meta.dir, "../..");
const TOOLS = import.meta.dir;
export const PILOTS = ["hand", "shipped", "candidate"] as const;
export type Pilot = (typeof PILOTS)[number];

/** A set of lab scenes: a family over a run of seeds. */
interface LabSet { kind: "lab"; name: string; family: string; first: number; scenes: number }
/** One of Codex's frozen sets, played by tools/flight/city-player-review.ts. */
interface ReviewSet { kind: "review"; name: string; args: string[] }
type ExamSet = LabSet | ReviewSet;

export const VEGAS = "las-vegas-86-102", FRISCO = "san-francisco-80-169";
/** Seeds of a window's city routes the exam flies (those with no route play as "no way" and are left out). */
const WINDOW_SEEDS = 120;

export function examSets(which: "dev" | "held", quick: boolean): ExamSet[] {
  const sets: ExamSet[] = which === "dev"
    ? [
      { kind: "lab", name: "Miami 1-60", family: "city", first: 1, scenes: 60 },
      { kind: "lab", name: "Las Vegas", family: `city@${VEGAS}`, first: 1, scenes: WINDOW_SEEDS },
      { kind: "lab", name: "Spot 1-60", family: "spot", first: 1, scenes: 60 },
      { kind: "review", name: "Procedural dev", args: ["--set", "dev"] },
    ]
    : [
      { kind: "lab", name: "Miami 401-460", family: "city", first: 401, scenes: 60 },
      { kind: "lab", name: "San Francisco", family: `city@${FRISCO}`, first: 1, scenes: WINDOW_SEEDS },
      { kind: "review", name: "Procedural confirm", args: ["--set", "confirm"] },
      { kind: "review", name: "District confirm", args: ["--set", "confirm", "--district"] },
    ];
  return quick ? sets.slice(0, 2) : sets;
}

const mean = (v: number[]): number => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN);
const median = (v: number[]): number => {
  if (!v.length) return NaN;
  const s = [...v].sort((a, b) => a - b);
  return (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2;
};
const r1 = (v: number): number => Math.round(v * 10) / 10;
const r2 = (v: number): number => Math.round(v * 100) / 100;

/** One pilot's headline on a lab set. */
export interface LabRow {
  scenes: number;
  arrived: number;
  /** City routes passed their middle before the change, of the city routes (null for scenes with no route). */
  middle: number | null;
  gates: number;
  of: number;
  /** Mean seconds on the scenes every pilot arrived in, and how many. */
  shared: number;
  sharedN: number;
  falls: number;
  walls: number;
  hard: number;
  unsafe: number;
  soft: number;
  rests: number;
  empty: number;
  jerk: number;
  /** The numbers earlier audits kept: the pilot's contacts, seconds on foot refuelling and idle. */
  contacts: number;
  refuel: number;
  idle: number;
  /** The pilot's contacts sorted: walls, touchdowns, and touchdowns that were rests (contacts.ts). */
  counted: [number, number, number];
}

/** What is counted of a scene: those with a way to fly. */
const counted = (list: readonly Played[]): Played[] => list.filter((p) => !p.faults.includes("no way"));
const key = (p: Played): string => `${p.family}/${p.seed}`;

/** Each pilot's headline row over `plays`, seconds compared on the scenes all of them arrived in. */
export function labRows(plays: Record<Pilot, readonly Played[]>): Record<Pilot, LabRow> {
  const lists = Object.fromEntries(PILOTS.map((who) => [who, counted(plays[who])])) as Record<Pilot, Played[]>;
  const arrived = PILOTS.map((who) => new Set(lists[who].filter((p) => p.arrived).map(key)));
  const shared = new Set([...arrived[0]!].filter((k) => arrived.every((a) => a.has(k))));
  const row = (list: Played[]): LabRow => {
    const routes = list.filter((p) => p.route !== undefined);
    const sum = (f: (p: Played) => number): number => list.reduce((a, p) => a + f(p), 0);
    const both = list.filter((p) => shared.has(key(p)));
    return {
      scenes: list.length, arrived: list.filter((p) => p.arrived).length,
      middle: routes.length ? routes.filter((p) => p.route![0] >= p.route![1]).length : null,
      gates: sum((p) => (p.route ? p.route[0] : p.gates)), of: sum((p) => (p.route ? p.routeOf ?? p.of : p.of)),
      shared: r1(mean(both.map((p) => p.seconds))), sharedN: both.length,
      falls: sum((p) => p.watch?.fell ?? 0), walls: sum((p) => p.split?.walls ?? 0),
      soft: sum((p) => p.split?.down[0] ?? 0), hard: sum((p) => p.split?.down[1] ?? 0), unsafe: sum((p) => p.split?.down[2] ?? 0),
      rests: sum((p) => p.split?.rests ?? 0), empty: r1(sum((p) => p.watch?.empty ?? 0)), jerk: Math.round(mean(list.filter((p) => p.jerk !== undefined).map((p) => p.jerk!))),
      contacts: sum((p) => p.contacts), refuel: r1(sum((p) => p.split?.refuel ?? 0)), idle: r1(sum((p) => p.split?.idle ?? 0)),
      counted: [0, 1, 2].map((k) => sum((p) => p.split?.counted[k] ?? 0)) as [number, number, number],
    };
  };
  return Object.fromEntries(PILOTS.map((who) => [who, row(lists[who])])) as Record<Pilot, LabRow>;
}

/** Seeds `now` reached and `then` did not (gained), and the reverse (lost), by whether each arrived or finished clean. */
export function versusSeeds<T>(now: ReadonlyMap<string, T>, then: ReadonlyMap<string, T>, won: (o: T) => boolean): { gained: string[]; lost: string[] } {
  const gained: string[] = [], lost: string[] = [];
  for (const [k, o] of now) {
    const q = then.get(k);
    if (q === undefined) continue;
    if (won(o) && !won(q)) gained.push(k);
    if (!won(o) && won(q)) lost.push(k);
  }
  return { gained, lost };
}

const seedOf = (k: string): string => k.slice(k.lastIndexOf("/") + 1);

/** What a scene's play comes to, seed by seed, for the json. */
function outcome(p: Played) {
  return {
    arrived: p.arrived, seconds: p.seconds === p.seconds ? r2(p.seconds) : null, gates: p.route ? p.route[0] : p.gates,
    middle: p.route ? p.route[0] >= p.route[1] : null, change: p.watch?.swap ? `${p.watch.swap.kind} ${p.watch.swap.end}` : null,
    walls: p.split?.walls ?? 0, hard: p.split?.down[1] ?? 0, unsafe: p.split?.down[2] ?? 0, falls: p.watch?.fell ?? 0, contacts: p.contacts,
  };
}

/** One pilot's headline on a review set, from the review tool's rows. */
interface ReviewRow { starts: number; clean: number; contacts: number; hardLandings: number; shared: number; sharedN: number; failures: Record<string, number> }
interface ReviewOutcome { clean: boolean; reason: string; ticks: number; contacts: number; hardLandings: number }
interface ReviewCard { rows: { family: string; seed: number; candidate?: ReviewOutcome; hand?: ReviewOutcome }[]; cost?: { candidate?: { medianMicroseconds: number | null } }; candidate?: { sha256: string } }

function reviewRows(by: Record<Pilot, Map<string, ReviewOutcome>>): Record<Pilot, ReviewRow> {
  const keys = [...by.hand.keys()];
  const shared = keys.filter((k) => PILOTS.every((who) => by[who].get(k)?.clean));
  return Object.fromEntries(PILOTS.map((who) => {
    const list = keys.map((k) => by[who].get(k)!), failures: Record<string, number> = {};
    for (const o of list) if (!o.clean) failures[o.reason] = (failures[o.reason] ?? 0) + 1;
    return [who, {
      starts: list.length, clean: list.filter((o) => o.clean).length, contacts: list.reduce((a, o) => a + o.contacts, 0),
      hardLandings: list.reduce((a, o) => a + o.hardLandings, 0), shared: r2(median(shared.map((k) => by[who].get(k)!.ticks / TICK_RATE))), sharedN: shared.length, failures,
    }];
  })) as Record<Pilot, ReviewRow>;
}

/** Runs `args` with bun from the root, its output to `log`; throws where it fails. */
async function run(args: string[], log: string, pin?: string): Promise<string> {
  const cmd = pin ? ["taskset", "-c", pin, process.execPath, ...args] : [process.execPath, ...args];
  const proc = Bun.spawn(cmd, { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  writeFileSync(log, `$ ${cmd.join(" ")}\n${out}\n${err}`);
  if ((await proc.exited) !== 0) throw new Error(`${args.slice(0, 2).join(" ")} failed: see ${log}`);
  return out;
}

const load = (): number => Number(readFileSync("/proc/loadavg", "utf8").split(" ")[0]);
const sha = (file: string): string => createHash("sha256").update(weightBytes(file)).digest("hex");

/** Seeds from..to of the city test drawn on every window of tests/fixtures: how many have a route. */
async function yields(from: number, to: number): Promise<Record<string, number>> {
  const { cityOn, hasRoute } = await import("./city.ts");
  const windows = readdirSync(join(ROOT, "tests/fixtures")).filter((f) => f.endsWith(".gz")).map((f) => f.slice(0, -3)).sort();
  const out: Record<string, number> = {};
  for (const w of windows) {
    let n = 0;
    try {
      for (let seed = from; seed <= to; seed++) if (hasRoute(cityOn(w, seed))) n++;
    } catch (err) {
      console.log(`${w}: not a window (${(err as Error).message})`);
      continue;
    }
    out[w] = n;
    console.log(`${w.padEnd(24)} ${n} of ${to - from + 1}`);
  }
  return out;
}

interface Cost { pilot: Pilot; flyers: number; median: number; mean: number; p95: number; p99: number; load: [number, number] }

async function main(): Promise<void> {
  const { values } = parseArgs({ options: {
    new: { type: "string" }, out: { type: "string" }, sets: { type: "string", default: "dev" }, quick: { type: "boolean" },
    film: { type: "string" }, workers: { type: "string", default: "6" }, "no-cost": { type: "boolean" },
    yields: { type: "boolean" }, from: { type: "string", default: "1" }, to: { type: "string", default: "120" },
  } });
  if (values.yields) {
    await yields(Number(values.from), Number(values.to));
    return;
  }
  if (!values.new || !values.out) throw new Error("usage: exam.ts --new <actor.json[.gz]> --out <dir> [--sets dev|held] [--quick] [--film <dir>]");
  const which = values.sets as "dev" | "held";
  if (which !== "dev" && which !== "held") throw new Error("--sets is dev or held");
  const held = which === "held";
  const loud = "!!!! HELD-OUT SET: run it once a round. Do not choose or tune by what it shows. !!!!";
  if (held) console.log(`\n${loud}\n`);
  const candidate = resolve(values.new), out = resolve(values.out), logs = join(out, "logs");
  if (!existsSync(candidate)) throw new Error(`no actor at ${candidate}`);
  mkdirSync(logs, { recursive: true });
  const began = performance.now(), times: Record<string, number> = {};
  const git = (args: string[]) => Bun.spawnSync(["git", ...args], { cwd: ROOT }).stdout.toString().trim();
  const head = { commit: git(["rev-parse", "HEAD"]), dirty: git(["status", "--porcelain", "--untracked-files=no"]).split("\n").filter((l) => l).length };
  const actors = { shipped: { file: CITY_PLAYER_WEIGHTS, sha256: sha(CITY_PLAYER_WEIGHTS) }, candidate: { file: candidate, sha256: sha(candidate) } };
  console.log(`exam ${which}${values.quick ? " quick" : ""} at ${head.commit.slice(0, 9)}${head.dirty ? ` (${head.dirty} files changed)` : ""}; shipped ${actors.shipped.sha256.slice(0, 8)}, candidate ${actors.candidate.sha256.slice(0, 8)}; load ${load()}`);
  const sets = examSets(which, !!values.quick);
  const card: Record<string, unknown> = {};
  const md: string[] = ["# City player exam", ""];
  if (held) md.push(`**${loud}**`, "");
  md.push(`Set ${which}${values.quick ? " (quick)" : ""}, at ${head.commit.slice(0, 9)}${head.dirty ? ` with ${head.dirty} tracked files changed` : ""}. Shipped ${actors.shipped.sha256.slice(0, 12)}, candidate ${actors.candidate.sha256.slice(0, 12)} (${candidate}).`, "",
    "Hand is the look-ahead pilot (FlightSuitPolicy off). Shipped and candidate fly the city-player policy with their own weights. Touchdowns are banded by vertical speed: soft to 4 m/s, hard to 12, unsafe beyond, whoever made them.", "");

  for (const set of sets) {
    const t0 = performance.now();
    const slug = set.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    console.log(`${set.name}...`);
    if (set.kind === "lab") {
      const common = ["--craft", "suit", "--families", set.family, "--scenes", String(set.scenes), "--first", String(set.first), "--workers", values.workers!];
      const a = join(out, `${slug}.json`), b = join(out, `${slug}-candidate.json`);
      await run([join(TOOLS, "audit.ts"), ...common, "--modes", "pilot,city-player", "--out", a], join(logs, `${slug}.log`));
      await run([join(TOOLS, "audit.ts"), ...common, "--modes", "city-player", "--city-weights", candidate, "--out", b], join(logs, `${slug}-candidate.log`));
      const ra = JSON.parse(readFileSync(a, "utf8")) as Audit & Record<string, Played[]>, rb = JSON.parse(readFileSync(b, "utf8")) as Record<string, Played[]>;
      const plays: Record<Pilot, Played[]> = { hand: ra.pilot, shipped: ra["city-player"]!, candidate: rb["city-player"]! };
      const rows = labRows(plays);
      const maps = Object.fromEntries(PILOTS.map((who) => [who, new Map(counted(plays[who]).map((p) => [key(p), p]))])) as Record<Pilot, Map<string, Played>>;
      const vs = {
        shippedVsHand: versusSeeds(maps.shipped, maps.hand, (p) => p.arrived), candidateVsHand: versusSeeds(maps.candidate, maps.hand, (p) => p.arrived),
        candidateVsShipped: versusSeeds(maps.candidate, maps.shipped, (p) => p.arrived),
      };
      const seeds = [...maps.hand.keys()].map((k) => ({ seed: Number(seedOf(k)), ...Object.fromEntries(PILOTS.map((who) => [who, maps[who].has(k) ? outcome(maps[who].get(k)!) : null])) }));
      card[set.name] = { kind: "lab", family: set.family, first: set.first, scenes: set.scenes, routes: rows.hand.scenes, rows, versus: vs, seeds };
      md.push(`## ${set.name}`, "", `\`${set.family}\` seeds ${set.first} to ${set.first + set.scenes - 1}: ${rows.hand.scenes} with a way to fly.`, "", labTable(rows), "", ...versusLines(vs), "");
    } else {
      const by = {} as Record<Pilot, Map<string, ReviewOutcome>>;
      let cost: Record<string, number | null> = {};
      for (const [who, file] of [["shipped", CITY_PLAYER_WEIGHTS], ["candidate", candidate]] as const) {
        const dir = join(out, "review", `${slug}-${who}`);
        await run([join(TOOLS, "city-player-review.ts"), ...set.args, "--hand", "--any-takeoff", "--new", file, "--out", dir], join(logs, `${slug}-${who}.log`));
        const sc = JSON.parse(readFileSync(join(dir, "scorecard.json"), "utf8")) as ReviewCard;
        by[who] = new Map(sc.rows.map((r) => [`${r.family}/${r.seed}`, r.candidate!]));
        if (who === "shipped") by.hand = new Map(sc.rows.map((r) => [`${r.family}/${r.seed}`, r.hand!]));
        cost[who] = sc.cost?.candidate?.medianMicroseconds ?? null;
      }
      const rows = reviewRows(by);
      const vs = {
        shippedVsHand: versusSeeds(by.shipped, by.hand, (o) => o.clean), candidateVsHand: versusSeeds(by.candidate, by.hand, (o) => o.clean),
        candidateVsShipped: versusSeeds(by.candidate, by.shipped, (o) => o.clean),
      };
      const families = [...new Set([...by.hand.keys()].map((k) => k.slice(0, k.lastIndexOf("/"))))];
      const perFamily = Object.fromEntries(families.map((f) => [f, Object.fromEntries(PILOTS.map((who) => [who, [...by[who]].filter(([k, o]) => k.startsWith(`${f}/`) && o.clean).length]))]));
      const seeds = [...by.hand.keys()].map((k) => ({ family: k.slice(0, k.lastIndexOf("/")), seed: Number(seedOf(k)), ...Object.fromEntries(PILOTS.map((who) => [who, { clean: by[who].get(k)!.clean, reason: by[who].get(k)!.reason, ticks: by[who].get(k)!.ticks }])) }));
      card[set.name] = { kind: "review", args: set.args, rows, perFamily, decisionMicroseconds: cost, versus: { shippedVsHand: count(vs.shippedVsHand), candidateVsHand: count(vs.candidateVsHand), candidateVsShipped: vs.candidateVsShipped }, seeds };
      md.push(`## ${set.name}`, "", `tools/flight/city-player-review.ts ${set.args.join(" ")} --hand --any-takeoff: a clean finish has no wall contact and no hard landing; any leaving of the ground counts as a takeoff for every pilot.`, "",
        reviewTable(rows), "", familyTable(perFamily, families), "",
        `- shipped against hand: gained ${vs.shippedVsHand.gained.length}, lost ${vs.shippedVsHand.lost.length}`,
        `- candidate against hand: gained ${vs.candidateVsHand.gained.length}, lost ${vs.candidateVsHand.lost.length}`,
        `- candidate against shipped: gained ${vs.candidateVsShipped.gained.length}, lost ${vs.candidateVsShipped.lost.length}${vs.candidateVsShipped.lost.length ? ` (${vs.candidateVsShipped.lost.slice(0, 20).join(", ")}${vs.candidateVsShipped.lost.length > 20 ? ", ..." : ""})` : ""}`,
        `- decision µs, median: shipped ${cost.shipped?.toFixed(1) ?? "-"}, candidate ${cost.candidate?.toFixed(1) ?? "-"}`, "");
    }
    times[set.name] = r1((performance.now() - t0) / 1000);
    console.log(`  ${times[set.name]} s`);
  }

  if (!values.quick && !values["no-cost"]) {
    const t0 = performance.now(), costs: Cost[] = [];
    console.log("cost...");
    for (const flyers of [8, 32]) for (const who of PILOTS) {
      const args = [join(TOOLS, "bench.ts"), "--family", "slalom", "--flyers", String(flyers), "--seconds", "20", "--policy", who === "hand" ? "off" : "city-player", ...(who === "candidate" ? ["--city-weights", candidate] : [])];
      const before = load();
      const text = await run(args, join(logs, `bench-${who}-${flyers}.log`), "2");
      const r = JSON.parse(text.trim().split("\n").filter((l) => l.startsWith("{")).at(-1)!) as { median: number; mean: number; p95: number; p99: number };
      costs.push({ pilot: who, flyers, median: r.median, mean: r.mean, p95: r.p95, p99: r.p99, load: [before, load()] });
    }
    card.cost = costs;
    times.cost = r1((performance.now() - t0) / 1000);
    md.push("## Cost", "", "`taskset -c 2 bun tools/flight/bench.ts --family slalom --seconds 20 --flyers N --policy P`: the flight part of a tick, ms. The bar is a median of 0.15 ms or less for eight.", "",
      "| Pilot | Flyers | Median | Mean | p95 | p99 | Load before, after |", "| --- | ---: | ---: | ---: | ---: | ---: | --- |",
      ...costs.map((c) => `| ${c.pilot} | ${c.flyers} | ${c.median.toFixed(3)} | ${c.mean.toFixed(3)} | ${c.p95.toFixed(3)} | ${c.p99.toFixed(3)} | ${c.load[0]}, ${c.load[1]} |`), "");
  }

  if (values.film) {
    const t0 = performance.now(), dir = resolve(values.film);
    card.films = await film(dir, candidate);
    times.film = r1((performance.now() - t0) / 1000);
    md.push("## Films", "", `Sheets of three fixed Miami routes for each pilot in ${dir} (tools/flight/sheet.py: the way from above and from the side, pace, height, reserve, jet mode and keys against time).`,
      "A film in the client (tools/flight/trip.ts city acts) needs a client built from this branch, and \`flyer city\` cannot stage the city player yet; the exam does not build one.", "",
      ...Object.entries(card.films as Record<string, string[]>).map(([k, v]) => `- ${k}: ${v.map((f) => f.slice(dir.length + 1)).join(", ")}`), "");
  }

  times.all = r1((performance.now() - began) / 1000);
  md.push("## Run", "", ...Object.entries(times).map(([k, v]) => `- ${k}: ${v} s`), "", "Per-seed outcomes, rows and lists in full: [scorecard.json](./scorecard.json).", "");
  if (held) md.push(`**${loud}**`, "");
  writeFileSync(join(out, "scorecard.json"), JSON.stringify({ set: which, quick: !!values.quick, head, actors, times, sets: card }, null, 1));
  writeFileSync(join(out, "scorecard.md"), md.join("\n"));
  console.log(md.join("\n"));
  if (held) console.log(`\n${loud}\n`);
  console.log(join(out, "scorecard.md"));
}

const count = (v: { gained: string[]; lost: string[] }) => ({ gained: v.gained.length, lost: v.lost.length });

/** The fixed routes filmed: Miami city seeds with a moved landing, a threat and a quarry. */
export const FILMED = { landing: 5, threat: 2, quarry: 4 } as const;

/** Each fixed route played by each pilot with its sheet kept, drawn by sheet.py into `dir`: the pictures, by route. */
async function film(dir: string, candidate: string): Promise<Record<string, string[]>> {
  const { LABS } = await import("./crafts.ts");
  const { LAB_SHEET } = await import("./sheet.ts");
  const { LAB_WEIGHTS } = await import("./lab.ts");
  mkdirSync(dir, { recursive: true });
  const out: Record<string, string[]> = {};
  LAB_SHEET.on = true;
  try {
    for (const [what, seed] of Object.entries(FILMED)) {
      const files: string[] = [];
      for (const who of PILOTS) {
        LAB_WEIGHTS.city = who === "candidate" ? candidate : "";
        LAB_SHEET.last = null;
        const p = LABS.suit!.play("city", seed, who === "hand" ? "pilot" : ("city-player" as Played["mode"]));
        if (!LAB_SHEET.last) continue;
        const file = join(dir, `${what}-${seed}-${who}.json`);
        writeFileSync(file, JSON.stringify(LAB_SHEET.last));
        files.push(file);
        console.log(`  film ${what} ${seed} ${who}: ${p.arrived ? `arrived ${p.seconds.toFixed(1)} s` : "did not arrive"}`);
      }
      const drawn = Bun.spawnSync(["python3", join(TOOLS, "sheet.py"), ...files], { stdout: "inherit", stderr: "inherit" });
      if (drawn.exitCode !== 0) throw new Error("sheet.py failed");
      out[`${what} ${seed}`] = files.map((f) => f.replace(/\.json$/, ".png"));
    }
  } finally {
    LAB_SHEET.on = false;
    LAB_WEIGHTS.city = "";
  }
  return out;
}

function labTable(rows: Record<Pilot, LabRow>): string {
  const h = rows.hand;
  const lines = [
    `| Pilot | Arrived | Past middle | Gates | s on ${h.sharedN} shared | Falls | Walls | Hard | Unsafe | Empty s | View jerk | Contacts (old) | Soft | Rests | Refuel s | Idle s |`,
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const who of PILOTS) {
    const r = rows[who];
    lines.push(`| ${who} | ${r.arrived}/${r.scenes} | ${r.middle ?? "-"} | ${r.gates}/${r.of} | ${r.shared === r.shared ? r.shared.toFixed(1) : "-"} | ${r.falls} | ${r.walls} | ${r.hard} | ${r.unsafe} | ${r.empty.toFixed(1)} | ${r.jerk} | ${r.contacts} | ${r.soft} | ${r.rests} | ${r.refuel.toFixed(0)} | ${r.idle.toFixed(0)} |`);
  }
  lines.push("", "The old contacts sorted: " + PILOTS.map((who) => `${who} ${rows[who].contacts} = ${rows[who].counted[0]} walls + ${rows[who].counted[1]} touchdowns (${rows[who].counted[2]} of them rests)`).join("; ") + ".");
  return lines.join("\n");
}

function versusLines(vs: Record<string, { gained: string[]; lost: string[] }>): string[] {
  const list = (v: string[]) => (v.length ? ` (${v.map(seedOf).join(" ")})` : "");
  const name: Record<string, string> = { shippedVsHand: "shipped against hand", candidateVsHand: "candidate against hand", candidateVsShipped: "candidate against shipped" };
  return Object.entries(vs).map(([k, v]) => `- ${name[k]}: gained ${v.gained.length}${list(v.gained)}, lost ${v.lost.length}${list(v.lost)}`);
}

function reviewTable(rows: Record<Pilot, ReviewRow>): string {
  const lines = [`| Pilot | Clean | Contacts | Hard landings | Median s on ${rows.hand.sharedN} all clean | Failures |`, "| --- | ---: | ---: | ---: | ---: | --- |"];
  for (const who of PILOTS) {
    const r = rows[who];
    lines.push(`| ${who} | ${r.clean}/${r.starts} | ${r.contacts} | ${r.hardLandings} | ${r.shared === r.shared ? r.shared.toFixed(2) : "-"} | ${Object.entries(r.failures).map(([k, v]) => `${k} ${v}`).join(", ")} |`);
  }
  return lines.join("\n");
}

function familyTable(per: Record<string, Record<string, number>>, families: string[]): string {
  return [`| Clean by family | ${families.join(" | ")} |`, `| --- |${families.map(() => " ---: |").join("")}`,
    ...PILOTS.map((who) => `| ${who} | ${families.map((f) => per[f]![who]).join(" | ")} |`)].join("\n");
}

if (import.meta.main) await main();
