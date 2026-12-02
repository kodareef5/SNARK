// The learner sees the map and destination and holds its own player inputs for three physics ticks.
import { BodyKeys } from "../../shared/flight/body.ts";
import { NATIVE_CONT, NATIVE_HEADS, NATIVE_INPUTS, NATIVE_LAYOUT, NATIVE_TICKS, nativeKeys, observeNative } from "../../shared/flight/suit-native.ts";
import type { Rng } from "../../shared/rng.ts";
import { NativeCourse } from "./native-course.ts";
import type { Env, Episode, Spec, Stepped } from "./env.ts";
import { TASKS } from "./rollout.ts";

export const NATIVE_STAGES = ["straight", "off", "onto", "across", "around"] as const;
const SPEC: Spec = { layout: NATIVE_LAYOUT, obs: NATIVE_INPUTS, cont: NATIVE_CONT, heads: NATIVE_HEADS, critic: 0 };

export class NativeEnv implements Env {
  readonly spec = SPEC;
  readonly course = new NativeCourse();
  private readonly keys = new BodyKeys();
  private weights: number[] = [1, 0, 0, 0, 0];
  private urgency = 0;
  private switchCost = 0;
  private streets = false;
  private routeBonus = 0;
  private lastButtons = -1;
  private total = 0;
  private decisions = 0;
  private pitch = 0;

  constructor(config: Record<string, unknown>) {
    this.configure(config);
  }

  configure(config: Record<string, unknown>): void {
    const weights = config.mix ?? [1, 0, 0, 0, 0];
    if (!Array.isArray(weights) || weights.length !== NATIVE_STAGES.length ||
        !weights.every(w => typeof w === "number" && Number.isFinite(w) && w >= 0)) throw Error("expected five nonnegative native course weights");
    const sum = weights.reduce((a, b) => a + b, 0);
    if (!sum) throw Error("choose a native flight course");
    this.weights = weights.map(w => w / sum);
    this.streets = config.streets === true;
    this.urgency = config.polish ? 0.02 : 0;
    const switchCost = config.switchCost ?? 0;
    if (typeof switchCost !== "number" || !Number.isFinite(switchCost) || switchCost < 0) throw Error("invalid button switch cost");
    this.switchCost = switchCost;
    const routeBonus = config.routeBonus ?? 0;
    if (typeof routeBonus !== "number" || !Number.isFinite(routeBonus) || routeBonus < 0) throw Error("invalid short route bonus");
    this.routeBonus = routeBonus;
  }

  reset(rng: Rng, seed?: number): void {
    let choice = rng.float(), stage = 0;
    for (; stage < this.weights.length - 1; stage++) {
      choice -= this.weights[stage]!;
      if (choice < 0) break;
    }
    this.course.reset(stage, seed ?? 1 + rng.int(32768), this.streets);
    this.pitch = this.total = this.decisions = 0;
    this.lastButtons = -1;
  }

  observe(out: Float32Array, _critic: Float32Array, mask: Uint8Array): void {
    observeNative(this.course.world, this.course.body, this.course.goal, out, this.pitch);
    mask.fill(1);
  }

  act(cont: Float32Array, picks: Int32Array): Stepped {
    const course = this.course;
    const buttons = picks[0]!;
    let reward = this.lastButtons >= 0 && buttons !== this.lastButtons ? -this.switchCost : 0;
    this.lastButtons = buttons;
    for (let t = 0; t < NATIVE_TICKS && !course.done; t++) {
      nativeKeys(course.body, this.pitch, cont, buttons, this.keys);
      this.pitch = this.keys.pitch;
      reward += course.step(this.keys) - this.urgency;
    }
    if (course.success && course.crossedSide === course.lane) reward += this.routeBonus;
    this.decisions++;
    this.total += reward;
    return { reward, done: course.done };
  }

  episode(): Episode {
    const c = this.course;
    return { stage: NATIVE_STAGES[c.stage]!, ret: this.total, n: this.decisions, end: c.success ? "done" : "miss",
      counts: { seconds: c.ticks / 30, contacts: c.contacts, airborneTicks: c.airborneTicks, distance: c.distance,
        flank: Number(c.lane !== "open"), short: Number(c.success && c.crossedSide === c.lane),
        left: Number(c.lane === "left"), shortLeft: Number(c.success && c.lane === "left" && c.crossedSide === c.lane) } };
  }
}

TASKS.native = config => new NativeEnv(config);
