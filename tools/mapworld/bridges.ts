import { frame as packedFrame, frameOf as packedFrameOf } from "../../shared/world/frame.ts";
import { pieceMiddle, RUIN_SHAPES, type RuinShape } from "../../content/ruins.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { binKey } from "./raster.ts";
import type { Grid } from "./base.ts";
import { Mason, type Frame, type Point } from "./ruin-geometry.ts";
import type { Site, StaticPiece } from "./statics.ts";
import { roadEntrances, roadRunout, roadRunoutClearance, surveyRoadShoulder, type RoadEntrance } from "./bridge-earthwork.ts";
import { roadIndex } from "./street-cars.ts";
import { pathsOf, readWays, type Path } from "./ways.ts";
import { makeSuspension, SUSPENDED } from "./suspension.ts";
import { HEADROOM, marinaDocks } from "../boat/marinas.ts";
import { DOCK } from "../../content/docks.ts";

export interface DeckPoint { x: number; y: number; z: number; yaw: number; gap: boolean; }
export interface BridgeRecord {
  id: number; name: string | null; kind: string; class: string | null; layer: number | null; width: number;
  length: number; blocks: number; status: string; heightRule: string; low: number; high: number;
  deck: DeckPoint[]; swim: { x: number; z: number; dx: number; dz: number; distance: number }[];
  access: { name: string; points: DeckPoint[] }[];
  approaches: number;
  entrances: RoadEntrance[];
}
/** A way kept clear through what is built after the bridges; `deck` where a building is opened round it (deckCut): a deck's
 * own, or the water a body swims under one. */
export interface Corridor { a: Point; b: Point; width: number; low: number; high: number; deck?: boolean }
export const worldFrame = (grid: Pick<Grid, "sizeX" | "sizeZ">): Frame => ({ x: 0, z: 0, yaw: 0, c: 1, s: 0, width: grid.sizeX, depth: grid.sizeZ, rings: [] });
/** Of a way's deck points, so many to one place it can be swum under: 94.5 m. */
const SWIM_EVERY = 27;
/** Metres a level of a way's layer stands over the level under it: a deck and a lorry's headroom. */
export const LEVEL = 5.5;
/** Metres round where two levels meet within which a way back from the higher down to the lower fuses them. */
const REACH = 250;
/** Metres the ground at a rail line's end stands over the ground under its deck, or the ground ahead over it, on an embankment. */
const EMBANKMENT = 1.5;
/** Metres along the plan from where a deck meets another level within which it joins decks as a junction: a level's rise. */
const JOINT = 80;
/** A path's level: its way's layer, kept to 1 to 4. */
const levelOf = (p: Path): number => Math.max(1, Math.min(4, p.way.layer ?? 1));
const key = (p: Point, kind: string): string => `${kind === "rail_bridge" ? "rail" : "road"}:${Math.round(p[0] * 5)},${Math.round(p[1] * 5)}`;

/** A road's square deck keeps its footprint; its top follows adjacent grades, including the turn onto level road. */
export function roadDeckSlab(deck: readonly DeckPoint[], index: number, terminalGround?: number): { shape: RuinShape; yaw: number; y: number } {
  const d = deck[index]!, a = d.yaw * Math.PI / 180, dx = Math.cos(a), dz = -Math.sin(a);
  let low = d.y, high = d.y;
  if (!d.gap) for (const other of [deck[index - 1], deck[index + 1]]) {
    if (!other || other.gap) continue;
    const x = other.x - d.x, z = other.z - d.z, along = x * dx + z * dz;
    // At a sharp junction the other branch cannot supply this plate's longitudinal slope.
    if (Math.abs(along) < Math.hypot(x, z) * .7 || Math.abs(along) < .01) continue;
    const grade = (other.y - d.y) / along;
    if (along < 0) low = d.y - grade * 2;
    else high = d.y + grade * 2;
  }
  // The outer end of a dry approach meets actual ground, not the terminal centre's clearance.
  // Otherwise a nominal quarter-metre deck leaves a square bumper-height lip before its first slope.
  // The outer foot can be farther from the centre on an ordinary uphill exit (Hollywood Freeway: .558 m).
  // Include that grade rather than leaving a flat plate followed by the rising terrain; the slab rise stays capped.
  const groundedEnd = terminalGround !== undefined && Math.abs(d.y - terminalGround) <= .75 && (index === 0 || index === deck.length - 1);
  if (groundedEnd) {
    if (index === 0) low = terminalGround;
    else high = terminalGround;
  }
  const rise = high - low, step = Math.min(4, Math.round(Math.abs(rise) * 8));
  let y = (low + high) / 2 - .2;
  // Anchor the quantized slab at its outer edge exactly; the small residual stays at the overlapping inner seam.
  if (groundedEnd) y = (index === 0 ? low + Math.sign(rise) * step / 16 : high - Math.sign(rise) * step / 16) - .2;
  return step ? { shape: `floorroad${step}` as RuinShape, yaw: d.yaw + (rise > 0 ? 90 : 270), y } : { shape: "floor4", yaw: d.yaw, y };
}

