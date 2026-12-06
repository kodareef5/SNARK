// A small trained network as the server runs it: dense layers in float32, each but the last followed by ReLU, read from
// a plain JSON file that names the layout it was made for and is refused for any other. Trainers write the file
// (tools/learn/py/net.py); only + and × run here, so every engine gives the same answer.

import { hashString } from "../hash.ts";

/** What a network reads and gives: named groups of numbers, in order. The hash of this is the file's lock. */
export interface Layout {
  name: string;
  inputs: readonly (readonly [string, number])[];
  outputs: readonly (readonly [string, number])[];
}

export interface NetFile {
  layout: string;
  hash: number;
  /** Each layer's width, the inputs' first and the outputs' last. */
  sizes: number[];
  /** Layer by layer: `sizes[k + 1]` rows of `sizes[k]` weights, then `sizes[k + 1]` constants. */
  weights: number[][];
  biases: number[][];
  /** Each input is (x - mean) / scale before the first layer. */
  mean: number[];
  scale: number[];
  /** Where it came from: the run, its seed, its scores. Not read here. */
  about?: Record<string, unknown>;
}

export interface Net {
  layout: string;
  sizes: readonly number[];
  weights: readonly Float32Array[];
  biases: readonly Float32Array[];
  mean: Float32Array;
  scale: Float32Array;
  /** Each layer's output, kept so a forward pass makes nothing. */
  acts: Float32Array[];
  /** For `forwardFast`: each layer's weights input by input, and its sums; made on its first call. */
  cols?: Float32Array[];
  sums?: Float64Array[];
  /** Per layer, each input's nonzero weights: where its run starts, the outputs they feed, the weights. */
  sparse?: ({ start: Int32Array; to: Uint16Array; w: Float32Array } | undefined)[];
}

const widthOf = (groups: readonly (readonly [string, number])[]): number => groups.reduce((n, g) => n + g[1], 0);

/** The lock of a layout: its name and each group's name and width, in order. */
export function layoutHash(l: Layout): number {
  return hashString(`${l.name}|${l.inputs.map(([n, w]) => `${n}:${w}`).join(",")}|${l.outputs.map(([n, w]) => `${n}:${w}`).join(",")}`);
}

const numbers = (v: unknown, n: number): v is number[] => Array.isArray(v) && v.length === n && v.every((x) => typeof x === "number" && Number.isFinite(x));

/** The network in `file` for layout `l`, or in words why it cannot be used. */
export function readNet(file: unknown, l: Layout): Net | string {
  const f = file as Partial<NetFile> | null;
  if (f === null || typeof f !== "object") return "not a network file";
  if (f.layout !== l.name) return `made for ${String(f.layout)}, not ${l.name}`;
  if (f.hash !== layoutHash(l)) return `made for other inputs or outputs of ${l.name}`;
  const s = f.sizes, n = widthOf(l.inputs), m = widthOf(l.outputs);
  if (!Array.isArray(s) || s.length < 2 || !s.every((x) => Number.isInteger(x) && x > 0 && x <= 1024)) return "no layer sizes";
  if (s[0] !== n) return `reads ${s[0]} numbers where ${l.name} gives ${n}`;
  if (s[s.length - 1] !== m) return `gives ${s[s.length - 1]} numbers where ${l.name} wants ${m}`;
  if (!Array.isArray(f.weights) || !Array.isArray(f.biases) || f.weights.length !== s.length - 1 || f.biases.length !== s.length - 1) return "layers missing";
  for (let k = 0; k + 1 < s.length; k++) {
    if (!numbers(f.weights[k], s[k]! * s[k + 1]!) || !numbers(f.biases[k], s[k + 1]!)) return `layer ${k + 1} of the wrong length`;
  }
  if (!numbers(f.mean, n) || !numbers(f.scale, n) || f.scale.some((x) => x <= 0)) return "no input scale";
  return {
    layout: l.name,
    sizes: s.slice(),
    weights: f.weights.map((w) => Float32Array.from(w)),
    biases: f.biases.map((b) => Float32Array.from(b)),
    mean: Float32Array.from(f.mean),
    scale: Float32Array.from(f.scale),
    acts: s.map((w) => new Float32Array(w)),
  };
}

