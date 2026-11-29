import { pieceMiddle, RUIN_SHAPES, type RuinShape } from "../../content/ruins.ts";
import { STRUCT_UNITS } from "../../shared/coords.ts";
import { frame, frameOf } from "../../shared/world/frame.ts";
import type { RoadEntrance } from "./bridge-earthwork.ts";
import type { BridgeRecord, DeckPoint } from "./bridges.ts";
import { S } from "./ground.ts";
import { SLACK } from "./cell-lists.ts";
import { binKey } from "./raster.ts";
import { inRing, type Mason } from "./ruin-geometry.ts";
import { BESIDE, CLEAR, uprightMetres } from "./ruin-openings.ts";
import type { Site, StaticPiece } from "./statics.ts";

/** The ground an approach to a door may start from. */
const APPROACHED = new Set<number>([S.STREET, S.HIGHWAY, S.SIDEWALK, S.WALKWAY, S.PLAZA]);
const streetLevel = (ground: number, base: number): number => Math.abs(ground - base) < .4 ? base : base - Math.round((base - ground) * 4) / 4;
/**
 * How far an approach may run under or over the ground it crosses, outside its own footprint. gradeApproaches cuts or
 * fills the ground to it 5 m either side and blends back over 2 m, so deeper than this leaves a trench or a bank steeper
 * than a survivor climbs (SLOPE_COS) across whatever way passes there.
 */
export const APPROACH_DEPTH = 2;
/** The height a bridge's deck point digs the ground down to, a sample round it, once every building is planned (ruins.ts). */
export const deckCeiling = (bridge: Pick<BridgeRecord, "kind">, d: DeckPoint): number => d.y - (bridge.kind === "road_bridge" ? .02 : .4);

/** A road's entrance over a sample it raises: the road's top there, the share of the rise taken, and whether it is the road's own ground, which a deeper rise reaches. */
export interface EntranceTop { top: number; fade: number; road: boolean }
/** A sample the roads' entrances raise once every building is planned: its ground before any building, and each entrance over it in order. */
export interface Raised { ground: number; tops: EntranceTop[] }
/**
 * The samples each road's entrance raises under its first slabs, as gradeRoadEntrances (bridge-earthwork.ts) reaches them
 * and finds the road's top over them, so a way to a door is planned on the ground it will meet.
 */
export function entranceTops(site: Pick<Site, "ground">, entrances: readonly RoadEntrance[]): Map<number, Raised> {
  const g = site.ground.grid, { water, lakes, gaps, surface, height } = site.ground, out = new Map<number, Raised>();
  for (const e of entrances) {
    const slabs = e.slabs.map((p) => {
      frameOf(Math.round(p.yaw * 65536 / 360) & 65535, 0);
      return { x: Math.round(p.x * STRUCT_UNITS) / STRUCT_UNITS, y: Math.round(p.y * STRUCT_UNITS) / STRUCT_UNITS, z: Math.round(p.z * STRUCT_UNITS) / STRUCT_UNITS,
        c: frame.cos, s: frame.sin, stretch: frame.stretch, grade: Number(p.kind.match(/floorroad([1-4])_/)?.[1] ?? 0) / 32 };
    });
    const radius = e.width / 2 + 20;
    const col0 = Math.max(0, Math.floor((g.x1 - e.x - radius) / g.cell)), col1 = Math.min(g.nx - 1, Math.ceil((g.x1 - e.x + radius) / g.cell));
    const row0 = Math.max(0, Math.floor((g.z1 - e.z - radius) / g.cell)), row1 = Math.min(g.nz - 1, Math.ceil((g.z1 - e.z + radius) / g.cell));
    for (let row = row0; row <= row1; row++) for (let col = col0; col <= col1; col++) {
      const x = g.x1 - col * g.cell, z = g.z1 - row * g.cell, index = row * g.nx + col;
      if (water[index] || lakes?.body[index] || gaps[index]) continue;
      const along = (x - e.x) * e.dx + (z - e.z) * e.dz, side = Math.abs((z - e.z) * e.dx - (x - e.x) * e.dz);
      const fade = Math.min(1, (along + 8) / 4, (16 - along) / 4, (e.width / 2 + 6 - side) / 4);
      if (fade <= 0) continue;
      let nearest = Infinity, top = -Infinity, nearTop = -Infinity;
      for (const p of slabs) {
        const u = ((x - p.x) * p.c - (z - p.z) * p.s) / p.stretch, v = ((x - p.x) * p.s + (z - p.z) * p.c) / p.stretch;
        const distance = Math.max(0, Math.abs(u) - 2) ** 2 + Math.max(0, Math.abs(v) - 2) ** 2, y = p.y + .2 + v * p.grade;
        if (distance <= 2 * g.cell * g.cell) nearTop = Math.max(nearTop, y);
        if (distance < nearest - 1e-6) { nearest = distance; top = y; } else if (distance <= nearest + 1e-6) top = Math.max(top, y);
      }
      top = Math.max(top, nearTop);
      // The road's own ground as the shoulder survey (surveyRoadShoulder) reads it, which a rise past 1.25 m reaches.
      const road = along >= -6 && along <= 14 && side <= e.width / 2 + g.cell && (surface[index] === S.HIGHWAY || surface[index] === S.STREET || surface[index] === S.DECK);
      const was = out.get(index);
      if (was) was.tops.push({ top, fade, road }); else out.set(index, { ground: height[index]!, tops: [{ top, fade, road }] });
    }
  }
  return out;
}
/**
 * Whether a sample the entrances raise would stand a step over a way at `level` once raised: from the ground the way's own
 * grade leaves there, or from the ground as it lies (`now`) where the grade spares it.
 */
