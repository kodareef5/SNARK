// The large teleporter's pad (content/items/teleporter.ts) as the Tek kit's finishes draw it: a ceramic deck with radial
// glass inlays and a rosette dais, the boarding ring at the gather radius (a glass channel with a line at its middle and
// sixteen lamps where the show's rim lights sit), a dark bevel outside it with copper contacts and a glass foot that
// faces out and reads from afar, and the terminal post at +Z
// facing the middle. Unpowered the line, lamps and lens are cyan metal; powered (the `_on` twin) they are the kit's lit
// emitter. Four levels, each a polar grid of sectors whose cells say their height and finish, walls where heights differ.

import { PAD } from "../../content/items/teleporter.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { FACE_PLAIN } from "../../client/core/render/piece-fit.ts";
import { tekColour } from "./pieces/tek.ts";
import type { SourceLod, SourceMesh } from "./write.ts";

export const PAD_MESH = "core:teleporter_pad";
export const PAD_MESH_ON = "core:teleporter_pad_on";

type Vec = readonly [number, number, number];
type Finish = "alloy" | "membrane" | "lens" | "emitter" | "titanium" | "socket" | "gasket" | "copper" | "chamfer";

const TAU = Math.PI * 2;
/** Heights over the ground, as the content gives them, to the mesh's frame, whose origin is PAD.half up. */
const Y = (g: number): number => g - PAD.half;

/** A level as it is put together: corners shared by faces of one finish, and triangles. */
class Lod {
  readonly positions: number[] = [];
  readonly colors: number[] = [];
  readonly indices: number[] = [];
  private readonly seen = new Map<string, number>();
  private readonly tone: (f: Finish) => number;
  constructor(tone: (f: Finish) => number) {
    this.tone = tone;
  }

  private corner(p: Vec, color: number): number {
    const key = `${color}:${Math.round(p[0] * 1e4)}:${Math.round(p[1] * 1e4)}:${Math.round(p[2] * 1e4)}`;
    let at = this.seen.get(key);
    if (at === undefined) {
      at = this.positions.length / 3;
      this.positions.push(p[0], p[1], p[2]);
      this.colors.push(color);
      this.seen.set(key, at);
    }
    return at;
  }

  /** A flat face of corners in order round it, turned to look along `out`. */
  face(points: readonly Vec[], finish: Finish, out: Vec): void {
    const [a, b, c] = points as [Vec, Vec, Vec];
    const n = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
    const ring = n[0]! * out[0] + n[1]! * out[1] + n[2]! * out[2] < 0 ? [...points].reverse() : points;
    const color = this.tone(finish);
    const at = ring.map((p) => this.corner(p, color));
    for (let k = 2; k < at.length; k++) this.indices.push(at[0]!, at[k - 1]!, at[k]!);
  }

  /** A box from `lo` to `hi`, its faces in `finish` but those `sides` names, by "+x", "-y" and so on. */
  box(lo: Vec, hi: Vec, finish: Finish, sides: Partial<Record<string, Finish>> = {}, bottom = false): void {
    const p = (i: number, j: number, k: number): Vec => [i ? hi[0] : lo[0], j ? hi[1] : lo[1], k ? hi[2] : lo[2]];
    const faces: [string, Vec, Vec[]][] = [
      ["+x", [1, 0, 0], [p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)]],
      ["-x", [-1, 0, 0], [p(0, 0, 0), p(0, 1, 0), p(0, 1, 1), p(0, 0, 1)]],
      ["+y", [0, 1, 0], [p(0, 1, 0), p(1, 1, 0), p(1, 1, 1), p(0, 1, 1)]],
      ["-y", [0, -1, 0], [p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)]],
      ["+z", [0, 0, 1], [p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)]],
      ["-z", [0, 0, -1], [p(0, 0, 0), p(1, 0, 0), p(1, 1, 0), p(0, 1, 0)]],
    ];
    for (const [name, out, ring] of faces) if (name !== "-y" || bottom) this.face(ring, sides[name] ?? finish, out);
  }

  done(): SourceLod {
    const n = this.positions.length / 3;
    // Every face is the kit's plain casting, glass or lamp by its colour, as a Tek deck's are (tools/pack/pieces/tek.ts).
    return { positions: Float32Array.from(this.positions), colors: Uint8Array.from(this.colors), indices: Uint32Array.from(this.indices), bones: new Uint8Array(n).fill(FACE_PLAIN) };
  }
}

