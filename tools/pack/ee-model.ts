// Sir. EE's castings are drawn in millimetres, facing +Z. The two nacelles, lens and iris move on their own.
import { defaultPalette, nearestColour } from "../../shared/pack/palette.ts";
import { eeFinish, eePaint, eeTextures } from "./ee-finish.ts";
import type { SourceLod, SourceMesh } from "./write.ts";

type V = [number, number, number];
type XY = [number, number];
type Step = [depth: number, radius: number, finish: number];
const Z: V = [0, 0, 1], BACK: V = [0, 0, -1], DOWN: V = [0, -1, 0], X: V = [1, 0, 0], Y: V = [0, 1, 0];
const BLACK = 4, IRON = 0, STEEL = 1, ARMOR = 2, EDGE = 3, BRASS = 5, GLASS = 6, ICE = 7;
const PANEL = 8, VENT = 9, STRIP = 10, GOLD = 11, OPTIC = 12, IRIS = 13, FAN = 14, MARK = 15;
export { ARMOR, BLACK, BRASS, EDGE, GOLD, ICE, IRON, STEEL };
const palette = defaultPalette();
const colors = eePaint.map(([r, g, b]) => nearestColour(palette, r, g, b));
const plus = (a: V, b: V, t = 1): V => [a[0] + b[0] * t, a[1] + b[1] * t, a[2] + b[2] * t];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V): V => {
  const d = Math.hypot(...a);
  return [a[0] / d, a[1] / d, a[2] / d];
};
const TAU = Math.PI * 2;
const active = (t: number) => t === ICE || t === GOLD || t === IRIS || t === STRIP;
const at = (o: V, u: V, v: V, x: number, y: number): V => plus(plus(o, u, x), v, y);

export class Casting {
  private xyz: number[] = [];
  private n: number[] = [];
  private uv: number[] = [];
  private index: number[] = [];
  private color: number[] = [];
  private link: number[] = [];
  private surface: number[] = [];
  private table = new Map<string, number>();
  side = 1;
  bone = 0;
  readonly fine: boolean;
  readonly close: boolean;
  readonly sides: number;
  readonly level: number;

  constructor(level: number) {
    this.level = level;
    this.fine = level === 0;
    this.close = level < 2;
    this.sides = [32, 14, 10, 6][level]!;
  }

  private vertex([x, y, z]: V, n: V, [u, v]: XY, tile: number): number {
    const a = this.side, i = this.color.length;
    const key = this.close ? [a * x, y, z, a * n[0], n[1], n[2], u, v, tile, this.bone] : [a * x, y, z, tile, this.bone];
    const stamp = key.map(k => Math.round(k * 10000)).join();
    const had = this.table.get(stamp);
    if (had !== undefined) return had;
    this.table.set(stamp, i);
    this.xyz.push(a * x * .001, y * .001, z * .001);
    this.link.push(this.bone);
    this.color.push(colors[tile]!);
    if (this.close) {
      this.uv.push(((tile & 3) + .5 + u * .43) / 4, ((tile >> 2) + .5 - v * .43) / 4);
      this.n.push(a * n[0], n[1], n[2]);
    }
    return i;
  }

  private face(points: V[], tile: number, uv: XY[], normals?: V[]): void {
    const [a, b, c] = points as [V, V, V];
    const normal = normals ? Z : unit(cross(plus(b, a, -1), plus(c, a, -1)));
    const ix = points.map((p, i) => this.vertex(p, normals?.[i] ?? normal, uv[i]!, tile));
    for (let i = 2; i < ix.length; i++) {
      this.index.push(ix[0]!, ix[i - (this.side === 1 ? 1 : 0)]!, ix[i - (this.side === 1 ? 0 : 1)]!);
      this.surface.push(active(tile) ? 1 : 0);
    }
  }