function buried(r: Raised, level: number, now: number): boolean {
  return [level, now].some((start) => {
    let old = start;
    for (const t of r.tops) {
      const rise = t.top - .02 - old;
      if (rise > 0 && (rise <= 1.25 || (t.road && rise <= 3.25 && old >= r.ground - .05))) old += rise * t.fade;
    }
    return old - level > ROAD_STEP;
  });
}

/**
 * How far a way to a door keeps from every other building's outline where it can: the clearance's reach beside a way,
 * which would take a wall standing on that outline (ruin-clearance.ts).
 */
export const NEIGHBOUR_CLEAR = 0.5;

/** An upright of a building planned before, at its ground storey, as the clearance would meet it: its box widened by BESIDE. */
interface Upright { x: number; z: number; c: number; s: number; w: number; d: number; foot: number; top: number; owner: number }
/** How far past its widened box an upright is listed in the bins about it, half the step a way is looked at by and more. */
const UPRIGHT_MARGIN = 0.5;
/** Metres between the places a way is looked at for an upright in its line. */
const UPRIGHT_STEP = 0.5;
/** How far in from its outline an upright may stand and still be met by another building's way. */
const OUTLINE_BAND = 1.5;

/** Whether the segment a to b on the plan meets an upright's widened box. */
function cutsUpright(o: Upright, ax: number, az: number, bx: number, bz: number): boolean {
  const local = (x: number, z: number): [number, number] => [(x - o.x) * o.c - (z - o.z) * o.s, (x - o.x) * o.s + (z - o.z) * o.c];
  const [p, q] = [local(ax, az), local(bx, bz)], half = [o.w, o.d];
  let enter = 0, leave = 1;
  for (let axis = 0; axis < 2; axis++) {
    const delta = q[axis]! - p[axis]!;
    if (Math.abs(delta) < 1e-8) { if (Math.abs(p[axis]!) >= half[axis]!) return false; }
    else { const t0 = (-half[axis]! - p[axis]!) / delta, t1 = (half[axis]! - p[axis]!) / delta; enter = Math.max(enter, Math.min(t0, t1)); leave = Math.min(leave, Math.max(t0, t1)); }
  }
  return enter <= leave;
}

/** Metres from point (px, pz) to the segment a to b. */
function toSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const ex = bx - ax, ez = bz - az, t = Math.max(0, Math.min(1, ((px - ax) * ex + (pz - az) * ez) / (ex * ex + ez * ez || 1)));
  return Math.hypot(px - ax - ex * t, pz - az - ez * t);
}

