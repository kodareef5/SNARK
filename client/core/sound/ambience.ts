// The ambience director (planning/workstreams/ambience.md): what the world sounds like where the ear is, by the rules of
// shared/sound/ambience.ts. Once a second it works out the facts about the ear from what the client holds (the streets,
// the buildings and the map's pieces near, the trees, the sea and the ground) and which rules hold, and finds the fixed
// places near that sound. Each frame it names the bed of the first rule that holds with one, starts the spots that come
// due round the ear, and keeps the fixed places sounding. Nothing is made a frame once the rules are read.

import { CHUNK_SIZE, SECTOR_CHUNKS, STRUCT_UNITS } from "../../../shared/coords.ts";
import { TAU, detCos, detSin } from "../../../shared/math/scalar.ts";
import { Rng } from "../../../shared/rng.ts";
import { SUNRISE, SUNSET } from "../../../shared/sim/clock.ts";
import { AMBIENCE_FACTS, bedKeys, type AmbienceRules, type Hours } from "../../../shared/sound/ambience.ts";
import { cueKey } from "../../../shared/sound/cues.ts";
import { BUILDING_SPANS, blankFrame, type Buildings } from "../../../shared/world/buildings.ts";
import type { Heightfield } from "../../../shared/world/heightfield.ts";
import { STREET_REACH, StreetPoint, VERGES, streetAt, vergeOf } from "../../../shared/world/streets.ts";
import type { ChunkTable, StructureStore } from "../../../shared/world/structures.ts";
import { paved } from "./ground.ts";

/** A building near the ear, as the director is told of it: its middle, its turn's cosine and sine, its size and what it is. */
export interface BuildingVisit {
  building(id: number, x: number, z: number, c: number, s: number, width: number, depth: number, base: number, storeys: number, kind: string, district: string): void;
}
/** The map's pieces near the ear whose kind `wanted` marks, each its content kind and its middle. */
export interface PieceVisit {
  piece(kind: number, x: number, y: number, z: number): void;
}
export interface AmbienceMap {
  buildings: { near(x: number, z: number, r: number, visit: BuildingVisit): void } | null;
  pieces: { near(x: number, z: number, r: number, wanted: Uint8Array, visit: PieceVisit): void } | null;
}
/** What the director asks of the sounds: a spot heard once where it is, a fixed place kept sounding, a sound held ahead. */
export interface AmbienceOut {
  spot(key: number, x: number, y: number, z: number, level: number): void;
  emit(id: number, key: number, x: number, y: number, z: number, level: number): void;
  want(key: number, metres: number): void;
}

const FACTS = Object.keys(AMBIENCE_FACTS);
const F_CITY = FACTS.indexOf("city"), F_STREET = FACTS.indexOf("street"), F_KERB = FACTS.indexOf("kerb"), F_VERGE = FACTS.indexOf("verge");
const F_PAVED = FACTS.indexOf("paved"), F_TREES = FACTS.indexOf("trees"), F_SEA = FACTS.indexOf("sea"), F_ABOVE = FACTS.indexOf("above");
const F_BUILT = FACTS.indexOf("built"), F_TALL = FACTS.indexOf("tall"), F_DISTRICT = FACTS.indexOf("district");
/** Metres round the ear buildings are counted within, and the ground is sampled at for paving. */
const BUILT_RANGE = 60;
const PAVED_RING = 15;
/** Seconds a spot counts against the caps where its rule does not say. */
const SPOT_LONG = 6;
/** Seconds a spot held back by a cap waits before it is tried again, the least and the most. */
const RETRY: readonly [number, number] = [2, 5];
/** Metres a side of the squares lawns are looked for in, and how far past the walk a lawn reaches. */
const LAWN_CELL = 14;
const LAWN_DEPTH = 12;
/** Metres a wall's emitter stands out from its wall, and above its storey's floor. */
const WALL_OUT = 0.4;
const WALL_UP = 2.6;
const STOREY = 4;
const NATURE = -1;