  // The first corner sees the whole face, including cuts around the lens.
  plate(o: V, aim: V, outline: XY[], tile: number, depth: number, bevel = 3, rim = EDGE, wall = IRON): void {
    const n = unit(aim), u = unit(cross(Math.abs(n[1]) > .95 ? Z : Y, n)), v = cross(n, u);
    const xs = outline.map(p => p[0]), ys = outline.map(p => p[1]);
    const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
    const area = outline.reduce((sum, [x, y], i) => {
      const [a, b] = outline[(i + 1) % outline.length]!;
      return sum + x * b - y * a;
    }, 0);
    const xy = area < 0 ? [outline[0]!, ...outline.slice(1).reverse()] : outline;
    const uv: XY[] = xy.map(([x, y]) => [(x - x0) * 2 / w - 1, (y - y0) * 2 / h - 1]);
    const cut = this.fine ? Math.min(bevel, depth * .65, Math.min(w, h) * .2) : 0;
    const front = xy.map(([x, y], i) => at(o, u, v, x - uv[i]![0] * cut, y - uv[i]![1] * cut));
    const shell = xy.map(([x, y]) => at(plus(o, n, -cut), u, v, x, y));
    const back = xy.map(([x, y]) => at(plus(o, n, -depth), u, v, x, y));
    this.face(front, tile, uv);
    this.face([back[0]!, ...back.slice(1).reverse()], wall, [uv[0]!, ...uv.slice(1).reverse()]);
    const t = Math.min(1, depth / 85);
    const span: XY[] = [[-1, -t], [1, -t], [1, t], [-1, t]];
    for (let j = 0; j < xy.length; j++) {
      const k = (j + 1) % xy.length;
      this.face([back[j]!, back[k]!, shell[k]!, shell[j]!], wall, span);
      if (cut) this.face([shell[j]!, shell[k]!, front[k]!, front[j]!], rim, span);
    }
  }

  // A turned housing can step inward or back along its axis to form a recessed lens or an open nozzle.
  turn(o: V, axis: V, path: Step[], count = this.sides, cap = false): void {
    const n = unit(axis), u = unit(cross(Math.abs(n[1]) > .95 ? Z : Y, n)), v = cross(n, u);
    const angles = Array.from({ length: count }, (_, i): XY => [Math.cos(TAU * i / count), Math.sin(TAU * i / count)]);
    const radial = angles.map(([x, y]) => at([0, 0, 0], u, v, x, y));
    const rings = path.map(([d, r]) => radial.map(dir => plus(plus(o, n, d), dir, r)));
    if (cap) this.face([...rings[0]!].reverse(), path[0]![2], [...angles].reverse());
    for (let j = 1; j < rings.length; j++) {
      const a = rings[j - 1]!, b = rings[j]!;
      const [z0, r0] = path[j - 1]!, [z1, r1, tile] = path[j]!;
      const h = Math.min(1, Math.hypot(z1 - z0, r0 - r1) / 90);
      const ns = radial.map(dir => unit(plus(plus([0, 0, 0], n, r0 - r1), dir, z1 - z0)));
      for (let i = 0; i < count; i++) {
        const k = (i + 1) % count, s = -1 + 2 * i / count, t = -1 + 2 * (i + 1) / count;
        this.face([a[i]!, a[k]!, b[k]!, b[i]!], tile, [[s, -h], [t, -h], [t, h], [s, h]], [ns[i]!, ns[k]!, ns[k]!, ns[i]!]);
      }
    }
    this.face(rings.at(-1)!, path.at(-1)![2], angles);
  }

  rod(a: V, b: V, r: number, tile: number, sides = 8, end = r): void {
    const axis = plus(b, a, -1);
    this.turn(a, axis, [[0, r, tile], [Math.hypot(...axis), end, tile]], sides);
  }

  finish(): SourceLod {
    return {
      positions: new Float32Array(this.xyz), indices: new Uint32Array(this.index),
      colors: new Uint8Array(this.color), bones: new Uint8Array(this.link),
      error: [0, .006, .019, .046][this.level]!,
      ...(this.close ? { uvs: new Float32Array(this.uv), normals: new Float32Array(this.n), sections: new Uint8Array(this.surface) } : {}),
    };
  }
}