export function makeBridges(site: Site, accept: (m: Mason) => boolean): { records: BridgeRecord[]; corridors: Corridor[]; outlines: { id: number; status: string }[] } {
  const grid = site.ground.grid; const { nx, nz, x0, z0, x1, z1 } = grid;
  // A marina's piers are its docks, which the build lays out with the dock kit (tools/boat/marinas.ts).
  const marinaPaths = [...marinaDocks(site).values()].flat(), docks = new Set(marinaPaths.map((p) => p.way.id));
  const { paths: all, outlines } = pathsOf(readWays(site.source), grid), paths = all.filter((p) => !docks.has(p.way.id));
  const roads = roadIndex(site);
  const at = (x: number, z: number): number => Math.max(0, Math.min(nz - 1, Math.round((z1 - z) / 2))) * nx + Math.max(0, Math.min(nx - 1, Math.round((x1 - x) / 2)));
  // The sea's water or a lake's, which an approach or a ramp does not go down into.
  const wetAt = (i: number): boolean => site.ground.water[i] !== 0 || (site.ground.lakes?.body[i] ?? 0) !== 0;
  const wet = (p: Point): boolean => site.ground.water[at(p[0], p[1])] === 1 || (site.ground.lakes?.body[at(p[0], p[1])] ?? 0) !== 0;
  // A layer lifts a deck only where it crosses or is stacked over one of a lower layer (below): a way tagged a layer up all
  // its length, as one of two streetcar tracks side by side, stays at its class's height elsewhere.
  const nominal = (p: Path, point: Point): number => {
    const ground = site.groundAt(...point);
    // Over the sea's water or a lake's surface.
    const water = site.waterAt(...point);
    if (p.way.kind === "breakwater") return Math.max(water + 1.2, ground + .2);
    if (p.way.kind === "pier") return Math.max(water + 2, ground + .2);
    const rail = p.way.kind === "rail_bridge";
    const base = rail ? p.way.class === "monorail" ? 12 : 16 : /motorway|trunk/.test(p.way.class ?? "") ? 8 : 5;
    return Math.max(base, ground + (rail ? 7 : 5));
  };
  // Every way's points by place. Ways of different levels sharing two places or more are a stack's storeys, not a junction.
  const visits = new Map<string, { p: Path; i: number }[]>();
  for (const p of paths) p.points.forEach((point, i) => {
    const k = key(point, p.way.kind), list = visits.get(k);
    if (list) list.push({ p, i }); else visits.set(k, [{ p, i }]);
  });
  const pairKey = (a: Path, b: Path): string => a.way.id < b.way.id ? `${a.way.id},${b.way.id}` : `${b.way.id},${a.way.id}`;
  const shared = new Map<string, number>();
  for (const list of visits.values()) {
    const seen = new Set<string>();
    for (const a of list) for (const b of list) {
      const k = pairKey(a.p, b.p);
      if (a.p.way.id >= b.p.way.id || levelOf(a.p) === levelOf(b.p) || seen.has(k)) continue;
      seen.add(k); shared.set(k, (shared.get(k) ?? 0) + 1);
    }
  }
  const end = (v: { p: Path; i: number }): boolean => v.i === 0 || v.i === v.p.points.length - 1;
  // A node is a place and a level. Levels join only where a way ends on another and no way of its own level is there to
  // take it, as a ramp ends on its freeway; not where ways only pass, run along each other, or a stair meets its storey.
  const parent = new Map<string, string>();
  const find = (k: string): string => { let r = k; for (let up = parent.get(r); up !== undefined && up !== r; up = parent.get(r)) r = up; if (r !== k) parent.set(k, r); return r; };
  const nodeKey = (v: { p: Path; i: number }): string => `${key(v.p.points[v.i]!, v.p.way.kind)}:${levelOf(v.p)}`;
  for (const list of visits.values()) for (const a of list) for (const b of list) {
    const alone = (v: { p: Path; i: number }): boolean => end(v) && !list.some((o) => o.p.way.id !== v.p.way.id && levelOf(o.p) === levelOf(v.p));
    if (levelOf(a.p) === levelOf(b.p) || !(alone(a) || alone(b)) || (shared.get(pairKey(a.p, b.p)) ?? 0) >= 2) continue;
    const ra = find(nodeKey(a)), rb = find(nodeKey(b));
    if (ra !== rb) parent.set(rb < ra ? ra : rb, rb < ra ? rb : ra);
  }
  // A clipped end is where the map's edge cuts the way, not where it ends.
  const clipped = (v: { p: Path; i: number }): boolean => (v.i === 0 && v.p.spans[0]!.lo > 0) || (v.i === v.p.points.length - 1 && v.p.spans.at(-1)!.hi < 1);
  // On flat ground a rail line's end goes on as a viaduct the map has not drawn, as through an elevated station.
  const embanked = (v: { p: Path; i: number }): boolean => {
    const at = v.p.points[v.i]!, next = v.p.points[v.i === 0 ? 1 : v.i - 1]!, length = Math.hypot(next[0] - at[0], next[1] - at[1]) || 1;
    const dx = (next[0] - at[0]) / length, dz = (next[1] - at[1]) / length, here = site.groundAt(...at);
    let under = Infinity, beyond = -Infinity;
    for (const s of [10, 20, 30]) {
      under = Math.min(under, site.groundAt(at[0] + dx * s, at[1] + dz * s));
      beyond = Math.max(beyond, site.groundAt(at[0] - dx * s, at[1] - dz * s));
    }
    return here - under >= EMBANKMENT || beyond - here >= EMBANKMENT;
  };
  interface Node { p: Point; visits: { p: Path; i: number }[]; degree: number; level: number; height: number; terminal: boolean; rail: boolean }
  const nodes = new Map<string, Node>();
  const roots = new Map<Path, string[]>();
  for (const p of paths) roots.set(p, []);
  for (const list of visits.values()) for (const v of list) {
    const k = find(nodeKey(v)), node = nodes.get(k);
    roots.get(v.p)![v.i] = k;
    if (node) { node.visits.push(v); node.degree += end(v) ? 1 : 2; }
    else nodes.set(k, { p: v.p.points[v.i]!, visits: [v], degree: end(v) ? 1 : 2, level: 0, height: 0, terminal: false, rail: v.p.way.kind === "rail_bridge" });
  }
  for (const n of nodes.values()) {
    // A node stands at the lowest level that runs through it, or that ends there where none does.
    const passing = n.visits.filter((v) => !end(v));
    n.level = Math.min(...(passing.length ? passing : n.visits).map((v) => levelOf(v.p)));
    n.height = Math.max(...n.visits.filter((v) => levelOf(v.p) === n.level).map((v) => nominal(v.p, n.p)));
    const only = n.visits[0]!;
    n.terminal = n.degree === 1 && !clipped(only) && !wet(n.p) && only.p.way.kind !== "breakwater" && (only.p.way.kind !== "rail_bridge" || embanked(only));
    if (n.terminal) n.height = Math.max(.25, site.groundAt(...n.p) + .1);
  }
  const edges: { a: string; b: string; length: number; grade: number; level: number }[] = [];
  for (const p of paths) for (let i = 1; i < p.points.length; i++) {
    const a = p.points[i - 1]!, b = p.points[i]!;
    // A deck hung from cables keeps the height it left the land at; others may fall at a tenth toward their class.
    edges.push({ a: roots.get(p)![i - 1]!, b: roots.get(p)![i]!, length: Math.hypot(b[0] - a[0], b[1] - a[1]), grade: SUSPENDED.has(p.way.structure ?? "") ? .005 : .10, level: levelOf(p) });
  }
  // A rail line's end on its embankment is not raised: the line comes down to it instead, having no approach to count on.
  const held = (n: Node): boolean => n.terminal && n.rail;
  // A shared graph gives adjoining ways the same deck elevation. Raise low nodes only enough to keep steps walkable.
  // A way of a higher level does not raise the node where it meets a lower one, but rises from it at the same grade.
  for (let pass = 0; pass < 40; pass++) {
    let changed = false;
    for (const edge of edges) {
      const a = nodes.get(edge.a)!; const b = nodes.get(edge.b)!; const delta = edge.length * edge.grade;
      if (edge.level <= a.level && !held(a) && a.height < b.height - delta) { a.height = b.height - delta; changed = true; }
      if (edge.level <= b.level && !held(b) && b.height < a.height - delta) { b.height = a.height - delta; changed = true; }
    }
    if (!changed) break;
  }
  for (let level = 0; level < 4; level++) for (let pass = 0; pass < 40; pass++) {
    let changed = false;
    for (const edge of edges) {
      const a = nodes.get(edge.a)!; const b = nodes.get(edge.b)!; const delta = edge.length * edge.grade;
      // Level 0 is the rail lines' ends on their embankments, which their decks come down to.
      if (level === 0 ? !(a.rail && b.rail) : edge.level <= level) continue;
      if ((level === 0 || (a.level >= level && b.level > level)) && b.height > a.height + delta) { b.height = a.height + delta; changed = true; }
      if ((level === 0 || (b.level >= level && a.level > level)) && a.height > b.height + delta) { a.height = b.height + delta; changed = true; }
    }
    if (!changed) break;
  }
  // Paths that share a node meet there: one continues the other where both end at it, else one joins the other there.
  const meets = new Map<string, "continues" | "joins">();
  // Of two ways that join, the one ending where the other runs on.
  const joiner = new Map<string, Path>();
  for (const n of nodes.values()) for (const a of n.visits) for (const b of n.visits) {
    if (a.p.way.id === b.p.way.id) continue;
    const k = pairKey(a.p, b.p);
    if (n.visits.every(end)) meets.set(k, "continues"); else if (!meets.has(k)) meets.set(k, "joins");
    if (end(a) && !end(b) && !joiner.has(k)) joiner.set(k, a.p);
  }
  const records: BridgeRecord[] = []; const corridors: Corridor[] = [];
  // `numbers` are each deck point's number along its way from the way's own start (ways.ts Span), NaN where a cut clips the
  // way; an approach's points go on counting from the end it leaves.
  const planned: { p: Path; deck: DeckPoint[]; length: number; numbers: number[] }[] = [];
  for (const p of paths.sort((a, b) => Number(b.way.kind === "rail_bridge") - Number(a.way.kind === "rail_bridge") || a.way.id - b.way.id)) {
    const deck: DeckPoint[] = []; const numbers: number[] = []; let length = 0;
    for (let k = 1; k < p.points.length; k++) {
      const a = p.points[k - 1]!; const b = p.points[k]!; const len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < .01) continue;
      const y0 = nodes.get(roots.get(p)![k - 1]!)!.height; const y1 = nodes.get(roots.get(p)![k]!)!.height;
      const dx = (b[0] - a[0]) / len; const dz = (b[1] - a[1]) / len;
      // The points stand where the way's whole segment has them, so a cut that clips it moves none but its own end.
      const { first, steps: byLength, lo, hi } = p.spans[k - 1]!; const kept = hi - lo;
      const steps = Math.max(1, byLength, Math.ceil(Math.abs(y1 - y0) / .25 / kept)); const clear = .5 * kept / len;
      const put = (t: number, number: number): void => {
        const x = a[0] + dx * len * t; const z = a[1] + dz * len * t;
        const y = Math.round(Math.max(y0 + (y1 - y0) * t, site.groundAt(x, z) + .1) * 16) / 16;
        const gap = [-4, 0, 4].some((s) => site.ground.gaps[at(x + dx * s, z + dz * s)] === 1);
        deck.push({ x, y, z, yaw: Math.atan2(-dz, dx) * 180 / Math.PI, gap }); numbers.push(number);
      };
      if (lo > 0) put(0, NaN);
      for (let j = 0; j <= steps; j++) {
        if (k > 1 && j === 0) continue;
        const u = j / steps;
        if (lo > 0 ? u < lo + clear : u < 0) continue;
        if (hi < 1 ? u > hi - clear : u > 1) continue;
        put((u - lo) / kept, first + Math.floor(j * byLength / steps));
      }
      if (hi < 1) put(1, NaN);
      length += len;
    }
    // Under half a metre of a way inside the map's edge leaves it one point: no bridge.
    if (deck.length >= 2) planned.push({ p, deck, length, numbers });
  }
  /** Whether point `i` of a deck is the first with a number that is `phase` past a multiple of `every`: every third, every ninth. */
  const marked = (numbers: readonly number[], i: number, every: number, phase = 0): boolean => Number.isFinite(numbers[i]) && ((numbers[i]! % every) + every) % every === phase && numbers[i] !== numbers[i - 1];
  const deckBins = new Map<string, { d: DeckPoint; width: number; path: Path }[]>();
  for (const { p, deck } of planned) for (const d of deck) {
    const k = `${Math.floor(d.x / 16)},${Math.floor(d.z / 16)}`;
    if (!deckBins.has(k)) deckBins.set(k, []); deckBins.get(k)!.push({ d, width: p.width, path: p });
  }
  // Where each path meets a path of another level, and the levels there: near there decks join as at a junction, not as
  // levels apart.
  const joints = new Map<Path, { at: Point; levels: number[] }[]>();
  for (const n of nodes.values()) {
    const levels = [...new Set(n.visits.map((v) => levelOf(v.p)))];
    if (levels.length > 1) for (const v of n.visits) { const list = joints.get(v.p); if (list) list.push({ at: n.p, levels }); else joints.set(v.p, [{ at: n.p, levels }]); }
  }
  const zoned = (p: Path, d: DeckPoint): boolean => (joints.get(p) ?? []).some(({ at: [x, z] }) => Math.hypot(x - d.x, z - d.z) < JOINT);
  // Where two paths' centre lines cross on the plan, however shallow.
  const crossings = new Map<string, Point[]>();
  const crossesAt = (p: Path, q: Path): Point[] => {
    const k = pairKey(p, q), known = crossings.get(k); if (known) return known;
    const found: Point[] = [];
    for (let i = 1; i < p.points.length; i++) for (let j = 1; j < q.points.length; j++) {
      const [a, b, c, d] = [p.points[i - 1]!, p.points[i]!, q.points[j - 1]!, q.points[j]!];
      const ex = b[0] - a[0], ez = b[1] - a[1], fx = d[0] - c[0], fz = d[1] - c[1], den = ex * fz - ez * fx;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((c[0] - a[0]) * fz - (c[1] - a[1]) * fx) / den, u = ((c[0] - a[0]) * ez - (c[1] - a[1]) * ex) / den;
      if (t > 0 && t < 1 && u > 0 && u < 1) found.push([a[0] + ex * t, a[1] + ez * t]);
    }
    crossings.set(k, found); return found;
  };
  /** The levels a path may stand at near a place: its own, and every level it meets within JOINT of it. */
  const span = (p: Path, [x, z]: Point): [number, number] => {
    let lo = levelOf(p), hi = lo;
    for (const { at: [jx, jz], levels } of joints.get(p) ?? []) if (Math.hypot(jx - x, jz - z) < JOINT) for (const l of levels) { lo = Math.min(lo, l); hi = Math.max(hi, l); }
    return [lo, hi];
  };
  // Two decks of different levels stand a level apart along all they overlap, or not at all: where they share a place
  // without joining there, where their centre lines cross and the levels either meets near there leave them a level
  // apart, or away from where either meets another level, where one's centre line runs inside the other's deck along it
  // or one ends inside it. Else, decks less than one body-height apart are a junction: of one level, side by side, or near
  // where either meets another level. A deck and the one it continues are one road, and a way ending on another runs on it.
  const stacks = new Map<string, { along: boolean; ends: boolean; zoned: boolean }>();
  // An end of a deck the cut does not clip.
  const ending = (deck: readonly DeckPoint[], numbers: readonly number[], d: DeckPoint): boolean => (d === deck[0] && Number.isFinite(numbers[0])) || (d === deck.at(-1) && Number.isFinite(numbers.at(-1)));
  for (const { p, deck, numbers } of planned) for (const d of deck) {
    const bx = Math.floor(d.x / 16); const bz = Math.floor(d.z / 16);
    for (let x = bx - 2; x <= bx + 2; x++) for (let z = bz - 2; z <= bz + 2; z++) for (const other of deckBins.get(`${x},${z}`) ?? []) {
      if (other.path === p || levelOf(other.path) === levelOf(p)) continue;
      const plan = Math.hypot(other.d.x - d.x, other.d.z - d.z), key = pairKey(p, other.path);
      if (plan >= (p.width + other.width) / 2 + 1) continue;
      const e = stacks.get(key) ?? stacks.set(key, { along: false, ends: false, zoned: false }).get(key)!;
      if (Math.abs(Math.cos((other.d.yaw - d.yaw) * Math.PI / 180)) >= .9 && plan < Math.max(p.width, other.width) / 2) e.along = true;
      if (ending(deck, numbers, d) && plan < other.width / 2) e.ends = true;
      if (zoned(p, d) || zoned(other.path, other.d)) e.zoned = true;
    }
  }
  const apart = (p: Path, q: Path): boolean => {
    const key = pairKey(p, q);
    if (levelOf(p) === levelOf(q) || meets.has(key)) return false;
    // A place they share without joining there is a level over the other's.
    if ((shared.get(key) ?? 0) >= 1) return true;
    const at = crossesAt(p, q);
    if (at.length) return at.every((c) => { const [a, b] = span(p, c), [e, f] = span(q, c); return b < e || f < a; });
    const e = stacks.get(key);
    return !!(e?.along || e?.ends) && !e.zoned;
  };
  // How each pair of decks near each other stands, by their places in `planned`.
  const order = new Map<Path, number>(planned.map(({ p }, k) => [p, k]));
  // `at`: the middles of the 32 m squares where they touch.
  // `overlaps`: they share a deck somewhere, along each other.
  interface Relation { a: number; b: number; how: "apart" | "continues" | "joins" | "near" | "fused"; at: Point[]; squares: Set<string>; overlaps: boolean }
  const relations = new Map<number, Relation>();
  const relation = (k: number, m: number) => relations.get(Math.min(k, m) * planned.length + Math.max(k, m));
  planned.forEach(({ p, deck }, k) => { for (const d of deck) {
    const bx = Math.floor(d.x / 16); const bz = Math.floor(d.z / 16), square = `${Math.floor(d.x / 32)},${Math.floor(d.z / 32)}`;
    for (let x = bx - 2; x <= bx + 2; x++) for (let z = bz - 2; z <= bz + 2; z++) for (const other of deckBins.get(`${x},${z}`) ?? []) {
      const m = order.get(other.path)!, plan = Math.hypot(other.d.x - d.x, other.d.z - d.z);
      if (m === k || plan >= (p.width + other.width) / 2 + 2) continue;
      let r = relation(k, m);
      if (!r) {
        const met = meets.get(pairKey(p, other.path));
        const how = apart(p, other.path) ? "apart" : met === "continues" ? "continues" : met === "joins" && levelOf(other.path) !== levelOf(p) ? "joins" : "near";
        relations.set(Math.min(k, m) * planned.length + Math.max(k, m), r = { a: k, b: m, how, at: [], squares: new Set(), overlaps: false });
      }
      // Decks of two levels share a deck where they run along each other overlapping a metre or more.
      const depth = (p.width + other.width) / 2 - plan;
      if (depth >= 1 && Math.abs(Math.cos((other.d.yaw - d.yaw) * Math.PI / 180)) >= .9) r.overlaps = true;
      if (!r.squares.has(square)) { r.squares.add(square); r.at.push([(Math.floor(d.x / 32) + .5) * 32, (Math.floor(d.z / 32) + .5) * 32]); }
    }
  } });
  // A level stands over a lower one unless a way leads from it back down to the lower one near where they meet: along
  // decks it continues and decks of one level beside each other, and up the levels by any deck rising from a lower one
  // beside it, joining it or standing over it. Then the two would lift each other away: they are fused, one structure.
  const links = planned.map((): Relation[] => []);
  for (const r of relations.values()) { links[r.a]!.push(r); links[r.b]!.push(r); }
  /** The 32 m squares within REACH of where a pair touches: a way back must keep to them. */
  const rounds = new Map<Relation, Set<string>>();
  const round = (r: Relation): Set<string> => {
    const known = rounds.get(r); if (known) return known;
    const squares = new Set<string>(), n = Math.ceil(REACH / 32);
    rounds.set(r, squares);
    for (const [x, z] of r.at) {
      const sx = Math.floor(x / 32), sz = Math.floor(z / 32);
      for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) if (Math.hypot(i, j) * 32 <= REACH) squares.add(`${sx + i},${sz + j}`);
    }
    return squares;
  };
  /** The way back, as the pairs it goes through, or undefined. */
  const loop = (r: Relation): Relation[] | undefined => {
    const [lo, hi] = levelOf(planned[r.a]!.p) < levelOf(planned[r.b]!.p) ? [r.a, r.b] : [r.b, r.a];
    const near = round(r), within = (s: Relation): boolean => [...s.squares].some((k) => near.has(k));
    const from = new Map<number, [number, Relation] | undefined>([[hi, undefined]]), queue = [hi];
    while (queue.length) {
      const v = queue.pop()!;
      for (const s of links[v]!) {
        const w = s.a === v ? s.b : s.a;
        if (s === r || from.has(w)) continue;
        const level = levelOf(planned[w]!.p) === levelOf(planned[v]!.p), up = levelOf(planned[w]!.p) > levelOf(planned[v]!.p);
        const ends = s.how === "joins" ? joiner.get(pairKey(planned[v]!.p, planned[w]!.p)) : undefined;
        // A way ending on another lifts it no more, but where it lies on the other they settle both ways.
        const lifts = s.how === "continues" || s.how === "fused" || (s.how === "near" && (level || s.overlaps)) || (ends ? ends === planned[w]!.p || (s.overlaps && ends === planned[v]!.p) : up);
        if (!lifts || !within(s)) continue;
        from.set(w, [v, s]);
        if (w === lo) {
          const way: Relation[] = [];
          for (let at = from.get(w); at; at = from.get(at[0])) way.push(at[1]);
          return way;
        }
        queue.push(w);
      }
    }
    return undefined;
  };
  for (let changed = true; changed;) {
    changed = false;
    for (const r of relations.values()) if (r.how === "apart" && loop(r)) { r.how = "fused"; changed = true; }
  }
  // Each deck point's neighbours by how it moves with them: `beside` both ways within a body-height, `joined` both ways,
  // `follows` and `upward` (within a body-height) it rises to them, and it stands a level over `under`.
  let beside: DeckPoint[][][] = [], joined: DeckPoint[][][] = [], follows: DeckPoint[][][] = [], upward: DeckPoint[][][] = [];
  let under: { o: DeckPoint; r: Relation }[][][] = [];
  const place = (): void => {
    beside = []; joined = []; follows = []; upward = []; under = [];
    planned.forEach(({ p, deck }, k) => {
      for (const list of [beside, joined, follows, upward, under]) list.push([]);
      for (const d of deck) {
        const near: DeckPoint[] = [], one: DeckPoint[] = [], lower: DeckPoint[] = [], up: DeckPoint[] = [], below: { o: DeckPoint; r: Relation }[] = [];
        // Of each deck it settles with, a point settles with the nearest point only, so that neither creeps up the other's
        // grade pass after pass; with a deck of another level, only where the two overlap.
        const nearest = new Map<number, { o: DeckPoint; plan: number; list: DeckPoint[] | undefined }>();
        const take = (m: number, o: DeckPoint, plan: number, list: DeckPoint[] | undefined): void => { if (plan < (nearest.get(m)?.plan ?? Infinity)) nearest.set(m, { o, plan, list }); };
        // So too a level stands over, and rises to, the nearest point of each lower deck: no lift rides along a deck but
        // by its grade, and only a short way can lead a lift round to where it came from.
        const over = new Map<number, { o: DeckPoint; plan: number; r: Relation }>(), rise = new Map<number, { o: DeckPoint; plan: number }>();
        const bx = Math.floor(d.x / 16); const bz = Math.floor(d.z / 16);
        for (let x = bx - 2; x <= bx + 2; x++) for (let z = bz - 2; z <= bz + 2; z++) for (const other of deckBins.get(`${x},${z}`) ?? []) {
          const m = order.get(other.path)!, r = m === k ? undefined : relation(k, m);
          if (!r) continue;
          const plan = Math.hypot(other.d.x - d.x, other.d.z - d.z), lowerLevel = levelOf(other.path) < levelOf(p);
          // A point settles only with decks that touch it there, as the pair was found touching.
          if (plan >= (p.width + other.width) / 2 + 2) continue;
          if (r.how === "apart") { if (lowerLevel && plan < (p.width + other.width) / 2 + 1 && plan < (over.get(m)?.plan ?? Infinity)) over.set(m, { o: other.d, plan, r }); }
          else if (r.how === "continues") take(m, other.d, plan, one);
          else if (r.how === "joins") {
            // The way that ends runs on the other, a higher one only by their joint; else a higher level runs on a lower.
            // Where a way ending on another lies on it, the two settle together like decks of one level.
            const ends = joiner.get(pairKey(p, other.path)), lying = ends === p && r.overlaps && plan < (p.width + other.width) / 2;
            if (lying) take(m, other.d, plan, near);
            else if (ends ? ends === p && (lowerLevel || zoned(p, d)) : lowerLevel) take(m, other.d, plan, lower);
          }
          else if (r.how === "fused" || levelOf(other.path) === levelOf(p)) take(m, other.d, plan, near);
          else {
            if (lowerLevel && plan < (rise.get(m)?.plan ?? Infinity)) rise.set(m, { o: other.d, plan });
            take(m, other.d, plan, r.overlaps && plan < (p.width + other.width) / 2 ? near : undefined);
          }
        }
        for (const { o, list } of nearest.values()) list?.push(o);
        for (const { o, r } of over.values()) below.push({ o, r });
        for (const { o } of rise.values()) up.push(o);
        beside.at(-1)!.push(near); joined.at(-1)!.push(one); follows.at(-1)!.push(lower); upward.at(-1)!.push(up); under.at(-1)!.push(below);
      }
    });
  };
  // Every change lifts, and the grade carries it along the deck.
  const meet = (d: DeckPoint, o: DeckPoint): void => { d.y = o.y = Math.max(d.y, o.y); };
  const fade = (): void => {
    for (const { deck } of planned) for (const direction of [1, -1]) {
      for (let i = direction > 0 ? 1 : deck.length - 2; i >= 0 && i < deck.length; i += direction) {
        const a = deck[i - direction]!; const b = deck[i]!;
        b.y = Math.max(b.y, a.y - Math.min(.25, Math.hypot(a.x - b.x, a.z - b.z) * .1));
      }
    }
  };
  const settle = (): void => planned.forEach(({ deck }, k) => deck.forEach((d, n) => {
    for (const o of beside[k]![n]!) if (Math.abs(o.y - d.y) < 3.2) meet(d, o);
    for (const o of joined[k]![n]!) meet(d, o);
    for (const o of follows[k]![n]!) d.y = Math.max(d.y, o.y);
    for (const o of upward[k]![n]!) if (o.y - d.y < 3.2) d.y = Math.max(d.y, o.y);
  }));
  // Decks settle together first; then the levels stand apart. Across levels a deck follows only a lower one beside it,
  // but where it shares a deck with one.
  place();
  for (let pass = 0; pass < 16; pass++) { settle(); fade(); }
  // A dock laid from the bank under a pier needs its first module and a body's headroom clear (tools/boat/marinas.ts).
  const landEnds: Point[] = marinaPaths.flatMap((q) => [q.points[0]!, q.points.at(-1)!]).filter((e) => site.groundAt(...e) > site.waterAt(...e) - .2);
  const overDock = new Map<DeckPoint, number>();
  for (const { p, deck } of planned) if (p.way.kind === "pier") for (const d of deck) {
    // The dock's first module's headroom, a module's length out from its end, meets the pier's slabs within this.
    const reach = p.width / 2 + (DOCK.walk - .6) / 2 + DOCK.length;
    const near = landEnds.filter(([x, z]) => Math.hypot(x - d.x, z - d.z) < reach);
    if (near.length) overDock.set(d, Math.max(...near.map((e) => Math.max(site.waterAt(...e) + DOCK.height, site.groundAt(...e) + .1 + DOCK.fall))) + HEADROOM + .5);
  }
  for (let pass = 0; pass < 24; pass++) {
    settle();
    planned.forEach(({ deck }, k) => deck.forEach((d, n) => { for (const { o } of under[k]![n]!) if (d.y < o.y + LEVEL) d.y = o.y + LEVEL; }));
    for (const [d, y] of overDock) if (d.y < y) d.y = y;
    fade();
  }
  for (const { deck } of planned) for (const d of deck) d.y = Math.round(d.y * 16) / 16;
  const approaches = new Map<Path, number>();
  // A rail line's approach comes down onto its embankment, where its end is one.
  for (const { p, deck, numbers } of planned.filter(({ p }) => p.way.kind === "road_bridge" || p.way.kind === "rail_bridge")) {
    for (const end of [0, 1]) {
      if (p.way.kind === "rail_bridge" && !nodes.get((end ? roots.get(p)!.at(-1) : roots.get(p)![0])!)!.terminal) continue;
      const d = (end ? deck.at(-1) : deck[0])!; const next = (end ? deck.at(-2) : deck[1])!;
      const length = Math.hypot(d.x - next.x, d.z - next.z); if (length < .01 || d.gap) continue;
      const dx = (d.x - next.x) / length; const dz = (d.z - next.z) / length;
      const ground = site.groundAt(d.x, d.z); if (ground < .1 || d.y - ground < .4) continue;
      const bx = Math.floor(d.x / 16); const bz = Math.floor(d.z / 16);
      let joined = false;
      for (let x = bx - 2; x <= bx + 2; x++) for (let z = bz - 2; z <= bz + 2; z++) for (const other of deckBins.get(`${x},${z}`) ?? []) {
        if (other.path === p || Math.abs(other.d.y - d.y) > .75) continue;
        const ox = other.d.x - d.x; const oz = other.d.z - d.z; const along = ox * dx + oz * dz;
        if (along > 2 && along < 12 && Math.abs(ox * dz - oz * dx) < p.width / 2 + 1) joined = true;
      }
      if (joined) continue;
      for (let reach = 12; reach <= 120; reach += 4) {
        const x = d.x + dx * reach; const z = d.z + dz * reach; const y = Math.ceil((site.groundAt(x, z) + .1) * 16) / 16;
        if (y < .5 || y > d.y || (d.y - y) / reach > .1) continue;
        const count = Math.max(Math.ceil(reach / 3), Math.ceil((d.y - y) / .25)); const ramp: DeckPoint[] = [];
        for (let i = 1; i <= count; i++) {
          const t = i / count; const px = d.x + dx * reach * t; const pz = d.z + dz * reach * t; const top = Math.round((d.y + (y - d.y) * t) * 16) / 16;
          if (px < x0 + p.width || pz < z0 + p.width || px > x1 - p.width || pz > z1 - p.width || site.groundAt(px, pz) > top + .1 || [-p.width / 2 - 3, 0, p.width / 2 + 3].some((s) => site.ground.heaps.owner[at(px - dz * s, pz + dx * s)]! >= 0 || wetAt(at(px - dz * s, pz + dx * s)))) break;
          let crosses = false;
          for (let bx = Math.floor(px / 16) - 2; bx <= Math.floor(px / 16) + 2; bx++) for (let bz = Math.floor(pz / 16) - 2; bz <= Math.floor(pz / 16) + 2; bz++) for (const other of deckBins.get(`${bx},${bz}`) ?? []) {
            const difference = Math.abs(other.d.y - top);
            if (other.path !== p && difference > .3 && difference < 3 && Math.hypot(other.d.x - px, other.d.z - pz) < (p.width + other.width) / 2 + 3) crosses = true;
          }
          if (crosses) break;
          ramp.push({ x: px, y: top, z: pz, yaw: d.yaw, gap: false });
        }
        if (ramp.length !== count) continue;
        if (end) { const last = numbers.at(-1)!; deck.push(...ramp); numbers.push(...ramp.map((_, i) => last + i + 1)); }
        else { const first = numbers[0]!; deck.unshift(...ramp.reverse()); numbers.unshift(...ramp.map((_, i) => first - ramp.length + i)); }
        for (const d of ramp) {
          const k = `${Math.floor(d.x / 16)},${Math.floor(d.z / 16)}`;
          if (!deckBins.has(k)) deckBins.set(k, []); deckBins.get(k)!.push({ d, width: p.width, path: p });
        }
        approaches.set(p, (approaches.get(p) ?? 0) + 1); break;
      }
    }
  }
  const drivingEnds = planned.filter(({ p }) => p.way.kind === "road_bridge" && !/^(footway|cycleway|pedestrian|path|steps|bridleway)$/.test(p.way.class ?? ""))
    .flatMap(({ p, deck }) => roadEntrances(site, deck, undefined, p.width));
  for (const e of drivingEnds) roadRunout(site, e, roads);
  const obstructsDriving = roadRunoutClearance(drivingEnds);
  const access = new Map<Path, BridgeRecord["access"]>();
  const stations = JSON.parse(readFileSync(join(site.source, "blocks/places.json"), "utf8")) as { kind: string; name: string; e: number; n: number }[];
  const rail = planned.filter(({ p }) => p.way.kind === "rail_bridge");
  const accessFeet: Point[] = [];
  for (const station of stations.filter((s) => s.kind === "station").sort((a, b) => a.name.localeCompare(b.name))) {
    const [sx, sz] = site.toLattice(station.e, station.n);
    const candidates = rail.flatMap(({ p, deck, numbers }) => deck.filter((d, i) => marked(numbers, i, 3) && !d.gap && Math.hypot(d.x - sx, d.z - sz) < 100).map((d) => ({ p, d })));
    candidates.sort((a, b) => Math.hypot(a.d.x - sx, a.d.z - sz) - Math.hypot(b.d.x - sx, b.d.z - sz));
    let found = false;
    for (const { p, d } of candidates) {
      if (found) break;
      if (accessFeet.some(([x, z]) => Math.hypot(x - d.x, z - d.z) < 180)) continue;
      const angle = d.yaw * Math.PI / 180;
      for (const side of [-1, 1]) {
        const nx = Math.sin(angle) * side; const nz = Math.cos(angle) * side;
        const edge = p.width / 2 + .75;
        const length = Math.round(Math.max(8, Math.min(60, (d.y - site.groundAt(d.x + nx * 24, d.z + nz * 24)) * 2 + 4)) / 4) * 4;
        const x = d.x + nx * (edge + length); const z = d.z + nz * (edge + length);
        const base = d.y - Math.floor((d.y - site.groundAt(x, z) - .05) * 4) / 4;
        if (base < .5 || d.y - base < 3 || d.y - base > 24) continue;
        const modules = length / 4; const count = modules * 10;
        const heights = Array.from({ length: modules + 1 }, (_, i) => base + Math.round((d.y - base) * i / modules * 4) / 4);
        if (heights.slice(1).some((y, i) => y - heights[i]! < .25 || y - heights[i]! > 3)) continue;
        const points: DeckPoint[] = [];
        for (let i = 0; i <= count; i++) {
          const t = i / count; const px = x - nx * length * t; const pz = z - nz * length * t;
          const module = Math.min(modules - 1, Math.floor(i / 10)); const along = (i - module * 10) / 10;
          const y = heights[module]! + (heights[module + 1]! - heights[module]!) * along;
          if (px < x0 + 8 || pz < z0 + 8 || px > x1 - 8 || pz > z1 - 8 || site.groundAt(px, pz) > y + .08 || [-1, 0, 1].some((s) => site.ground.heaps.owner[at(px + nz * s, pz - nx * s)]! >= 0 || wetAt(at(px + nz * s, pz - nx * s)))) break;
          let overhead = false;
          for (let bx = Math.floor(px / 16) - 2; bx <= Math.floor(px / 16) + 2; bx++) for (let bz = Math.floor(pz / 16) - 2; bz <= Math.floor(pz / 16) + 2; bz++) for (const other of deckBins.get(`${bx},${bz}`) ?? []) {
            const q = other.d;
            const turn = q.yaw * Math.PI / 180; const dx = px - q.x; const dz = pz - q.z;
            const alongRoad = Math.abs(dx * Math.cos(turn) - dz * Math.sin(turn));
            const acrossRoad = Math.abs(dx * Math.sin(turn) + dz * Math.cos(turn));
            if (q.y > y + .35 && q.y - .4 < y + 2.1 && alongRoad < 2.45 && acrossRoad < other.width / 2 + .45) overhead = true;
            if (other.path.way.kind === "road_bridge" && !/^(footway|cycleway|pedestrian|path|steps|bridleway)$/.test(other.path.way.class ?? "") &&
              y > q.y + .35 && y < q.y + 3.8 && alongRoad < 4.5 && acrossRoad < other.width / 2 + 2.5) overhead = true;
          }
          if (overhead || obstructsDriving(px, y, pz)) break;
          points.push({ x: px, y, z: pz, yaw: Math.atan2(-nx, -nz) * 180 / Math.PI, gap: false });
        }
        if (points.length !== count + 1) continue;
        if (!access.has(p)) access.set(p, []);
        access.get(p)!.push({ name: station.name, points }); accessFeet.push([x, z]); found = true; break;
      }
    }
  }
  const swims = new Map<Path, BridgeRecord["swim"]>();
  const swimLines: { a: Point; b: Point }[] = [];
  // Water a body swims through: deep, off a building's footprint, and under no deck lower than one it may swim under.
  const swimmable = (x: number, z: number): boolean => {
    if (site.groundAt(x, z) >= -1.8 || site.ground.heaps.owner[at(x, z)]! >= 0) return false;
    for (let bx = Math.floor(x / 16) - 2; bx <= Math.floor(x / 16) + 2; bx++) for (let bz = Math.floor(z / 16) - 2; bz <= Math.floor(z / 16) + 2; bz++) for (const other of deckBins.get(`${bx},${bz}`) ?? []) {
      if (!other.d.gap && other.d.y <= .8 && Math.hypot(other.d.x - x, other.d.z - z) < other.width / 2 + 1) return false;
    }
    return true;
  };
  for (const { p, deck, numbers } of planned) {
    // The first deck point that can be swum under in each run of SWIM_EVERY of the way's points, wherever a cut clips it.
    const selected: BridgeRecord["swim"] = []; let last = -1;
    if (p.way.kind !== "breakwater") deck.forEach((d, i) => {
      const run = Math.floor(numbers[i]! / SWIM_EVERY);
      if (run === last || !marked(numbers, i, 9) || d.gap || d.y <= .8 || site.groundAt(d.x, d.z) >= -1.8) return;
      const angle = d.yaw * Math.PI / 180; const dx = Math.sin(angle); const dz = Math.cos(angle); const distance = p.width / 2 + 5;
      if (!Array.from({ length: Math.ceil(distance * 2) + 1 }, (_, i) => i - distance).every((s) => swimmable(d.x + dx * s, d.z + dz * s))) return;
      selected.push({ x: d.x, z: d.z, dx, dz, distance }); last = run;
    });
    swims.set(p, selected);
    for (const d of selected) {
      const a: Point = [d.x - d.dx * d.distance, d.z - d.dz * d.distance]; const b: Point = [d.x + d.dx * d.distance, d.z + d.dz * d.distance]; swimLines.push({ a, b });
      for (let s = -d.distance - 2; s <= d.distance + 2; s++) for (let side = -2; side <= 2; side++) {
        const i = at(d.x + d.dx * s - d.dz * side, d.z + d.dz * s + d.dx * side);
        if (site.ground.water[i]) site.ground.height[i] = Math.min(-3, site.ground.height[i]!);
      }
    }
  }
  const laneIndex = new Map<string, { a: DeckPoint; b: DeckPoint }[]>();
  for (const deck of [...planned.map((p) => p.deck), ...[...access.values()].flat().map((a) => a.points)]) for (let i = 1; i < deck.length; i++) {
    const a = deck[i - 1]!; const b = deck[i]!; if (a.gap || b.gap) continue;
    for (let x = Math.floor((Math.min(a.x, b.x) - 6) / 16); x <= Math.floor((Math.max(a.x, b.x) + 6) / 16); x++) for (let z = Math.floor((Math.min(a.z, b.z) - 6) / 16); z <= Math.floor((Math.max(a.z, b.z) + 6) / 16); z++) {
      const k = `${x},${z}`; if (!laneIndex.has(k)) laneIndex.set(k, []); laneIndex.get(k)!.push({ a, b });
    }
  }
  for (const { p, deck, length, numbers } of planned) {
    const m = new Mason(worldFrame(grid), 0);
    for (const a of access.get(p) ?? []) {
      const start = a.points[0]!; m.put("step", start.x, start.y - .2, start.z, "concrete", start.yaw);
      for (let i = 0; i < a.points.length - 1; i += 10) {
        const d = a.points[i]!; const end = a.points[i + 10]!;
        m.put(`ramp${Math.round((end.y - d.y) * 4)}` as RuinShape, (d.x + end.x) / 2, (d.y + end.y) / 2 - .2, (d.z + end.z) / 2, "concrete", d.yaw);
        m.cover(d.x, d.z, 16);
        for (let top = end.y - .4; top > site.groundAt(end.x, end.z); top -= 4) m.put("pier4", end.x, top - 2, end.z);
      }
      const end = a.points.at(-1)!; const turn = end.yaw * Math.PI / 180;
      m.put("floor4", end.x + Math.sin(turn) * 2, end.y - .2, end.z + Math.cos(turn) * 2, "concrete", end.yaw);
    }
    const rows: StaticPiece[][] = deck.map(() => []);
    for (let i = 0; i < deck.length; i++) {
      const d = deck[i]!; if (d.gap) continue;
      const a = d.yaw * Math.PI / 180; const dx = Math.cos(a); const dz = -Math.sin(a);
      packedFrameOf(Math.round(d.yaw * 65536 / 360) & 65535, 0);
      // Share collision's lattice axes. A few millimetres of overlap close coordinate rounding cracks between lanes;
      // otherwise a centre ray can see an underpass through an apparent continuous deck.
      const lateralX = p.way.kind === "road_bridge" ? packedFrame.sin * packedFrame.stretch : -dz;
      const lateralZ = p.way.kind === "road_bridge" ? packedFrame.cos * packedFrame.stretch : dx;
      const end = i === 0 ? -2 : i === deck.length - 1 ? 2 : 0;
      const foot: Point = [d.x + dx * end, d.z + dz * end];
      // One cross-road profile: fitting each lane separately makes a transverse stair at the road's centre.
      const ground = end && !wet(foot) ? site.groundAt(...foot) : undefined;
      for (let side = -p.width / 2 + 2; side < p.width / 2; side += 4) {
        const overlap = p.way.kind === "road_bridge" ? .998 : 1;
        const x = d.x + lateralX * side * overlap, z = d.z + lateralZ * side * overlap;
        // A lane over another way's authored broken span leaves it open.
        if (site.ground.gaps[at(x, z)] === 1) continue;
        const slab = p.way.kind === "road_bridge" ? roadDeckSlab(deck, i, ground) : { shape: "floor4" as const, yaw: d.yaw, y: d.y - .2 };
        m.put(slab.shape, x, slab.y, z, "concrete", slab.yaw);
        rows[i]!.push(m.pieces.at(-1)!);
      }
      m.cover(d.x, d.z, p.width / 2 + 10);
      if (p.way.kind === "breakwater") {
        if (marked(numbers, i, 3)) m.put("rubble4", d.x, d.y - .1, d.z, "concrete", d.yaw + 17);
      } else if (marked(numbers, i, 3) && i > 1 && i < deck.length - 2) {
        for (const side of [-1, 1]) if ((numbers[i]! + side + p.way.id) % 11 !== 0) m.put("sill4", d.x - dz * (p.width / 2 + .15) * side, d.y + .45, d.z + dx * (p.width / 2 + .15) * side, p.way.kind === "rail_bridge" ? "rust" : "limestone", d.yaw);
      }
      // No support stands where a dock comes in under the pier from the bank.
      if (marked(numbers, i, 9, 4) && p.way.kind !== "breakwater" && !overDock.has(d) && !(SUSPENDED.has(p.way.structure ?? "") && site.ground.water[at(d.x, d.z)] === 1)) {
        for (const side of p.width > 4 ? [-p.width / 2 + .7, p.width / 2 - .7] : [0]) {
          const x = d.x - dz * side; const z = d.z + dx * side; const bed = site.groundAt(x, z);
          for (let top = d.y - .4; top > bed; top -= 4) m.put("pier4", x, top - 2, z);
        }
      }
    }
    // Side furniture from one branch must not cross another branch's walking line.
    for (let i = m.pieces.length - 1; i >= 0; i--) {
      const p = m.pieces[i]!; const shape = p.kind.split("_")[1] as RuinShape;
      if (shape.startsWith("floor") || shape.startsWith("rubble") || shape.startsWith("ramp") || shape === "step") continue;
      const [w, h, d] = RUIN_SHAPES[shape]; const angle = p.yaw * Math.PI / 180;
      const blocked = (laneIndex.get(`${Math.floor(p.x / 16)},${Math.floor(p.z / 16)}`) ?? []).some(({ a, b }) => {
        const dx = b.x - a.x; const dz = b.z - a.z; const den = dx * dx + dz * dz;
        const t = Math.max(0, Math.min(1, den ? ((p.x - a.x) * dx + (p.z - a.z) * dz) / den : 0));
        const x = a.x + dx * t - p.x; const z = a.z + dz * t - p.z; const y = a.y + (b.y - a.y) * t;
        return p.y + h / 2 > y + .1 && p.y - h / 2 < y + 2.2 && Math.abs(x * Math.cos(angle) - z * Math.sin(angle)) < w / 2 + .65 && Math.abs(x * Math.sin(angle) + z * Math.cos(angle)) < d / 2 + .65;
      });
      const swimmer = shape.startsWith("pier") && p.y + h / 2 > -1.8 && p.y - h / 2 < .4 && swimLines.some(({ a, b }) => {
        const dx = b[0] - a[0]; const dz = b[1] - a[1]; const t = Math.max(0, Math.min(1, ((p.x - a[0]) * dx + (p.z - a[1]) * dz) / (dx * dx + dz * dz)));
        return Math.hypot(p.x - a[0] - dx * t, p.z - a[1] - dz * t) < 1.5;
      });
      if (blocked || swimmer) m.pieces.splice(i, 1);
    }
    const record: BridgeRecord = { id: p.way.id, name: p.way.name, kind: p.way.kind, class: p.way.class, layer: p.way.layer, width: p.width,
      length: Number(length.toFixed(1)), blocks: m.pieces.length, status: "built", heightRule: "class clearance; a layer 5.5 m over a lower one it crosses, is stacked over or ends on, unless a way leads back down to it within 250 m; shared vertices at their lowest through level, higher ways rising from them; dry terminal at ground, a rail one on its embankment; target grade 10% before 1/16 m quantization; deck steps <=0.3125 m; decks of one level joined where they touch; across levels a deck rises to a lower one beside it, and two that overlap along each other settle together",
      low: Math.min(...deck.map((d) => d.y)), high: Math.max(...deck.map((d) => d.y)), deck, swim: [], access: [], approaches: approaches.get(p) ?? 0, entrances: [] };
    if (!m.pieces.length) record.status = "no pieces";
    else if (!accept(m)) record.status = "budget rejected";
    else {
      // A pier's deck is the ground the buildings on it stand on, which it cuts as it always has; a bridge's deck opens
      // a building it passes through.
      const through = p.way.kind !== "pier" && p.way.kind !== "breakwater";
      for (let k = 1; k < deck.length; k++) {
        const a = deck[k - 1]!; const b = deck[k]!; if (a.gap || b.gap) continue;
        corridors.push({ a: [a.x, a.z], b: [b.x, b.z], width: p.width + 2, low: Math.min(a.y, b.y) - .5, high: Math.max(a.y, b.y) + 3.5, deck: through });
      }
      if (p.way.kind === "road_bridge" && !/^(footway|cycleway|pedestrian|path|steps|bridleway)$/.test(p.way.class ?? "")) {
        record.entrances = roadEntrances(site, deck, rows, p.width);
        // Buildings are laid out and their ground levelled after bridges. Reserve each real dry abutment too:
        // protecting only the deck centre lets a neighbouring floor excavate the last metre below its outer edge.
        for (const e of record.entrances) {
          const line = roadRunout(site, e, roads);
          if (line !== undefined) surveyRoadShoulder(site, e, roads, line);
          corridors.push({ a: [e.x - e.dx * 4, e.z - e.dz * 4], b: [e.x + e.dx * 2, e.z + e.dz * 2],
            width: e.width + 4, low: e.y - .5, high: e.y + 3.5 });
          for (let i = 1; i < (e.runout?.length ?? 0); i++) {
            const a = e.runout![i - 1]!, b = e.runout![i]!;
            corridors.push({ a: [a.x, a.z], b: [b.x, b.z], width: e.width + 4,
              low: Math.min(a.y, b.y) - .5, high: Math.max(a.y, b.y) + 3.5 });
          }
        }
      }
      record.swim = swims.get(p) ?? [];
      // A building standing in the water a swim crosses under the deck is opened there: 3 m either side of its line, 2 m past
      // each end, from 2.5 m under the water to a metre over it.
      for (const w of record.swim) corridors.push({ a: [w.x - w.dx * (w.distance + 2), w.z - w.dz * (w.distance + 2)], b: [w.x + w.dx * (w.distance + 2), w.z + w.dz * (w.distance + 2)], width: 6, low: -2.5, high: 1, deck: true });
      record.access = access.get(p) ?? [];
      for (const a of record.access) for (let k = 1; k < a.points.length; k++) {
        const start = a.points[k - 1]!; const end = a.points[k]!;
        corridors.push({ a: [start.x, start.z], b: [end.x, end.z], width: 4, low: Math.min(start.y, end.y) - .5, high: Math.max(start.y, end.y) + 2.5 });
      }
    }
    records.push(record);
  }
  outlines.push(...makeSuspension(site, planned, accept));
  return { records, corridors, outlines };
}

