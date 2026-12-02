// The first five courses keep their original rules. The city courses can change destination mid-flight.
import { BodyKeys } from "../../shared/flight/body.ts";
import { CITY_PLAYER_INPUTS, CITY_TOPS, CITY_WIDE_INPUTS, CITY_WIDE_LAYOUT, newTold, observeCityWide, pointTold, readCityNet, type CityTold } from "../../shared/flight/suit-city-player.ts";
import { forwardFast, type Net } from "../../shared/learn/net.ts";
import { weightBytes } from "../../server/weight-file.ts";
import { NATIVE_CONT, NATIVE_HEADS, NATIVE_TICKS, nativeKeys, rampedView } from "../../shared/flight/suit-native.ts";
import type { Rng } from "../../shared/rng.ts";
import { CITY_FAMILIES, CityCourse } from "./city-course.ts";
import { DistrictCourse, DistrictRelay, DISTRICT_FAMILIES, DISTRICT_RELAY_HOST_SEED, type DistrictSplit } from "./district-course.ts";
import { isDifficultDistrict } from "./district-practice.ts";
import type { Env, Episode, Spec, Stepped } from "./env.ts";
import { NativeCourse } from "./native-course.ts";
import { NATIVE_STAGES } from "./native-env.ts";
import { ROUTE_FAMILIES, RouteCourse } from "./route-course.ts";
import { CREATURE_FAMILIES, CreatureCourse } from "./creature-course.ts";
import { MISTAKES, RULES_FAMILIES, RULES_VARIANTS, RulesCourse, WALL_FAMILIES } from "./rules-course.ts";
import { TASKS } from "./rollout.ts";

export const CITY_TASKS = [...NATIVE_STAGES, ...CITY_FAMILIES] as const;
export const ALL_CITY_TASKS = [...CITY_TASKS, ...DISTRICT_FAMILIES] as const;
/** With the courses under the game's rules, which end only at arrival or the time limit. */
export const RULES_TASKS = [...ALL_CITY_TASKS, ...RULES_FAMILIES] as const;
/** With stretches and whole city routes, through real gates. */
export const ROUTE_TASKS = [...RULES_TASKS, ...ROUTE_FAMILIES] as const;
/** With dinosaurs met alone: fled in the open or among buildings, or caught. */
export const CREATURE_TASKS = [...ROUTE_TASKS, ...CREATURE_FAMILIES] as const;
/** With flights that begin on foot or low beside a building, and landings beside one. */
export const WALL_TASKS = [...CREATURE_TASKS, ...WALL_FAMILIES] as const;
export const CITY_TRAIN_FROM = 1_000_000, CITY_TRAIN_COUNT = 49_000_000;
// The critic alone also reads the seconds and metres left and the course.
export const CITY_CRITIC = 2 + WALL_TASKS.length;
const spec: Spec = { layout: CITY_WIDE_LAYOUT, fast: true, obs: CITY_WIDE_INPUTS, cont: NATIVE_CONT, heads: NATIVE_HEADS, critic: CITY_CRITIC };
export type AnyCourse = NativeCourse | CityCourse | DistrictCourse | DistrictRelay | RulesCourse | RouteCourse | CreatureCourse;

/** What the player is told on a course: a route tells its gate as the game does, the others a point or a landing. */
export function tellCourse(c: AnyCourse, out: CityTold): CityTold {
  if (c instanceof RouteCourse || c instanceof CreatureCourse) return Object.assign(out, c.told);
  const land = c instanceof NativeCourse ? c.stage !== 0 && c.stage !== 4 : c.goalKind === "land";
  pointTold(out, c.goal.x, c.goal.y, c.goal.z, land);
  const next = c instanceof CityCourse || c instanceof DistrictRelay ? c.nextStop() : null;
  if (next) {
    out.next = true;
    out.nextX = next.x; out.nextY = next.y; out.nextZ = next.z;
    out.nextLand = next.land;
  }
  return out;
}