/** A cell of the polar grid: its height at the band's inner and outer radius over the ground, and its finish. */
interface Cell {
  y0: number;
  y1: number;
  finish: Finish;
}

/**
 * Bands between `radii` round the middle, each of `n` sectors, the first centred on +Z. Each cell is flat or a cone's
 * slice; a wall stands where two neighbours' heights differ, in the higher's finish, looking at the lower.
 */
function polar(l: Lod, radii: readonly number[], n: number, cell: (band: number, sector: number) => Cell): void {
  const at = (r: number, a: number, g: number): Vec => [Math.sin(a) * r, Y(g), Math.cos(a) * r];
  const edge = (k: number): number => ((k - 0.5) / n) * TAU;
  for (let b = 0; b + 1 < radii.length; b++) {
    const r0 = radii[b]!, r1 = radii[b + 1]!;
    for (let k = 0; k < n; k++) {
      const c = cell(b, k), a0 = edge(k), a1 = edge(k + 1), mid = (a0 + a1) / 2;
      const up: Vec = [0, 1, 0];
      if (r0 === 0) l.face([at(0, 0, c.y0), at(r1, a0, c.y1), at(r1, a1, c.y1)], c.finish, up);
      else l.face([at(r0, a0, c.y0), at(r1, a0, c.y1), at(r1, a1, c.y1), at(r0, a1, c.y0)], c.finish, up);
      // To the next sector round: a radial wall where the two differ.
      const d = cell(b, (k + 1) % n);
      if (d.y0 !== c.y0 || d.y1 !== c.y1) {
        const high = c.y0 + c.y1 > d.y0 + d.y1 ? c : d, low = high === c ? d : c;
        const way: Vec = [Math.cos(a1), 0, -Math.sin(a1)];
        l.face([at(r0, a1, low.y0), at(r1, a1, low.y1), at(r1, a1, high.y1), at(r0, a1, high.y0)], high.finish, high === c ? way : [-way[0], 0, -way[2]]);
      }
      // To the next band out: a ring wall where they differ.
      if (b + 2 < radii.length) {
        const o = cell(b + 1, k);
        if (o.y0 !== c.y1) {
          const inner = c.y1 > o.y0, high = inner ? c.y1 : o.y0, low = inner ? o.y0 : c.y1;
          l.face([at(r1, a0, low), at(r1, a1, low), at(r1, a1, high), at(r1, a0, high)], inner ? c.finish : o.finish, inner ? [Math.sin(mid), 0, Math.cos(mid)] : [-Math.sin(mid), 0, -Math.cos(mid)]);
        }
      }
    }
  }
}

/** A ring's upright skirt at radius r from height g0 down to g1, looking out. */
function skirt(l: Lod, r: number, g0: number, g1: number, n: number, finish: Finish): void {
  for (let k = 0; k < n; k++) {
    const a0 = ((k - 0.5) / n) * TAU, a1 = ((k + 0.5) / n) * TAU, mid = (a0 + a1) / 2;
    const p = (a: number, g: number): Vec => [Math.sin(a) * r, Y(g), Math.cos(a) * r];
    l.face([p(a0, g1), p(a1, g1), p(a1, g0), p(a0, g0)], finish, [Math.sin(mid), 0, Math.cos(mid)]);
  }
}

const DECK = PAD.deck;
/** The bevel's height over the ground at radius r. */
const bevel = (r: number, top = DECK + 0.005): number => (r <= PAD.knee ? top - ((top - PAD.kneeUp) * (r - PAD.rim)) / (PAD.knee - PAD.rim) : (PAD.kneeUp * (PAD.foot - r)) / (PAD.foot - PAD.knee));
const flat = (g: number, finish: Finish): Cell => ({ y0: g, y1: g, finish });
const cone = (r0: number, r1: number, finish: Finish, top?: number): Cell => ({ y0: bevel(r0, top), y1: bevel(r1, top), finish });

/** The boarding ring's measures: its inner lip, the channel's glass either side of the line, the line, the outer lip. */
const R = PAD.radius;
const RING = { lip: R - 0.5, glass: R - 0.28, line: R - 0.06, out: R + 0.06, glassOut: R + 0.24 } as const;