/** Whether a deck's corridor passes through a building of `height` on `base`, which deckCut opens rather than a hole. */
export const throughDeck = (r: Corridor, base: number, height: number): boolean => r.deck === true && r.high >= base && r.low < base + height;

export function bridgeHoles(frame: Frame, corridors: readonly Corridor[], base: number, height: number): Frame {
  const rings = [...frame.rings];
  for (const r of corridors) {
    if (r.high < base || r.low > base + height + 2.5 || throughDeck(r, base, height)) continue;
    const local = ([x, z]: Point): Point => [(x - frame.x) * frame.c - (z - frame.z) * frame.s, (x - frame.x) * frame.s + (z - frame.z) * frame.c];
    const a = local(r.a); const b = local(r.b); const margin = r.width / 2 + 1;
    if (Math.min(a[0], b[0]) > frame.width / 2 + margin || Math.max(a[0], b[0]) < -frame.width / 2 - margin || Math.min(a[1], b[1]) > frame.depth / 2 + margin || Math.max(a[1], b[1]) < -frame.depth / 2 - margin) continue;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]); if (length < .01) continue;
    const dx = (b[0] - a[0]) / length; const dz = (b[1] - a[1]) / length;
    rings.push([[a[0] - dx - dz * margin, a[1] - dz + dx * margin], [b[0] + dx - dz * margin, b[1] + dz + dx * margin], [b[0] + dx + dz * margin, b[1] + dz - dx * margin], [a[0] - dx + dz * margin, a[1] - dz - dx * margin]]);
  }
  return { ...frame, rings };
}