interface Cond {
  fact: number;
  lo: number;
  hi: number;
  set: readonly number[] | null;
  names: readonly string[] | null;
}

/** Whether `hour` lies within hours from-to, which wrap over midnight; NaN from for always. */
const within = (from: number, to: number, hour: number): boolean => from !== from || (from <= to ? hour >= from && hour < to : hour >= from || hour < to);
const fromOf = (h: Hours | undefined): number => (h ? h[0] : NaN);
const toOf = (h: Hours | undefined): number => (h ? h[1] : NaN);

/** A whole number from 0 to 2^32 out of two, the same on every engine. */
function mix(a: number, b: number): number {
  let h = Math.imul((a ^ 0x9e3779b9) >>> 0, 0x85ebca6b) ^ Math.imul((b + 0x7f4a7c15) >>> 0, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
const share = (h: number): number => h / 4294967296;

export class Ambience {
  readonly rules: AmbienceRules;
  /** The facts last worked out, by AMBIENCE_FACTS' order; the district apart, as a word. */
  readonly facts = new Float64Array(FACTS.length);
  district = "";
  /** Which rules held at the last survey. */
  readonly active: Uint8Array;
  /** The rule whose bed plays, or -1 for the world's own. */
  bedRule = NATURE;
  private pendingRule = NATURE;
  private surveyed = false;
  private readonly conds: Cond[][];
  private readonly ruleFrom: Float64Array;
  private readonly ruleTo: Float64Array;
  private readonly bedDay: Int32Array;
  private readonly bedNight: Int32Array;
  private readonly bedLevel: Float64Array;
  private readonly ruleMax: Int32Array;
  private readonly ruleBusy: Int32Array;
  // The spots of every rule, one after another.
  readonly spotRule: Int32Array;
  readonly spotKey: Int32Array;
  private readonly spotEvery: Float64Array;
  private readonly spotNear: Float64Array;
  private readonly spotFar: Float64Array;
  private readonly spotHeight: Float64Array;
  private readonly spotFromEar: Uint8Array;
  private readonly spotHours: Float64Array;
  private readonly spotAbove: Float64Array;
  private readonly spotLevel: Float64Array;
  private readonly spotLong: Float64Array;
  /** When each spot comes due and until when it sounds, in ms; NaN for one not waiting. */
  readonly due: Float64Array;
  readonly busy: Float64Array;
  // The emitters: by kind of content, the emitter that kind is one of plus 1.
  readonly wanted: Uint8Array;
  private readonly emitKey: Int32Array;
  private readonly emitFrom: Uint8Array;
  private readonly emitRange: Float64Array;
  private readonly emitMax: Int32Array;
  private readonly emitShare: Float64Array;
  private readonly emitHours: Float64Array;
  private readonly emitLevel: Float64Array;
  private readonly emitLift: Float64Array;
  private readonly emitStoreys: Float64Array;
  private readonly emitFace: Uint8Array;
  private readonly emitKinds: (RegExp | null)[];
  private readonly emitStreets: Uint8Array[];
  private readonly kindsOf = new Map<string, number>();
  private readonly pieceRange: number;
  private readonly buildingRange: number;
  // Each emitter's nearest found, nearest first, within its own run of the candidate columns.
  private readonly candAt: Int32Array;
  private readonly candN: Int32Array;
  private readonly candD: Float64Array;
  private readonly candX: Float64Array;
  private readonly candY: Float64Array;
  private readonly candZ: Float64Array;
  private readonly candId: Float64Array;
  private readonly headOf: Int32Array;
  // The fixed places sounding, the nearest of every emitter's within the file's cap.
  chosen = 0;
  readonly chosenEmitter: Int32Array;
  readonly chosenX: Float64Array;
  readonly chosenY: Float64Array;
  readonly chosenZ: Float64Array;
  readonly chosenId: Float64Array;
  private readonly rng: Rng;
  private readonly point = new StreetPoint();
  private streets: Heightfield["streets"] = null;
  private earX = 0;
  private earY = 0;
  private earZ = 0;
  private hour = 0;
  private nearest = Infinity;
  private readonly onBuilding: BuildingVisit = { building: (id, x, z, c, s, width, depth, base, storeys, kind, district) => this.building(id, x, z, c, s, width, depth, base, storeys, kind, district) };
  private readonly onPiece: PieceVisit = { piece: (kind, x, y, z) => this.piece(kind, x, y, z) };

  /** `ids`: the registry's content ids by kind, which the pieces' emitters are matched against. */
  constructor(rules: AmbienceRules, ids: readonly string[], seed = 41) {
    this.rules = rules;
    this.rng = new Rng(seed);
    const n = rules.rules.length;
    this.active = new Uint8Array(n);
    this.conds = rules.rules.map((r) => Object.entries(r.when ?? {}).map(([k, v]) => this.cond(k, v)));
    this.ruleFrom = Float64Array.from(rules.rules, (r) => fromOf(r.hours));
    this.ruleTo = Float64Array.from(rules.rules, (r) => toOf(r.hours));
    this.bedDay = Int32Array.from(rules.rules, (r) => (r.bed ? cueKey(bedKeys(r.bed.cue)[0]) : -1));
    this.bedNight = Int32Array.from(rules.rules, (r) => (r.bed ? cueKey(bedKeys(r.bed.cue)[1]) : -1));
    this.bedLevel = Float64Array.from(rules.rules, (r) => r.bed?.level ?? 1);
    this.ruleMax = Int32Array.from(rules.rules, (r) => r.max ?? rules.max);
    this.ruleBusy = new Int32Array(n);
    const spots = rules.rules.flatMap((r, k) => (r.spots ?? []).map((s) => ({ s, k })));
    const m = spots.length;
    this.spotRule = Int32Array.from(spots, (e) => e.k);
    this.spotKey = Int32Array.from(spots, (e) => cueKey(e.s.cue));
    this.spotEvery = Float64Array.from(spots.flatMap((e) => e.s.every));
    this.spotNear = Float64Array.from(spots, (e) => e.s.near);
    this.spotFar = Float64Array.from(spots, (e) => e.s.far);
    this.spotHeight = Float64Array.from(spots.flatMap((e) => e.s.height ?? [0, 0]));
    this.spotFromEar = Uint8Array.from(spots, (e) => (e.s.from === "ear" ? 1 : 0));
    this.spotHours = Float64Array.from(spots.flatMap((e) => [fromOf(e.s.hours), toOf(e.s.hours)]));
    this.spotAbove = Float64Array.from(spots.flatMap((e) => e.s.above ?? [-Infinity, Infinity]));
    this.spotLevel = Float64Array.from(spots, (e) => e.s.level ?? 1);
    this.spotLong = Float64Array.from(spots, (e) => e.s.long ?? SPOT_LONG);
    this.due = new Float64Array(m).fill(NaN);
    this.busy = new Float64Array(m);
    const list = rules.emitters.list;
    this.emitKey = Int32Array.from(list, (e) => cueKey(e.cue));
    this.emitFrom = Uint8Array.from(list, (e) => ["pieces", "walls", "lawns"].indexOf(e.from));
    this.emitRange = Float64Array.from(list, (e) => e.range);
    this.emitMax = Int32Array.from(list, (e) => e.max);
    this.emitShare = Float64Array.from(list, (e) => e.share ?? 1);
    this.emitHours = Float64Array.from(list.flatMap((e) => [fromOf(e.hours), toOf(e.hours)]));
    this.emitLevel = Float64Array.from(list, (e) => e.level ?? 1);
    this.emitLift = Float64Array.from(list, (e) => e.lift ?? 0);
    this.emitStoreys = Float64Array.from(list.flatMap((e) => e.storeys ?? [0, 0]));
    this.emitFace = Uint8Array.from(list, (e) => (e.face === "street" ? 1 : 0));
    this.emitKinds = list.map((e) => (e.from === "walls" && e.kinds ? new RegExp(e.kinds) : null));
    this.emitStreets = list.map((e) => Uint8Array.from(rules.streetTypes, (t) => (e.streets?.includes(t) ? 1 : 0)));
    this.wanted = new Uint8Array(ids.length);
    list.forEach((e, k) => {
      if (e.from !== "pieces" || !e.pieces) return;
      const re = new RegExp(e.pieces);
      ids.forEach((id, kind) => void (this.wanted[kind] === 0 && re.test(id) && (this.wanted[kind] = k + 1)));
    });
    this.pieceRange = list.reduce((r, e) => (e.from === "pieces" ? Math.max(r, e.range) : r), 0);
    this.buildingRange = list.reduce((r, e) => (e.from === "walls" ? Math.max(r, e.range) : r), BUILT_RANGE);
    this.candAt = new Int32Array(list.length + 1);
    list.forEach((e, k) => (this.candAt[k + 1] = this.candAt[k]! + e.max));
    const c = this.candAt[list.length]!;
    this.candN = new Int32Array(list.length);
    this.headOf = new Int32Array(list.length);
    this.candD = new Float64Array(c);
    this.candX = new Float64Array(c);
    this.candY = new Float64Array(c);
    this.candZ = new Float64Array(c);
    this.candId = new Float64Array(c);
    const most = Math.min(c, rules.emitters.max);
    this.chosenEmitter = new Int32Array(most);
    this.chosenX = new Float64Array(most);
    this.chosenY = new Float64Array(most);
    this.chosenZ = new Float64Array(most);
    this.chosenId = new Float64Array(most);
  }

  private cond(fact: string, v: unknown): Cond {
    const f = FACTS.indexOf(fact);
    const words = Array.isArray(v) && typeof v[0] !== "number" ? (v as string[]) : typeof v === "string" ? [v] : null;
    if (f === F_CITY) return { fact: f, lo: NaN, hi: NaN, set: [v === true ? 1 : 0], names: null };
    if (f === F_DISTRICT) return { fact: f, lo: NaN, hi: NaN, set: null, names: words ?? [] };
    if (f === F_STREET) return { fact: f, lo: NaN, hi: NaN, set: (words ?? []).map((w) => (w === "none" ? -1 : this.rules.streetTypes.indexOf(w))), names: null };
    if (f === F_VERGE) return { fact: f, lo: NaN, hi: NaN, set: (words ?? []).map((w) => VERGES.indexOf(w as never)), names: null };
    const band = v as readonly [number, number];
    return { fact: f, lo: band[0], hi: band[1], set: null, names: null };
  }

  private holds(r: number): boolean {
    const conds = this.conds[r]!;
    for (let k = 0; k < conds.length; k++) {
      const c = conds[k]!;
      if (c.names) {
        if (!c.names.includes(this.district)) return false;
      } else if (c.set) {
        if (!c.set.includes(this.facts[c.fact]!)) return false;
      } else {
        const v = this.facts[c.fact]!;
        if (!(v >= c.lo && v <= c.hi)) return false;
      }
    }
    return true;
  }

  /**
   * Works out the facts about the ear at (x, y, z), `above` metres over the ground or water, at `hour`, with `sea` the
   * share of the ring over the sea and `trees` the trees near; which rules hold, the bed, and the fixed places near.
   */
  survey(hf: Heightfield, x: number, y: number, z: number, hour: number, sea: number, trees: number, above: number, map: AmbienceMap | null): void {
    const f = this.facts, p = this.point;
    this.streets = hf.streets;
    this.earX = x;
    this.earY = y;
    this.earZ = z;
    this.hour = hour;
    const street = hf.streets !== null && streetAt(hf.streets, x, z, p) && p.d <= STREET_REACH;
    f[F_STREET] = street ? p.type : -1;
    f[F_KERB] = street ? p.d : Infinity;
    f[F_VERGE] = street ? vergeOf(p.kinds) : -1;
    let pavedN = paved(hf, x, z) ? 1 : 0;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU;
      if (paved(hf, x + detCos(a) * PAVED_RING, z + detSin(a) * PAVED_RING)) pavedN++;
    }
    f[F_PAVED] = pavedN / 9;
    f[F_TREES] = trees;
    f[F_SEA] = sea;
    f[F_ABOVE] = above;
    f[F_BUILT] = 0;
    f[F_TALL] = 0;
    this.district = "";
    this.nearest = Infinity;
    for (let e = 0; e < this.candN.length; e++) this.candN[e] = 0;
    map?.buildings?.near(x, z, this.buildingRange, this.onBuilding);
    f[F_CITY] = street || f[F_BUILT]! > 0 ? 1 : 0;
    if (this.pieceRange > 0) map?.pieces?.near(x, z, this.pieceRange, this.wanted, this.onPiece);
    for (let e = 0; e < this.emitFrom.length; e++) if (this.emitFrom[e] === 2) this.lawns(hf, e);
    this.choose();
    let bed = NATURE;
    for (let r = 0; r < this.active.length; r++) {
      this.active[r] = this.holds(r) ? 1 : 0;
      if (bed === NATURE && this.active[r] && this.bedDay[r]! >= 0 && within(this.ruleFrom[r]!, this.ruleTo[r]!, hour)) bed = r;
    }
    // A new place's bed is taken once it is found at two surveys running, so a bed does not flicker at an edge.
    if (!this.surveyed || bed === this.bedRule || bed === this.pendingRule) this.bedRule = bed;
    this.pendingRule = bed;
    this.surveyed = true;
  }

  /** The bed's cue key at `hour`, or -1 where the world's own plays. */
  bed(hour: number): number {
    const r = this.bedRule;
    if (r === NATURE) return -1;
    return hour >= SUNRISE && hour < SUNSET ? this.bedDay[r]! : this.bedNight[r]!;
  }

  /** The bed's level. */
  get bedLevelNow(): number {
    return this.bedRule === NATURE ? 1 : this.bedLevel[this.bedRule]!;
  }

  /**
   * One frame at `nowMs` and `hour`, the ear at (x, y, z) `above` metres over the ground: the spots that come due start,
   * and the fixed places chosen at the last survey sound while their hours hold.
   */
  frame(nowMs: number, hour: number, hf: Heightfield, x: number, y: number, z: number, above: number, out: AmbienceOut): void {
    const n = this.spotKey.length, busy = this.busy, due = this.due, rb = this.ruleBusy;
    let all = 0;
    rb.fill(0);
    for (let i = 0; i < n; i++) {
      if (busy[i]! <= nowMs) continue;
      all++;
      rb[this.spotRule[i]!]!++;
    }
    for (let i = 0; i < n; i++) {
      const r = this.spotRule[i]!;
      if (!this.active[r] || !within(this.ruleFrom[r]!, this.ruleTo[r]!, hour) || !within(this.spotHours[i * 2]!, this.spotHours[i * 2 + 1]!, hour) || !(above >= this.spotAbove[i * 2]! && above <= this.spotAbove[i * 2 + 1]!)) {
        due[i] = NaN;
        continue;
      }
      out.want(this.spotKey[i]!, this.spotNear[i]!);
      if (due[i] !== due[i]) {
        due[i] = nowMs + this.rng.range(this.spotEvery[i * 2]!, this.spotEvery[i * 2 + 1]!) * 1000;
        continue;
      }
      if (nowMs < due[i]!) continue;
      if (rb[r]! >= this.ruleMax[r]! || all >= this.rules.max) {
        due[i] = nowMs + this.rng.range(RETRY[0], RETRY[1]) * 1000;
        continue;
      }
      // Round the ear, from a way: never at it.
      const a = this.rng.range(0, TAU), d = this.rng.range(this.spotNear[i]!, this.spotFar[i]!), h = this.rng.range(this.spotHeight[i * 2]!, this.spotHeight[i * 2 + 1]!);
      const sx = x + Math.cos(a) * d, sz = z + Math.sin(a) * d;
      out.spot(this.spotKey[i]!, sx, this.spotFromEar[i] ? y + h : Math.max(hf.heightAt(sx, sz), hf.waterAt(sx, sz)) + h, sz, this.spotLevel[i]!);
      busy[i] = nowMs + this.spotLong[i]! * 1000;
      due[i] = nowMs + this.rng.range(this.spotEvery[i * 2]!, this.spotEvery[i * 2 + 1]!) * 1000;
      rb[r]!++;
      all++;
    }
    for (let k = 0; k < this.chosen; k++) {
      const e = this.chosenEmitter[k]!;
      if (within(this.emitHours[e * 2]!, this.emitHours[e * 2 + 1]!, hour)) out.emit(this.chosenId[k]!, this.emitKey[e]!, this.chosenX[k]!, this.chosenY[k]!, this.chosenZ[k]!, this.emitLevel[e]!);
    }
  }

  /** Forgets every spot's wait, as when the ear is somewhere else at once (a respawn). */
  reset(): void {
    this.due.fill(NaN);
    this.busy.fill(0);
    this.surveyed = false;
  }

  private building(id: number, x: number, z: number, c: number, s: number, width: number, depth: number, base: number, storeys: number, kind: string, district: string): void {
    const f = this.facts, dx = x - this.earX, dz = z - this.earZ;
    const d = Math.max(0, Math.sqrt(dx * dx + dz * dz) - 0.5 * Math.min(width, depth));
    if (d <= BUILT_RANGE) {
      f[F_BUILT]!++;
      if (storeys > f[F_TALL]!) f[F_TALL] = storeys;
      if (d < this.nearest) {
        this.nearest = d;
        this.district = district;
      }
    }
    let kinds = this.kindsOf.get(kind);
    if (kinds === undefined) {
      kinds = 0;
      for (let e = 0; e < this.emitKinds.length; e++) if (this.emitKinds[e]?.test(kind)) kinds |= 1 << e;
      this.kindsOf.set(kind, kinds);
    }
    if (kinds === 0) return;
    for (let e = 0; e < this.emitFrom.length; e++) {
      if ((kinds & (1 << e)) === 0 || !within(this.emitHours[e * 2]!, this.emitHours[e * 2 + 1]!, this.hour)) continue;
      const h = mix(id % 4294967296, Math.floor(id / 4294967296) + e * 7919);
      if (share(h) >= this.emitShare[e]!) continue;
      const lo = this.emitStoreys[e * 2]!, hi = Math.min(this.emitStoreys[e * 2 + 1]!, Math.max(0, storeys - 1));
      if (hi < lo) continue;
      const h2 = mix(h, 1), h3 = mix(h, 2);
      let side = h2 & 3;
      if (this.emitFace[e]) side = this.streetSide(x, z, c, s, width, depth, side);
      const along = (share(h3) - 0.5) * 0.7 * (side & 1 ? depth : width);
      const out = (side & 1 ? width : depth) / 2 + WALL_OUT;
      const u = side === 1 ? out : side === 3 ? -out : along, v = side === 0 ? out : side === 2 ? -out : along;
      const storey = lo + (mix(h, 3) % (hi - lo + 1));
      const wx = x + u * c + v * s, wz = z - u * s + v * c;
      this.candidate(e, wx, base + storey * STOREY + WALL_UP + this.emitLift[e]!, wz, id * 4 + side);
    }
  }

  /** The side of a building's frame whose wall is nearest a kerb, or `side` where no street is near. */
  private streetSide(x: number, z: number, c: number, s: number, width: number, depth: number, side: number): number {
    const p = this.point;
    let best = Infinity;
    for (let k = 0; k < 4; k++) {
      const out = (k & 1 ? width : depth) / 2 + 1;
      const u = k === 1 ? out : k === 3 ? -out : 0, v = k === 0 ? out : k === 2 ? -out : 0;
      const streets = this.streets;
      if (!streets || !streetAt(streets, x + u * c + v * s, z - u * s + v * c, p)) continue;
      if (p.d < best) {
        best = p.d;
        side = k;
      }
    }
    return side;
  }

  private piece(kind: number, x: number, y: number, z: number): void {
    const e = this.wanted[kind]! - 1;
    if (e < 0 || !within(this.emitHours[e * 2]!, this.emitHours[e * 2 + 1]!, this.hour)) return;
    this.candidate(e, x, y + this.emitLift[e]!, z, Math.round(x * 2) * 1048576 + Math.round(z * 2));
  }

  /** Lawns before the houses of an emitter's streets: one square of LAWN_CELL in its share, past the walk and unpaved. */
  private lawns(hf: Heightfield, e: number): void {
    const streets = hf.streets, p = this.point, r = this.emitRange[e]!;
    if (!streets || !within(this.emitHours[e * 2]!, this.emitHours[e * 2 + 1]!, this.hour)) return;
    const i0 = Math.floor((this.earX - r) / LAWN_CELL), i1 = Math.floor((this.earX + r) / LAWN_CELL);
    const j0 = Math.floor((this.earZ - r) / LAWN_CELL), j1 = Math.floor((this.earZ + r) / LAWN_CELL);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const h = mix(Math.imul(i, 73856093) ^ Math.imul(j, 19349663), e * 7919 + 17);
        if (share(h) >= this.emitShare[e]!) continue;
        const x = (i + 0.2 + 0.6 * share(mix(h, 1))) * LAWN_CELL, z = (j + 0.2 + 0.6 * share(mix(h, 2))) * LAWN_CELL;
        if (!streetAt(streets, x, z, p) || !this.emitStreets[e]![p.type]) continue;
        const walk = p.verge + p.walk;
        if (p.d < walk + 1.5 || p.d > walk + LAWN_DEPTH || paved(hf, x, z)) continue;
        this.candidate(e, x, hf.heightAt(x, z) + this.emitLift[e]!, z, (i + 1048576) * 2097152 + j + 1048576);
      }
    }
  }

  /** Keeps (x, y, z) among emitter `e`'s nearest found this survey, nearest first, where it is within its range of the ear. */
  private candidate(e: number, x: number, y: number, z: number, place: number): void {
    const dx = x - this.earX, dy = y - this.earY, dz = z - this.earZ, d = dx * dx + dy * dy + dz * dz, r = this.emitRange[e]!;
    if (d > r * r) return;
    const at = this.candAt[e]!, most = this.emitMax[e]!, D = this.candD;
    let n = this.candN[e]!;
    // A building in two sectors is told twice.
    for (let k = 0; k < n; k++) if (this.candId[at + k] === place) return;
    if (n === most && d >= D[at + n - 1]!) return;
    let k = n === most ? n - 1 : n++;
    for (; k > 0 && D[at + k - 1]! > d; k--) {
      D[at + k] = D[at + k - 1]!;
      this.candX[at + k] = this.candX[at + k - 1]!;
      this.candY[at + k] = this.candY[at + k - 1]!;
      this.candZ[at + k] = this.candZ[at + k - 1]!;
      this.candId[at + k] = this.candId[at + k - 1]!;
    }
    D[at + k] = d;
    this.candX[at + k] = x;
    this.candY[at + k] = y;
    this.candZ[at + k] = z;
    this.candId[at + k] = place;
    this.candN[e] = n;
  }

  /** The nearest of every emitter's found, within the file's cap; each its loop's id from its emitter and place. */
  private choose(): void {
    const most = this.chosenId.length, heads = this.candN.length;
    let n = 0;
    // Each emitter's list is nearest first, so the nearest left of all is at one of their heads.
    this.headOf.fill(0);
    while (n < most) {
      let best = -1, bd = Infinity;
      for (let e = 0; e < heads; e++) {
        const k = this.headOf[e]!;
        if (k >= this.candN[e]!) continue;
        const d = this.candD[this.candAt[e]! + k]!;
        if (d < bd) {
          bd = d;
          best = e;
        }
      }
      if (best < 0) break;
      const at = this.candAt[best]! + this.headOf[best]!++;
      this.chosenEmitter[n] = best;
      this.chosenX[n] = this.candX[at]!;
      this.chosenY[n] = this.candY[at]!;
      this.chosenZ[n] = this.candZ[at]!;
      // A loop's id is its emitter's and its place's, below every other producer's, so it stays one loop while it is kept.
      this.chosenId[n] = -1 - (best * 2 ** 44 + (this.candId[at]! % 2 ** 44 + 2 ** 44) % 2 ** 44);
      n++;
    }
    this.chosen = n;
  }
}

