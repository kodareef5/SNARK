// Three small tasks with a known best, flown through the same loop as the suit (rollout.ts, py/ppo.py, py/es.py) so
// the learner can be checked before it is trusted:
//   lqr     a double integrator in the plane brought to a point: x'' = u, cost (|x|² + 0.1 |v|² + 0.01 |u|²) dt for 50
//           steps of 0.1 s. Its best is the finite-horizon linear-quadratic regulator, played on the same starts.
//   bandit  one pull of two arms whose better one an observed bit says (means 1 and 0.6, noise 0.5): best 1 a pull.
//   tap     a button that pays 1 for each press from up (an edge), barred on the ticks it is jammed (a mask, 30% of
//           ticks, seen as it comes): best is to press whenever up and free, played on the same jams.

import type { Rng } from "../../shared/rng.ts";
import type { Env, Episode, Spec, Stepped } from "./env.ts";

const LQR_T = 50, LQR_DT = 0.1, Q_V = 0.1, R_U = 0.01, U_MOST = 20;

/** The regulator's gains, step by step: u_t = -K_t x for x = (px, vx) in each axis (the axes are alike and apart). */
export function lqrGains(): { k: Float64Array; p0: Float64Array } {
  // One axis: x' = A x + B u, A = [[1, dt], [0, 1]], B = [dt²/2, dt]; stage cost x'Qx + u'Ru, all times dt.
  const dt = LQR_DT, a = [1, dt, 0, 1], b = [(dt * dt) / 2, dt], q = [dt, 0, 0, Q_V * dt], r = R_U * dt;
  let p = [0, 0, 0, 0];
  const k = new Float64Array(LQR_T * 2);
  for (let t = LQR_T - 1; t >= 0; t--) {
    // K = (R + B'PB)^-1 B'PA; P = Q + A'PA - A'PB K.
    const pb = [p[0]! * b[0]! + p[1]! * b[1]!, p[2]! * b[0]! + p[3]! * b[1]!];
    const bpb = b[0]! * pb[0]! + b[1]! * pb[1]!;
    const pa = [p[0]! * a[0]! + p[1]! * a[2]!, p[0]! * a[1]! + p[1]! * a[3]!, p[2]! * a[0]! + p[3]! * a[2]!, p[2]! * a[1]! + p[3]! * a[3]!];
    const bpa = [b[0]! * pa[0]! + b[1]! * pa[2]!, b[0]! * pa[1]! + b[1]! * pa[3]!];
    const k0 = bpa[0]! / (r + bpb), k1 = bpa[1]! / (r + bpb);
    k[t * 2] = k0;
    k[t * 2 + 1] = k1;
    const apa = [a[0]! * pa[0]! + a[2]! * pa[2]!, a[0]! * pa[1]! + a[2]! * pa[3]!, a[1]! * pa[0]! + a[3]! * pa[2]!, a[1]! * pa[1]! + a[3]! * pa[3]!];
    const apb = [a[0]! * pb[0]! + a[2]! * pb[1]!, a[1]! * pb[0]! + a[3]! * pb[1]!];
    p = [q[0]! + apa[0]! - apb[0]! * k0, q[1]! + apa[1]! - apb[0]! * k1, q[2]! + apa[2]! - apb[1]! * k0, q[3]! + apa[3]! - apb[1]! * k1];
  }
  return { k, p0: Float64Array.from(p) };
}

export class Lqr implements Env {
  readonly spec: Spec = { layout: { name: "toy-lqr", inputs: [["state", 4], ["left", 1]], outputs: [["push", 2]] }, obs: 5, cont: 2, heads: [], critic: 0 };
  private readonly x = new Float64Array(4);
  private t = 0;
  private ret = 0;

  reset(rng: Rng): void {
    const x = this.x;
    x[0] = rng.range(-3, 3); x[1] = rng.range(-3, 3); x[2] = rng.range(-1, 1); x[3] = rng.range(-1, 1);
    this.t = 0;
    this.ret = 0;
  }

  observe(obs: Float32Array): void {
    obs.set(this.x);
    obs[4] = (LQR_T - this.t) / LQR_T;
  }