interface Level {
  /** Sectors round. */
  n: number;
  /** Relief: grooves, inlays and lips stand in from the deck. Without it a level is flat but for the ring's channel. */
  relief: boolean;
  /** The ring's lamps, the inlays and the dais's spokes are drawn. */
  features: boolean;
  /** The ring is drawn as its channel, line and lips; else as one band of the line's finish within the glass. */
  channel: boolean;
  /** The channel is sunk, the line and lamps standing in it; else they are flush with the deck. */
  sunk: boolean;
}

const LEVELS: readonly Level[] = [
  { n: 96, relief: true, features: true, channel: true, sunk: true },
  { n: 48, relief: false, features: true, channel: true, sunk: true },
  { n: 24, relief: false, features: false, channel: true, sunk: false },
  { n: 16, relief: false, features: false, channel: false, sunk: false },
];

function deck(l: Lod, v: Level, lit: Finish): void {
  const n = v.n, every = n / 16;
  // The foot all round, which faces out and is seen from afar: glass unpowered, lit powered.
  const foot: Finish = lit === "emitter" ? "emitter" : "membrane";
  const lamp = (k: number): boolean => v.features && k % every === 0;
  const inlay = lamp;
  const contact = (k: number): boolean => v.features && k % every === every / 2;
  const spoke = (k: number): boolean => v.features && v.relief && [n / 8 - 1, 0, 1].includes(k % (n / 8));
  // The line's outer edge stands out by the polygon's sag, so it holds the gather radius in the middle of every sector too.
  const out = RING.out / Math.cos(Math.PI / n);
  const g = (dy: number): number => (v.relief ? DECK + dy : DECK);
  const sunk = (dy: number): number => (v.sunk ? DECK + dy : DECK);
  const bands: [number, (k: number) => Cell][] = v.channel
    ? [
        [0, () => flat(g(0.006), lit)],
        [0.55, () => flat(g(0.012), "copper")],
        [0.72, (k) => (spoke(k) ? flat(g(0), "titanium") : flat(g(-0.012), "membrane"))],
        [2.55, () => flat(g(0.014), "titanium")],
        [2.95, () => flat(g(0), "alloy")],
        [3.4, (k) => (inlay(k) ? flat(g(-0.011), "membrane") : flat(g(0), "alloy"))],
        ...(v.relief ? [[7.18, (k: number) => (inlay(k) ? flat(g(-0.011), "membrane") : flat(g(-0.009), "gasket"))], [7.26, (k: number) => (inlay(k) ? flat(g(-0.011), "membrane") : flat(g(0), "alloy"))]] as [number, (k: number) => Cell][] : []),
        [10.9, () => flat(g(0), "alloy")],
        [RING.lip, () => flat(g(0.012), "titanium")],
        [RING.glass, (k) => (lamp(k) ? flat(sunk(-0.002), lit) : flat(sunk(-0.018), "membrane"))],
        [RING.line, (k) => (lamp(k) ? flat(sunk(-0.002), lit) : flat(sunk(-0.012), lit))],
        [out, (k) => (lamp(k) ? flat(sunk(-0.002), lit) : flat(sunk(-0.018), "membrane"))],
        [RING.glassOut, () => flat(sunk(0.005), "socket")],
        [PAD.rim, () => cone(PAD.rim, 12.7, "socket", sunk(0.005))],
        [12.7, (k) => cone(12.7, 13.1, contact(k) ? "copper" : "socket", sunk(0.005))],
        [13.1, () => cone(13.1, PAD.knee, "socket", sunk(0.005))],
        [PAD.knee, () => cone(PAD.knee, PAD.foot, foot)],
      ]
    : [
        [0, () => flat(DECK, lit)],
        [0.72, () => flat(DECK, "membrane")],
        [2.55, () => flat(DECK, "alloy")],
        [RING.glass, () => flat(DECK, lit)],
        [out, () => flat(DECK, "socket")],
        [PAD.rim, () => cone(PAD.rim, PAD.knee, "socket", DECK)],
        [PAD.knee, () => cone(PAD.knee, PAD.foot, foot)],
      ];
  const radii = [...bands.map(([r]) => r), PAD.foot];
  polar(l, radii, n, (b, k) => bands[b]![1](k));
  skirt(l, PAD.foot, 0, -0.25, n, "gasket");
}