/** Whether the way from `a` to `b` comes within `within` metres of an outline's rings, or crosses one. */
export function hugs(a: { x: number; z: number }, b: { x: number; z: number }, rings: readonly (readonly number[])[], within = NEIGHBOUR_CLEAR): boolean {
  const turn = (px: number, pz: number, qx: number, qz: number, rx: number, rz: number): number => Math.sign((qx - px) * (rz - pz) - (qz - pz) * (rx - px));
  for (const ring of rings) for (let i = 2; i < ring.length; i += 2) {
    const [cx, cz, dx, dz] = [ring[i - 2]!, ring[i - 1]!, ring[i]!, ring[i + 1]!];
    if (turn(a.x, a.z, b.x, b.z, cx, cz) !== turn(a.x, a.z, b.x, b.z, dx, dz) && turn(cx, cz, dx, dz, a.x, a.z) !== turn(cx, cz, dx, dz, b.x, b.z)) return true;
    if (Math.min(toSegment(a.x, a.z, cx, cz, dx, dz), toSegment(b.x, b.z, cx, cz, dx, dz), toSegment(cx, cz, a.x, a.z, b.x, b.z), toSegment(dx, dz, a.x, a.z, b.x, b.z)) < within) return true;
  }
  return false;
}

export interface Approach { street: { x: number; y: number; z: number }; door: { x: number; y: number; z: number }; core: { x: number; y: number; z: number }; ramp: number; }
/**
 * Plans each door's approach from the street. `bridges` are dug down under their decks after every building is planned,
 * except on the samples `kept` (the road's own ground at their ends), so an approach is planned on the ground as they will
 * leave it: one that starts beside a deck starts at the dug level, and no ramp is left standing over the hole. `raised` are
 * the samples the roads' entrances raise under their first slabs (entranceTops): no way is planned under the ground raised.
 */
