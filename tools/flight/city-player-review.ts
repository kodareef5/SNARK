// bun tools/flight/city-player-review.ts --new actor.json --set dev|confirm --out var/flight/city-review [--film comparison.mp4]
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { weightBytes } from "../../server/weight-file.ts";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { TICK_RATE } from "../../shared/coords.ts";
import { BodyKeys } from "../../shared/flight/body.ts";
import { CITY_PLAYER_LAYOUT, CityPlayer, newTold, readCityNet } from "../../shared/flight/suit-city-player.ts";
import { tellCourse, type AnyCourse } from "../learn/city-env.ts";
import { NATIVE_LAYOUT, NativePlayer } from "../../shared/flight/suit-native.ts";
import { readNet, type Layout, type Net } from "../../shared/learn/net.ts";
import { CityCourse, CITY_FAMILIES, type CityFamily } from "../learn/city-course.ts";
import { writeMap, type MapData } from "../../shared/world/mapfile.ts";
import { NativeCourse, type NativeBuilding } from "../learn/native-course.ts";
import { flightPose } from "./native-replay.ts";
import { HandPlayer } from "./hand-player.ts";

const OLD_HASH = "4b78896353a209a3eb251641509ec729d495f82a2d4cd817d7e727189fe7159e";
const ORIGINAL = ["straight", "off", "onto", "across", "around"] as const;
const FAMILIES = [...ORIGINAL, ...CITY_FAMILIES] as const;
const TITLES: Record<CityFamily, string> = {
  approach: "Airborne approach", rooftops: "Rooftop landing", streets: "Street crossing", courier: "Courier route",
};
type Family = typeof FAMILIES[number];
type Cohort = "dev" | "confirm";
type Course = Pick<NativeCourse, "body" | "world" | "goal" | "radius" | "done" | "success" | "reason" | "ticks" | "contacts" | "hardLandings" | "step"> & {
  legCount?: number; completedLegs?: number; clearances?: number; goalKind?: string;
  buildings?: readonly NativeBuilding[]; lane?: string; crossedSide?: string | null;
};
type Point = { x: number; y: number; z: number };

export function cityReviewSeeds(family: Family, cohort: Cohort): number[] {
  const start = (cohort === "dev" ? 51000001 : 61000001) + 1000 * FAMILIES.indexOf(family);
  return Array.from({ length: 256 }, (_, offset) => start + offset);
}

export function readActor(path: string, layout: Layout) {
  const source = weightBytes(path);
  const raw = JSON.parse(source.toString("utf8"));
  // A city player's weights may be of its narrow layout or its wide one, as the game reads them.
  const net = layout === CITY_PLAYER_LAYOUT ? readCityNet(raw) : readNet(raw, layout);
  if (typeof net === "string") throw Error(path + ": " + net);
  const parameters = net.weights.reduce((total, w, i) => total + w.length + net.biases[i]!.length, 0);
  return { net, metadata: { sha256: createHash("sha256").update(source).digest("hex"), bytes: source.length, parameters, layers: net.sizes } };
}

type Outcome = {
  clean: boolean; reason: string; ticks: number; contacts: number; hardLandings: number; decisions: number;
  completedLegs: number; legCount: number; meters: number; directMeters: number; efficiency: number; buttonChanges: number;
  lane: string | null; crossedSide: string | null; clearances: number;
};

type Pair = { family: string; seed: number; slice?: string; start?: Point; firstGoal?: Point; layoutSha256?: string; previous: Outcome; candidate?: Outcome; hand?: Outcome };

const metersBetween = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
const point = (p: Point) => ({ x: p.x, y: p.y, z: p.z });

export function districtReviewSeeds(familyIndex: number, cohort: Cohort, extended = false): number[] {
  if (extended) {
    if (cohort !== "dev") throw Error("extended district seeds are for development only");
    return Array.from({ length: 768 }, (_, offset) => 54000001 + familyIndex * 10000 + offset);
  }
  const first = cohort === "dev" ? 52000001 : 62000001;
  return Array.from({ length: 128 }, (_, i) => first + i).filter((_, i) => i % 3 === familyIndex);
}

export function districtRelaySeeds(cohort: Cohort, district: boolean, extended: boolean): number[] {
  if (cohort !== "dev" || !district || extended) throw Error("--relay-dev requires --district --set dev without --extended-dev");
  return Array.from({ length: 256 }, (_, offset) => 55000001 + offset);
}

