// A rollout worker's part of training (pool.ts runs one per process): it keeps its environments from one batch to the
// next, so an episode runs on across batches, flies them with the network the learner sent, and writes what it saw as
// one file of float32 numbers (layout below) that the learner reads whole. Only the file's name and the episodes'
// returns go back as a message. Evaluation plays the network's best guess (means and the likeliest choice) on seeded
// episodes, the toys' known best beside it, and evolution strategies' members (py/es.py) the same way.
//
// A batch file, every number float32, T decisions of E environments, time major:
//   obs T*E*D, critic T*E*K, cont T*E*C (as sampled), picks T*E*H, mask T*E*M, reward T*E, done T*E,
//   then the next observation of each environment: obs E*D, critic E*K; and with a teacher, its decision at each
//   observation: T*E*(C + H).

import { readFileSync, writeFileSync } from "node:fs";
import { weightBytes } from "../../server/weight-file.ts";
import { forward, forwardFast, layoutHash, readNet, type Net } from "../../shared/learn/net.ts";
import { Rng } from "../../shared/rng.ts";
import { maskWidth, type Env, type Episode, type Spec } from "./env.ts";
import { Bandit, lqrGains, Lqr, Tap } from "./toys.ts";

/** Makes the environments of a task by name; the suit's are added by suit-env.ts. */
export const TASKS: Record<string, (config: Record<string, unknown>) => Env> = {
  "toy:lqr": () => new Lqr(),
  "toy:bandit": () => new Bandit(),
  "toy:tap": () => new Tap(),
};

export interface Policy {
  net: Net;
  logstd: Float32Array;
}

export interface RolloutJob {
  kind: "rollout";
  task: string;
  config: Record<string, unknown>;
  /** Which worker this is, the environments it keeps and the decisions each makes this batch. */
  worker: number;
  envs: number;
  steps: number;
  seed: number;
  net: string;
  logstd: number[];
  out: string;
}

export interface EvalJob {
  kind: "eval";
  task: string;
  config: Record<string, unknown>;
  /** Seeds of the episodes played; `net` "best" plays a toy's known best, "random" a policy of zeros. */
  seeds: number[];
  net: string;
  /** Members of evolution strategies' population (py/es.py): a file of float32 parameters, `members` of them, played from `from` to `to`. */
  params?: { file: string; members: number; from: number; to: number };
}

export interface RolloutDone {
  kind: "rollout";
  episodes: Episode[];
  ms: { act: number; env: number; write: number };
  decisions: number;
  rss: number;
}

export interface EvalDone {
  kind: "eval";
  /** Each member's (or the one network's) returns, an episode a seed, and the episodes' own reports. */
  returns: number[][];
  episodes: Episode[];
  decisions: number;
  ms: number;
  rss: number;
}

/** What a worker keeps between batches: by task and worker. */
const kept = new Map<string, { envs: Env[]; rng: Rng; started: boolean }>();

const templates = new Map<string, Net>();

export function policyOf(file: string, spec: Spec, logstd: readonly number[]): Policy {
  if (file.endsWith(".f32")) {
    const template = file + ".json", key = template + "/" + layoutHash(spec.layout);
    let base = templates.get(key);
    if (!base) {
      base = policyOf(template, spec, []).net;
      templates.set(key, base);
    }
    const bytes = readFileSync(file), count = base.weights.reduce((n, w, i) => n + w.length + base.biases[i]!.length, 0);
    if (bytes.byteLength !== count * 4) throw Error("Wrong size for rollout parameters");
    const flat = new Float32Array(bytes.buffer, bytes.byteOffset, count);
    return { net: withParams(base, flat, 0), logstd: Float32Array.from(logstd) };
  }
  const net = readNet(JSON.parse(weightBytes(file).toString("utf8")), spec.layout);
  if (typeof net === "string") throw new Error(`${file}: ${net}`);
  return { net, logstd: Float32Array.from(logstd) };
}