export function accessPlanner(site: Site, infrastructure: readonly StaticPiece[], bridges: readonly Pick<BridgeRecord, "kind" | "deck">[] = [], kept: ReadonlySet<number> = new Set(), raised: ReadonlyMap<number, Raised> = new Map()): ((m: Mason, owner: number) => Approach[]) & { reserve: (routes: Approach[]) => void; stand: (m: Mason, owner: number) => void } {
  const { surface, heaps } = site.ground; const { nx, nz, x1, z1 } = site.ground.grid;
  const dug = new Map<number, number>();
  for (const r of bridges) for (const d of r.deck) if (!d.gap) for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const row = Math.round((z1 - d.z) / 2) + dz, col = Math.round((x1 - d.x) / 2) + dx, i = row * nx + col;
    if (row >= 0 && col >= 0 && row < nz && col < nx && !kept.has(i)) dug.set(i, Math.min(dug.get(i) ?? Infinity, deckCeiling(r, d)));
  }
  const bins = new Map<string, { x: number; z: number }[]>();
  // A solid is in every 4 m bin its turned box meets, past which no point it holds can lie, so a point's own bin holds
  // every solid that can stand in its way.
  const index = (pieces: readonly StaticPiece[]): Map<number, Solid[]> => {
    const out = new Map<number, Solid[]>();
    for (const p of pieces) {
      const name = p.kind.split("_")[1] as RuinShape; const [w, h, d] = RUIN_SHAPES[name]; const angle = p.yaw * Math.PI / 180; const y = pieceMiddle(name, p.y);
      const o = { x: p.x, z: p.z, lo: y - h / 2, hi: y + h / 2, floor: p.kind.includes("_floor"), c: Math.cos(angle), s: Math.sin(angle), w: w / 2 + .45, d: d / 2 + .45 };
      const ex = o.w * Math.abs(o.c) + o.d * Math.abs(o.s) + SLACK, ez = o.w * Math.abs(o.s) + o.d * Math.abs(o.c) + SLACK;
      for (let z = Math.floor((p.z - ez) / 4); z <= Math.floor((p.z + ez) / 4); z++) for (let x = Math.floor((p.x - ex) / 4); x <= Math.floor((p.x + ex) / 4); x++) {
        const bin = out.get(binKey(x, z)); if (bin) bin.push(o); else out.set(binKey(x, z), [o]);
      }
    }
    return out;
  };
  const solids = index(infrastructure);
  const at = (x: number, z: number): number => Math.round((z1 - z) / 2) * nx + Math.round((x1 - x) / 2);
  const groundAt = (x: number, z: number): number => Math.min(site.groundAt(x, z), dug.get(at(x, z)) ?? Infinity);
  for (let row = 2; row < nz - 2; row += 4) for (let col = 2; col < nx - 2; col += 4) {
    // A door is reached from where people walk as well as from the street: the sidewalk, a walkway, a plaza.
    const i = row * nx + col; if (!APPROACHED.has(surface[i]!)) continue;
    const x = x1 - col * 2; const z = z1 - row * 2; const k = `${Math.floor(x / 64)},${Math.floor(z / 64)}`;
    if (!bins.has(k)) bins.set(k, []); bins.get(k)!.push({ x, z });
  }
  const reserved = new Map<number, Approach[]>();
  const reserve = (routes: Approach[]): void => {
    for (const a of routes) for (let z = Math.floor((Math.min(a.street.z, a.door.z) - 8) / 32); z <= Math.floor((Math.max(a.street.z, a.door.z) + 8) / 32); z++) for (let x = Math.floor((Math.min(a.street.x, a.door.x) - 8) / 32); x <= Math.floor((Math.max(a.street.x, a.door.x) + 8) / 32); x++) {
      const k = binKey(x, z); if (!reserved.has(k)) reserved.set(k, []); reserved.get(k)!.push(a);
    }
  };
  // The uprights of the buildings planned so far that stand by their outlines, in 4 m bins: a way the clearance would
  // cut one of open is never planned (ruin-clearance.ts gives such a way up).
  const uprights = new Map<number, Upright[]>();
  const stand = (m: Mason, owner: number): void => {
    const f = m.frame, outer = f.rings[0]!;
    for (const p of m.pieces) {
      const name = p.kind.split("_")[1] as RuinShape, [w, h, d] = RUIN_SHAPES[name] ?? [0, 0, 0], y = pieceMiddle(name, p.y);
      if (uprightMetres(name) === 0 || y - h / 2 > m.base + 1.2) continue;
      // Its middle on its frame, and how far in from the outline that is.
      const dx = p.x - f.x, dz = p.z - f.z, u = dx * f.c - dz * f.s, v = dx * f.s + dz * f.c;
      let edge = Infinity;
      for (let i = 1; i < outer.length; i++) edge = Math.min(edge, toSegment(u, v, outer[i - 1]![0], outer[i - 1]![1], outer[i]![0], outer[i]![1]));
      if (inRing(u, v, outer) && edge > Math.max(w, d) / 2 + OUTLINE_BAND) continue;
      const angle = p.yaw * Math.PI / 180;
      const o: Upright = { x: p.x, z: p.z, c: Math.cos(angle), s: Math.sin(angle), w: w / 2 + BESIDE, d: d / 2 + BESIDE, foot: y - h / 2, top: y + h / 2, owner };
      const ex = o.w * Math.abs(o.c) + o.d * Math.abs(o.s) + UPRIGHT_MARGIN, ez = o.w * Math.abs(o.s) + o.d * Math.abs(o.c) + UPRIGHT_MARGIN;
      for (let z = Math.floor((p.z - ez) / 4); z <= Math.floor((p.z + ez) / 4); z++) for (let x = Math.floor((p.x - ex) / 4); x <= Math.floor((p.x + ex) / 4); x++) {
        const bin = uprights.get(binKey(x, z)); if (bin) bin.push(o); else uprights.set(binKey(x, z), [o]);
      }
    }
  };
  /** Whether a way from a to b, rising from ya to yb, would have the clearance cut another building's upright open. */
  const cutsNeighbour = (owner: number, ax: number, az: number, ya: number, bx: number, bz: number, yb: number): boolean => {
    if (uprights.size === 0) return false;
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / UPRIGHT_STEP)), low = Math.min(ya, yb), high = Math.max(ya, yb);
    let last = NaN;
    for (let k = 0; k <= steps; k++) {
      const key = binKey(Math.floor((ax + (bx - ax) * k / steps) / 4), Math.floor((az + (bz - az) * k / steps) / 4));
      if (key === last) continue;
      last = key;
      // As the clearance meets a piece: its foot within CLEAR over the way, its top past the way's head.
      for (const o of uprights.get(key) ?? []) if (o.owner !== owner && o.foot <= high + CLEAR && o.top >= low + .38 && cutsUpright(o, ax, az, bx, bz)) return true;
    }
    return false;
  };
  const plan = (m: Mason, owner: number): Approach[] => {
    const out: Approach[] = [];
    const own = index(m.pieces.filter((p) => { const name = p.kind.split("_")[1] as RuinShape; const h = RUIN_SHAPES[name][1]; const y = pieceMiddle(name, p.y); return y + h / 2 > m.base + .4 && y - h / 2 < m.base + 2.2; }));
    // A walk's samples a quarter metre apart read one bin many times running: its lists are kept from the last.
    let lastKey = NaN; let ownHere: Solid[] = []; let solidsHere: Solid[] = [];
    const obstructed = (x: number, z: number, y: number): boolean => {
      const k = binKey(Math.floor(x / 4), Math.floor(z / 4));
      if (k !== lastKey) { lastKey = k; ownHere = own.get(k) ?? []; solidsHere = solids.get(k) ?? []; }
      for (const o of ownHere) if (stands(o, x, z, y, false)) return true;
      for (const o of solidsHere) if (stands(o, x, z, y, true)) return true;
      return false;
    };
    // Approaches that come within 8 m of the box round the way being walked, of a bin's or this building's: no other clashes.
    let lastReserved = NaN; let reservedHere: Approach[] = [];
    let minX = 0, maxX = 0, minZ = 0, maxZ = 0;
    const walking = (ax: number, az: number, bx: number, bz: number): void => {
      minX = Math.min(ax, bx) - NEAR - SLACK; maxX = Math.max(ax, bx) + NEAR + SLACK; minZ = Math.min(az, bz) - NEAR - SLACK; maxZ = Math.max(az, bz) + NEAR + SLACK;
      lastReserved = NaN;
    };
    const nearWay = (a: Approach): boolean => !((a.street.x < minX && a.door.x < minX) || (a.street.x > maxX && a.door.x > maxX) || (a.street.z < minZ && a.door.z < minZ) || (a.street.z > maxZ && a.door.z > maxZ));
    const reservedAt = (x: number, z: number): Approach[] => {
      const k = binKey(Math.floor(x / 32), Math.floor(z / 32));
      if (k !== lastReserved) {
        lastReserved = k;
        reservedHere = (reserved.get(k) ?? []).filter(nearWay);
      }
      return reservedHere;
    };
    // Each neighbour's outline in lattice metres, as its points' x and z, worked out when a way first comes by it.
    const outlines = new Map<number, number[][]>();
    const outlineOf = (o: number): number[][] => {
      let rings = outlines.get(o);
      if (!rings) outlines.set(o, (rings = site.footprints[o]!.building.rings.map((ring) => ring.flatMap(([e, n]) => site.toLattice(e!, n!)))));
      return rings;
    };
    for (const entry of m.entries) {
      // A door laid twice, where two stacks' lanes end at one place, is walked in by one way: a second's ramps would cross it.
      if (out.some((a) => Math.hypot(a.door.x - entry.x, a.door.z - entry.z) < 0.5)) continue;
      const insideLength = Math.hypot(entry.x - entry.coreX, entry.z - entry.coreZ);
      if (Array.from({ length: Math.ceil(insideLength) + 1 }, (_, i) => i / Math.ceil(insideLength)).some((t) => obstructed(entry.x + (entry.coreX - entry.x) * t, entry.z + (entry.coreZ - entry.z) * t, m.base))) continue;
      let ramp = 1;
      const bx = Math.floor(entry.x / 64); const bz = Math.floor(entry.z / 64); const candidates: { x: number; z: number }[] = [];
      for (let x = bx - 2; x <= bx + 2; x++) for (let z = bz - 2; z <= bz + 2; z++) candidates.push(...bins.get(`${x},${z}`) ?? []);
      // The distances worked out once sort as they would worked out at every comparison. One past 112 m is never taken,
      // and sorts after every one that may be, so leaving it out leaves the 48 nearest that may be as they were.
      const nearest = candidates.filter((p) => !(Math.abs(p.x - entry.x) > 112 || Math.abs(p.z - entry.z) > 112)).map((p) => ({ p, len: Math.hypot(p.x - entry.x, p.z - entry.z) })).filter((c) => !(c.len > 112)).sort((a, b) => a.len - b.len).slice(0, 48);
      // The first that passes and keeps within APPROACH_DEPTH of the ground; where none keeps within it, the one that keeps
      // nearest it, so a door that has a way in keeps one.
      let shallowest = null as { street: { x: number; z: number }; ramp: number; depth: number } | null;
      // Which streets passed the squares beside their way with a margin: with none they pass them too, then fail as before.
      const besideClear = new Uint8Array(nearest.length);
      const tries = (p: { x: number; z: number }, len: number, margin: number, j: number, off = NEIGHBOUR_CLEAR): boolean => {
        if (margin === 0 && besideClear[j]) return false;
        const groundY = groundAt(p.x, p.z); const y = streetLevel(groundY, m.base), sloped = Math.abs(y - m.base) > .4;
        if (len > 112 || len < 4 || y < .1 || Math.abs(y - m.base) / len > .12) return false;
        let boundary = len;
        // With no margin the squares beside are the square itself.
        const beside = margin > 0 ? [-margin, 0, margin, 0, 0, -margin, 0, margin] : [];
        // The buildings whose ground lies within two samples to either side of the way.
        const [sideX, sideZ] = [-(entry.z - p.z) / len * 1.5, (entry.x - p.x) / len * 1.5];
        const neighbours = new Set<number>();
        for (let s = 0; s <= len; s += .25) {
          const x = p.x + (entry.x - p.x) * s / len; const z = p.z + (entry.z - p.z) * s / len;
          const other = heaps.owner[at(x, z)];
          if (other !== undefined && other >= 0 && other !== owner) return false;
          for (const side of [-2, -1, 1, 2]) {
            const near = heaps.owner[at(x + sideX * side, z + sideZ * side)];
            if (near !== undefined && near >= 0 && near !== owner) neighbours.add(near);
          }
          for (let i = 0; i < beside.length; i += 2) {
            const next = heaps.owner[at(x + beside[i]!, z + beside[i + 1]!)];
            if (next !== undefined && next >= 0 && next !== owner) return false;
          }
          if (other === owner) boundary = Math.min(boundary, s);
        }
        // A way along a neighbour's wall would be cleared through it (ruin-clearance.ts): it keeps `off` every other outline.
        for (const o of neighbours) if (hugs(p, entry, outlineOf(o), off)) return false;
        besideClear[j] = 1;
        ramp = Math.max(.05, (boundary - 3) / len);
        if (Math.abs(y - m.base) > .4) ramp = Math.floor(len * ramp / 4) * 4 / len;
        if (ramp <= 0) return false;
        if (Math.abs(y - m.base) / (len * ramp) > .18) return false;
        if (cutsNeighbour(owner, p.x, p.z, y, entry.x, entry.z, m.base) || cutsNeighbour(owner, entry.x, entry.z, m.base, entry.coreX, entry.coreZ, m.base)) return false;
        let depth = 0;
        walking(p.x, p.z, entry.x, entry.z);
        const outNear = out.filter(nearWay);
        for (let s = 0; s <= len; s += .25) {
          const t = s / len; const x = p.x + (entry.x - p.x) * t; const z = p.z + (entry.z - p.z) * t;
          const level = y + (m.base - y) * Math.min(1, t / ramp);
          if (obstructed(x, z, level)) return false;
          for (const a of reservedAt(x, z)) if (clashes(a, x, z, level)) return false;
          for (const a of outNear) if (clashes(a, x, z, level)) return false;
          // A bridge's deck dug under it on its way would leave its ramp standing over the hole.
          const i = at(x, z);
          if ((dug.get(i) ?? Infinity) < level - .4) return false;
          // A road's entrance raised under its first slabs after every building (gradeRoadEntrances) would bury it.
          const lift = raised.get(i);
          if (lift && buried(lift, level, groundAt(x, z))) return false;
          // A highway's ground and a bridge's road ground are never graded to a way (gradeApproaches): a way they would bury
          // is none, and one with no ramps laid is walked on them as they lie, a step from the rest and past what stands there.
          if (onHighway(surface, nx, i) || kept.has(i)) {
            const ground = groundAt(x, z);
            if (ground - level > ROAD_STEP || (!sloped && (level - ground > ROAD_STEP || obstructed(x, z, ground)))) return false;
          }
          if (heaps.owner[i] !== owner) depth = Math.max(depth, Math.abs(groundAt(x, z) - level));
        }
        if (depth > APPROACH_DEPTH) {
          if (!shallowest || depth < shallowest.depth) shallowest = { street: p, ramp, depth };
          return false;
        }
        return true;
      };
      let found: { street: { x: number; z: number } } | undefined;
      // Last, a way that only keeps from crossing a neighbour's outline: given up later if a wall does stand in it.
      for (const [margin, off] of [[4, NEIGHBOUR_CLEAR], [0, NEIGHBOUR_CLEAR], [0, 0]] as const) {
        for (let j = 0; j < nearest.length && !found; j++) if (tries(nearest[j]!.p, nearest[j]!.len, margin, j, off)) found = { street: nearest[j]!.p };
      }
      if (!found && shallowest) ramp = shallowest.ramp;
      const street = found?.street ?? shallowest?.street;
      if (!street) continue;
      const groundY = groundAt(street.x, street.z);
      const from = { ...street, y: streetLevel(groundY, m.base) }; const door = { x: entry.x, y: m.base, z: entry.z };
      out.push({ street: from, door, core: { x: entry.coreX, y: m.base, z: entry.coreZ }, ramp });
      const length = Math.hypot(from.x - door.x, from.z - door.z);
      const hillside = Math.abs(from.y - door.y) > .4;
      if (hillside) {
        const modules = Math.round(length * ramp / 4); const dx = (door.x - from.x) / length; const dz = (door.z - from.z) / length;
        const yaw = Math.atan2(dx, dz) * 180 / Math.PI;
        for (let i = 0; i < modules; i++) {
          const lo = from.y + Math.round((door.y - from.y) * i / modules * 4) / 4;
          const hi = from.y + Math.round((door.y - from.y) * (i + 1) / modules * 4) / 4;
          const rise = Math.round(Math.abs(hi - lo) * 4);
          m.pieces.push({ kind: rise ? `core:zruin_ramp${rise}_concrete` : "core:zruin_floor4_concrete", x: from.x + dx * (i * 4 + 2), y: (lo + hi) / 2 - .2, z: from.z + dz * (i * 4 + 2), yaw: yaw + (hi < lo ? 180 : 0) });
        }
        for (let d = modules * 4 + 2; d <= length + 1; d += 2) m.pieces.push({ kind: "core:zruin_floor4_concrete", x: from.x + dx * d, y: door.y - .2, z: from.z + dz * d, yaw });
      }
      for (let d = 0; d <= length; d += 2) {
        const t = d / length; const x = from.x + (door.x - from.x) * t; const z = from.z + (door.z - from.z) * t; const y = from.y + (door.y - from.y) * Math.min(1, t / ramp);
        m.clear.push({ x, z, radius: 10 });
        if (!hillside && [-6, -4, -2, 0, 2, 4, 6].some((s) => [-4, 0, 4].some((side) => {
          const i = at(x + (door.x - from.x) / length * s - (door.z - from.z) / length * side, z + (door.z - from.z) / length * s + (door.x - from.x) / length * side);
          return site.ground.water[i] || heaps.owner[i]! >= 0 && heaps.owner[i] !== owner;
        }))) {
          m.pieces.push({ kind: "core:zruin_floor4_concrete", x, y: y - .2, z, yaw: Math.atan2(from.z - door.z, door.x - from.x) * 180 / Math.PI });
        }
      }
      const inside = Math.hypot(entry.coreX - door.x, entry.coreZ - door.z);
      for (let d = 0; d <= inside; d += 2) {
        const t = d / inside; const x = door.x + (entry.coreX - door.x) * t; const z = door.z + (entry.coreZ - door.z) * t;
        if (hillside || site.ground.water[at(x, z)] || site.groundAt(x, z) < m.base - .4) m.pieces.push({ kind: "core:zruin_floor4_concrete", x, y: m.base - .2, z, yaw: entry.yaw });
      }
    }
    return out;
  };
  return Object.assign(plan, { reserve, stand });
}
const NEAR = 8.01;
interface Solid { x: number; z: number; lo: number; hi: number; floor: boolean; c: number; s: number; w: number; d: number; }