interface Series {
  family: string; stage: number; seeds: number[]; title?: string; reset: (seed: number) => Course;
  geography?: () => { slice: string; map: MapData };
}

function proceduralSeries(cohort: Cohort): Series[] {
  const original = new NativeCourse(), city = new CityCourse();
  return FAMILIES.map((family, stage) => {
    const base = stage < ORIGINAL.length;
    return { family, stage, seeds: cityReviewSeeds(family, cohort), title: base ? undefined : TITLES[family as CityFamily],
      reset: (seed: number) => {
        if (base) {
          original.reset(stage, seed, stage === 4);
          return original;
        }
        city.reset(family as CityFamily, seed, 1);
        return city;
      },
    };
  });
}

async function districtSeries(cohort: Cohort, extended: boolean, relaySeeds?: number[]): Promise<Series[]> {
  const { DistrictCourse, DistrictRelay, DISTRICT_FAMILIES } = await import("../learn/district-course.ts");
  if (relaySeeds) {
    const relay = new DistrictRelay();
    return [{ family: "district-relay", stage: 0, title: "Las Vegas · Four-stop relay", seeds: relaySeeds,
      reset: seed => { relay.resetDevelopment(seed, 1, 4); return relay; },
      geography: () => ({ slice: relay.slice, map: relay.map }),
    }];
  }
  const course = new DistrictCourse();
  const place = cohort === "dev" ? "Las Vegas" : "San Francisco";
  const titles = ["Airborne approach", "Rooftop landing", "Street crossing"];
  return DISTRICT_FAMILIES.map((family, stage) => ({
    family, stage, title: place + " · " + titles[stage]!, seeds: districtReviewSeeds(stage, cohort, extended),
    reset: (seed: number) => { course.reset(family, seed, 1, cohort === "dev" ? "dev" : "final"); return course; },
    geography: () => ({ slice: course.slice, map: course.map }),
  }));
}

let anyTakeoff = false;

function flight(series: Series, seed: number, player: NativePlayer | CityPlayer | HandPlayer, times: number[], film: boolean) {
  const c = series.reset(seed), b = c.body;
  if (player instanceof HandPlayer) player.begin(c);
  const slice = series.geography?.().slice;
  const start = point(b), firstGoal = point(c.goal), firstRadius = c.radius;
  const legCount = c.legCount ?? 1;
  const layout = JSON.stringify([start, b.yaw, b.vx, b.vy, b.vz, b.grounded, firstGoal, c.radius, c.goalKind, slice ?? c.buildings, legCount]);
  const legStart = point(b);
  const goals = [point(c.goal)];
  const frame = (keys: BodyKeys) => ({ ...flightPose(c, keys), heightAboveTerrain: b.y - c.world.hf.heightAt(b.x, b.z),
    leg: Math.min((c.completedLegs ?? 0) + 1, legCount), goal: point(c.goal), radius: c.radius, goalKind: c.goalKind });
  const frames = film ? [frame(new BodyKeys())] : [];
  let pitch = 0, buttons = 0, buttonChanges = 0, traveled = 0, direct = 0, completed = 0;
  const told = newTold();
  let px = b.x, py = b.y, pz = b.z;
  while (!c.done) {
    const before = player.decisions, clock = performance.now();
    // A city player is told each course's kind and next stop, as practice and the guard tell it.
    const keys = player.keys(c.world, b, player instanceof CityPlayer ? tellCourse(c as unknown as AnyCourse, told) : c.goal, pitch, c.ticks);
    if (player.decisions > before && before) times.push((performance.now() - clock) * 1000);
    if (keys.buttons !== buttons) buttonChanges++;
    buttons = keys.buttons;
    pitch = keys.pitch;
    c.step(keys);
    if (player instanceof HandPlayer) player.after(b, keys.buttons);
    // Review only: leaving the ground by any key counts as a takeoff, not only a jump press.
    if (anyTakeoff && !b.grounded) Object.assign(c, "tookOff" in c ? { tookOff: true } : { jumped: true });
    traveled += Math.hypot(b.x - px, b.y - py, b.z - pz);
    px = b.x;
    py = b.y;
    pz = b.z;
    const arrived = c.completedLegs ?? Number(c.success);
    if (arrived > completed || c.done) {
      direct += metersBetween(legStart, b);
      Object.assign(legStart, point(b));
      if (arrived > completed && !c.done) goals.push(point(c.goal));
      completed = arrived;
    }
    if (film) frames.push(frame(keys));
  }
  const result: Outcome = {
    clean: c.success && c.contacts === 0 && c.hardLandings === 0, reason: c.reason, ticks: c.ticks,
    contacts: c.contacts, hardLandings: c.hardLandings, decisions: player.decisions,
    completedLegs: completed, legCount, meters: traveled, directMeters: direct, efficiency: traveled > 0 ? direct / traveled : 0,
    buttonChanges, clearances: c.clearances ?? 0, lane: series.family === "around" ? c.lane! : null, crossedSide: c.crossedSide ?? null,
  };
  const clip = film ? {
    stage: series.stage, seed, title: series.title!, slice, tickRate: TICK_RATE, start, goal: firstGoal, radius: firstRadius,
    buildings: (c.buildings ?? []).map(v => ({ ...v })), goals, result, frames,
  } : null;
  return { layout, start, goals, result, clip };
}

