// The learned player sees its destination, body and surroundings and holds ordinary player input between decisions.
import { YAW_UNITS } from "../coords.ts";
import { forwardFast, type Layout, type Net } from "../learn/net.ts";
import { PITCH_LIMIT } from "../net/protocol.ts";
import { BTN_JUMP, BTN_SPRINT, JET_BOOST, JET_CAPACITY, JET_HOVER, JET_LIFT, STAMINA_UNITS, type Body } from "../sim/character.ts";
import { SUIT_STEP_DEFAULT } from "../sim/suit-params.ts";
import type { CollisionWorld } from "../world/collide.ts";
import { castWorld, rayHit } from "../world/ray.ts";
import { BodyKeys } from "./body.ts";

export const NATIVE_TICKS = 3;
export const NATIVE_CONT = 4;
export const NATIVE_HEADS = [4] as const;
export const NATIVE_LAYOUT: Layout = {
  name: "suit-native",
  inputs: [["destination", 6], ["body", 17], ["heights", 25], ["clearance", 8]],
  outputs: [["moveX", 1], ["moveZ", 1], ["yawRate", 1], ["pitchRate", 1], ["jumpSprint", 4]],
};
export const NATIVE_INPUTS = NATIVE_LAYOUT.inputs.reduce((sum, group) => sum + group[1], 0);
export interface NativeGoal { x: number; y: number; z: number }

const GRID = [-12, -4, 0, 4, 12];
export const NATIVE_RAY_REACH = 20;
const DIAGONAL = Math.SQRT1_2;
export const NATIVE_RAY_AHEAD = [1, DIAGONAL, 0, -DIAGONAL, -1, -DIAGONAL, 0, DIAGONAL] as const;
export const NATIVE_RAY_SIDE = [0, DIAGONAL, 1, DIAGONAL, 0, -DIAGONAL, -1, -DIAGONAL] as const;
const TURN = YAW_UNITS / 48;
const BUTTONS = [0, BTN_JUMP, BTN_SPRINT, BTN_JUMP | BTN_SPRINT];
const unit = (v: number): number => Math.max(-1, Math.min(1, v));

/** The uppermost solid surface at a map sample, including roofs, trees and rocks. */
export function nativeSurface(w: CollisionWorld, x: number, z: number): number {
  const ground = w.hf.heightAt(x, z);
  const top = Math.max(w.structs.topIn(x, z, x, z), w.nodes?.topIn(x, z, x, z) ?? -Infinity);
  if (top <= ground) return ground;
  const from = top + 0.1;
  return castWorld(w, x, from, z, 0, -1, 0, from - ground + 0.1, true) ? from - rayHit.t : ground;
}

/** Positions refer to the feet. The lateral axis points along positive moveX, the forward axis along positive moveZ. */
export function observeNative(w: CollisionWorld, b: Body, goal: NativeGoal, out: Float32Array, pitch = 0, surface = nativeSurface): void {
  const yaw = b.yaw * (2 * Math.PI / YAW_UNITS), sx = Math.sin(yaw), cz = Math.cos(yaw);
  const dx = goal.x - b.x, dz = goal.z - b.z, dy = goal.y - b.y;
  const side = -cz * dx + sx * dz, ahead = sx * dx + cz * dz, level = Math.hypot(side, ahead);
  let i = 0;
  out[i++] = unit(side / 32);
  out[i++] = unit(ahead / 32);
  out[i++] = unit(dy / 12);
  out[i++] = side / Math.max(1, level);
  out[i++] = ahead / Math.max(1, level);
  out[i++] = unit(Math.hypot(level, dy) / 32);
  out[i++] = unit((-cz * b.vx + sx * b.vz) / 18);
  out[i++] = unit((sx * b.vx + cz * b.vz) / 18);
  out[i++] = unit(b.vy / 12);
  out[i++] = pitch / PITCH_LIMIT;
  out[i++] = Number(b.grounded);
  out[i++] = 1 - b.jetSpent / JET_CAPACITY;
  out[i++] = Number(b.jetThrust === JET_LIFT);
  out[i++] = Number(b.jetThrust === JET_HOVER);
  out[i++] = Number(b.jetThrust === JET_BOOST);
  out[i++] = Number(b.jetThrust > JET_BOOST);
  out[i++] = Number((b.jetKeys & BTN_JUMP) !== 0);
  out[i++] = Number((b.jetKeys & BTN_SPRINT) !== 0);
  out[i++] = unit(b.jetJumpTap / SUIT_STEP_DEFAULT.tapTicks);
  out[i++] = unit(b.jetRecovery / 30);
  out[i++] = b.jetArmed;
  out[i++] = b.jetCoast / 2;
  out[i++] = unit(b.stamina / Math.max(1, b.staminaMax * STAMINA_UNITS));
  for (const f of GRID) for (const l of GRID) {
    out[i++] = unit((surface(w, b.x + f * sx - l * cz, b.z + f * cz + l * sx) - b.y) / 12);
  }
  for (let ray = 0; ray < NATIVE_RAY_AHEAD.length; ray++) {
    const f = NATIVE_RAY_AHEAD[ray]!, l = NATIVE_RAY_SIDE[ray]!;
    out[i++] = castWorld(w, b.x, b.y + 1, b.z, f * sx - l * cz, 0, f * cz + l * sx, NATIVE_RAY_REACH, true) ? rayHit.t / NATIVE_RAY_REACH : 1;
  }
}