/** Whether a solid stands in the way of a walker at (x, y, z); a floor of the infrastructure's just under it does too. */
function stands(o: Solid, x: number, z: number, y: number, infrastructure: boolean): boolean {
  const overDeck = infrastructure && o.floor && o.hi < y - .35 && o.hi > y - 3;
  if (!overDeck && (o.hi <= y + .38 || o.lo >= y + 2.1)) return false;
  const px = x - o.x; const pz = z - o.z;
  return Math.abs(px * o.c - pz * o.s) < o.w && Math.abs(px * o.s + pz * o.c) < o.d;
}

/** Whether an approach passes within 8 m of (x, z) at another level than `level`. */
function clashes(a: Approach, x: number, z: number, level: number): boolean {
  // Past 8 m and a centimetre off the box round its ends, it is past 8 m from the line: the test below says no.
  const sx = a.street.x, sz = a.street.z, ex = a.door.x, ez = a.door.z;
  if ((x < sx - NEAR && x < ex - NEAR) || (x > sx + NEAR && x > ex + NEAR) || (z < sz - NEAR && z < ez - NEAR) || (z > sz + NEAR && z > ez + NEAR)) return false;
  const dx = a.door.x - a.street.x; const dz = a.door.z - a.street.z;
  const along = Math.max(0, Math.min(1, ((x - a.street.x) * dx + (z - a.street.z) * dz) / (dx * dx + dz * dz)));
  if (Math.hypot(x - a.street.x - dx * along, z - a.street.z - dz * along) >= 8) return false;
  const other = a.street.y + (a.door.y - a.street.y) * Math.min(1, along / a.ramp);
  return Math.abs(other - level) > .35;
}