  /** The regulator's push now, for the best's play. */
  best(out: Float32Array, gains: Float64Array): void {
    const k0 = gains[this.t * 2]!, k1 = gains[this.t * 2 + 1]!, x = this.x;
    out[0] = -(k0 * x[0]! + k1 * x[2]!);
    out[1] = -(k0 * x[1]! + k1 * x[3]!);
  }

  act(cont: Float32Array): Stepped {
    const x = this.x, dt = LQR_DT;
    const ux = Math.max(-U_MOST, Math.min(U_MOST, cont[0]!)), uy = Math.max(-U_MOST, Math.min(U_MOST, cont[1]!));
    const cost = (x[0]! * x[0]! + x[1]! * x[1]! + Q_V * (x[2]! * x[2]! + x[3]! * x[3]!) + R_U * (ux * ux + uy * uy)) * dt;
    x[0] = x[0]! + x[2]! * dt + 0.5 * ux * dt * dt;
    x[1] = x[1]! + x[3]! * dt + 0.5 * uy * dt * dt;
    x[2] = x[2]! + ux * dt;
    x[3] = x[3]! + uy * dt;
    this.t++;
    this.ret -= cost;
    return { reward: -cost, done: this.t >= LQR_T };
  }

  episode(): Episode {
    return { stage: "lqr", ret: this.ret, n: this.t, end: "time" };
  }
}

const ARM_GOOD = 1, ARM_BAD = 0.6, ARM_NOISE = 0.5;

export class Bandit implements Env {
  readonly spec: Spec = { layout: { name: "toy-bandit", inputs: [["context", 1]], outputs: [["arm", 2]] }, obs: 1, cont: 0, heads: [2], critic: 0 };
  private c = 0;
  private ret = 0;
  private rng: Rng | null = null;

  reset(rng: Rng): void {
    this.rng = rng;
    this.c = rng.int(2);
    this.ret = 0;
  }

  observe(obs: Float32Array, _c: Float32Array, mask: Uint8Array): void {
    obs[0] = this.c;
    mask.fill(1);
  }

  /** The better arm, which the context says. */
  best(): number {
    return this.c;
  }

  act(_cont: Float32Array, picks: Int32Array): Stepped {
    const u = Math.max(1e-12, this.rng!.float()), v = this.rng!.float();
    const noise = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) * ARM_NOISE;
    this.ret = (picks[0] === this.c ? ARM_GOOD : ARM_BAD) + noise;
    return { reward: this.ret, done: true };
  }

  episode(): Episode {
    return { stage: "bandit", ret: this.ret, n: 1, end: "pull" };
  }
}

/** The bandit's expected pay for a policy that picks the better arm with probability `good`. */
export const banditWorth = (good: number): number => good * ARM_GOOD + (1 - good) * ARM_BAD;

const TAP_T = 40, JAM = 0.3;

export class Tap implements Env {
  readonly spec: Spec = { layout: { name: "toy-tap", inputs: [["held", 1], ["jammed", 1], ["left", 1]], outputs: [["press", 2]] }, obs: 3, cont: 0, heads: [2], critic: 0 };
  private held = 0;
  private jam = false;
  private t = 0;
  private ret = 0;
  private rng: Rng | null = null;

  reset(rng: Rng): void {
    this.rng = rng;
    this.held = 0;
    this.t = 0;
    this.ret = 0;
    this.jam = rng.float() < JAM;
  }

  observe(obs: Float32Array, _c: Float32Array, mask: Uint8Array): void {
    obs[0] = this.held;
    obs[1] = this.jam ? 1 : 0;
    obs[2] = (TAP_T - this.t) / TAP_T;
    mask[0] = 1;
    mask[1] = this.jam ? 0 : 1;
  }

  /** The best press now: down whenever it is up and free. */
  best(): number {
    return this.held === 0 && !this.jam ? 1 : 0;
  }

  act(_cont: Float32Array, picks: Int32Array): Stepped {
    const press = picks[0]!;
    if (press === 1 && this.jam) throw new Error("pressed a jammed button: the mask was not kept");
    const r = press === 1 && this.held === 0 ? 1 : 0;
    this.held = press;
    this.t++;
    this.ret += r;
    this.jam = this.rng!.float() < JAM;
    return { reward: r, done: this.t >= TAP_T };
  }

  episode(): Episode {
    return { stage: "tap", ret: this.ret, n: this.t, end: "time" };
  }
}