export class CityEnv implements Env {
  readonly spec = spec;
  private readonly legacy = new NativeCourse();
  private readonly city = new CityCourse();
  private readonly district = new DistrictCourse();
  private readonly relay = new DistrictRelay();
  private readonly rules = new RulesCourse();
  private readonly routes = new RouteCourse();
  private readonly creatures = new CreatureCourse();
  private readonly told = newTold();
  private readonly last = new Float32Array(NATIVE_CONT);
  private lastPick = 0;
  private readonly applied = new Float32Array(NATIVE_CONT);
  private readonly from = new Float32Array(NATIVE_CONT);
  private readonly now = new Float32Array(NATIVE_CONT);
  private zeroWide = false;
  /** The player reads heights from the cached height map; a teacher, where one is named, decides on exact reads. */
  private tops = false;
  private teacher: Net | null = null;
  private readonly teacherObs = new Float32Array(CITY_WIDE_INPUTS);
  /** Costs on the change of the view rates, and of the move keys, from one decision to the next. */
  private viewCost = 0;
  private moveCost = 0;
  private mapSplit: Exclude<DistrictSplit, "final"> = "train";
  private timeCost = .008;
  course: AnyCourse = this.legacy;
  private readonly keys = new BodyKeys();
  private weights: number[] = [];
  private maximum = 1;
  private hard: readonly (readonly number[])[] = [];
  private hardShare = 0;
  private geometryShare = 0;
  private relayShare = 0;
  private level = 1;
  private stage = 0;
  private seed = 0;
  private pitch = 0;
  private lastButtons = -1;
  private n = 0;
  private ret = 0;

  constructor(config: Record<string, unknown>) { this.configure(config); }

  configure(config: Record<string, unknown>): void {
    const weights = config.mix ?? CITY_TASKS.map(() => 1);
    if (!Array.isArray(weights) || !([CITY_TASKS.length, ALL_CITY_TASKS.length, RULES_TASKS.length, ROUTE_TASKS.length, CREATURE_TASKS.length, WALL_TASKS.length] as number[]).includes(weights.length) || !weights.every(n => typeof n === "number" && Number.isFinite(n) && n >= 0)) throw Error("Invalid city course mix");
    const total = weights.reduce((a, b) => a + b, 0);
    if (!total) throw Error("Choose a city course");
    this.weights = weights.map(w => w / total);
    const level = config.difficulty ?? 1;
    if (typeof level !== "number" || !(level >= 0 && level <= 1)) throw Error("Invalid city difficulty");
    this.maximum = level;
    if (config.mapSplit !== undefined && config.mapSplit !== "train" && config.mapSplit !== "expanded" && config.mapSplit !== "wide" && config.mapSplit !== "dev") throw Error("Invalid training geography");
    this.mapSplit = config.mapSplit ?? "train";
    const cost = config.timeCost ?? .008;
    if (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0) throw Error("Invalid elapsed time cost");
    this.timeCost = cost;
    this.hard = Array.isArray(config.hard) ? config.hard : [];
    const share = config.hardShare ?? 0;
    if (typeof share !== "number" || !(share >= 0 && share <= 1)) throw Error("Invalid failure replay share");
    this.hardShare = share;
    const geometry = config.geometryShare ?? 0;
    if (typeof geometry !== "number" || !(geometry >= 0 && geometry <= 1)) throw Error("Invalid difficult district share");
    this.geometryShare = geometry;
    const relay = config.relayShare ?? 0;
    if (typeof relay !== "number" || !(relay >= 0 && relay <= 1)) throw Error("Invalid city relay share");
    if (relay && this.mapSplit !== "expanded" && this.mapSplit !== "wide") throw Error("City relays need an expanded training map");
    this.relayShare = relay;
    this.zeroWide = config.zeroWide === true;
    this.tops = config.tops === true;
    this.teacher = typeof config.teacher === "string" ? teacherNet(config.teacher) : null;
    const view = config.viewCost ?? 0, move = config.moveCost ?? 0;
    if (typeof view !== "number" || !(view >= 0) || typeof move !== "number" || !(move >= 0)) throw Error("Invalid change cost");
    this.viewCost = view;
    this.moveCost = move;
    const mistakes = config.mistakeScale ?? 1;
    if (typeof mistakes !== "number" || !(mistakes > 0)) throw Error("Invalid mistake cost");
    MISTAKES.scale = mistakes;
    const wall = config.wallScale ?? 1;
    if (typeof wall !== "number" || !(wall > 0)) throw Error("Invalid wall cost");
    MISTAKES.wall = wall;
    const touch = config.touchScale ?? 1;
    if (typeof touch !== "number" || !(touch > 0)) throw Error("Invalid touchdown cost");
    MISTAKES.touch = touch;
    const empty = config.emptyCost ?? 0;
    if (typeof empty !== "number" || !(empty >= 0)) throw Error("Invalid empty touchdown cost");
    MISTAKES.empty = empty;
  }