/** The ground of streets, crossings and walks, which a building's cuts leave alone. */
export const STREET_GROUND = new Set<number>([S.STREET, S.HIGHWAY, S.CROSSWALK, S.SIDEWALK]);
/** A highway's ground, which a way to a door is graded to but never through: a street's it grades as it meets it. */
const ROAD_GROUND = new Set<number>([S.HIGHWAY]);
/** Whether sample `i` is a highway's ground: its own, or a crossing painted over it, which a graded way would leave a ridge of. */
function onHighway(surface: Uint8Array, nx: number, i: number): boolean {
  return ROAD_GROUND.has(surface[i]!) || (surface[i] === S.CROSSWALK && [i - 1, i + 1, i - nx, i + nx].some((j) => ROAD_GROUND.has(surface[j]!)));
}
/** How far under a highway's ground it crosses a way may run: a step a survivor climbs (species stepUp). */
const ROAD_STEP = 0.5;

export function gradeApproaches(site: Site, approaches: readonly Approach[], owner: number, protectedGround?: ReadonlySet<number>, spareStreets = false): void {
  const { height, water, heaps, surface } = site.ground; const { nx, nz, x1, z1 } = site.ground.grid;
  for (const a of approaches) {
    const dx = a.door.x - a.street.x; const dz = a.door.z - a.street.z; const length = Math.hypot(dx, dz);
    for (let row = Math.max(0, Math.floor((z1 - Math.max(a.street.z, a.door.z) - 5) / 2)); row <= Math.min(nz - 1, Math.ceil((z1 - Math.min(a.street.z, a.door.z) + 5) / 2)); row++) for (let col = Math.max(0, Math.floor((x1 - Math.max(a.street.x, a.door.x) - 5) / 2)); col <= Math.min(nx - 1, Math.ceil((x1 - Math.min(a.street.x, a.door.x) + 5) / 2)); col++) {
      const i = row * nx + col; if (water[i] || protectedGround?.has(i) || (spareStreets && onHighway(surface, nx, i)) || (owner >= 0 && heaps.owner[i]! >= 0 && heaps.owner[i] !== owner)) continue;
      const x = x1 - col * 2; const z = z1 - row * 2;
      const t = Math.max(0, Math.min(1, ((x - a.street.x) * dx + (z - a.street.z) * dz) / (length * length)));
      const distance = Math.hypot(x - a.street.x - dx * t, z - a.street.z - dz * t); if (distance >= 5) continue;
      const y = Math.abs(a.street.y - a.door.y) < .4 ? a.door.y : a.street.y + (a.door.y - a.street.y) * Math.min(1, t / a.ramp); const weight = Math.min(1, (5 - distance) / 2);
      height[i] = height[i]! * (1 - weight) + y * weight;
    }
  }
}