/** The network's outputs for inputs `x`, in a buffer it keeps (read it before the next call). */
export function forward(net: Net, x: ArrayLike<number>): Float32Array {
  const s = net.sizes, a0 = net.acts[0]!;
  for (let i = 0; i < s[0]!; i++) a0[i] = Math.fround((x[i]! - net.mean[i]!) / net.scale[i]!);
  for (let k = 0; k + 1 < s.length; k++) {
    const a = net.acts[k]!, o = net.acts[k + 1]!, w = net.weights[k]!, b = net.biases[k]!, n = s[k]!, m = s[k + 1]!, last = k + 2 === s.length;
    for (let j = 0; j < m; j++) {
      let sum = b[j]!;
      const at = j * n;
      for (let i = 0; i < n; i++) sum = Math.fround(sum + Math.fround(w[at + i]! * a[i]!));
      o[j] = last || sum > 0 ? sum : 0;
    }
  }
  return net.acts[s.length - 1]!;
}

/**
 * `forward` taken input by input, inputs that are zero left out (ReLU and the one-hot groups leave many), each sum kept in
 * a double and rounded to float32 at the layer's end: the same network to about 1e-6, in about two thirds of the time.
 */
export function forwardFast(net: Net, x: ArrayLike<number>): Float32Array {
  const s = net.sizes, a0 = net.acts[0]!;
  if (!net.cols) {
    net.cols = net.weights.map((w, k) => {
      const n = s[k]!, m = s[k + 1]!, t = new Float32Array(n * m);
      for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) t[i * m + j] = w[j * n + i]!;
      return t;
    });
    net.sums = s.map((w) => new Float64Array(w));
    net.sparse = net.cols.map((t, k) => sparseLayer(t, s[k]!, s[k + 1]!));
  }
  for (let i = 0; i < s[0]!; i++) a0[i] = Math.fround((x[i]! - net.mean[i]!) / net.scale[i]!);
  for (let k = 0; k + 1 < s.length; k++) {
    const a = net.acts[k]!, o = net.acts[k + 1]!, w = net.cols[k]!, b = net.biases[k]!, n = s[k]!, m = s[k + 1]!, last = k + 2 === s.length, sum = net.sums![k + 1]!;
    for (let j = 0; j < m; j++) sum[j] = b[j]!;
    const sp = net.sparse![k];
    if (sp) {
      // The same sums in the same order, the zero weights left out.
      const { start, to, w: sw } = sp;
      for (let i = 0; i < n; i++) {
        const v = a[i]!;
        if (v === 0) continue;
        for (let e = start[i]!, end = start[i + 1]!; e < end; e++) sum[to[e]!] += sw[e]! * v;
      }
    } else for (let i = 0; i < n; i++) {
      const v = a[i]!;
      if (v === 0) continue;
      const at = i * m;
      for (let j = 0; j < m; j++) sum[j] += w[at + j]! * v;
    }
    for (let j = 0; j < m; j++) {
      const v = Math.fround(sum[j]!);
      o[j] = last || v > 0 ? v : 0;
    }
  }
  return net.acts[s.length - 1]!;
}

/** A layer stored input by input, only its nonzero weights, when at least a third are zero; else none. */
function sparseLayer(t: Float32Array, n: number, m: number): { start: Int32Array; to: Uint16Array; w: Float32Array } | undefined {
  let nonzero = 0;
  for (const v of t) if (v !== 0) nonzero++;
  if (nonzero > (2 / 3) * t.length || m > 0xffff) return undefined;
  const start = new Int32Array(n + 1), to = new Uint16Array(nonzero), w = new Float32Array(nonzero);
  let e = 0;
  for (let i = 0; i < n; i++) {
    start[i] = e;
    for (let j = 0; j < m; j++) if (t[i * m + j] !== 0) { to[e] = j; w[e++] = t[i * m + j]!; }
  }
  start[n] = e;
  return { start, to, w };
}
