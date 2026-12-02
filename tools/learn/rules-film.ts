// Films two city-player actors side by side on practice flights under the game's rules, in the city-player film's style.
//   bun tools/learn/rules-film.ts --old A.json.gz --new B.json --family up --seed 56000003 --title "Take off" --out film.mp4
// Several --seed values make chapters. --pick N flies dev seeds until N where the new actor arrives cleanly first.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { TICK_RATE } from "../../shared/coords.ts";
import { BodyKeys } from "../../shared/flight/body.ts";
import { CityPlayer, readCityNet } from "../../shared/flight/suit-city-player.ts";
import type { Net } from "../../shared/learn/net.ts";
import { JET_CAPACITY } from "../../shared/sim/character.ts";
import { weightBytes } from "../../server/weight-file.ts";
import { flightPose } from "../flight/native-replay.ts";
import { RULES_FAMILIES, RulesCourse, rulesDevSeed, WALL_FAMILIES, type RulesFamily } from "./rules-course.ts";
import { ROUTE_FAMILIES, RouteCourse, type RouteFamily } from "./route-course.ts";
import { CREATURE_FAMILIES, CreatureCourse, type CreatureFamily } from "./creature-course.ts";
import { tellCourse } from "./city-env.ts";
import { newTold } from "../../shared/flight/suit-city-player.ts";

type Family = RulesFamily | RouteFamily | CreatureFamily;
const FAMILIES = [...RULES_FAMILIES, ...ROUTE_FAMILIES, ...CREATURE_FAMILIES, ...WALL_FAMILIES];

const point = (p: { x: number; y: number; z: number }) => ({ x: p.x, y: p.y, z: p.z });

function actor(path: string): Net {
  const net = readCityNet(JSON.parse(weightBytes(path).toString("utf8")));
  if (typeof net === "string") throw Error(path + ": " + net);
  return net;
}

/** One flight of `net` from the course's start, with a pose a tick and the outcome. */
export function rulesFlight(family: Family, seed: number, net: Net, stage: number, title: string, ramp = false) {
  let c: RulesCourse | RouteCourse | CreatureCourse;
  if ((CREATURE_FAMILIES as readonly string[]).includes(family)) {
    const r = new CreatureCourse();
    r.reset(family as CreatureFamily, seed, "dev");
    c = r;
  } else if ((ROUTE_FAMILIES as readonly string[]).includes(family)) {
    const r = new RouteCourse();
    r.reset(family as RouteFamily, seed, "dev");
    c = r;
  } else {
    const r = new RulesCourse();
    r.reset(family as RulesFamily, seed, 1, "dev");
    c = r;
  }
  const b = c.body, player = new CityPlayer(net, ramp), start = point(b), told = newTold(), goals = [point(c.goal)];
  // A dinosaur is marked by the ring where it is; anything else by the goal told.
  const ring = () => {
    const m = c instanceof CreatureCourse ? c.meeting : c instanceof RouteCourse && c.meet ? c.meeting : null;
    return m ? { x: m.opp.x, y: m.opp.y + m.opp.h / 2 - .9, z: m.opp.z } : point(c.goal);
  };
  const frame = (keys: BodyKeys) => ({ ...flightPose(c, keys), heightAboveTerrain: b.y - c.world.hf.heightAt(b.x, b.z),
    leg: Math.min(c.completedLegs + 1, c instanceof RouteCourse ? c.legCount : 1), goal: ring(), radius: c.goalKind === "land" ? c.radius : 1.2,
    goalKind: c.goalKind, reserve: 1 - b.jetSpent / JET_CAPACITY });
  const frames = [frame(new BodyKeys())];
  let pitch = 0;
  while (!c.done) {
    const keys = player.keys(c.world, b, tellCourse(c, told), pitch, c.ticks);
    pitch = keys.pitch;
    c.step(keys);
    const g = goals[goals.length - 1]!;
    if (!(c instanceof CreatureCourse) && !(c instanceof RouteCourse && c.meet) && (g.x !== c.goal.x || g.z !== c.goal.z)) goals.push(point(c.goal));
    frames.push(frame(keys));
  }
  const result = { clean: c.success, reason: c.reason, ticks: c.ticks, contacts: c.contacts, hardLandings: c.hardLandings,
    legCount: c instanceof RouteCourse ? c.legCount : 1, touchdowns: c.touchdowns, ground: c.groundTicks / TICK_RATE, empty: c.emptyTicks / TICK_RATE };
  return { stage, seed, title, slice: c.slice, map: c.map ?? 9, variant: c instanceof RulesCourse ? c.variant : c.family, tickRate: TICK_RATE, start,
    goal: goals[0]!, radius: frames[0]!.radius, buildings: [], goals, result, frames };
}