/** The terminal post on the bevel at +Z: a plinth, a column with a lit strip toward the middle, a copper collar and a sloped console. */
function post(l: Lod, level: number, lit: Finish): void {
  const z = PAD.post.at, d = PAD.post.depth, w = PAD.post.half;
  if (level >= 3) return void l.box([-w, Y(0), z - d], [w, Y(2 * PAD.half), z + d], "alloy");
  l.box([-w, Y(-0.05), z - d], [w, Y(0.42), z + d], "socket", { "+y": "chamfer" });
  if (level === 2) return void l.box([-0.3, Y(0.42), z - 0.3], [0.3, Y(2 * PAD.half - 0.1), z + 0.3], "alloy", { "-z": "membrane" });
  l.box([-0.26, Y(0.42), z - 0.18], [0.26, Y(1.06), z + 0.2], "titanium");
  l.box([-0.16, Y(0.52), z - 0.195], [0.16, Y(0.98), z - 0.18], "membrane");
  if (level === 0) l.box([-0.03, Y(0.56), z - 0.205], [0.03, Y(0.94), z - 0.195], lit);
  l.box([-0.3, Y(1.02), z - 0.22], [0.3, Y(1.08), z + 0.24], "copper");
  // The console: its top slopes down toward the middle, its screen on the slope.
  const f = z - 0.32, b = z + 0.32, lo = Y(1.08), front = Y(1.22), back = Y(2 * PAD.half);
  const p = (x: number, y: number, zz: number): Vec => [x, y, zz];
  const sides: [Vec[], Vec][] = [
    [[p(-0.4, lo, f), p(0.4, lo, f), p(0.4, front, f), p(-0.4, front, f)], [0, 0, -1]],
    [[p(-0.4, lo, b), p(0.4, lo, b), p(0.4, back, b), p(-0.4, back, b)], [0, 0, 1]],
    [[p(-0.4, lo, f), p(-0.4, lo, b), p(-0.4, back, b), p(-0.4, front, f)], [-1, 0, 0]],
    [[p(0.4, lo, f), p(0.4, lo, b), p(0.4, back, b), p(0.4, front, f)], [1, 0, 0]],
    [[p(-0.4, lo, f), p(0.4, lo, f), p(0.4, lo, b), p(-0.4, lo, b)], [0, -1, 0]],
  ];
  for (const [ring, out] of sides) l.face(ring, out[0] !== 0 ? "titanium" : "alloy", out);
  const slope = (x: number, t: number, lift: number): Vec => {
    const len = Math.hypot(b - f, back - front), ny = (b - f) / len, nz = -(back - front) / len;
    return [x, front + (back - front) * t + ny * lift, f + (b - f) * t + nz * lift];
  };
  const up: Vec = [0, 0.9, -0.4];
  l.face([slope(-0.4, 0, 0), slope(0.4, 0, 0), slope(0.4, 1, 0), slope(-0.4, 1, 0)], "alloy", up);
  if (level === 1) return void l.face([slope(-0.32, 0.12, 0.006), slope(0.32, 0.12, 0.006), slope(0.32, 0.9, 0.006), slope(-0.32, 0.9, 0.006)], "membrane", up);
  // The screen, a little proud of the slope, with the lit edge along its foot.
  const screen = (x: number, t0: number, t1: number, lift: number, finish: Finish): void => {
    const top = [slope(-x, t0, lift), slope(x, t0, lift), slope(x, t1, lift), slope(-x, t1, lift)];
    l.face(top, finish, up);
    const base = [slope(-x, t0, 0), slope(x, t0, 0), slope(x, t1, 0), slope(-x, t1, 0)];
    for (let k = 0; k < 4; k++) l.face([base[k]!, base[(k + 1) % 4]!, top[(k + 1) % 4]!, top[k]!], "chamfer", [[0, -0.4, -0.9], [1, 0, 0], [0, 0.4, 0.9], [-1, 0, 0]][k] as unknown as Vec);
  };
  screen(0.32, 0.12, 0.9, 0.012, "membrane");
  screen(0.26, 0.15, 0.2, 0.018, lit);
}

function levels(lit: Finish): SourceLod[] {
  const tone = (f: Finish): number => (f === "alloy" ? REGION_BASE : tekColour(f));
  return LEVELS.map((v, level) => {
    const l = new Lod(tone);
    deck(l, v, lit);
    post(l, level, lit);
    return l.done();
  });
}

/** The pad unpowered and powered: the same but the line, lamps, lens and screen edge, cyan metal or lit. */
export function teleporterMeshes(): SourceMesh[] {
  return [{ id: PAD_MESH, lods: levels("lens") }, { id: PAD_MESH_ON, lods: levels("emitter") }];
}