/** Metres under a deck's underside a floor needs for a body to stand on it: nearer, it is in the deck's way. */
const BODY = 2.5;
/** Metres on the plan from an upright beside a deck within which what is over the deck stays: a bay. */
const HOLD = 8;
const STAIR_SHAPES = new Set(["flight", "step", "landing"]);

export interface DeckCut { pieces: number; over: number; kept: number; stairs: number; rooms: number; doors: number }

/** What deckCut took from the buildings the city kept, summed, and its line for the build's log. */
export function deckTally(): { add: (cut: DeckCut) => void; line: () => string } {
  const sum = { buildings: 0, pieces: 0, over: 0, kept: 0, stairs: 0, rooms: 0, doors: 0 };
  return {
    add: (cut) => { if (cut.pieces === 0) return; sum.buildings++; for (const k of Object.keys(cut) as (keyof DeckCut)[]) sum[k] += cut[k]; },
    line: () => `ruins: ${sum.buildings} buildings opened round a deck through them: ${sum.pieces} pieces in its way taken out, ${sum.kept} kept over it and ${sum.over} with no upright beside it; ${sum.stairs} stairs, ${sum.rooms} rooms or ways out and ${sum.doors} doors gone with them`,
  };
}

/**
 * Opens a laid building where a deck passes through it. What stands in the deck's corridor from a body's height under its
 * underside to its headroom is taken out. What is over that stays where an upright of the building's own stands beside the
 * deck at its height within HOLD, as storeys stay over a street through a building; else it goes too. A stair that lost a
 * flight goes whole with its route; a room or a way out that lost its floor, and a door in the deck's way, go too.
 */