// The central casting carries a ring of shutters and a recessed turbine at the back.
function hull(m: Casting): void {
  const sides = m.close ? 12 : m.level === 2 ? 8 : 6;
  m.turn([0, 0, 0], Z, m.close ? [
    [-141, 72, BLACK], [-122, 103, STEEL], [-116, 103, EDGE], [-88, 124, IRON],
    [-35, 137, STEEL], [33, 134, IRON], [90, 116, STEEL], [114, 95, BLACK],
  ] : [[-138, 80, STEEL], [-44, 137, IRON], [55, 129, STEEL], [113, 92, BLACK]], sides, true);
  if (m.close) {
    m.turn([0, 0, 0], BACK, [
      [120, 86, BLACK], [138, 77, STEEL], [142, 75, ICE], [153, 69, IRON],
      [155, 66, EDGE], [155, 56, STEEL], [147, 51, BLACK], [147.5, 49, FAN],
    ], m.fine ? 24 : 12);
    m.turn([0, 0, -147], BACK, [[0, 22, IRON], [7, 20, EDGE], [9, 16, STEEL], [10, 10, ICE]], sides);
    if (m.fine) for (let i = 0; i < 12; i++) {
      const a = TAU * (i + .5) / 12;
      m.rod([61 * Math.cos(a), 61 * Math.sin(a), -154], [61 * Math.cos(a), 61 * Math.sin(a), -157], 2.9, BLACK, 6);
    }
  } else m.turn([0, 0, 0], BACK, [[138, 64, IRON], [154, 44, ICE]], 6);
  if (!m.close) return;
  m.plate([0, 142, -35], Y, [[-36, -61], [36, -61], [54, 3], [43, 60], [-43, 60], [-54, 3]], VENT, 36, 5, STEEL);
  m.plate([0, 133, 60], [0, .91, .42], [[-59, -31], [59, -31], [47, 25], [0, 46], [-47, 25]], MARK, 29, 4, ARMOR);
  m.plate([0, -140, -8], DOWN, [[-42, -77], [42, -77], [56, 50], [22, 88], [-22, 88], [-56, 50]], VENT, 34, 4, STEEL);
}

function optic(m: Casting): void {
  const center: V = [0, 2, 0];
  m.bone = 3;
  m.turn(center, Z, m.close ? [
    [75, 80, BLACK], [113, 96, IRON], [121, 96, STEEL], [127, 93, EDGE],
    [129, 87, BLACK], [134, 87, ICE], [139, 89, IRON], [146, 83, STEEL],
    [148, 78, EDGE], [148, 74, BLACK], [153, 71, BRASS], [154, 67, STEEL],
    [151, 62, BLACK], [154, 60, GLASS],
  ] : [[95, 90, IRON], [130, 89, STEEL], [139, 83, ICE], [152, 74, BLACK]]);
  if (m.fine) {
    m.turn(center, Z, [[154, 60, BLACK], [157, 55, GLASS], [161, 49, OPTIC]]);
    for (let i = 0; i < 12; i++) {
      const a = TAU * i / 12, x = Math.cos(a), y = Math.sin(a);
      m.rod([79 * x, 2 + 79 * y, 146], [79 * x, 2 + 79 * y, 149], 3.3, BLACK, 6);
      m.rod([79 * x, 2 + 79 * y, 149], [79 * x, 2 + 79 * y, 150], 1.9, i % 3 ? EDGE : ICE, 6);
    }
  }
  m.bone = 4;
  m.turn(center, Z, m.close ? [[145, 46, BLACK], [163, 48, IRON], [167, 46, BRASS], [169, 43, IRIS]] : [[150, 49, BLACK], [168, 43, GOLD]]);
  if (m.level === 2) m.rod([0, 2, 167], [0, 2, 172], 19, BLACK, 6);
  if (m.fine) {
    m.turn(center, Z, [[169, 19, IRON], [172, 18, GLASS], [176, 15, OPTIC]], 16);
    m.rod([-7, 10, 174], [-7, 10, 177], 3.2, ICE, 8);
  }
  m.bone = 0;
}