/** Applies a held action for one physics tick. The game's step detects presses, releases and legal thrust. */
export function nativeKeys(b: Body, pitch: number, cont: ArrayLike<number>, buttonsIndex: number, out: BodyKeys, turnLimit = 0): BodyKeys {
  const rate = turnLimit > 0 ? Math.min(TURN, turnLimit) : TURN;
  out.moveX = Math.round(127 * unit(cont[0]!));
  out.moveZ = Math.round(127 * unit(cont[1]!));
  out.yaw = (b.yaw + Math.round(rate * unit(cont[2]!))) & 0xffff;
  out.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, pitch + Math.round(rate * unit(cont[3]!))));
  out.buttons = BUTTONS[buttonsIndex] ?? 0;
  return out;
}

/**
 * The view rates of held tick `k` of a decision, ramped from the rates last applied to the decision's own by its last
 * tick (moves and buttons are held as decided). Writes the controls for that tick into `out`.
 */
export function rampedView(from: ArrayLike<number>, to: ArrayLike<number>, k: number, out: Float32Array): Float32Array {
  const f = Math.min(1, (k + 1) / NATIVE_TICKS);
  out[0] = to[0]!;
  out[1] = to[1]!;
  out[2] = from[2]! + (to[2]! - from[2]!) * f;
  out[3] = from[3]! + (to[3]! - from[3]!) * f;
  return out;
}

export class NativePlayer {
  private readonly obs: Float32Array;
  private readonly observe: typeof observeNative;
  /** Whether the view rates are ramped across a decision's held ticks (and it decides again by gate), and the rates last applied. */
  private readonly ramp: boolean;
  private readonly applied = new Float32Array(NATIVE_CONT);
  private readonly from = new Float32Array(NATIVE_CONT);
  private readonly now = new Float32Array(NATIVE_CONT);
  private gate = -1;
  /** The held decision: also the last action, which a wide city player reads. */
  readonly cont = new Float32Array(NATIVE_CONT);
  private readonly held = new BodyKeys();
  buttons = 0;
  private last = -Infinity;
  private due = -Infinity;
  private readonly goal = { x: NaN, y: NaN, z: NaN };
  decisions = 0;
  /** The share of the last decision's turn kept in the next, 0 to 1: a steadier view, a little later to turn. */
  ease = 0;

  readonly net: Net;

  constructor(net: Net, observe = observeNative, ramp = false) {
    this.net = net;
    this.obs = new Float32Array(net.sizes[0]!);
    this.observe = observe;
    this.ramp = ramp;
  }

  /**
   * The keys for `tick`. It decides again when its hold ends, after a gap, or when it is told another goal: by the goal's
   * `gate` where one is given (a body followed moves its point every tick), else by the point.
   */
  keys(w: CollisionWorld, b: Body, goal: NativeGoal & { gate?: number }, pitch: number, tick: number, turnLimit = 0): BodyKeys {
    const other = this.ramp && goal.gate !== undefined ? goal.gate !== this.gate : this.goal.x !== goal.x || this.goal.y !== goal.y || this.goal.z !== goal.z;
    if (tick >= this.due || tick !== this.last + 1 || other) {
      if (tick !== this.last + 1) {
        this.applied.fill(0);
        this.cont.fill(0);
      }
      this.from.set(this.applied);
      this.observe(w, b, goal, this.obs, pitch);
      const action = forwardFast(this.net, this.obs);
      // The first two are the stick, the others the view's turn.
      for (let i = 0; i < NATIVE_CONT; i++) this.cont[i] = i < 2 ? action[i]! : this.cont[i]! * this.ease + action[i]! * (1 - this.ease);
      this.buttons = 0;
      for (let i = 1; i < BUTTONS.length; i++) if (action[NATIVE_CONT + i]! > action[NATIVE_CONT + this.buttons]!) this.buttons = i;
      this.goal.x = goal.x;
      this.goal.y = goal.y;
      this.goal.z = goal.z;
      this.gate = goal.gate ?? -1;
      this.due = tick + NATIVE_TICKS;
      this.decisions++;
    }
    this.last = tick;
    const cont = this.ramp ? rampedView(this.from, this.cont, tick - (this.due - NATIVE_TICKS), this.now) : this.cont;
    this.applied.set(cont);
    return nativeKeys(b, pitch, cont, this.buttons, this.held, turnLimit);
  }
}