  reset(rng: Rng, seed?: number): void {
    this.seed = seed ?? CITY_TRAIN_FROM + rng.int(CITY_TRAIN_COUNT);
    let stage = 0, choice = rng.float();
    while (stage < this.weights.length - 1 && choice >= this.weights[stage]!) choice -= this.weights[stage++]!;
    this.stage = stage;
    const hard = this.hard[stage];
    const retry = seed === undefined && hard && hard.length > 0 && rng.float() < this.hardShare;
    if (retry) {
      this.seed = hard[rng.int(hard.length)]!;
      if (!Number.isInteger(this.seed) || this.seed < CITY_TRAIN_FROM || this.seed >= CITY_TRAIN_FROM + CITY_TRAIN_COUNT) throw Error("Failure replay seed outside training range");
    }
    this.level = retry || seed !== undefined || rng.float() < .62 ? this.maximum : this.maximum * rng.float();
    if (stage < NATIVE_STAGES.length) {
      this.legacy.reset(stage, this.seed, true);
      this.course = this.legacy;
    } else if (stage < CITY_TASKS.length) {
      this.city.reset(stage - NATIVE_STAGES.length, this.seed, this.level);
      this.course = this.city;
    } else if (stage >= CREATURE_TASKS.length) {
      if (this.mapSplit === "dev" && seed === undefined) throw Error("A development course needs an explicit seed");
      this.rules.reset(RULES_FAMILIES.length + stage - CREATURE_TASKS.length, this.seed, this.level, this.mapSplit === "dev" ? "dev" : "train");
      this.course = this.rules;
    } else if (stage >= ROUTE_TASKS.length) {
      if (this.mapSplit === "dev" && seed === undefined) throw Error("A development course needs an explicit seed");
      this.creatures.reset(stage - ROUTE_TASKS.length, this.seed, this.mapSplit === "dev" ? "dev" : "train");
      this.course = this.creatures;
    } else if (stage >= RULES_TASKS.length) {
      if (this.mapSplit === "dev" && seed === undefined) throw Error("A development course needs an explicit seed");
      this.routes.reset(stage - RULES_TASKS.length, this.seed, this.mapSplit === "dev" ? "dev" : "train");
      this.course = this.routes;
    } else if (stage >= ALL_CITY_TASKS.length) {
      if (this.mapSplit === "dev" && seed === undefined) throw Error("A development course needs an explicit seed");
      this.rules.reset(stage - ALL_CITY_TASKS.length, this.seed, this.level, this.mapSplit === "dev" ? "dev" : "train");
      this.course = this.rules;
    } else if (ALL_CITY_TASKS[stage] === "district-roof" && !retry && seed === undefined && this.relayShare > 0 && rng.float() < this.relayShare) {
      const split = this.mapSplit === "wide" ? "wide" : "expanded";
      if (this.seed === DISTRICT_RELAY_HOST_SEED) this.seed++;
      this.relay.reset(this.seed, this.level, split, 2 + Number(this.level > .35) + Number(this.level > .7));
      this.course = this.relay;
    } else {
      if (this.mapSplit === "dev" && seed === undefined) throw Error("A development course needs an explicit seed");
      const family = stage - CITY_TASKS.length;
      this.district.reset(family, this.seed, this.level, this.mapSplit);
      if (family > 0 && seed === undefined && !retry && this.geometryShare > 0 && rng.float() < this.geometryShare) {
        for (let draw = 1; draw < 6 && !isDifficultDistrict(this.district); draw++) {
          this.seed = CITY_TRAIN_FROM + rng.int(CITY_TRAIN_COUNT);
          this.district.reset(family, this.seed, this.level, this.mapSplit);
        }
      }
      this.course = this.district;
    }
    this.pitch = this.n = this.ret = this.lastPick = 0;
    this.last.fill(0);
    this.applied.fill(0);
    this.lastButtons = -1;
  }