// Cheek guards, brow, overlapping dorsal armor and a forked chin wrap around the eye.
function armor(m: Casting): void {
  if (m.level === 3) return;
  const brow: V = [.26, .25, 1], jaw: V = [.35, -.37, 1];
  m.plate([9, 0, 148], brow, [[56, 76], [6, 95], [1, 111], [36, 135], [106, 104], [143, 51], [85, 45]], ARMOR, 62, 6);
  m.plate([13, 0, 148], jaw, [[54, -77], [9, -95], [3, -138], [46, -131], [104, -89], [119, -53], [85, -39]], ARMOR, 58, 5);
  if (!m.close) return;
  m.plate([9, 0, 153], brow, [[12, 111], [37, 125], [98, 100], [126, 70], [89, 78]], STEEL, 7, 2, IRON);
  m.plate([9, 0, 155], brow, [[19, 109], [34, 115], [95, 90], [109, 78], [85, 84]], ICE, 4, 1, STEEL);
  m.plate([13, 0, 154], jaw, [[12, -131], [44, -124], [91, -89], [55, -95], [14, -110]], IRON, 11, 3, STEEL);
  m.plate([13, 0, 156], jaw, [[17, -125], [42, -119], [72, -99], [18, -114]], ICE, 6, 1, BLACK);
  m.plate([132, 12, 35], [.95, .18, .35], [[-43, -43], [-55, 23], [-34, 74], [49, 46], [65, 5], [29, -61]], PANEL, 33, 7, STEEL);
  m.plate([89, 110, -28], [.62, .82, 0], [[-54, -68], [25, -74], [59, -42], [47, 62], [18, 84], [-43, 59]], STEEL, 31, 6);
  m.plate([78, -117, -30], [.55, -.86, 0], [[-53, -63], [50, -80], [69, -25], [53, 58], [-39, 65]], IRON, 32, 5, STEEL);
  m.plate([77, 8, -121], [.55, 0, -1], [[-15, -72], [-58, -31], [-56, 46], [-10, 88], [19, 66], [1, -30]], ARMOR, 36, 5);
  m.plate([77, 8, -127], [.55, 0, -1], [[-30, -46], [-45, -25], [-46, 43], [-26, 60]], STRIP, 14, 3, IRON);
  if (!m.fine) return;
  const mandible: V = [.76, .12, .9];
  m.plate([116, 7, 103], mandible, [[-25, -20], [-28, 28], [-7, 48], [29, 34], [37, -19]], ARMOR, 43, 5);
  m.plate([119, 7, 107], mandible, [[-19, -13], [-20, 24], [-5, 39], [22, 27], [29, -12]], PANEL, 11, 3, IRON);
  m.rod([118, 20, 102], [124, 21, 109], 7, BLACK);
  m.rod([124, 21, 109], [126, 21, 111], 4, ICE);
  m.plate([117, -27, 96], [.8, -.23, .62], [[-32, -19], [42, -23], [38, 15], [-34, 18]], VENT, 25, 3, STEEL);
  m.plate([81, -120, -30], [.55, -.86, 0], [[-43, -37], [41, -63], [24, -35], [-25, -16]], STEEL, 10, 2);
  m.plate([92, 115, -27], [.62, .82, 0], [[-25, -62], [-6, -58], [31, 35], [26, 54]], BLACK, 10, 2, ARMOR);
  m.plate([93, 117, -27], [.62, .82, 0], [[-17, -52], [-10, -51], [24, 31], [22, 39]], ICE, 4, 1, IRON);
  for (const [x, y] of [[-27, 44], [22, -48]] as XY[]) {
    const top = at([89, 110, -28], Z, [.8, -.6, 0], -x, -y);
    m.rod(top, plus(top, [.6, .8, 0], 4), 6, IRON);
    m.rod(plus(top, [.6, .8, 0], 4), plus(top, [.6, .8, 0], 5), 3.6, BRASS, 6);
  }
}