/** The buildings of the sectors held, as the director asks for those near the ear. */
export class HeldBuildings {
  of: Buildings | null = null;
  private readonly frame = blankFrame();

  near(x: number, z: number, r: number, visit: BuildingVisit): void {
    const b = this.of;
    if (!b) return;
    const d = b.dims, side = SECTOR_CHUNKS * CHUNK_SIZE, f = this.frame, kinds = b.names.kinds, districts = b.names.districts;
    for (let q = 0; q < b.sectors.length; q++) {
      const t = b.sectors[q];
      if (!t) continue;
      const ox = (t.col * SECTOR_CHUNKS - d.frameX) * CHUNK_SIZE, oz = (t.row * SECTOR_CHUNKS - d.frameZ) * CHUNK_SIZE;
      // A building's middle lies in its square, or past it by its own size at most.
      if (x + r < ox - side / 4 || x - r > ox + side * 1.25 || z + r < oz - side / 4 || z - r > oz + side * 1.25) continue;
      for (let k = 0; k < t.n; k++) {
        const bx = ox + t.ux[k]! / STRUCT_UNITS, bz = oz + t.uz[k]! / STRUCT_UNITS;
        // One standing in two sectors is told by the sector its middle is in.
        if ((t.flags[k]! & BUILDING_SPANS) !== 0 && (bx < ox || bx >= ox + side || bz < oz || bz >= oz + side)) continue;
        const reach = r + (t.width[k]! + t.depth[k]!) / 32, dx = bx - x, dz = bz - z;
        if (dx * dx + dz * dz > reach * reach) continue;
        b.frame(q * 65536 + k, f);
        visit.building(t.id[k]!, f.x, f.z, f.c, f.s, f.width, f.depth, f.base, t.storeys[k]!, kinds[t.kind[k]!] ?? "", districts[t.district[k]!] ?? "");
      }
    }
  }
}