  observe(out: Float32Array, critic: Float32Array, mask: Uint8Array): void {
    const c = this.course;
    CITY_TOPS.on = this.tops;
    observeCityWide(c.world, c.body, tellCourse(c, this.told), out, this.pitch, this.last, this.lastPick);
    // The A/B arm without the new inputs sees them as zero.
    if (this.zeroWide) out.fill(0, CITY_PLAYER_INPUTS, CITY_WIDE_INPUTS);
    mask.fill(1);
    if (critic.length < CITY_CRITIC) return;
    critic[0] = Math.max(0, Math.min(4, c.secondsLeft / 20));
    critic[1] = Math.min(4, c.distance / 100);
    for (let i = 0; i < WALL_TASKS.length; i++) critic[2 + i] = Number(i === this.stage);
  }

  /** The teacher's decision here, on exact reads: its continuous controls, then its likeliest buttons. */
  target(out: Float32Array): void {
    if (!this.teacher) return;
    const c = this.course;
    CITY_TOPS.on = false;
    observeCityWide(c.world, c.body, tellCourse(c, this.told), this.teacherObs, this.pitch, this.last, this.lastPick);
    CITY_TOPS.on = this.tops;
    const y = forwardFast(this.teacher, this.teacherObs);
    let pick = 0;
    for (let k = 0; k < NATIVE_CONT; k++) out[k] = y[k]!;
    for (let k = 1; k < 4; k++) if (y[NATIVE_CONT + k]! > y[NATIVE_CONT + pick]!) pick = k;
    out[NATIVE_CONT] = pick;
  }

  act(cont: Float32Array, picks: Int32Array): Stepped {
    const c = this.course, buttons = picks[0]!, leg = "leg" in c ? c.leg : 0;
    let reward = this.lastButtons >= 0 && this.lastButtons !== buttons ? -.035 : 0;
    // Only on the flights the game flies: the short courses stay precision drills.
    if (this.n > 0 && (this.viewCost || this.moveCost) && (c === this.rules || c === this.routes || c === this.creatures)) {
      const d = (k: number) => Math.max(-1, Math.min(1, cont[k]!)) - Math.max(-1, Math.min(1, this.last[k]!));
      reward -= this.viewCost * (d(2) ** 2 + d(3) ** 2) + this.moveCost * (d(0) ** 2 + d(1) ** 2);
    }
    this.lastButtons = this.lastPick = buttons;
    this.last.set(cont);
    // The view rates ramp from the last applied to this decision's across its held ticks, as the game's player does.
    this.from.set(this.applied);
    for (let t = 0; t < NATIVE_TICKS && !c.done; t++) {
      const held = rampedView(this.from, cont, t, this.now);
      this.applied.set(held);
      nativeKeys(c.body, this.pitch, held, buttons, this.keys);
      this.pitch = this.keys.pitch;
      reward += c === this.rules || c === this.routes || c === this.creatures ? c.step(this.keys) : c.step(this.keys) - this.timeCost;
      if ("leg" in c && c.leg !== leg) break;
    }
    if (c.done && !c.success && c !== this.rules && c !== this.routes && c !== this.creatures) reward -= 4;
    if (c === this.legacy && c.success && this.legacy.crossedSide === this.legacy.lane) reward += 5;
    this.n++;
    this.ret += reward;
    return { done: c.done, reward };
  }