// The vanes sweep behind the pivots. A cylinder under each wing houses the lift nozzle.
function nacelle(m: Casting): void {
  const front: V = [.36, .06, 1], nozzle: V = [203, 0, -46];
  m.rod([93, 5, -30], [198, 5, -30], 29, STEEL, m.close ? 12 : 5);
  if (m.level === 3) m.turn(nozzle, DOWN, [[-54, 50, STEEL], [103, 38, IRON]], 4, true);
  else m.turn(nozzle, DOWN, m.close ? [
    [-59, 31, BLACK], [-39, 52, STEEL], [16, 58, IRON], [42, 53, STEEL], [48, 53, IRON], [55, 50, STEEL], [63, 47, EDGE],
    [68, 42, ICE], [75, 42, BLACK], [91, 44, STEEL], [108, 35, IRON], [110, 31, EDGE],
    [106, 24, BLACK], [111, 22, ICE],
  ] : [[-60, 33, STEEL], [28, 54, IRON], [95, 39, STEEL], [112, 28, ICE]], m.fine ? 16 : m.close ? 10 : 6, true);
  const vane: V = [.28, .6, 1];
  m.plate([190, 0, 12], vane, [[-36, 6], [-31, 61], [119, 195], [97, 87], [42, 5]], ARMOR, 24, 5, EDGE, IRON);
  if (m.level === 3) return;
  m.plate([190, 0, 17], vane, [[-19, 18], [-12, 61], [106, 172], [79, 88], [25, 19]], IRON, 10, 3, STEEL);
  m.plate([190, 0, 20], vane, [[-7, 37], [3, 63], [94, 153], [69, 92], [16, 37]], ICE, 7, 1, STEEL);
  const shield: V = [.64, -.08, .78];
  m.plate([228, -28, 13], shield, [[-20, -20], [-13, 15], [64, 72], [51, -3], [22, -35]], STEEL, 48, 6);
  if (!m.close) {
    m.turn([178, 3, 14], front, [[-11, 44, STEEL], [17, 37, IRON], [20, 21, ICE]], 6);
    return;
  }
  m.turn([178, 3, 14], front, [[-15, 45, BLACK], [9, 45, IRON], [15, 39, EDGE], [16, 34, STEEL],
    [13, 30, BLACK], [15, 26, ICE], [17, 21, BLACK], [22, 16, PANEL]], m.fine ? 16 : 10);
  m.turn([92, 5, -30], X, [[12, 39, IRON], [38, 37, STEEL], [43, 34, BRASS], [49, 31, BLACK], [66, 33, STEEL]], 10);
  m.plate([209, 0, -113], [-.04, -.16, -1], [[-45, 18], [-58, 147], [41, 45], [26, -31], [-17, -56]], STEEL, 42, 5, ARMOR);
  m.plate([209, 0, -118], [-.04, -.16, -1], [[-29, 45], [-48, 135], [19, 51], [9, -10]], IRON, 12, 4, STEEL);
  m.plate([209, 0, -121], [-.04, -.16, -1], [[-22, 54], [-40, 118], [4, 51], [2, 17]], ICE, 9, 2, BLACK);
  m.plate([248, 45, -59], [.93, -.16, -.12], [[-33, -8], [47, 72], [57, 28], [21, -46], [-23, -36]], STEEL, 25, 4, ARMOR);
  m.plate([252, 45, -59], [.93, -.16, -.12], [[-18, -8], [42, 58], [46, 30], [22, -26]], VENT, 9, 3, IRON);
  m.plate([252, 0, -52], [.96, 0, -.26], [[-28, -52], [-39, 32], [31, 54], [43, 6], [30, -42]], VENT, 28, 5, ARMOR);
  if (!m.fine) return;
  m.plate([231, -28, 17], shield, [[7, -13], [16, 18], [54, 52], [44, 0], [23, -25]], IRON, 12, 3, ARMOR);
  m.plate([233, -28, 20], shield, [[14, -6], [21, 15], [46, 41], [39, 2], [24, -17]], VENT, 8, 2, BLACK);
  m.turn([178, 3, 14], front, [[22, 10, BLACK], [24, 8, BRASS], [26, 5, BLACK]], 8);
  for (let i = 0; i < 8; i++) {
    const a = TAU * i / 8;
    m.rod([203 + 42 * Math.cos(a), -78, -46 + 42 * Math.sin(a)], [203 + 35 * Math.cos(a), -104, -46 + 35 * Math.sin(a)], 3, ARMOR, 5);
  }
  m.rod([140, 14, -67], [176, 56, -93], 7, BLACK);
  m.rod([140, 14, -67], [160, 37, -81], 9, BRASS);
}

function make(level: number): SourceLod {
  const m = new Casting(level);
  hull(m);
  optic(m);
  for (const sign of [-1, 1]) {
    m.side = sign;
    m.bone = 0;
    armor(m);
    m.bone = sign < 0 ? 1 : 2;
    nacelle(m);
  }
  return m.finish();
}

export function eeMesh(): SourceMesh {
  return {
    id: "core:sir_ee", flat: 2, textures: eeTextures,
    materials: [eeFinish, { ...eeFinish, id: "core:sir_ee/optic", emissive: 1.15 }],
    lods: [0, 1, 2, 3].map(make),
  };
}