function gauss(rng: Rng): number {
  const u = Math.max(1e-12, rng.float()), v = rng.float();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/**
 * The action for `obs`: each continuous one its mean with Gaussian noise of the policy's spread (none when `greedy`),
 * each choice drawn by its allowed logits' softmax (the likeliest when `greedy`).
 */
export function choose(p: Policy, spec: Spec, obs: Float32Array, mask: Uint8Array, cont: Float32Array, picks: Int32Array, rng: Rng | null): void {
  const y = spec.fast ? forwardFast(p.net, obs) : forward(p.net, obs);
  for (let i = 0; i < spec.cont; i++) cont[i] = y[i]! + (rng ? Math.exp(p.logstd[i]!) * gauss(rng) : 0);
  let at = spec.cont, m = 0;
  for (let h = 0; h < spec.heads.length; h++) {
    const n = spec.heads[h]!;
    let top = -Infinity, pick = -1;
    for (let k = 0; k < n; k++) if (mask[m + k] && y[at + k]! > top) {
      top = y[at + k]!;
      pick = k;
    }
    if (pick < 0) throw new Error(`head ${h} has nothing allowed`);
    if (rng) {
      let total = 0;
      for (let k = 0; k < n; k++) if (mask[m + k]) total += Math.exp(y[at + k]! - top);
      let u = rng.float() * total;
      for (let k = 0; k < n; k++) {
        if (!mask[m + k]) continue;
        u -= Math.exp(y[at + k]! - top);
        if (u <= 0) {
          pick = k;
          break;
        }
      }
    }
    picks[h] = pick;
    at += n;
    m += n;
  }
}

/** A batch from this worker's environments, written to `job.out`. */
export function rollout(job: RolloutJob): RolloutDone {
  const make = TASKS[job.task];
  if (!make) throw new Error(`no task ${job.task}`);
  const key = `${job.task}:${job.worker}:${job.envs}`;
  let k = kept.get(key);
  if (!k) kept.set(key, (k = { envs: Array.from({ length: job.envs }, () => make(job.config)), rng: new Rng(job.seed * 1009 + job.worker * 7 + 1), started: false }));
  const envs = k.envs, rng = k.rng, spec = envs[0]!.spec, p = policyOf(job.net, spec, job.logstd);
  for (const e of envs) e.configure?.(job.config);
  if (!k.started) {
    for (const e of envs) e.reset(rng);
    k.started = true;
  }
  const T = job.steps, E = envs.length, D = spec.obs, K = spec.critic, C = spec.cont, H = spec.heads.length, M = maskWidth(spec);
  const teach = job.config.teacher !== undefined && envs[0]!.target !== undefined;
  const sizes = [T * E * D, T * E * K, T * E * C, T * E * H, T * E * M, T * E, T * E, E * D, E * K, teach ? T * E * (C + H) : 0];
  const buf = new Float32Array(sizes.reduce((a, b) => a + b, 0)), at: number[] = [];
  sizes.reduce((a, n) => (at.push(a), a + n), 0);
  const obs = new Float32Array(D), crit = new Float32Array(K), mask = new Uint8Array(M), cont = new Float32Array(C), picks = new Int32Array(H);
  const taught = new Float32Array(C + H);
  const episodes: Episode[] = [];
  let tAct = 0, tEnv = 0;
  for (let t = 0; t < T; t++) {
    for (let e = 0; e < E; e++) {
      const env = envs[e]!, i = t * E + e;
      const t0 = performance.now();
      env.observe(obs, crit, mask);
      if (teach) {
        env.target!(taught);
        buf.set(taught, at[9]! + i * (C + H));
      }
      choose(p, spec, obs, mask, cont, picks, rng);
      const t1 = performance.now();
      const r = env.act(cont, picks);
      if (r.done) {
        episodes.push(env.episode());
        env.reset(rng);
      }
      tEnv += performance.now() - t1;
      tAct += t1 - t0;
      buf.set(obs, at[0]! + i * D);
      buf.set(crit, at[1]! + i * K);
      buf.set(cont, at[2]! + i * C);
      for (let h = 0; h < H; h++) buf[at[3]! + i * H + h] = picks[h]!;
      for (let m = 0; m < M; m++) buf[at[4]! + i * M + m] = mask[m]!;
      buf[at[5]! + i] = r.reward;
      buf[at[6]! + i] = r.done ? 1 : 0;
    }
  }
  for (let e = 0; e < E; e++) {
    envs[e]!.observe(obs, crit, mask);
    buf.set(obs, at[7]! + e * D);
    buf.set(crit, at[8]! + e * K);
  }
  const t2 = performance.now();
  writeFileSync(job.out, new Uint8Array(buf.buffer));
  return { kind: "rollout", episodes, ms: { act: tAct, env: tEnv, write: performance.now() - t2 }, decisions: T * E, rss: process.memoryUsage().rss };
}

/** A network made of `flat` parameters in the file's order (each layer's weights, row by row, then its constants) on `base`'s scaling. */
function withParams(base: Net, flat: Float32Array, from: number): Net {
  const s = base.sizes, weights: Float32Array[] = [], biases: Float32Array[] = [];
  let at = from;
  for (let k = 0; k + 1 < s.length; k++) {
    const n = s[k]! * s[k + 1]!;
    weights.push(flat.subarray(at, at + n));
    at += n;
    biases.push(flat.subarray(at, at + s[k + 1]!));
    at += s[k + 1]!;
  }
  return { ...base, weights, biases, cols: undefined, sums: undefined, acts: s.map((w) => new Float32Array(w)) };
}

/** Plays seeded episodes greedily: the network sent, a toy's best, or each member of a population. */
export function evaluate(job: EvalJob): EvalDone {
  const t0 = performance.now(), make = TASKS[job.task];
  if (!make) throw new Error(`no task ${job.task}`);
  const env = make(job.config), spec = env.spec, M = maskWidth(spec);
  env.configure?.(job.config);
  const obs = new Float32Array(spec.obs), crit = new Float32Array(spec.critic), mask = new Uint8Array(M), cont = new Float32Array(spec.cont), picks = new Int32Array(spec.heads.length);
  const policies: (Policy | "best" | "random")[] = [];
  if (job.net === "best" || job.net === "random") policies.push(job.net);
  else {
    const p = policyOf(job.net, spec, new Array(spec.cont).fill(0));
    if (!job.params) policies.push(p);
    else {
      const flat = new Float32Array(readFileSync(job.params.file).buffer.slice(0));
      const n = flat.length / job.params.members;
      for (let m = job.params.from; m < job.params.to; m++) policies.push({ net: withParams(p.net, flat, m * n), logstd: p.logstd });
    }
  }
  const gains = job.task === "toy:lqr" ? lqrGains().k : null;
  const returns: number[][] = [], episodes: Episode[] = [];
  let decisions = 0;
  for (const p of policies) {
    const row: number[] = [];
    for (const seed of job.seeds) {
      const rng = new Rng(seed);
      env.reset(rng, seed);
      for (;;) {
        env.observe(obs, crit, mask);
        if (p === "best") best(env, cont, picks, gains);
        else if (p === "random") {
          cont.fill(0);
          for (let h = 0, m = 0; h < spec.heads.length; m += spec.heads[h]!, h++) picks[h] = mask.subarray(m, m + spec.heads[h]!).indexOf(1);
        } else choose(p, spec, obs, mask, cont, picks, null);
        decisions++;
        if (env.act(cont, picks).done) break;
      }
      const ep = env.episode();
      row.push(ep.ret);
      if (policies.length === 1) episodes.push(ep);
    }
    returns.push(row);
  }
  return { kind: "eval", returns, episodes, decisions, ms: performance.now() - t0, rss: process.memoryUsage().rss };
}

function best(env: Env, cont: Float32Array, picks: Int32Array, gains: Float64Array | null): void {
  if (env instanceof Lqr) env.best(cont, gains!);
  else if (env instanceof Tap) picks[0] = env.best();
  else if (env instanceof Bandit) picks[0] = env.best();
  else throw new Error("no known best for this task");
}