  episode(): Episode {
    const c = this.course;
    if (c === this.creatures) {
      const m = c.meeting;
      return { stage: WALL_TASKS[this.stage]!, end: c.success ? "done" : c.reason, n: this.n, ret: this.ret,
        counts: { seed: this.seed, difficulty: 1, seconds: c.ticks / 30, ticks: c.ticks, distance: m.gap, threat: Number(m.threat),
          air: Number(m.opp.kind !== "stand" && m.opp.kind !== "walk" && m.opp.kind !== "stalk"), caught: Number(c.reason === "caught"),
          contacts: c.contacts, hard: c.hardLandings, unsafe: c.unsafeLandings, touchdowns: c.touchdowns,
          ground: c.groundTicks / 30, empty: c.emptyTicks / 30, boost: c.boostTicks / Math.max(1, c.airborneTicks),
          relay: 0, legs: Number(c.success), targets: 1, flank: 0, short: 0 } };
    }
    if (c === this.routes) {
      return { stage: ROUTE_TASKS[this.stage]!, end: c.success ? "done" : c.reason, n: this.n, ret: this.ret,
        counts: { seed: this.seed, route: c.seed, difficulty: 1, seconds: c.ticks / 30, ticks: c.ticks, distance: c.distance,
          contacts: c.contacts, hard: c.hardLandings, unsafe: c.unsafeLandings, touchdowns: c.touchdowns,
          ground: c.groundTicks / 30, empty: c.emptyTicks / 30, boost: c.boostTicks / Math.max(1, c.airborneTicks),
          moved: Number(c.moved), meet: Number(c.meet), threat: Number(c.meet && c.meeting.threat), met: Number(c.meet && c.success), relay: 0, legs: c.passed, targets: c.legCount, flank: 0, short: 0 } };
    }
    if (c === this.rules) {
      return { stage: WALL_TASKS[this.stage]!, end: c.success ? "done" : c.reason, n: this.n, ret: this.ret,
        counts: { seed: this.seed, difficulty: this.level, seconds: c.ticks / 30, ticks: c.ticks, distance: c.distance,
          start: c.startDistance, contacts: c.contacts, hard: c.hardLandings, unsafe: c.unsafeLandings, touchdowns: c.touchdowns,
          ground: c.groundTicks / 30, empty: c.emptyTicks / 30, boost: c.boostTicks / Math.max(1, c.airborneTicks),
          land: Number(c.goalKind === "land"), variant: RULES_VARIANTS.indexOf(c.variant), relay: 0, legs: Number(c.success), targets: 1, flank: 0, short: 0 } };
    }
    return { stage: ALL_CITY_TASKS[this.stage]!, end: c.success ? "done" : c.reason, n: this.n, ret: this.ret,
      counts: { seed: this.seed, difficulty: this.level, seconds: c.ticks / 30, ticks: c.ticks, distance: c.distance,
        contacts: c.contacts, hard: c.hardLandings, relay: Number(c === this.relay), legs: "completedLegs" in c ? c.completedLegs : Number(c.success),
        targets: "legCount" in c ? c.legCount : 1, flank: Number(c === this.legacy && this.legacy.lane !== "open"),
        short: Number(c === this.legacy && c.success && this.legacy.crossedSide === this.legacy.lane) } };
  }
}

const teachers = new Map<string, Net>();
function teacherNet(file: string): Net {
  let net = teachers.get(file);
  if (!net) {
    const read = readCityNet(JSON.parse(weightBytes(file).toString("utf8")));
    if (typeof read === "string") throw Error(file + ": " + read);
    teachers.set(file, (net = read));
  }
  return net;
}

TASKS["city-player"] = config => new CityEnv(config);