/** Four gates or more, a mean of under 15 m apart. */
function closeGates(goals: readonly { x: number; z: number }[]): boolean {
  if (goals.length < 4) return false;
  let way = 0;
  for (let i = 1; i < goals.length; i++) way += Math.hypot(goals[i]!.x - goals[i - 1]!.x, goals[i]!.z - goals[i - 1]!.z);
  return way / (goals.length - 1) < 15;
}

/** The most reserve won back on the ground after a flight, as a share of a full one. */
function refilled(frames: readonly { reserve: number; grounded: boolean }[]): number {
  let low = Infinity, most = 0, flown = false;
  for (const f of frames) {
    flown ||= !f.grounded;
    if (!flown) continue;
    low = Math.min(low, f.reserve);
    if (f.grounded) most = Math.max(most, f.reserve - low);
  }
  return most;
}

async function main() {
  const { values } = parseArgs({ options: {
    old: { type: "string" }, new: { type: "string" }, family: { type: "string" }, seed: { type: "string", multiple: true },
    pick: { type: "string" }, variant: { type: "string" }, title: { type: "string" }, out: { type: "string" }, assets: { type: "string" },
    "min-seconds": { type: "string" }, contrast: { type: "boolean" }, refuel: { type: "boolean" }, close: { type: "boolean" },
    labels: { type: "string" }, style: { type: "string" },
  } });
  const family = values.family as Family;
  if (!FAMILIES.includes(family) || !values.old || !values.new || !values.out) throw Error("give --old --new --family --out");
  const older = actor(values.old), newer = actor(values.new), stage = FAMILIES.indexOf(family);
  const route = ROUTE_FAMILIES.indexOf(family as RouteFamily);
  const creature = CREATURE_FAMILIES.indexOf(family as CreatureFamily);
  const wall = WALL_FAMILIES.indexOf(family as typeof WALL_FAMILIES[number]);
  const devSeed = (i: number): number => wall >= 0 ? rulesDevSeed(RULES_FAMILIES.length + wall, i) : creature >= 0 ? 58_000_001 + creature * 10_000 + i : route >= 0 ? 57_000_001 + route * 10_000 + i : rulesDevSeed(stage, i);
  const title = values.title ?? family;
  let seeds = (values.seed ?? []).map(Number);
  if (values.pick) {
    // The first dev seeds of the wanted kind where the new actor arrives with no hard touchdown, as a showcase.
    const want = Number(values.pick), least = Number(values["min-seconds"] ?? 0);
    for (let i = 0; seeds.length < want && i < 2000; i++) {
      const seed = devSeed(i), f = rulesFlight(family, seed, newer, stage, title, values.style === "new" || values.style === "both");
      if (values.variant && f.variant !== values.variant) continue;
      if (!f.result.clean || f.result.hardLandings > 0 || f.result.ticks / TICK_RATE < least) continue;
      if (values.refuel && refilled(f.frames) < .3) continue;
      if (values.close && !closeGates(f.goals)) continue;
      if (values.contrast && rulesFlight(family, seed, older, stage, title, values.style === "both").result.clean) continue;
      seeds.push(seed);
    }
  }
  if (!seeds.length) throw Error("no seeds to film");
  // --style new ramps the new player's view as practice does since rung 4; both ramps both.
  const rampOld = values.style === "both", rampNew = values.style === "new" || rampOld;
  const pairs = seeds.map(seed => ({ previous: rulesFlight(family, seed, older, stage, title, rampOld), candidate: rulesFlight(family, seed, newer, stage, title, rampNew) }));
  for (const p of pairs) {
    for (const k of ["previous", "candidate"] as const) {
      const r = p[k].result;
      console.log(`${family} ${p[k].seed} ${p[k].variant} ${k}: ${r.reason} ${(r.ticks / TICK_RATE).toFixed(1)} s, contacts ${r.contacts}, hard ${r.hardLandings}, ground ${r.ground.toFixed(1)} s, empty ${r.empty.toFixed(1)} s`);
    }
  }
  const { nativeScreen } = await import("../flight/native-screen.ts");
  const assets = resolve(values.assets ?? "client/dist"), out = resolve(values.out);
  const work = mkdtempSync(join(resolve(".cache"), "rules-film-"));
  try {
    const strip = (c: ReturnType<typeof rulesFlight>) => { const { map: _, ...rest } = c; return rest; };
    writeFileSync(join(work, "replay.json"), JSON.stringify({ labels: values.labels?.split(","), clips: pairs.map(p => ({ previous: strip(p.previous), candidate: strip(p.candidate) })) }));
    for (const pilot of ["previous", "candidate"] as const) {
      for (const p of pairs) await nativeScreen(assets, [p[pilot]], join(work, pilot), p[pilot].map);
    }
    const render = Bun.spawn(["python3", resolve("tools/flight/city-player-film.py"), join(work, "replay.json"), work, out], { stdout: "inherit", stderr: "inherit" });
    if (await render.exited !== 0) throw Error("film encoding failed");
    console.log(out);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.main) await main();