function median(numbers: number[]): number | null {
  if (!numbers.length) return null;
  numbers.sort((a, b) => a - b);
  return (numbers[(numbers.length - 1) >> 1]! + numbers[numbers.length >> 1]!) / 2;
}

function rate95(clean: number, count: number) {
  if (!count) return null;
  const z = 1.959963984540054, p = clean / count;
  const center = (p + z * z / (2 * count)) / (1 + z * z / count);
  const half = z * Math.sqrt(p * (1 - p) / count + z * z / (4 * count * count)) / (1 + z * z / count);
  return [Math.max(0, center - half), Math.min(1, center + half)];
}

function totals(rows: Outcome[]) {
  const clean = rows.filter(r => r.clean), failures: Record<string, number> = {};
  for (const row of rows) if (!row.clean) failures[row.reason] = (failures[row.reason] ?? 0) + 1;
  const flanked = rows.filter(r => r.lane === "left" || r.lane === "right");
  return {
    attempts: rows.length, clean: clean.length, cleanRate: rows.length ? clean.length / rows.length : null,
    cleanRateWilson95: rate95(clean.length, rows.length), failures,
    legsCompleted: rows.reduce((n, r) => n + r.completedLegs, 0), legsOffered: rows.reduce((n, r) => n + r.legCount, 0),
    cleanMedianSeconds: median(clean.map(r => r.ticks / TICK_RATE)), cleanMedianPathMeters: median(clean.map(r => r.meters)),
    obstacleRowsCleared: rows.reduce((n, r) => n + r.clearances, 0),
    cleanMedianEfficiency: median(clean.map(r => r.efficiency)), cleanMedianButtonChanges: median(clean.map(r => r.buttonChanges)),
    ...(flanked.length ? { shortCrossings: flanked.filter(r => r.crossedSide === r.lane).length, flanked: flanked.length } : {}),
  };
}

export function summarizeCityPairs(rows: Pair[]) {
  const previous = totals(rows.map(r => r.previous));
  const matched = rows.filter((p): p is Pair & { candidate: Outcome } => p.candidate !== undefined);
  if (!matched.length) return { attempts: rows.length, previous };
  if (matched.length !== rows.length) throw Error("missing candidate attempt");
  const candidate = totals(matched.map(r => r.candidate));
  const both = matched.filter(r => r.previous.clean && r.candidate.clean);
  const oldOnly = previous.clean - both.length, newOnly = candidate.clean - both.length;
  const faster = both.filter(r => r.candidate.ticks < r.previous.ticks).length;
  const slower = both.filter(r => r.candidate.ticks > r.previous.ticks).length;
  return { attempts: rows.length, previous, candidate, paired: {
    bothClean: both.length, previousOnlyClean: oldOnly, candidateOnlyClean: newOnly, neitherClean: matched.length - newOnly - oldOnly - both.length,
    candidateWins: newOnly + faster, previousWins: oldOnly + slower, ties: matched.length - newOnly - oldOnly - faster - slower,
    sharedClean: {
      candidateFaster: faster, candidateSlower: slower, sameTicks: both.length - faster - slower,
      previousMedianSeconds: median(both.map(r => r.previous.ticks / TICK_RATE)), candidateMedianSeconds: median(both.map(r => r.candidate.ticks / TICK_RATE)),
      medianCandidateMinusPreviousSeconds: median(both.map(r => (r.candidate.ticks - r.previous.ticks) / TICK_RATE)),
      medianCandidateMinusPreviousMeters: median(both.map(r => r.candidate.meters - r.previous.meters)),
      previousMedianEfficiency: median(both.map(r => r.previous.efficiency)), candidateMedianEfficiency: median(both.map(r => r.candidate.efficiency)),
      medianCandidateMinusPreviousEfficiency: median(both.map(r => r.candidate.efficiency - r.previous.efficiency)),
    },
  } };
}