export function deckCut(m: Mason, corridors: readonly Corridor[], height: number): DeckCut {
  const tally: DeckCut = { pieces: 0, over: 0, kept: 0, stairs: 0, rooms: 0, doors: 0 };
  const rects = corridors.filter((c) => throughDeck(c, m.base, height)).map((c) => {
    const dx = c.b[0] - c.a[0], dz = c.b[1] - c.a[1], l = Math.hypot(dx, dz) || 1;
    return { x: (c.a[0] + c.b[0]) / 2, z: (c.a[1] + c.b[1]) / 2, ux: dx / l, uz: dz / l, long: l / 2 + 1, half: c.width / 2, low: c.low - BODY, high: c.high };
  });
  if (!rects.length) return tally;
  type Rect = (typeof rects)[number];
  const boxes = m.pieces.map((p) => {
    const shape = p.kind.split("_")[1] as RuinShape, dims = RUIN_SHAPES[shape] ?? [2, 1.5, 2], a = p.yaw * Math.PI / 180;
    const middle = RUIN_SHAPES[shape] ? pieceMiddle(shape, p.y) : p.y + dims[1] / 2;
    return { x: p.x, z: p.z, c: Math.cos(a), s: Math.sin(a), w: dims[0] / 2, d: dims[2] / 2, foot: middle - dims[1] / 2, top: middle + dims[1] / 2, shape: shape as string, tall: dims[1] };
  });
  type Box = (typeof boxes)[number];
  // Separating axes of a piece's turned box and a corridor's on the plan: its own two and the corridor's two.
  const crosses = (b: Box, r: Rect): boolean => {
    const dx = b.x - r.x, dz = b.z - r.z;
    for (const [nx, nz] of [[b.c, -b.s], [b.s, b.c], [r.ux, r.uz], [-r.uz, r.ux]] as const) {
      const box = b.w * Math.abs(b.c * nx - b.s * nz) + b.d * Math.abs(b.s * nx + b.c * nz);
      const corridor = r.long * Math.abs(r.ux * nx + r.uz * nz) + r.half * Math.abs(r.ux * nz - r.uz * nx);
      if (Math.abs(dx * nx + dz * nz) >= box + corridor - .01) return false;
    }
    return true;
  };
  const inside = (r: Rect, x: number, z: number): boolean => Math.abs((x - r.x) * r.ux + (z - r.z) * r.uz) <= r.long && Math.abs((z - r.z) * r.ux - (x - r.x) * r.uz) <= r.half;
  const gone = new Uint8Array(m.pieces.length), over = new Int32Array(m.pieces.length).fill(-1);
  boxes.forEach((b, i) => { if (rects.some((r) => b.top > r.low + .01 && b.foot < r.high - .01 && crosses(b, r))) gone[i] = 1; });
  tally.pieces = gone.reduce((n, g) => n + g, 0);
  boxes.forEach((b, i) => { if (!gone[i]) over[i] = rects.findIndex((r) => b.foot >= r.high - .01 && crosses(b, r)); });
  // The building's own uprights beside the deck at its height: walls, piers, fins and panels, out of every corridor.
  const upright = (b: Box): boolean => b.tall >= 2 && !b.shape.startsWith("floor") && !STAIR_SHAPES.has(b.shape) && !/^z(roof|pitch)/.test(b.shape);
  const beside = boxes.filter((b, i) => !gone[i] && over[i] < 0 && upright(b) && !rects.some((r) => crosses(b, r)));
  boxes.forEach((b, i) => {
    const r = rects[over[i]!];
    if (!r) return;
    const held = beside.some((u) => u.foot < r.high && u.top > r.low && Math.hypot(u.x - b.x, u.z - b.z) - Math.hypot(u.w, u.d) - Math.hypot(b.w, b.d) <= HOLD);
    if (held) tally.kept++; else { gone[i] = 1; tally.over++; }
  });
  const index = new Map(m.pieces.map((p, i) => [p, i]));
  for (const group of m.assemblies) if (group.some((p) => gone[index.get(p) ?? -1])) for (const p of group) { const i = index.get(p); if (i !== undefined) gone[i] = 1; }
  // A stair that lost a piece goes whole, with its route: its flights, steps and landings in its tile.
  const tiles: { x: number; z: number; c: number; s: number }[] = [];
  for (let k = m.routes.length - 1; k >= 0; k--) {
    const route = m.routes[k]!, a = route.yaw * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    const own = m.pieces.map((p, i) => (STAIR_SHAPES.has(boxes[i]!.shape) && Math.abs((p.x - route.x) * c - (p.z - route.z) * s) <= 4.2 && Math.abs((p.x - route.x) * s + (p.z - route.z) * c) <= 4.2 ? i : -1)).filter((i) => i >= 0);
    if (!own.some((i) => gone[i])) continue;
    for (const i of own) gone[i] = 1;
    m.routes.splice(k, 1); m.stairsAt.splice(k, 1); tiles.push({ x: route.x, z: route.z, c, s }); tally.stairs++;
  }
  if (tally.stairs && !m.routes.length) m.roof = false;
  const inStair = (p: { x: number; z: number }): boolean => tiles.some((t) => Math.abs((p.x - t.x) * t.c - (p.z - t.z) * t.s) <= 4.2 && Math.abs((p.x - t.x) * t.s + (p.z - t.z) * t.c) <= 4.2);
  const inWay = (p: { x: number; y: number; z: number }): boolean => rects.some((r) => p.y >= r.low && p.y <= r.high && inside(r, p.x, p.z));
  const floors = boxes.map((b, i) => ({ b, i })).filter(({ b }) => b.shape.startsWith("floor") || b.shape === "landing");
  const onFloor = (b: Box, p: { x: number; y: number; z: number }): boolean => {
    const dx = p.x - b.x, dz = p.z - b.z;
    return Math.abs(b.top - p.y) <= .35 && Math.abs(dx * b.c - dz * b.s) <= b.w + .2 && Math.abs(dx * b.s + dz * b.c) <= b.d + .2;
  };
  // A point over the ground storey whose floor went and no other is under it has lost its floor.
  const floored = (p: { x: number; y: number; z: number }): boolean => p.y <= m.base + 1 || !floors.some(({ b, i }) => gone[i] && onFloor(b, p)) || floors.some(({ b, i }) => !gone[i] && onFloor(b, p));
  const keeps = (points: readonly { x: number; y: number; z: number }[]): boolean => points.every((p) => !inWay(p) && !inStair(p) && floored(p));
  for (const list of [m.rooms, m.escapes] as { points: { x: number; y: number; z: number }[] }[][]) for (let k = list.length - 1; k >= 0; k--) if (!keeps(list[k]!.points)) { list.splice(k, 1); tally.rooms++; }
  for (let k = m.entries.length - 1; k >= 0; k--) if (inWay(m.entries[k]!)) { m.entries.splice(k, 1); tally.doors++; }
  for (let k = m.alternatives.length - 1; k >= 0; k--) if (inWay(m.alternatives[k]!.entry) || !keeps(m.alternatives[k]!.path)) m.alternatives.splice(k, 1);
  const kept = m.pieces.filter((_, i) => !gone[i]);
  m.pieces.length = 0; m.pieces.push(...kept);
  return tally;
}