/** The pieces of the chunks the session holds (its structure store), as the director asks for those near the ear. */
export class HeldPieces {
  of: StructureStore | null = null;

  near(x: number, z: number, r: number, wanted: Uint8Array, visit: PieceVisit): void {
    const s = this.of;
    if (!s) return;
    const d = s.dims;
    const cx0 = Math.max(0, Math.floor((x - r) / CHUNK_SIZE)), cx1 = Math.min(d.chunksX - 1, Math.floor((x + r) / CHUNK_SIZE));
    const cz0 = Math.max(0, Math.floor((z - r) / CHUNK_SIZE)), cz1 = Math.min(d.chunksZ - 1, Math.floor((z + r) / CHUNK_SIZE));
    const r2 = r * r;
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const t: ChunkTable | null | undefined = s.chunks[cz * d.chunksX + cx];
        if (!t) continue;
        const kind: Uint16Array = t.kind, tx: Float32Array = t.x, tz: Float32Array = t.z;
        for (let k = 0; k < t.high; k++) {
          const kd = kind[k]!;
          if (kd === 0 || kd >= wanted.length || wanted[kd] === 0) continue;
          const dx = tx[k]! - x, dz = tz[k]! - z;
          if (dx * dx + dz * dz <= r2) visit.piece(kd, tx[k]!, t.y[k]!, tz[k]!);
        }
      }
    }
  }
}