function decisionCost(times: number[]) {
  times.sort((a, b) => a - b);
  const quantile = (p: number) => times.length ? times[Math.floor((times.length - 1) * p)] : null;
  return { samples: times.length, medianMicroseconds: quantile(.5), p95Microseconds: quantile(.95), p99Microseconds: quantile(.99) };
}

function writeText(file: string, text: string) {
  const temp = file + "." + process.pid + ".tmp";
  writeFileSync(temp, text);
  renameSync(temp, file);
}

function writeJson(file: string, value: unknown) {
  writeText(file, JSON.stringify(value, null, 2) + "\n");
}

type Summary = ReturnType<typeof summarizeCityPairs>;

export function pairedTable(sets: readonly [string, Summary][]) {
  const secs = (v: number | null) => v == null ? "—" : v.toFixed(2);
  const lines = [
    "| Course | Starts | Previous clean | City clean | Only previous clean | Only city clean | Both clean | Previous time (s) | City time (s) |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const [name, s] of sets) {
    const p = s.paired, b = p?.sharedClean;
    lines.push("| " + [name, s.attempts, s.previous.clean, s.candidate?.clean ?? "—", p?.previousOnlyClean ?? "—",
      p?.candidateOnlyClean ?? "—", p?.bothClean ?? "—", secs(b?.previousMedianSeconds ?? null), secs(b?.candidateMedianSeconds ?? null)].join(" | ") + " |");
  }
  return lines.join("\n");
}

/** Review only: clean finishes of the three pilots and median seconds on starts all three finish cleanly. */
function handTable(families: string[], rows: Pair[], procedural: boolean) {
  const groups: [string, Pair[]][] = families.map(f => [f, rows.filter(r => r.family === f)]);
  if (procedural) groups.push(["Original skills", rows.filter(r => ORIGINAL.some(f => f === r.family))], ["City missions", rows.filter(r => CITY_FAMILIES.some(f => f === r.family))]);
  groups.push(["All starts", rows]);
  const secs = (v: number | null) => v == null ? "—" : v.toFixed(2);
  const lines = ["| Course | Starts | Native clean | City clean | Hand clean | All three clean | Native s | City s | Hand s | City and hand clean | City s | Hand s | Hand failures |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |"];
  for (const [name, list] of groups) {
    const all = list.filter(r => r.previous.clean && r.candidate!.clean && r.hand!.clean);
    const two = list.filter(r => r.candidate!.clean && r.hand!.clean);
    const fails: Record<string, number> = {};
    for (const r of list) if (!r.hand!.clean) fails[r.hand!.reason] = (fails[r.hand!.reason] ?? 0) + 1;
    const m = (l: Pair[], who: "previous" | "candidate" | "hand") => secs(median(l.map(r => r[who]!.ticks / TICK_RATE)));
    lines.push("| " + [name, list.length, list.filter(r => r.previous.clean).length, list.filter(r => r.candidate!.clean).length, list.filter(r => r.hand!.clean).length,
      all.length, m(all, "previous"), m(all, "candidate"), m(all, "hand"), two.length, m(two, "candidate"), m(two, "hand"),
      Object.entries(fails).map(([k, v]) => k + " " + v).join(", ")].join(" | ") + " |");
  }
  return lines.join("\n") + "\n";
}

type Clip = NonNullable<ReturnType<typeof flight>["clip"]>;