export function corridorIndex(corridors: readonly Corridor[]): ((frame: Frame) => Corridor[]) & { add: (c: Corridor) => void; some: (frame: Frame, test: (c: Corridor) => boolean) => boolean } {
  const bins = new Map<number, Corridor[]>();
  const add = (c: Corridor): void => {
    for (let x = Math.floor((Math.min(c.a[0], c.b[0]) - c.width) / 128); x <= Math.floor((Math.max(c.a[0], c.b[0]) + c.width) / 128); x++) for (let z = Math.floor((Math.min(c.a[1], c.b[1]) - c.width) / 128); z <= Math.floor((Math.max(c.a[1], c.b[1]) + c.width) / 128); z++) {
      const k = binKey(x, z); const bin = bins.get(k); if (bin) bin.push(c); else bins.set(k, [c]);
    }
  };
  for (const c of corridors) add(c);
  const lookup = (frame: Frame): Corridor[] => {
    const found = new Set<Corridor>(); const radius = Math.hypot(frame.width, frame.depth) / 2;
    for (let x = Math.floor((frame.x - radius) / 128); x <= Math.floor((frame.x + radius) / 128); x++) for (let z = Math.floor((frame.z - radius) / 128); z <= Math.floor((frame.z + radius) / 128); z++) for (const c of bins.get(binKey(x, z)) ?? []) found.add(c);
    return [...found];
  };
  /** Whether `test` holds for a corridor lookup would give, without making the list: one in more than one bin is tried more than once. */
  const some = (frame: Frame, test: (c: Corridor) => boolean): boolean => {
    const radius = Math.hypot(frame.width, frame.depth) / 2;
    for (let x = Math.floor((frame.x - radius) / 128); x <= Math.floor((frame.x + radius) / 128); x++) for (let z = Math.floor((frame.z - radius) / 128); z <= Math.floor((frame.z + radius) / 128); z++) for (const c of bins.get(binKey(x, z)) ?? []) if (test(c)) return true;
    return false;
  };
  return Object.assign(lookup, { add, some });
}