async function filmPairs(out: string, paired: { previous: Clip; candidate: Clip }[], film: string, assets: string, maps: Map<string, MapData>) {
  const { nativeScreen } = await import("./native-screen.ts");
  const work = mkdtempSync(join(tmpdir(), "city-player-"));
  try {
    const trace = { clips: paired };
    writeJson(join(work, "replay.json"), trace);
    writeJson(join(out, "replay.json"), trace);
    for (const pilot of ["previous", "candidate"] as const) {
      const clips = paired.map(c => c[pilot]);
      for (const slice of new Set(clips.map(c => c.slice))) {
        const subset = clips.filter(c => c.slice === slice);
        await nativeScreen(assets, subset, join(work, pilot), slice === undefined ? 4 : maps.get(slice)!);
      }
    }
    const render = Bun.spawn(["python3", join(import.meta.dir, "city-player-film.py"), join(work, "replay.json"), work, film], { stdout: "inherit", stderr: "inherit" });
    if (await render.exited !== 0) throw Error("city player comparison encoding failed");
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

async function run() {
  const { values } = parseArgs({ options: {
    old: { type: "string", default: "server/flight-weights/suit-native.json" }, new: { type: "string" }, "old-only": { type: "boolean" },
    set: { type: "string", default: "dev" }, district: { type: "boolean" }, "extended-dev": { type: "boolean" }, "relay-dev": { type: "boolean" }, out: { type: "string" }, hand: { type: "boolean" }, "any-takeoff": { type: "boolean" }, film: { type: "string" }, assets: { type: "string" },
  } });
  const cohort = values.set;
  anyTakeoff = !!values["any-takeoff"];
  if (cohort !== "dev" && cohort !== "confirm") throw Error("choose --set dev or confirm");
  const extended = !!values["extended-dev"];
  const relaySeeds = values["relay-dev"] ? districtRelaySeeds(cohort, !!values.district, extended) : undefined;
  if (extended && (!values.district || cohort !== "dev" || values.film)) throw Error("--extended-dev requires --district --set dev and a score-only run");
  if (values["old-only"] && (cohort !== "dev" || values.film || values.new)) throw Error("--old-only selects a standalone development score");
  if (!values["old-only"] && !values.new) throw Error("provide --new MODEL or --old-only");
  const old = readActor(values.old!, NATIVE_LAYOUT), next = values.new ? readActor(values.new, CITY_PLAYER_LAYOUT) : null;
  if (old.metadata.sha256 !== OLD_HASH) throw Error("the previous actor must be the frozen native player " + OLD_HASH);
  const rows: Pair[] = [], clips: { previous: Clip; candidate: Clip }[] = [];
  const oldTimes: number[] = [], newTimes: number[] = [];
  const familyCost: Record<string, { previous: ReturnType<typeof decisionCost>; candidate?: ReturnType<typeof decisionCost> }> = {};
  const series = values.district ? await districtSeries(cohort, extended, relaySeeds) : proceduralSeries(cohort);
  const out = resolve(values.out ?? "var/flight/city-player/" + (values.district ? "district-" : "") + cohort + (relaySeeds ? "-relay" : extended ? "-extended" : ""));
  const maps = new Map<string, MapData>();
  const slices: Record<string, { mapId: string; chunksX: number; chunksZ: number; serializedMapSha256: string }> = {};
  mkdirSync(out, { recursive: true });

  for (const course of series) {
    const { family, seeds } = course;
    const oldStart = oldTimes.length, newStart = newTimes.length;
    for (const [index, seed] of seeds.entries()) {
      const film = !!values.film && !!course.title && index === 0;
      const flyOld = () => flight(course, seed, new NativePlayer(old.net), oldTimes, film);
      const flyNew = (net: Net) => flight(course, seed, new CityPlayer(net), newTimes, film);
      const first = next && index % 2 === 1 ? flyNew(next.net) : null;
      const previous = flyOld(), candidate = first ?? (next ? flyNew(next.net) : null);
      if (candidate) {
        if (previous.layout !== candidate.layout || previous.goals.some((g, i) => i < candidate.goals.length && metersBetween(g, candidate.goals[i]!) > 1e-6)) {
          throw Error("the two players saw different courses for " + family + " " + seed);
        }
        if (previous.clip && candidate.clip) clips.push({ previous: previous.clip, candidate: candidate.clip });
      }
      const source = course.geography?.();
      if (source && !maps.has(source.slice)) {
        maps.set(source.slice, source.map);
        slices[source.slice] = { mapId: source.map.id, ...source.map.dims, serializedMapSha256: createHash("sha256").update(writeMap(source.map)).digest("hex") };
      }
      const layoutSha256 = createHash("sha256").update(previous.layout).digest("hex");
      const hand = values.hand ? flight(course, seed, new HandPlayer(), [], false) : null;
      if (hand && (hand.layout !== previous.layout || metersBetween(hand.goals[0]!, previous.goals[0]!) > 1e-6)) throw Error("the hand pilot saw a different course for " + family + " " + seed);
      rows.push({ family, seed, slice: source?.slice, start: previous.start, firstGoal: previous.goals[0], layoutSha256, previous: previous.result, candidate: candidate?.result, hand: hand?.result });
    }
    familyCost[family] = { previous: decisionCost(oldTimes.slice(oldStart)), candidate: next ? decisionCost(newTimes.slice(newStart)) : undefined };
    console.log(family, JSON.stringify(summarizeCityPairs(rows.filter(r => r.family === family))));
  }
  const score = {
    cohort, extendedDev: extended || undefined, benchmark: relaySeeds ? "district relay" : values.district ? "district transfer" : "procedural",
    casesPerFamily: relaySeeds?.length ?? (extended ? 768 : values.district ? undefined : 256), difficulty: 1, tickRate: TICK_RATE, previous: old.metadata, candidate: next?.metadata,
    rules: {
      clean: "Course success without wall contact or hard landing.",
      pairedWin: "A clean completion beats a failure. Between two clean completions fewer physics ticks wins. Two failures tie.",
      efficiency: "Sum of straight-line distances between actual leg endpoints divided by actual 3-D path length.",
      timing: "Wall time for observation, actor and controller on full decisions, excluding the first decision in every episode. Pilots alternate order by case.",
      film: "The first seed in each city family, independent of the outcome.",
    },
    seeds: Object.fromEntries(series.map(({ family, seeds }) => [family, { first: seeds[0], last: seeds.at(-1), count: seeds.length, stride: seeds[1]! - seeds[0]! }])),
    ...(values.district ? { slices } : { original: summarizeCityPairs(rows.filter(r => ORIGINAL.some(f => f === r.family))),
      city: summarizeCityPairs(rows.filter(r => CITY_FAMILIES.some(f => f === r.family))) }),
    distinctMissionSetups: new Set(rows.map(r => r.layoutSha256)).size, distinctSpawnPositions: new Set(rows.map(r => JSON.stringify(r.start))).size,
    overall: summarizeCityPairs(rows), families: Object.fromEntries(series.map(({ family }) => [family, summarizeCityPairs(rows.filter(r => r.family === family))])),
    cost: { previous: decisionCost(oldTimes), candidate: next ? decisionCost(newTimes) : undefined, families: familyCost }, rows,
  };
  writeJson(join(out, "scorecard.json"), score);
  if (values.hand) writeText(join(out, "hand.md"), handTable(series.map(s => s.family), rows, "original" in score));
  const groups: [string, Summary][] = Object.entries(score.families);
  if ("original" in score) groups.push(["Original skills", score.original], ["City missions", score.city]);
  if (groups.length > 1) groups.push(["All starts", score.overall]);
  const text = ["# City flight scorecard", "", (cohort === "confirm" ? "Frozen confirmation" : "Development review") + " · " + score.benchmark,
    "", "A clean finish completes the full course without wall contact or a hard landing. Times are medians on starts where both players finished cleanly.",
    "", pairedTable(groups), ""];
  if (relaySeeds && score.overall.candidate) {
    text.push("Across " + score.overall.previous.legsOffered + " assigned stops, the previous player reached " +
      score.overall.previous.legsCompleted + " and the city player reached " + score.overall.candidate.legsCompleted + ".", "");
  }
  if (score.overall.paired && score.cost.candidate) {
    const p = score.overall.paired, cost = score.cost;
    text.push("A clean finish wins against a failure. The faster player wins when both finish cleanly. The city player won " + p.candidateWins +
      " starts, the previous player won " + p.previousWins + ", and " + p.ties + " tied.", "",
      "The full decision took " + cost.previous.medianMicroseconds?.toFixed(1) + " µs median for the previous player and " +
      cost.candidate!.medianMicroseconds?.toFixed(1) + " µs for the city player. This includes sensing, inference and control decoding.", "");
  }
  text.push("[Full per-start outcomes, model hashes, failures and confidence intervals](./scorecard.json)", "");
  writeText(join(out, "scorecard.md"), text.join("\n"));
  if (values.film) {
    const assets = values.assets ?? (existsSync(".cache/flight/film-dist/assets/manifest.json") ? ".cache/flight/film-dist" : "client/dist");
    await filmPairs(out, clips, resolve(values.film), resolve(assets), maps);
  }
  console.log(join(out, "scorecard.json"));
}

if (import.meta.main) await run();
