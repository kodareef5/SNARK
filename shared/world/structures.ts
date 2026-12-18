// A structure's ref is its chunk * 65536 + slot. Its lattice key stays with it across chunk borders.
// A slot the map set a piece down in stays that piece's when it is emptied, so its ref means that piece for good.
// Each slot records the table version that last changed it, so a client is brought up to date by a scan, without an op log.

import { CHUNK_SIZE, STRUCT_UNITS, chunkAt, chunkCount, type MapDims } from "../coords.ts";
import type { VehicleSurface } from "../sim/vehicle.ts";
import { sameTribe } from "../tribe.ts";
import { hullPoint, type HullTable } from "./convex.ts";
import { CLASS_STRETCH_MOST, HALF_SIDE, STRETCH_MOST, frame, frameOf } from "./frame.ts";
import type { FormTable } from "./lattice/forms.ts";
import { DeckPieces, deckLocal, deckWorld, type DeckPose } from "./lattice/deck.ts";
import { Frame, Frames, keyFits, poseOf, twOfKey, type SavedFrame, type LatticeKey, type LatticePose } from "./lattice/frames.ts";
import { Cells, Occupancy, formCells } from "./lattice/occupancy.ts";
import { Signal } from "../signal.ts";

export const GRID_CELL = 4;
/**
 * The boxes bodies and rays meet. Kind `k` owns the boxes numbered `start[k]` up to `start[k + 1]`. Each box is six numbers in
 * `box`: its centre, measured from the structure's origin, then its half extents.
 */
export type GrindLine = readonly (readonly [number, number, number])[];

export interface PartTable {
  /** The skateable edges of each kind: its own line, or those found along the tops of its low boxes. */
  readonly grindLine?: readonly (readonly GrindLine[] | undefined)[];
  readonly vehicleSurface?: readonly (VehicleSurface | null)[];
  /** The grip a server's settings give a surface, by its id, where they give one (shared/content/tuning.ts `surfaces`). */
  readonly surfaceGrip?: Readonly<Record<string, number>>;
  /** The same for a surface's rolling resistance and its drag (`surfaceRolling`, `surfaceDrag`). */
  readonly surfaceRolling?: Readonly<Record<string, number>>;
  readonly surfaceDrag?: Readonly<Record<string, number>>;
  readonly start: Uint32Array;
  readonly box: Float32Array;
  /** Convex parts, for kinds with sloped or three-sided forms. */
  readonly hulls?: HullTable;
  /** The slot of a base's lattice each built kind fills. A store given none keys no row. */
  readonly forms?: FormTable;
}

/** A map's statics as columns grouped by chunk, as MapStatics holds them (shared/world/mapfile.ts). */
export interface PlacedRows {
  readonly first: Uint32Array;
  readonly kind: Uint16Array;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly yaw: Uint16Array;
  /** The row of the map's `i`th piece, or empty where the rows are in the map's order. */
  readonly row: Uint32Array;
}

/** Every kind gets one box of its half extents. */
function oneBoxEach(halfX: Float32Array, halfY: Float32Array, halfZ: Float32Array): PartTable {
  const n = halfX.length;
  const start = new Uint32Array(n + 1);
  const box = new Float32Array(n * 6);
  for (let k = 0; k < n; k++) {
    start[k] = k;
    box[k * 6 + 3] = halfX[k]!;
    box[k * 6 + 4] = halfY[k]!;
    box[k * 6 + 5] = halfZ[k]!;
  }
  start[n] = n;
  return { start, box };
}

/** Grid cells per chunk side (64 m / 4 m). */
const CELLS = 16;
const NO_SLOTS = new Uint16Array(0);
export const MAX_SLOTS_PER_CHUNK = 65535;

/** Why a structure was removed: taken (picked up or demolished), out of health, left with no support, or blown apart. */
export const GONE_TAKEN = 0;
export const GONE_DESTROYED = 1;
export const GONE_FELL = 2;
export const GONE_BLAST = 3;
/** What a logged change did to its slot: moved, made or emptied it; must name its kind in place; or belongs to a batch that leaves heaps. */
export const TOUCH_MOVED = 1;
export const TOUCH_KIND = 2;
export const TOUCH_LEFT = 4;
/** The stage that says an owned piece has its kind's most health exactly. Stages 1 to 254 are the 254ths of it reached into. */
export const STAGE_FULL = 255;

/** The stage a client is told of an owned piece at health `hp` of `max`. */
export function healthStage(hp: number, max: number): number {
  if (!(hp < max)) return STAGE_FULL;
  const stage = Math.ceil((hp / max) * 254);
  return stage < 1 ? 1 : stage > 254 ? 254 : stage;
}

/** The health a client holds for a stage: the most the stage covers, but half a stage under `max` for the last, which is not whole. */
export function stageHealth(stage: number, max: number): number {
  return stage >= STAGE_FULL ? max : Math.fround(((stage < 254 ? stage : 253.5) / 254) * max);
}

/** An owned piece's health as every client holds it. Costs shown and charged are worked from this. */
export function toldHealth(hp: number, max: number): number {
  return stageHealth(healthStage(hp, max), max);
}

/** For `put`, in place of a frame: the row has no key, and loses one it had; or its key is left as it stands. */
export const PUT_FREE = 0;
export const PUT_AS_IS = -2;

/** Removals a chunk remembers, so a client can be sent each as one batch. */
export const GONE_KEPT = 8;
/** Changed slots a chunk remembers, so a client a few changes behind is sent those without a scan of every slot. A power of two. */
export const RECENT = 256;

/**
 * Structures of one chunk broken together. `version` is the chunk's version, (x, y, z) is where it began in metres (for a fall,
 * where support was lost; for a blast, its centre), `radius` is a blast's reach in metres, `stamp` is the caller's clock,
 * and `runs` holds pairs of first slot and count for the slots emptied, `left` for those that took a heap's kind in place.
 */
export interface GoneBatch {
  version: number;
  readonly cause: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly stamp: number;
  readonly radius: number;
  readonly runs: number[];
  readonly left: number[];
  count: number;
}

/** What a broken slot takes in place of emptying: a kind and its health. Kind 0 empties it. */
export interface Leaves {
  kind: number;
  hp: number;
}

export class ChunkTable {
  /** Client rows kept for collision but no longer in sight. */
  concealed?: Set<number>;

  conceal(slot: number): void {
    if (slot >= this.high || !this.kind[slot] || this.concealed?.has(slot)) return;
    (this.concealed ??= new Set()).add(slot);
    this.shape++;
    this.placed++;
  }

  /** Client-side rendering attachment for a free row in a mobile frame. */
  deckId?: Map<number,number>;
  /** A tuned or switched-off screen, by slot. */
  screenSource?: Map<number, number>;

  setScreenSource(slot: number, source: number): void {
    if (source) (this.screenSource ??= new Map()).set(slot, source);
    else this.screenSource?.delete(slot);
  }

  /** Slots with a switched-on, powered turret or a forge actively refining. */
  mountOnline?: Set<number>;

  setMountOnline(slot: number, on: boolean): void {
    if (on) (this.mountOnline ??= new Set()).add(slot);
    else this.mountOnline?.delete(slot);
  }

  /** Server tick of the last phase change, keyed by wall slot. */
  phaseTick?: Map<number, number>;

  setPhaseTick(slot: number, tick: number | undefined): void {
    if (tick === undefined) this.phaseTick?.delete(slot);
    else (this.phaseTick ??= new Map()).set(slot, tick);
  }

  /** Bumped on every change to this chunk. 0 means never touched. */
  version = 0;
  /** Bumped when a slot's kind, position or yaw changes. Damage, repair and a change of owner leave it alone, so what is drawn need not be rebuilt for them. */
  shape = 0;
  /** Bumped with `shape` but where a slot keeps its place and turn and takes another kind (a door opening), which what is drawn may follow in place. */
  placed = 0;
  /** The free list must be rebuilt before the authority next adds to this chunk. */
  freeStale = false;
  /** The last GONE_KEPT removals, oldest first. goneFloor is the version of the newest removal dropped from the list. */
  readonly gone: GoneBatch[] = [];
  goneFloor = 0;
  /**
   * A ring of the last RECENT changes the authority made: the slot, the version the change gave it, and what the change
   * did as TOUCH_ bits (0 for health or owner alone). Versions ascend. A client at `recentFloor` or later finds every slot
   * it lacks here. Null until the first change.
   */
  recentSlot: Uint16Array | null = null;
  recentVer: Uint32Array | null = null;
  recentShaped: Uint8Array | null = null;
  recentCount = 0;
  recentFloor = 0;
  /** Per slot, the id of the query that last counted it. Scratch for queries that cover several cells. */
  stamp: Uint32Array;
  /** Slots [0, mapped) are the map's, each its piece's for good: one emptied is never given to another piece. */
  mapped = 0;
  /**
   * Per map slot, the kind the map set down in it, numbered as the map numbers kinds (StructureStore.mapKind gives content's).
   * It is the map's own column where every row of the chunk took a slot.
   */
  map: Uint16Array | null = null;
  /** Map slots that are not as the map set them down (StructureStore.asMap). */
  changed = 0;
  /** `changed` and the live slots past the map's. At 0 the chunk stands as the map placed it (StructureStore.asPlaced). */
  differs = 0;
  /** The changed map slots as StructureStore.changedSlots last listed them, or null once one more or one fewer differs. */
  diff: Uint16Array | null = null;
  /** Slots [0, high) have been used at some point. */
  high = 0;
  live = 0;
  cap: number;
  /** Content index. 0 marks an empty slot. */
  kind: Uint16Array;
  /**
   * Centre of the collider box, world metres. `x`, `y`, `z` and `yaw` are the map's own columns, lent by placeMap, until a
   * piece built in the chunk grows the table. A map's piece swapped, emptied or set back leaves them lent.
   */
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  yaw: Uint16Array;
  owner: Uint32Array;
  hp: Float32Array;
  /** Table version at which the slot last changed. */
  mod: Uint32Array;
  /**
   * A lattice row's address: its frame's gid (0 for a row with a free pose), its key's two words, and its direction mod 3.
   * Null until the chunk's first lattice row, then 13 bytes a row. A table detached keeps them, with its frames in `away`.
   * The grid cells a row lies in go by its `tw`, so only the store's `turn` writes it.
   */
  fr: Uint32Array | null = null;
  k0: Uint32Array | null = null;
  k1: Uint32Array | null = null;
  tw: Uint8Array | null = null;
  /** For a table `detach` gave: the frames its rows were in, to make again those that have gone when it is attached. */
  away: SavedFrame[] | null = null;
  free: number[] = [];
  constructor(cap = 16, lent: Pick<PlacedRows, "x" | "y" | "z" | "yaw"> | null = null) {
    this.cap = cap;
    this.kind = new Uint16Array(cap);
    this.x = lent ? lent.x : new Float32Array(cap);
    this.y = lent ? lent.y : new Float32Array(cap);
    this.z = lent ? lent.z : new Float32Array(cap);
    this.yaw = lent ? lent.yaw : new Uint16Array(cap);
    this.owner = new Uint32Array(cap);
    this.hp = new Float32Array(cap);
    this.mod = new Uint32Array(cap);
    this.stamp = new Uint32Array(cap);
  }

  /** Records that the authority changed `slot` at the current version. */
  touch(slot: number, shaped: number): void {
    const slots = (this.recentSlot ??= new Uint16Array(RECENT));
    const vers = (this.recentVer ??= new Uint32Array(RECENT));
    const at = this.recentCount & (RECENT - 1);
    if (this.recentCount >= RECENT) this.recentFloor = vers[at]!;
    slots[at] = slot;
    vers[at] = this.version;
    (this.recentShaped ??= new Uint8Array(RECENT))[at] = shaped;
    this.recentCount++;
  }

  log(batch: GoneBatch): void {
    this.gone.push(batch);
    if (this.gone.length > GONE_KEPT) this.goneFloor = this.gone.shift()!.version;
  }

  ensure(slot: number): void {
    if (slot < this.cap) return;
    let cap = this.cap;
    while (cap <= slot) cap *= 2;
    const grow = <T extends Uint16Array | Float32Array | Uint32Array | Uint8Array>(a: T): T => {
      const b = new (a.constructor as new (n: number) => T)(cap);
      b.set(a);
      return b;
    };
    this.kind = grow(this.kind);
    this.x = grow(this.x);
    this.y = grow(this.y);
    this.z = grow(this.z);
    this.yaw = grow(this.yaw);
    this.owner = grow(this.owner);
    this.hp = grow(this.hp);
    this.mod = grow(this.mod);
    this.stamp = grow(this.stamp);
    if (this.fr) [this.fr, this.k0, this.k1, this.tw] = [grow(this.fr), grow(this.k0!), grow(this.k1!), grow(this.tw!)];
    this.cap = cap;
  }

  /** The turn class of the row in `slot`, which every frame of a row is made by: 0 where the chunk has no lattice row. */
  twAt(slot: number): number {
    return this.tw !== null ? this.tw[slot]! : 0;
  }

  /** Makes the key columns, for the chunk's first lattice row. */
  keyed(): void {
    [this.fr, this.k0, this.k1, this.tw] = [new Uint32Array(this.cap), new Uint32Array(this.cap), new Uint32Array(this.cap), new Uint8Array(this.cap)];
  }
}

// Scratch for keying a row.
const cells = new Cells();
/** The form table, kind and key the scratch cells were listed for, and formCells' answer: a row's cells are listed once. */
const listed: { forms: FormTable | null; kind: number; k0: number; k1: number; ok: boolean } = { forms: null, kind: 0, k0: 0, k1: 0, ok: false };

/** formCells to the scratch cells, unless they already hold this key's. */
function cellsOf(forms: FormTable, kind: number, k0: number, k1: number): boolean {
  const l = listed;
  if (kind === l.kind && k0 === l.k0 && k1 === l.k1 && forms === l.forms) return l.ok;
  l.ok = formCells(forms, kind, k0, k1, cells);
  l.forms = forms;
  l.kind = kind;
  l.k0 = k0;
  l.k1 = k1;
  return l.ok;
}
const pose: LatticePose = { x: 0, y: 0, z: 0, yaw: 0, tw: 0 };

interface MovingRow {
  ref: number;
  chunk: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  kind: number;
  owner: number;
  hp: number;
  k0: number;
  k1: number;
  deck: DeckPose | undefined;
  phase: number | undefined;
  online: boolean;
  source: number;
}

/** Moves timers with their pieces, including two pieces that trade slots. */
export function moveRowTimers(timers: Map<number, number>, refs: ReadonlyMap<number, number>): void {
  if (!timers.size) return;
  const moved = new Map<number, number>();
  for (const [from, to] of refs) {
    if (from === to) continue;
    const at = timers.get(from);
    if (at === undefined) continue;
    timers.delete(from);
    moved.set(to, at);
  }
  for (const [ref, at] of moved) timers.set(ref, at);
}

/** A query's results. `refs` is replaced when it grows, so read it after the query returns. */
export class Found {
  refs: Uint32Array;

  constructor(cap = 64) {
    this.refs = new Uint32Array(cap);
  }
}

/** A store's parts with the surfaces of content a server's settings have changed: the boxes are as they were. */
export function withSurfaces(parts: PartTable, of: PartTable): PartTable {
  const { vehicleSurface: _was, surfaceGrip: _grip, surfaceRolling: _rolling, surfaceDrag: _drag, ...boxes } = parts;
  return {
    ...boxes,
    ...(of.vehicleSurface ? { vehicleSurface: of.vehicleSurface } : {}),
    ...(of.surfaceGrip ? { surfaceGrip: of.surfaceGrip } : {}),
    ...(of.surfaceRolling ? { surfaceRolling: of.surfaceRolling } : {}),
    ...(of.surfaceDrag ? { surfaceDrag: of.surfaceDrag } : {}),
  };
}

export class StructureStore {
  readonly dims: MapDims;
  readonly chunks: (ChunkTable | null)[];
  /** The chunks that have a table, lowest first, for a walk that would otherwise visit every chunk of the map. */
  readonly held: number[] = [];
  count = 0;
  /** Bumped with any chunk's `shape`. */
  shapes = 0;
  /** A single changed piece identifies its kind. Bulk changes notify once per chunk. */
  readonly onShape: ((chunk: number, kind?: number) => void)[] = [];
  /** While above 0, shape listeners wait. `waiting` holds the chunks they are then told of. */
  private holding = 0;
  private readonly waiting: number[] = [];
  private readonly leaves: Leaves = { kind: 0, hp: 0 };
  /** Entries the last query passed over for lying outside its height band. */
  passed = 0;
  /** Called after any change to a chunk's table. `healthOnly` is true when nothing but a piece's health changed. */
  onChunkChanged: ((chunk: number, healthOnly: boolean) => void) | null = null;
  /** Per kind, its most health. With it, harm that leaves an owned piece in its stage is told to nobody (`damage`). Authority only. */
  fullHp: Float32Array | null = null;

  /** Per content index, the half extents of the box that bounds the whole structure. */
  private readonly halfX: Float32Array;
  readonly halfY: Float32Array;
  private readonly halfZ: Float32Array;
  /** The host and the session give it content's parts again when a server's settings change them. */
  parts: PartTable;

  private readonly gridX: number;
  private readonly gridZ: number;
  /** The 4 m collision grid. Per chunk, allocated on first use. Per cell, first node + 1, or 0. */
  private readonly heads: (Int32Array | null)[];
  private nodeRef: Uint32Array;
  /** Per node: next node + 1, or 0. */
  private nodeNext: Int32Array;
  /** The bottom and top of each node's structure, in metres, so a query with a height band rejects without loading the chunk table. */
  private nodeBottom: Float32Array;
  private nodeTop: Float32Array;
  private nodeHigh = 0;
  private nodeFree = 0;
  private queryId = 0;

  // Footprint scratch, filled by `footprint`.
  private fx0 = 0;
  private fx1 = 0;
  private fz0 = 0;
  private fz1 = 0;

  /** As placeMap was given them: the map's kinds as content indices, and each kind's health. Null where no map was set down. */
  private placedKinds: Uint16Array | null = null;
  private placedHp: Float32Array | null = null;

  /** Kinds that bodies pass through. Rays and drawing still see them. */
  private readonly soft: Uint8Array | null;
  /** Per kind, in metres from a structure's origin: the bottom and top of its boxes, and how far they reach sideways at any yaw. */
  readonly low: Float32Array;
  readonly top: Float32Array;
  readonly spread: Float32Array;
  /** Per kind, metres its footprint is widened by, for convex parts on a 60 degree vector, whose corners round a little out. Twice that for a turned row. */
  private readonly pad: Float32Array;

  /** The built kinds' forms, or null: then no row has a key. */
  readonly forms: FormTable | null;
  /** Per kind, 1 where its form may hold a base up (`root`): read for every row keyed. */
  private readonly rooted: Uint8Array;
  /** The bases: each lattice row is in one, by the gid in its `fr`. */
  readonly frames: Frames;
  /** A move gives each piece its old and new ref, including those that kept their slot. */
  readonly onFrameMoved = new Signal<[gid: number, refs: ReadonlyMap<number, number>, rigid?: boolean]>();
  onCarrierChanged?: (frame: Frame) => void;
  readonly deck = new DeckPieces((chunk) => this.onChunkChanged?.(chunk, false));
  /** Which lattice row fills each cell of each frame. */
  readonly occupied = new Occupancy();
  /** The frame and key `place` is setting a row down by, while `add` writes it. */
  private placing: Frame | null = null;
  private placingK0 = 0;
  private placingK1 = 0;

  constructor(dims: MapDims, halfX: Float32Array, halfY: Float32Array, halfZ: Float32Array, soft: Uint8Array | null = null, parts: PartTable | null = null) {
    this.dims = dims;
    this.soft = soft;
    this.parts = parts ?? oneBoxEach(halfX, halfY, halfZ);
    this.forms = parts?.forms ?? null;
    this.rooted = new Uint8Array(halfX.length);
    for (let k = 0; this.forms !== null && k < this.rooted.length && k < this.forms.def.length; k++) this.rooted[k] = this.forms.def[k]?.root !== undefined ? 1 : 0;
    this.frames = new Frames(chunkCount(dims), (f) => {
      if (f.chunks.length) {
        this.onCarrierChanged?.(f);
        this.onChunkChanged?.(f.chunks[0]!, false);
      }
    }, (gid) => this.deck.clear(gid));
    this.halfX = halfX;
    this.halfY = halfY;
    this.halfZ = halfZ;
    this.chunks = new Array(chunkCount(dims)).fill(null);
    this.gridX = (dims.chunksX * CHUNK_SIZE) / GRID_CELL;
    this.gridZ = (dims.chunksZ * CHUNK_SIZE) / GRID_CELL;
    this.heads = new Array(chunkCount(dims)).fill(null);
    this.nodeRef = new Uint32Array(1024);
    this.nodeNext = new Int32Array(1024);
    this.nodeBottom = new Float32Array(1024);
    this.nodeTop = new Float32Array(1024);
    const kinds = halfX.length;
    this.low = new Float32Array(kinds);
    this.top = new Float32Array(kinds);
    this.spread = new Float32Array(kinds);
    this.pad = new Float32Array(kinds);
    const box = this.parts.box;
    for (let k = 0; k < kinds; k++) {
      // The box of half sizes too, which the support rules measure by.
      let low = -halfY[k]!;
      let high = halfY[k]!;
      let spread = 0;
      for (let p = this.parts.start[k]! * 6, end = this.parts.start[k + 1]! * 6; p < end; p += 6) {
        low = Math.min(low, box[p + 1]! - box[p + 4]!);
        high = Math.max(high, box[p + 1]! + box[p + 4]!);
        const fx = Math.abs(box[p]!) + box[p + 3]!;
        const fz = Math.abs(box[p + 2]!) + box[p + 5]!;
        spread = Math.max(spread, Math.sqrt(fx * fx + fz * fz));
      }
      const hulls = this.parts.hulls;
      for (let h = hulls ? hulls.start[k]! : 0, end = hulls ? hulls.start[k + 1]! : 0; h < end; h++) {
        const sixty = hulls!.sixty[h] === 1;
        for (let c = hulls!.corner[h]!; c < hulls!.corner[h + 1]!; c++) {
          const at = hulls!.at;
          const [px, py, pz] = hullPoint([at[c * 3]!, at[c * 3 + 1]!, at[c * 3 + 2]!], sixty);
          low = Math.min(low, py);
          high = Math.max(high, py);
          // A corner along a 60 degree vector is off its true place by up to that vector's rounding, under two units in a half side.
          spread = Math.max(spread, Math.sqrt(px * px + pz * pz) * (sixty ? 1 + 2 / HALF_SIDE : 1));
          if (sixty) this.pad[k] = Math.max(this.pad[k]!, Math.abs(at[c * 3 + 2]!) / HALF_SIDE);
        }
      }
      this.low[k] = low;
      this.top[k] = high;
      // Only a kind with a form is ever a lattice row, of any turn class.
      this.spread[k] = spread * (this.forms !== null && this.forms.cls[k]! >= 0 ? CLASS_STRETCH_MOST : STRETCH_MOST);
    }
  }

  /**
   * Sets a structure down by its pose, snapped to the 1/512 m lattice: a row with no key. A thing, a node and a map's piece
   * are set down so. A built piece set down so is in no base: it joins nothing and holds nothing up, and a base's piece
   * goes down by `place`. Returns the ref, or -1 if the kind is unknown or the chunk is full. Authority only.
   */
  add(kind: number, x: number, y: number, z: number, yaw: number, owner: number, hp: number): number {
    if (kind <= 0 || kind >= this.halfX.length || this.halfX[kind] === 0) return -1;
    x = Math.round(x * STRUCT_UNITS) / STRUCT_UNITS;
    y = Math.round(y * STRUCT_UNITS) / STRUCT_UNITS;
    z = Math.round(z * STRUCT_UNITS) / STRUCT_UNITS;
    const chunk = chunkAt(this.dims, x, z);
    const t = this.tableOf(chunk);
    const slot = this.nextSlot(t);
    if (slot < 0) return -1;
    t.version++;
    this.write(chunk, t, slot, kind, x, y, z, yaw & 0xffff, owner, hp, t.version);
    if (this.placing) this.key(chunk, t, slot, this.placing, this.placingK0, this.placingK1);
    t.touch(slot, TOUCH_MOVED);
    this.onChunkChanged?.(chunk, false);
    return chunk * 65536 + slot;
  }

  private nextSlot(t: ChunkTable): number {
    if (t.freeStale) {
      // Rows were loaded or applied since the list was kept. A client applies rows every tick and never adds, so it never pays for this.
      t.free.length = 0;
      for (let s = t.high - 1; s >= t.mapped; s--) if (t.kind[s] === 0) t.free.push(s);
      t.freeStale = false;
    }
    return t.free.pop() ?? (t.high < MAX_SLOTS_PER_CHUNK ? t.high : -1);
  }

  /**
   * Whether `place` would set a piece of `kind` down by this key: the frame is made, the key names a slot of the kind's
   * form (keyFits), and every cell the piece would cover is on the lattice and free.
   */
  fits(kind: number, fr: number, k0: number, k1: number): boolean {
    const forms = this.forms;
    if (!forms || !(kind > 0 && kind < forms.cls.length) || forms.cls[kind]! < 0 || !this.frames.get(fr)) return false;
    if (!keyFits(forms, kind, k0, k1) || !cellsOf(forms, kind, k0, k1)) return false;
    for (let i = 0; i < cells.n; i++) if (!this.occupied.free(fr, cells.k0[i]!, cells.k1[i]!, cells.reach[i]!)) return false;
    return true;
  }

  /**
   * Sets a piece down in a slot of a frame's lattice, as `add` does one by its pose: its place and turn are poseOf of its
   * key. Returns the ref, or -1 where the key does not fit (`fits`), the owner is not the frame's team, the pose is off
   * the map or the chunk is full. Authority only.
   */
  place(kind: number, fr: number, k0: number, k1: number, owner: number, hp: number): number {
    if (!this.fits(kind, fr, k0, k1)) return -1;
    const f = this.frames.get(fr)!;
    poseOf(f, k0, k1, this.forms!, kind, pose);
    const x = pose.x / STRUCT_UNITS;
    const z = pose.z / STRUCT_UNITS;
    if (!sameTribe(owner, f.team) || !(x >= 0 && z >= 0 && x < this.dims.chunksX * CHUNK_SIZE && z < this.dims.chunksZ * CHUNK_SIZE)) return -1;
    this.placing = f;
    this.placingK0 = k0;
    this.placingK1 = k1;
    // Shape listeners wait until the row has its key.
    this.hold();
    const ref = this.add(kind, x, pose.y / STRUCT_UNITS, z, pose.yaw, owner, hp);
    this.placing = null;
    this.release();
    return ref;
  }

  /** A loose piece travels with its frame. A wall fixture follows its host edge through a turn. */
  putOnDeck(ref: number, f: Frame, wall = -1): void {
    const chunk = Math.floor(ref / 65536), slot = ref & 65535, t = this.chunks[chunk];
    if (!t || slot < t.mapped || !t.kind[slot] || t.fr?.[slot] || this.frames.get(f.gid) !== f) return;
    const u = STRUCT_UNITS;
    const host = wall >= 0 ? this.chunks[wall >>> 16] : null, hs = wall & 65535;
    if (wall >= 0 && host?.fr?.[hs] !== f.gid) return;
    this.deck.bind(ref, deckLocal(f, t.x[slot]! * u, t.y[slot]! * u, t.z[slot]! * u, t.yaw[slot]!, host?.k0?.[hs], host?.k1?.[hs]));
    this.onChunkChanged?.(chunk, false);
  }

  /** The gid of the frame the piece is keyed to, or 0 for a free slot or a missing row. */
  frameAt(ref: number): number {
    const t = this.chunks[Math.floor(ref / 65536)];
    return t && t.fr ? t.fr[ref & 0xffff]! : 0;
  }

  /** The address of the piece `ref`, to `out`. False for a row with a free pose, or for none. */
  keyAt(ref: number, out: LatticeKey): boolean {
    const t = this.chunks[Math.floor(ref / 65536)];
    const slot = ref & 0xffff;
    if (!t || !t.fr || t.fr[slot] === 0) return false;
    out.fr = t.fr[slot]!;
    out.k0 = t.k0![slot]!;
    out.k1 = t.k1![slot]!;
    return true;
  }

  /** The ref of the piece entered in exactly the cell of this key in frame `fr`, whatever its turn, or -1. */
  refAt(fr: number, k0: number, k1: number): number {
    return this.occupied.at(fr, k0, k1);
  }

  /** The ref of the piece that covers the level of this key's edge, face or vertex, from there or from under it, or -1. */
  covering(fr: number, k0: number, k1: number): number {
    return this.occupied.covering(fr, k0, k1);
  }

  /** Writes the refs of frame `fr`'s rows to `out`, a chunk at a time in the order the frame came to them, and returns the count. */
  rowsOf(fr: number, out: Found): number {
    const f = this.frames.get(fr);
    if (!f) return 0;
    if (out.refs.length < f.live) out.refs = new Uint32Array(f.live);
    let n = 0;
    for (const chunk of f.chunks) {
      const t = this.chunks[chunk]!;
      const of = t.fr!;
      for (let slot = t.mapped; slot < t.high; slot++) if (of[slot] === fr) out.refs[n++] = chunk * 65536 + slot;
    }
    return n;
  }

  private readonly riders = new WeakMap<Frame, Found>();
  private readonly sameSlot = new Map<number, number>();
  private targets = new Float64Array(0);

  /** Returning visitors need a fresh frame definition even if only the ramp changed. */
  setFrameMount(f: Frame, mount: number): void {
    if (f.mount === mount) return;
    f.mount = mount;
    f.poseVersion++;
    this.onFrameMoved.emit(f.gid, new Map(), true);
  }

  /** A rigid step with no slot changes. Validate every destination before touching the grid.
   * The caller can retry a border crossing with moveFrame. Clients can hold just part of the frame. */
  slideFrame(gid: number, ox: number, oy: number, oz: number, yaw: number): boolean {
    const f = this.frames.get(gid);
    if (!f || (ox | 0) !== ox || (oy | 0) !== oy || (oz | 0) !== oz || !Number.isInteger(yaw)) return false;
    yaw &= 65535;
    if (f.ox === ox && f.oy === oy && f.oz === oz && f.yaw === yaw) return true;
    const to = new Frame(gid, ox, oy, oz, yaw, f.team);
    // A rigid slide keeps its own slots even in a chunk full of other bases.
    let rows = this.riders.get(f);
    const keyed = f.live;
    if (rows?.refs.length !== keyed) {
      rows = new Found(keyed);
      this.rowsOf(gid, rows);
      this.riders.set(f, rows);
    }
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    const loose = this.deck.of(gid), count = keyed + loose.size;
    if (this.targets.length < 5 * count) this.targets = new Float64Array(5 * count);
    const a = this.targets, extra = loose.keys();
    for (let i = 0; i < count; i++) {
      const ref = i < keyed ? rows.refs[i]! : extra.next().value!;
      const chunk = ref >>> 16, s = ref & 65535, t = this.chunks[chunk]!;
      if (i >= keyed) deckWorld(to, loose.get(ref)!, pose);
      else {
        poseOf(to, t.k0![s]!, t.k1![s]!, this.forms!, t.kind[s]!, pose);
        minX = Math.min(minX, pose.x);
        maxX = Math.max(maxX, pose.x);
        minZ = Math.min(minZ, pose.z);
        maxZ = Math.max(maxZ, pose.z);
      }
      const x = pose.x / STRUCT_UNITS, z = pose.z / STRUCT_UNITS;
      if (x < 0 || z < 0 || x >= this.dims.chunksX * CHUNK_SIZE || z >= this.dims.chunksZ * CHUNK_SIZE ||
          chunkAt(this.dims, x, z) !== chunk) return false;
      const k = i * 5;
      a[k] = ref; a[k + 1] = x; a[k + 2] = pose.y / STRUCT_UNITS; a[k + 3] = z; a[k + 4] = pose.yaw;
    }
    const moved = this.sameSlot;
    moved.clear();
    f.ox = ox; f.oy = oy; f.oz = oz; f.yaw = yaw;
    f.basis.set(to.basis);
    f.poseVersion++;
    this.hold();
    try {
      for (let i = 0; i < count; i++) {
        const k = i * 5, ref = a[k]!, chunk = ref >>> 16, s = ref & 65535, t = this.chunks[chunk]!;
        const owner = t.owner[s]!, kind = t.kind[s]!, x = a[k + 1]!, y = a[k + 2]!, z = a[k + 3]!;
        const changing = owner && (t.x[s] !== x || t.z[s] !== z);
        if (changing) this.onOwned.emit(kind, t.x[s]!, t.z[s]!, owner, -1);
        // No cell membership or vertical interval changed for most pieces. Avoid
        // walking the densely stacked grid lists to remove and relink those rows.
        const angle = a[k + 4]!, tw = t.twAt(s);
        let relink = t.y[s] !== y;
        if (!relink) {
          this.footprint(kind, t.x[s]!, t.z[s]!, t.yaw[s]!, tw);
          const l = this.fx0, r = this.fx1, b = this.fz0, h = this.fz1;
          this.footprint(kind, x, z, angle, tw);
          relink = l !== this.fx0 || r !== this.fx1 || b !== this.fz0 || h !== this.fz1;
        }
        if (relink) this.unlink(chunk, t, s);
        t.x[s] = x; t.y[s] = y; t.z[s] = z; t.yaw[s] = angle;
        if (relink) {
          this.footprint(kind, x, z, angle, tw);
          this.link(ref, kind, y);
        }
        if (changing) this.onOwned.emit(kind, x, z, owner, 1);
        // Loose equipment does not have a lattice key on the wire. Send its normal row delta.
        if (i >= keyed) { t.mod[s] = ++t.version; t.touch(s, TOUCH_MOVED); }
        t.shape++; t.placed++;
        this.shaped(chunk, kind);
        moved.set(ref, ref);
      }
      this.shapes++;
      if (keyed) {
        f.minX = minX; f.maxX = maxX;
        f.minZ = minZ; f.maxZ = maxZ;
      }
      f.loose = false;
      this.onFrameMoved.emit(gid, moved, true);
      for (const chunk of f.chunks) this.onChunkChanged?.(chunk, false);
      for (const ref of loose.keys()) if (!f.chunks.includes(ref >>> 16)) this.onChunkChanged?.(ref >>> 16, false);
    } finally {
      this.release();
    }
    return true;
  }

  /** Moves a frame if all its pieces fit on the map and in their chunks. The origin is in lattice units. */
  moveFrame(gid: number, ox: number, oy: number, oz: number, yaw: number): boolean {
    const f = this.frames.get(gid);
    if (!f || (ox | 0) !== ox || (oy | 0) !== oy || (oz | 0) !== oz || !Number.isInteger(yaw)) return false;
    yaw &= 0xffff;
    if (f.ox === ox && f.oy === oy && f.oz === oz && f.yaw === yaw) return true;
    const to = new Frame(gid, ox, oy, oz, yaw, f.team);
    const found = new Found(f.live);
    const n = this.rowsOf(gid, found);
    const refs = Array.from(found.refs.subarray(0, n));
    for (const ref of this.deck.of(gid).keys()) refs.push(ref);
    const rows: MovingRow[] = [];
    const growth = new Map<number, number>();
    for (const ref of refs) {
      const chunk = Math.floor(ref / 65536), s = ref & 0xffff, t = this.chunks[chunk]!;
      const kind = t.kind[s]!, k0 = t.k0?.[s] ?? 0, k1 = t.k1?.[s] ?? 0, deck = this.deck.at(ref);
      if (deck) deckWorld(to, deck, pose);
      else poseOf(to, k0, k1, this.forms!, kind, pose);
      const x = pose.x / STRUCT_UNITS, y = pose.y / STRUCT_UNITS, z = pose.z / STRUCT_UNITS;
      if (x < 0 || z < 0 || x >= this.dims.chunksX * CHUNK_SIZE || z >= this.dims.chunksZ * CHUNK_SIZE) return false;
      const dest = chunkAt(this.dims, x, z);
      growth.set(chunk, (growth.get(chunk) ?? 0) - 1);
      growth.set(dest, (growth.get(dest) ?? 0) + 1);
      rows.push({ ref, chunk: dest, x, y, z, yaw: pose.yaw, kind, owner: t.owner[s]!, hp: t.hp[s]!, k0, k1, deck, phase: t.phaseTick?.get(s), online: t.mountOnline?.has(s) ?? false, source: t.screenSource?.get(s) ?? 0 });
    }
    for (const [chunk, by] of growth) {
      const t = this.chunks[chunk];
      const slots = t ? t.mapped + t.differs - t.changed : 0;
      if (slots + by > MAX_SLOTS_PER_CHUNK) return false;
    }
    this.hold();
    try {
      f.ox = ox;
      f.oy = oy;
      f.oz = oz;
      f.yaw = yaw;
      f.basis.set(to.basis);
      f.poseVersion++;
      // All departing slots are free before any arriving row needs one.
      for (const row of rows) if (Math.floor(row.ref / 65536) !== row.chunk) this.liftRow(row, true);
      const moved = new Map<number, number>();
      for (const row of rows) {
        const t = this.tableOf(row.chunk);
        let slot = row.ref & 0xffff;
        if (Math.floor(row.ref / 65536) === row.chunk) this.liftRow(row, false);
        else slot = this.nextSlot(t);
        const ref = row.chunk * 65536 + slot;
        this.write(row.chunk, t, slot, row.kind, row.x, row.y, row.z, row.yaw, row.owner, row.hp, ++t.version);
        if (row.deck) this.deck.bind(ref, row.deck);
        else this.key(row.chunk, t, slot, f, row.k0, row.k1);
        if (row.source) t.setScreenSource(slot, row.source);
        if (row.online) t.setMountOnline(slot, true);
        if (row.phase !== undefined) t.setPhaseTick(slot, row.phase);
        t.touch(slot, TOUCH_MOVED);
        moved.set(row.ref, ref);
      }
      this.tighten(f);
      this.onFrameMoved.emit(gid, moved);
      for (const chunk of growth.keys()) this.onChunkChanged?.(chunk, false);
    } finally {
      this.release();
    }
    return true;
  }

  private liftRow(row: MovingRow, crossing: boolean): void {
    const chunk = Math.floor(row.ref / 65536), slot = row.ref & 0xffff, t = this.chunks[chunk]!;
    if (crossing) this.logRemoval(t, slot, GONE_TAKEN, 0);
    if (!row.deck) this.unkey(chunk, t, slot, false, "frame");
    this.erase(chunk, t, slot, t.version);
    if (crossing) {
      t.touch(slot, TOUCH_MOVED);
      t.free.push(slot);
    }
  }

  /** Sets the turn class of the row standing in `slot`, and lists it again in the grid cells its turned box covers. */
  private turn(chunk: number, t: ChunkTable, slot: number, tw: number): void {
    if (t.tw![slot] === tw) return;
    this.unlink(chunk, t, slot);
    t.tw![slot] = tw;
    this.footprint(t.kind[slot]!, t.x[slot]!, t.z[slot]!, t.yaw[slot]!, tw);
    this.link(chunk * 65536 + slot, t.kind[slot]!, t.y[slot]!);
  }

  /** Makes a frame's box the least that holds its rows' origins, if rows that left may have made it more. */
  tighten(f: Frame): void {
    if (!f.loose) return;
    f.loose = false;
    let first = true;
    for (const chunk of f.chunks) {
      const t = this.chunks[chunk]!;
      const of = t.fr!;
      for (let slot = t.mapped; slot < t.high; slot++) {
        if (of[slot] !== f.gid) continue;
        const x = Math.round(t.x[slot]! * STRUCT_UNITS);
        const z = Math.round(t.z[slot]! * STRUCT_UNITS);
        if (first) [f.minX, f.maxX, f.minZ, f.maxZ] = [x, x, z, z];
        first = false;
        f.minX = Math.min(f.minX, x);
        f.maxX = Math.max(f.maxX, x);
        f.minZ = Math.min(f.minZ, z);
        f.maxZ = Math.max(f.maxZ, z);
      }
    }
  }

  /** Gives the row in `slot` its place in frame `f`: its key columns, its cells and its count. The cells are free (`fits`). */
  private key(chunk: number, t: ChunkTable, slot: number, f: Frame, k0: number, k1: number): void {
    const forms = this.forms!;
    const kind = t.kind[slot]!;
    if (!t.fr) t.keyed();
    t.fr![slot] = f.gid;
    t.k0![slot] = k0;
    t.k1![slot] = k1;
    this.turn(chunk, t, slot, twOfKey(forms, kind, k1));
    // Counted in before its cells are taken, so the frame stands while a row it puts out leaves.
    this.frames.enter(f, chunk, Math.round(t.x[slot]! * STRUCT_UNITS), Math.round(t.z[slot]! * STRUCT_UNITS), this.rooted[kind] === 1);
    this.cover(chunk, t, slot);
  }

  /**
   * Enters the keyed row in `slot` in each cell its kind's form covers. A cell another row has is that of a row the
   * authority no longer has there, whose own row is still to come to this store: that row loses its key.
   */
  private cover(chunk: number, t: ChunkTable, slot: number): void {
    const fr = t.fr![slot]!;
    const ref = chunk * 65536 + slot;
    cellsOf(this.forms!, t.kind[slot]!, t.k0![slot]!, t.k1![slot]!);
    for (let i = 0; i < cells.n; i++) {
      if (this.occupied.put(fr, cells.k0[i]!, cells.k1[i]!, ref, cells.reach[i]!)) continue;
      const other = this.occupied.at(fr, cells.k0[i]!, cells.k1[i]!);
      if (other === ref) continue;
      // `unkey` uses the scratch cells, so this row's are listed again after it.
      this.unkey(Math.floor(other / 65536), this.chunks[Math.floor(other / 65536)]!, other & 0xffff, false);
      cellsOf(this.forms!, t.kind[slot]!, t.k0![slot]!, t.k1![slot]!);
      this.occupied.put(fr, cells.k0[i]!, cells.k1[i]!, ref, cells.reach[i]!);
    }
  }

  /**
   * Takes the keyed row in `slot` out of its cells before it is erased. A row changed where it stands keeps its key columns
   * and its count, for `rekey` once its new kind is written; any other leaves its frame, which goes with its last row, and
   * keeps its key columns only with `keep` (a table detached).
   */
  private unkey(chunk: number, t: ChunkTable, slot: number, stays: boolean, keep?: "table" | "frame"): void {
    const f = this.frames.get(t.fr![slot]!)!;
    const kind = t.kind[slot]!;
    const root = this.rooted[kind] === 1;
    cellsOf(this.forms!, kind, t.k0![slot]!, t.k1![slot]!);
    for (let i = 0; i < cells.n; i++) this.occupied.take(f.gid, cells.k0[i]!, cells.k1[i]!);
    if (stays) {
      if (root) f.roots--;
      return;
    }
    this.riders.delete(f);
    this.frames.leave(f, chunk, Math.round(t.x[slot]! * STRUCT_UNITS), Math.round(t.z[slot]! * STRUCT_UNITS), root, keep === "frame");
    if (keep === "table") return;
    this.turn(chunk, t, slot, 0);
    t.fr![slot] = t.k0![slot] = t.k1![slot] = 0;
  }

  /** Enters a row changed where it stands in its cells again, if its new kind fills the same slot at the same pose (a door opened). Else the row leaves its frame (a heap). */
  private rekey(chunk: number, t: ChunkTable, slot: number): void {
    const forms = this.forms!;
    const kind = t.kind[slot]!;
    const fr = t.fr![slot]!;
    const f = this.frames.get(fr)!;
    const x = Math.round(t.x[slot]! * STRUCT_UNITS);
    const z = Math.round(t.z[slot]! * STRUCT_UNITS);
    if (this.fits(kind, fr, t.k0![slot]!, t.k1![slot]!)) {
      poseOf(f, t.k0![slot]!, t.k1![slot]!, forms, kind, pose);
      if (pose.x === x && pose.z === z && pose.y === Math.round(t.y[slot]! * STRUCT_UNITS) && pose.yaw === t.yaw[slot]) {
        this.cover(chunk, t, slot);
        if (this.rooted[kind] === 1) f.roots++;
        return;
      }
    }
    this.frames.leave(f, chunk, x, z, false);
    this.turn(chunk, t, slot, 0);
    t.fr![slot] = t.k0![slot] = t.k1![slot] = 0;
  }

  /** Takes every row of a table out of its frame and its cells. The rows keep their keys, and `away` the frames they were in: `detach` does, for `attach`. */
  unkeyRows(chunk: number, t: ChunkTable): void {
    t.away = this.frames.listed(chunk).map((f) => f.saved());
    if (!t.fr) return;
    for (let slot = t.mapped; slot < t.high; slot++) if (t.fr[slot] !== 0) this.unkey(chunk, t, slot, false, "table");
  }

  /**
   * Enters the rows of an attached table in their frames again by the keys they kept, the frames that have gone made as
   * they were. A row whose cell another row has taken since is the older of the two, and loses its key.
   */
  private rejoin(chunk: number, t: ChunkTable): void {
    const away = t.away ?? [];
    t.away = null;
    if (!t.fr) return;
    for (const d of away) if (!this.frames.get(d.gid)) this.frames.make(d.ox, d.oy, d.oz, d.yaw, d.team, d.gid).carrier = d.carrier;
    for (let slot = t.mapped; slot < t.high; slot++) {
      const fr = t.fr[slot]!;
      if (fr === 0) continue;
      const f = this.frames.get(fr);
      let free = f !== undefined && cellsOf(this.forms!, t.kind[slot]!, t.k0![slot]!, t.k1![slot]!);
      for (let i = 0; free && i < cells.n; i++) free = this.occupied.at(fr, cells.k0[i]!, cells.k1[i]!) < 0;
      if (free) this.key(chunk, t, slot, f!, t.k0![slot]!, t.k1![slot]!);
      else {
        this.turn(chunk, t, slot, 0);
        t.fr[slot] = t.k0![slot] = t.k1![slot] = 0;
      }
    }
    for (const d of away) this.frames.drop(d.gid);
  }

  /**
   * Where the key (k0, k1) of frame `fr` puts a piece of `kind`, in lattice units, for a row that comes by its key (`put`).
   * Null if the frame is not made, the key names no slot of the kind's form, or the place is not in `chunk`. The answer is
   * scratch: read it before the store is asked anything else.
   */
  keyedPose(chunk: number, kind: number, fr: number, k0: number, k1: number): LatticePose | null {
    const forms = this.forms;
    const f = this.frames.get(fr);
    if (!forms || !f || !(kind > 0 && kind < forms.cls.length) || forms.cls[kind]! < 0 || !keyFits(forms, kind, k0, k1) || !cellsOf(forms, kind, k0, k1)) return null;
    poseOf(f, k0, k1, forms, kind, pose);
    const x = pose.x / STRUCT_UNITS;
    const z = pose.z / STRUCT_UNITS;
    if (!(x >= 0 && z >= 0 && x < this.dims.chunksX * CHUNK_SIZE && z < this.dims.chunksZ * CHUNK_SIZE) || chunkAt(this.dims, x, z) !== chunk) return null;
    return pose;
  }

  /** Gives the row in `slot` the key a message or a save has for it, where it has another or none. The frame is made. */
  private keyAs(chunk: number, t: ChunkTable, slot: number, fr: number, k0: number, k1: number): void {
    if (t.fr !== null && t.fr[slot] === fr && t.k0![slot] === k0 && t.k1![slot] === k1) return;
    if (t.fr !== null && t.fr[slot] !== 0) this.unkey(chunk, t, slot, false);
    this.key(chunk, t, slot, this.frames.get(fr)!, k0, k1);
  }

  /**
   * Sets down a map's statics in a store that holds nothing, as `add` would one by one in the map's order with no owner and
   * `hp` of its kind: chunk `c` takes rows `first[c]` up to `first[c + 1]` into its slots in turn, and the grid takes them in
   * the order `rows.row` gives (the chunks' where it is empty), so every query lists them as it would. `kinds` turns a row's
   * kind into a content index. Each table and the grid are made the size they need, nothing is logged as changed, and each
   * chunk stands as placed (`asPlaced`). The store keeps `rows`, `kinds` and `hp` to tell what has changed since. Authority only.
   */
  placeMap(rows: PlacedRows, kinds: Uint16Array, hp: Float32Array): void {
    if (this.count !== 0 || this.held.length !== 0) throw new Error("the map's statics are set down in a store that holds nothing");
    const { first, kind, x, z, yaw } = rows;
    this.placedKinds = kinds;
    this.placedHp = hp;
    const placeable = (r: number): boolean => {
      const k = kinds[kind[r]!]!;
      return k > 0 && k < this.halfX.length && this.halfX[k] !== 0;
    };
    // Per row, its slot, or -1 where add would have refused it.
    const slotOf = new Int32Array(kind.length);
    for (let c = 0; c + 1 < first.length; c++) {
      let n = 0;
      for (let r = first[c]!; r < first[c + 1]!; r++) slotOf[r] = placeable(r) && n < MAX_SLOTS_PER_CHUNK ? n++ : -1;
      if (n === 0) continue;
      // Where every row takes a slot, the slots' places and turns are the map's own columns.
      const [from, to] = [first[c]!, first[c + 1]!];
      const lent = n === to - from ? { x: x.subarray(from, to), y: rows.y.subarray(from, to), z: z.subarray(from, to), yaw: yaw.subarray(from, to) } : null;
      const t = (this.chunks[c] = new ChunkTable(n, lent));
      t.map = lent ? kind.subarray(from, to) : new Uint16Array(n);
      this.held.push(c);
      for (let r = from; r < to; r++) {
        const s = slotOf[r]!;
        if (s < 0) continue;
        const k = kinds[kind[r]!]!;
        t.kind[s] = k;
        if (!lent) {
          t.map[s] = kind[r]!;
          t.x[s] = x[r]!;
          t.y[s] = rows.y[r]!;
          t.z[s] = z[r]!;
          t.yaw[s] = yaw[r]!;
        }
        t.hp[s] = hp[k]!;
        t.mod[s] = s + 1;
      }
      // What was set down is not in the log of changes.
      t.mapped = t.high = t.live = t.version = t.recentFloor = t.shape = t.placed = n;
      this.count += n;
      this.shapes += n;
    }
    const order = rows.row;
    const each = (put: (r: number) => void): void => {
      for (let i = 0; i < kind.length; i++) {
        const r = order.length > 0 ? order[i]! : i;
        if (slotOf[r]! < 0) continue;
        this.footprint(kinds[kind[r]!]!, x[r]!, z[r]!, yaw[r]!, 0);
        put(r);
      }
    };
    let nodes = 0;
    each(() => (nodes += (this.fx1 - this.fx0 + 1) * (this.fz1 - this.fz0 + 1)));
    // Room for what players build is left past the map's, and pages never written to cost no memory.
    this.growNodes(this.nodeHigh + nodes + (nodes >> 3));
    each((r) => this.link(chunkAt(this.dims, x[r]!, z[r]!) * 65536 + slotOf[r]!, kinds[kind[r]!]!, rows.y[r]!));
    for (const c of this.held) this.onChunkChanged?.(c, false);
  }

  /**
   * Whether `chunk` holds what the map set down in it and nothing else: each of the map's slots its piece, owned by nobody
   * and at its kind's health, and no piece built. A chunk mended or swapped back to that stands as placed again, whatever
   * its version. A chunk the map set nothing down in stands so while nothing stands in it. Authority only.
   */
  asPlaced(chunk: number): boolean {
    const t = this.chunks[chunk];
    return !t || t.differs === 0;
  }

  /** Whether `slot` is a map slot of `chunk` that holds what the map set down in it. A map slot's place and turn never change. Authority only. */
  asMap(chunk: number, slot: number): boolean {
    const t = this.chunks[chunk];
    return !!t && slot < t.mapped && !this.differsAt(t, slot);
  }

  /** The kind the map set down in `slot` of `chunk`, whatever stands there now, or 0 for a slot that is not the map's. Authority only. */
  mapKind(chunk: number, slot: number): number {
    const t = this.chunks[chunk];
    return t && slot < t.mapped ? this.placedKinds![t.map![slot]!]! : 0;
  }

  /**
   * The kind whose material and full health the piece in `slot` of `chunk` has: the kind the map placed, for a map's piece
   * owned by nobody, whatever form its row has taken; else its row's own. Authority only.
   */
  bodyKind(chunk: number, slot: number): number {
    const t = this.chunks[chunk];
    if (!t || slot >= t.high) return 0;
    return slot < t.mapped && t.owner[slot] === 0 && t.kind[slot] !== 0 ? this.placedKinds![t.map![slot]!]! : t.kind[slot]!;
  }

  /** Whether `slot` counts in its chunk's `differs`: a map slot not as the map set it down, or a live slot past the map's. */
  private differsAt(t: ChunkTable, slot: number): boolean {
    if (slot >= t.mapped) return t.kind[slot] !== 0;
    const kind = this.placedKinds![t.map![slot]!]!;
    return t.kind[slot] !== kind || t.owner[slot] !== 0 || t.hp[slot] !== this.placedHp![kind] || t.mountOnline?.has(slot) === true || t.screenSource?.has(slot) === true;
  }

  /** Counts `slot` again after a change to it. `was` is what differsAt said of it before. */
  private tally(t: ChunkTable, slot: number, was: boolean): void {
    if (this.differsAt(t, slot) === was) return;
    const by = was ? -1 : 1;
    t.differs += by;
    if (slot >= t.mapped) return;
    t.changed += by;
    t.diff = null;
  }

  /**
   * The map slots of `chunk` that are not as the map set them down, in ascending order. What each now holds is its row. The
   * list is made when first asked for and kept until a map slot comes to differ or stops differing, so it is made at most
   * once a version, and a blow to a slot already on it leaves it standing. Authority only.
   */
  changedSlots(chunk: number): Uint16Array {
    const t = this.chunks[chunk];
    if (!t || t.changed === 0) return NO_SLOTS;
    if (t.diff) return t.diff;
    const list = new Uint16Array(t.changed);
    for (let s = 0, n = 0; n < list.length; s++) if (this.differsAt(t, s)) list[n++] = s;
    return (t.diff = list);
  }

  /** Called with a structure's ref and cause before it is removed, while its row can still be read. Authority only. */
  readonly onRemove = new Signal<[ref: number, cause: number]>();

  /** Called as a piece with an owner is set down (`by` 1) or goes (-1), and once each way when one changes owner. (x, z) is as its row holds it. */
  readonly onOwned = new Signal<[kind: number, x: number, z: number, owner: number, by: number]>();

  /** Gives the piece in `slot` to `to`, which may be nobody. */
  private own(t: ChunkTable, slot: number, to: number): void {
    const was = t.owner[slot]!;
    if (was === to) return;
    if (was !== 0) this.onOwned.emit(t.kind[slot]!, t.x[slot]!, t.z[slot]!, was, -1);
    t.owner[slot] = to;
    if (to !== 0) this.onOwned.emit(t.kind[slot]!, t.x[slot]!, t.z[slot]!, to, 1);
    // A frame is its rows' owner's.
    if (t.fr !== null && t.fr[slot] !== 0) this.frames.get(t.fr[slot]!)!.team = to;
  }

  /** `stamp` is the caller's clock. Authority only. */
  remove(ref: number, cause = GONE_TAKEN, stamp = 0): boolean {
    const chunk = Math.floor(ref / 65536);
    const slot = ref & 0xffff;
    const t = this.chunks[chunk];
    if (!t || slot >= t.high || t.kind[slot] === 0) return false;
    this.onRemove.emit(ref, cause);
    this.logRemoval(t, slot, cause, stamp);
    this.erase(chunk, t, slot, t.version);
    t.touch(slot, TOUCH_MOVED);
    if (slot >= t.mapped) t.free.push(slot);
    this.onChunkChanged?.(chunk, false);
    return true;
  }

  private logRemoval(t: ChunkTable, slot: number, cause: number, stamp: number): void {
    // Removals in a row with the same cause and stamp and no other change between (a blast through a wall)
    // join one batch, which began at the first.
    const last = t.gone[t.gone.length - 1];
    const joins = last !== undefined && last.version === t.version && last.cause === cause && last.stamp === stamp && last.left.length === 0 && last.radius === 0;
    t.version++;
    if (joins) {
      const runs = last.runs;
      if (runs[runs.length - 2]! + runs[runs.length - 1]! === slot) runs[runs.length - 1]!++;
      else runs.push(slot, 1);
      last.version = t.version;
      last.count++;
    } else t.log({ version: t.version, cause, x: t.x[slot]!, y: t.y[slot]!, z: t.z[slot]!, stamp, radius: 0, runs: [slot, 1], left: [], count: 1 });
  }

  /**
   * Removes the first `n` of `refs`, which it sorts in place. Each chunk changes version once and logs one batch that began at
   * (x, y, z). Returns how many were removed. Authority only.
   */
  removeMany(refs: Uint32Array, n: number, cause: number, x: number, y: number, z: number, stamp: number): number {
    return this.breakMany(refs, n, cause, null, x, y, z, stamp);
  }

  /**
   * Breaks the first `n` of `refs`, which it sorts in place. Each is emptied, or takes in place the kind and health `leaves`
   * gives it (its heap). Each chunk changes version once, logs one batch that began at (x, y, z) and tells its shape
   * listeners once. `radius` is a blast's reach. Returns how many were broken. Authority only.
   */
  breakMany(refs: Uint32Array, n: number, cause: number, leaves: ((ref: number, out: Leaves) => void) | null, x: number, y: number, z: number, stamp: number, radius = 0): number {
    const sorted = refs.subarray(0, n).sort();
    const out = this.leaves;
    let broken = 0;
    this.hold();
    for (let i = 0; i < n; ) {
      const chunk = Math.floor(sorted[i]! / 65536);
      const t = this.chunks[chunk];
      let end = i;
      while (end < n && Math.floor(sorted[end]! / 65536) === chunk) end++;
      if (t) {
        const runs: number[] = [];
        const left: number[] = [];
        let count = 0;
        for (let k = i; k < end; k++) {
          const slot = sorted[k]! & 0xffff;
          if (slot >= t.high || t.kind[slot] === 0 || (k > i && sorted[k] === sorted[k - 1])) continue;
          out.kind = 0;
          leaves?.(sorted[k]!, out);
          const heap = out.kind !== 0;
          if (!heap) this.onRemove.emit(sorted[k]!, cause);
          if (count === 0) t.version++;
          if (heap) {
            const [px, py, pz, yaw, owner] = [t.x[slot]!, t.y[slot]!, t.z[slot]!, t.yaw[slot]!, t.owner[slot]!];
            this.erase(chunk, t, slot, t.version, true);
            this.write(chunk, t, slot, out.kind, px, py, pz, yaw, owner, out.hp, t.version, true);
            t.touch(slot, TOUCH_KIND | TOUCH_LEFT);
          } else {
            this.erase(chunk, t, slot, t.version);
            t.touch(slot, TOUCH_MOVED);
            if (slot >= t.mapped) t.free.push(slot);
          }
          // Slots come in ascending order, so an adjacent slot extends the last run.
          const list = heap ? left : runs;
          if (list.length > 0 && list[list.length - 2]! + list[list.length - 1]! === slot) list[list.length - 1]!++;
          else list.push(slot, 1);
          count++;
        }
        if (count > 0) {
          t.log({ version: t.version, cause, x, y, z, stamp, radius, runs, left, count });
          this.onChunkChanged?.(chunk, false);
          broken += count;
        }
      }
      i = end;
    }
    this.release();
    return broken;
  }

  /** Until `release`, shape listeners wait, and are then told once of each chunk whose shape changed. Authority only. */
  hold(): void {
    this.holding++;
  }

  release(): void {
    if (--this.holding > 0) return;
    const waiting = this.waiting;
    for (let k = 0; k < waiting.length; k++) for (let i = 0; i < this.onShape.length; i++) this.onShape[i]!(waiting[k]!);
    waiting.length = 0;
  }

  /** Tells the shape listeners of `chunk`, or keeps it for `release`. */
  private shaped(chunk: number, kind?: number): void {
    if (this.holding === 0) {
      for (let i = 0; i < this.onShape.length; i++) this.onShape[i]!(chunk, kind);
      return;
    }
    if (!this.waiting.includes(chunk)) this.waiting.push(chunk);
  }

  /**
   * Changes a structure's kind in place and keeps the rest of its row (a door opening), but its health where `health` is
   * given (a city piece taking a broken form). False if there is no such structure. Authority only.
   */
  swap(ref: number, kind: number, health = -1): boolean {
    const chunk = Math.floor(ref / 65536);
    const slot = ref & 0xffff;
    const t = this.chunks[chunk];
    if (!t || slot >= t.high || t.kind[slot] === 0 || kind === 0) return false;
    const [x, y, z, yaw, owner, hp] = [t.x[slot]!, t.y[slot]!, t.z[slot]!, t.yaw[slot]!, t.owner[slot]!, t.hp[slot]!];
    t.version++;
    this.erase(chunk, t, slot, t.version, true);
    this.write(chunk, t, slot, kind, x, y, z, yaw, owner, health >= 0 ? health : hp, t.version, true);
    t.touch(slot, TOUCH_KIND);
    this.onChunkChanged?.(chunk, false);
    return true;
  }

  /**
   * Sets a structure's health and tells nobody: the chunk's version and its log of changes stand, so no client is sent it
   * and nothing drawn far off is made again. What differs from the map is still counted, so the chunk is saved, and a
   * client that comes later is sent the health. For wear that shows no change. False if there is no such structure. Authority only.
   */
  wear(ref: number, hp: number): boolean {
    const chunk = Math.floor(ref / 65536);
    const slot = ref & 0xffff;
    const t = this.chunks[chunk];
    if (!t || slot >= t.high || t.kind[slot] === 0) return false;
    const was = this.differsAt(t, slot);
    t.hp[slot] = hp;
    this.tally(t, slot, was);
    this.onChunkChanged?.(chunk, true);
    return true;
  }

  /**
   * Keeps each standing piece's share of its health where its kind's most health changed from `was` to `now`, as a
   * server's settings change it. Returns the pieces changed. Authority only.
   */
  rescale(was: ArrayLike<number>, now: ArrayLike<number>): number {
    let changed = false;
    for (let k = 0; k < now.length && !changed; k++) changed = was[k] !== now[k];
    if (!changed) return 0;
    let n = 0;
    for (const chunk of this.held) {
      const t = this.chunks[chunk]!;
      for (let slot = 0; slot < t.high; slot++) {
        const k = t.kind[slot]!, from = was[k]!, to = now[k]!;
        if (k === 0 || from === to || !(from > 0) || !(to > 0)) continue;
        if (this.mend(chunk * 65536 + slot, Math.max(1, Math.round(t.hp[slot]! * (to / from))))) n++;
      }
    }
    return n;
  }

  setScreenSource(ref: number, source: number): void {
    const chunk = ref >>> 16, slot = ref & 65535, t = this.chunks[chunk];
    if (!t?.kind[slot] || (t.screenSource?.get(slot) ?? 0) === source) return;
    const was = this.differsAt(t, slot);
    t.setScreenSource(slot, source);
    this.tally(t, slot, was);
    t.mod[slot] = ++t.version;
    t.touch(slot, TOUCH_KIND);
    this.onChunkChanged?.(chunk, true);
  }

  /** Sends a change in turret or forge activity with the next structure rows. */
  setMountOnline(ref: number, on: boolean): void {
    const t = this.chunks[ref >>> 16], slot = ref & 0xffff;
    if (!t || !t.kind[slot] || (t.mountOnline?.has(slot) === true) === on) return;
    const was = this.differsAt(t, slot);
    t.setMountOnline(slot, on);
    this.tally(t, slot, was);
    t.mod[slot] = ++t.version;
    // Naming the kind lets the reader consume its online bit on an in-place update.
    t.touch(slot, TOUCH_KIND);
    this.onChunkChanged?.(ref >>> 16, true);
  }

  /** False if there is no such structure. Authority only. */
  mend(ref: number, hp: number): boolean {
    const chunk = Math.floor(ref / 65536);
    const slot = ref & 0xffff;
    const t = this.chunks[chunk];
    if (!t || slot >= t.high || t.kind[slot] === 0) return false;
    t.version++;
    const was = this.differsAt(t, slot);
    t.hp[slot] = hp;
    this.tally(t, slot, was);
    t.mod[slot] = t.version;
    t.touch(slot, 0);
    this.onChunkChanged?.(chunk, true);
    return true;
  }

  /**
   * Sets the first `n` map slots of `slots` in `chunk` back as the map set them down: each its piece, owned by nobody, at
   * its kind's health. The chunk changes version once and tells its shape listeners once; a slot that is as the map has
   * it is passed over. What differs is counted again, so the list of changed slots, the far lists made from it and the
   * save all follow, and a chunk wholly healed stands as placed. Returns how many were set back. Authority only.
   */
  heal(chunk: number, slots: ArrayLike<number>, n = slots.length): number {
    const t = this.chunks[chunk];
    if (!t || !this.placedKinds) return 0;
    let healed = 0, shaped = false;
    this.hold();
    for (let i = 0; i < n; i++) {
      const slot = slots[i]!;
      if (slot >= t.mapped || !this.differsAt(t, slot)) continue;
      if (healed++ === 0) t.version++;
      const kind = this.placedKinds[t.map![slot]!]!, hp = this.placedHp![kind]!;
      const was = t.kind[slot]!;
      if (was === kind) {
        // Its health or its owner alone: the grid and what is drawn stand.
        this.own(t, slot, 0);
        t.hp[slot] = hp;
        this.tally(t, slot, true);
        t.mod[slot] = t.version;
        t.touch(slot, 0);
        continue;
      }
      // An emptied slot is set down again; a form or a heap is changed where it stands.
      if (was !== 0) this.erase(chunk, t, slot, t.version, true);
      this.write(chunk, t, slot, kind, t.x[slot]!, t.y[slot]!, t.z[slot]!, t.yaw[slot]!, 0, hp, t.version, was !== 0);
      t.touch(slot, was !== 0 ? TOUCH_KIND : TOUCH_MOVED);
      shaped = true;
    }
    if (healed > 0) this.onChunkChanged?.(chunk, !shaped);
    this.release();
    return healed;
  }

  /**
   * Removes the structure at 0 health. Returns the health left (0 if it is gone), or -1 if there is no such structure.
   * An owned piece left in the stage it was in keeps the chunk's version (`fullHp`). Authority only.
   */
  damage(ref: number, points: number, stamp = 0): number {
    const chunk = Math.floor(ref / 65536);
    const slot = ref & 0xffff;
    const t = this.chunks[chunk];
    if (!t || slot >= t.high || t.kind[slot] === 0) return -1;
    if (!(points > 0)) return t.hp[slot]!;
    const left = t.hp[slot]! - points;
    if (left <= 0) {
      this.remove(ref, GONE_DESTROYED, stamp);
      return 0;
    }
    const was = this.differsAt(t, slot);
    const max = this.fullHp && t.owner[slot] !== 0 ? this.fullHp[t.kind[slot]!]! : 0;
    if (max > 0 && healthStage(left, max) === healthStage(t.hp[slot]!, max)) {
      // No client would hold another health for it: saved, as wear is, and sent to nobody.
      t.hp[slot] = left;
      this.tally(t, slot, was);
      this.onChunkChanged?.(chunk, true);
      return left;
    }
    // Health is saved and replicated, so the slot counts as changed.
    t.version++;
    t.hp[slot] = left;
    this.tally(t, slot, was);
    t.mod[slot] = t.version;
    t.touch(slot, 0);
    this.onChunkChanged?.(chunk, true);
    return left;
  }

  /**
   * Gives every structure of `from` to `to`, and returns how many changed owner. `built` says whether `from` owns
   * anything in a chunk, where the caller keeps that (the server's claims grid): then the slots of a chunk are read only
   * if a base of `from` has rows in it or `built` says so, and the rest are passed over unread. Authority only.
   */
  reown(from: number, to: number, built: ((chunk: number) => boolean) | null = null): number {
    let n = 0;
    if (from === to) return 0;
    for (const chunk of this.held) {
      const t = this.chunks[chunk]!;
      // A chunk as the map placed it holds only pieces owned by nobody.
      if (from !== 0 && t.differs === 0) continue;
      // A base's rows are where its frame is listed. A thing is in no frame, which is what `built` is asked for.
      if (built !== null && from !== 0 && !this.frames.listed(chunk).some((f) => f.team === from) && !built(chunk)) continue;
      let any = false;
      for (let slot = 0; slot < t.high; slot++) {
        if (t.kind[slot] === 0 || t.owner[slot] !== from) continue;
        if (!any) t.version++;
        any = true;
        const was = this.differsAt(t, slot);
        this.own(t, slot, to);
        this.tally(t, slot, was);
        t.mod[slot] = t.version;
        t.touch(slot, 0);
        n++;
      }
      if (any) this.onChunkChanged?.(chunk, false);
    }
    return n;
  }

  /**
   * Sets a slot to replicated or loaded contents. `kind` 0 empties it. Does not advance the table version, so follow with
   * setVersion. A piece for a map slot goes where the map has that slot (putMapped), since a map slot never moves.
   * `fr` is the row's frame with its key in (k0, k1), its pose theirs (`keyedPose`); PUT_FREE for a row that has no key;
   * PUT_AS_IS, or left out, for one whose key is left as it stands: a row told in place keeps its key if its kind still
   * fills its slot, and any other has none.
   */
  put(chunk: number, slot: number, kind: number, x: number, y: number, z: number, yaw: number, owner: number, hp: number, mod: number, fr = PUT_AS_IS, k0 = 0, k1 = 0): void {
    const t = this.tableOf(chunk);
    if (t.concealed?.delete(slot)) {
      if (!t.concealed.size) t.concealed = undefined;
      t.shape++;
      t.placed++;
    }
    const there = slot < t.high && t.x[slot] === Math.fround(x) && t.y[slot] === Math.fround(y) && t.z[slot] === Math.fround(z) && t.yaw[slot] === yaw;
    if (kind !== 0 && slot < t.mapped && !there) throw new Error(`chunk ${chunk}: slot ${slot} is the map's and keeps its place`);
    if (kind !== 0 && there && t.kind[slot] === kind) {
      // The same piece in the same place: only its health or owner changed, so the grid and what is drawn stand.
      const was = this.differsAt(t, slot);
      this.own(t, slot, owner);
      t.hp[slot] = hp;
      this.tally(t, slot, was);
      t.mod[slot] = mod;
      if (fr > 0) this.keyAs(chunk, t, slot, fr, k0, k1);
      else if (fr === PUT_FREE && t.fr !== null && t.fr[slot] !== 0) this.unkey(chunk, t, slot, false);
      return;
    }
    const stays = kind !== 0 && there && t.kind[slot] !== 0;
    if (slot < t.high && t.kind[slot] !== 0) this.erase(chunk, t, slot, mod, stays);
    if (kind !== 0) this.write(chunk, t, slot, kind, x, y, z, yaw, owner, hp, mod, stays);
    else {
      t.ensure(slot);
      if (slot >= t.high) t.high = slot + 1;
      t.mod[slot] = mod;
    }
    if (kind !== 0 && fr > 0) this.keyAs(chunk, t, slot, fr, k0, k1);
    else if (kind !== 0 && fr === PUT_FREE && t.fr !== null && t.fr[slot] !== 0) this.unkey(chunk, t, slot, false);
  }

  /** Sets a map slot to loaded contents, where the map has it. `kind` 0 empties it. Follow with setVersion, as after put. */
  putMapped(chunk: number, slot: number, kind: number, owner: number, hp: number, mod: number): void {
    const t = this.chunks[chunk];
    if (!t || slot >= t.mapped) throw new Error(`chunk ${chunk}: slot ${slot} is not the map's`);
    this.put(chunk, slot, kind, t.x[slot]!, t.y[slot]!, t.z[slot]!, t.yaw[slot]!, owner, hp, mod);
  }

  /**
   * Makes room in `chunk`'s table for slots [0, slots) before rows are put there, as putting them one by one would: the
   * table grows by the same doublings, at once.
   */
  reserve(chunk: number, slots: number): void {
    if (slots > 0) this.tableOf(chunk).ensure(slots - 1);
  }

  /** Makes room in the 4 m grid for `rows` more rows of one cell each, the least they take: a load knows its count. */
  reserveGrid(rows: number): void {
    this.growNodes(this.nodeHigh + rows);
  }

  /** Call after loading or applying a delta. */
  setVersion(chunk: number, version: number): void {
    const t = this.tableOf(chunk);
    t.version = version;
    // What was loaded or applied is not in the log of changes.
    t.recentCount = 0;
    t.recentFloor = version;
    t.freeStale = true;
    this.onChunkChanged?.(chunk, false);
  }

  /** Forgets the chunk without logging removals. Used when a chunk leaves a client's interest, and by NodeField. */
  dropChunk(chunk: number): void {
    const t = this.chunks[chunk];
    if (!t) return;
    // Later slots were written later, so they lie nearer the head of each cell's list.
    for (let s = t.high - 1; s >= 0; s--) if (t.kind[s] !== 0) this.erase(chunk, t, s, 0);
    this.chunks[chunk] = null;
    this.held.splice(this.heldAt(chunk), 1);
    this.onChunkChanged?.(chunk, false);
  }

  /**
   * Takes the chunk's table out of the store with its rows as they are, and returns it, or null if it has none. The store
   * then holds nothing of the chunk, as after dropChunk. For a client that keeps a chunk it was told to drop.
   */
  detach(chunk: number): ChunkTable | null {
    const t = this.chunks[chunk];
    if (!t) return null;
    // Its rows leave their frames and cells and keep their keys, for when it is attached.
    this.unkeyRows(chunk, t);
    for (let s = t.high - 1; s >= 0; s--) if (t.kind[s] !== 0) this.unlink(chunk, t, s);
    this.count -= t.live;
    this.chunks[chunk] = null;
    this.held.splice(this.heldAt(chunk), 1);
    this.shapes++;
    this.shaped(chunk);
    this.onChunkChanged?.(chunk, false);
    return t;
  }

  /** Puts back a table `detach` gave for `chunk`, in place of what the chunk holds. Its shape counts as changed. */
  attach(chunk: number, t: ChunkTable): void {
    this.dropChunk(chunk);
    this.chunks[chunk] = t;
    this.held.splice(this.heldAt(chunk), 0, chunk);
    for (let s = 0; s < t.high; s++) {
      const kind = t.kind[s]!;
      if (kind === 0) continue;
      this.footprint(kind, t.x[s]!, t.z[s]!, t.yaw[s]!, t.twAt(s));
      this.link(chunk * 65536 + s, kind, t.y[s]!);
    }
    this.count += t.live;
    this.rejoin(chunk, t);
    t.shape++;
    t.placed++;
    this.shapes++;
    this.shaped(chunk);
    this.onChunkChanged?.(chunk, false);
  }

  /** The chunk's table, made if it has none. */
  private tableOf(chunk: number): ChunkTable {
    let t = this.chunks[chunk];
    if (!t) {
      this.chunks[chunk] = t = new ChunkTable();
      this.held.splice(this.heldAt(chunk), 0, chunk);
    }
    return t;
  }

  /** Where `chunk` is or would go in `held`. */
  private heldAt(chunk: number): number {
    let lo = 0;
    let hi = this.held.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.held[mid]! < chunk) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** The highest top of what stands in the grid cells over the rectangle, or -Infinity where nothing does. Conservative, as query is. */
  topIn(minX: number, minZ: number, maxX: number, maxZ: number): number {
    const cx0 = Math.max(0, Math.floor(minX / GRID_CELL));
    const cz0 = Math.max(0, Math.floor(minZ / GRID_CELL));
    const cx1 = Math.min(this.gridX - 1, Math.floor(maxX / GRID_CELL));
    const cz1 = Math.min(this.gridZ - 1, Math.floor(maxZ / GRID_CELL));
    let top = -Infinity;
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const cells = this.heads[(cz >> 4) * this.dims.chunksX + (cx >> 4)];
        if (!cells) continue;
        for (let node = cells[(cz & 15) * CELLS + (cx & 15)]!; node !== 0; node = this.nodeNext[node - 1]!) if (this.nodeTop[node - 1]! > top) top = this.nodeTop[node - 1]!;
      }
    }
    return top;
  }

  /**
   * Writes the refs of structures whose grid cells overlap the rectangle, and whose boxes reach into the height band if one
   * is given, to `out` and returns the count. Conservative, so callers test exactly.
   */
  query(minX: number, minZ: number, maxX: number, maxZ: number, out: Found, minY = -Infinity, maxY = Infinity): number {
    let cx0 = Math.floor(minX / GRID_CELL);
    let cx1 = Math.floor(maxX / GRID_CELL);
    let cz0 = Math.floor(minZ / GRID_CELL);
    let cz1 = Math.floor(maxZ / GRID_CELL);
    if (cx0 < 0) cx0 = 0;
    if (cz0 < 0) cz0 = 0;
    if (cx1 >= this.gridX) cx1 = this.gridX - 1;
    if (cz1 >= this.gridZ) cz1 = this.gridZ - 1;
    const single = cx0 === cx1 && cz0 === cz1;
    let n = 0;
    let refs = out.refs;
    const chunksX = this.dims.chunksX;
    // A structure in several cells is counted once, by the query id stamped on its slot.
    if (++this.queryId === 0xffffffff) {
      for (const t of this.chunks) t?.stamp.fill(0);
      this.queryId = 1;
    }
    const id = this.queryId;
    let passed = 0;
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const cells = this.heads[(cz >> 4) * chunksX + (cx >> 4)];
        if (!cells) continue;
        let node = cells[(cz & 15) * CELLS + (cx & 15)]!;
        while (node !== 0) {
          const at = node - 1;
          node = this.nodeNext[at]!;
          // The grid has no height, so a tall building puts every storey in the same cells.
          if (this.nodeTop[at]! < minY || this.nodeBottom[at]! > maxY) {
            passed++;
            continue;
          }
          const ref = this.nodeRef[at]!;
          if (!single) {
            const t = this.chunks[Math.floor(ref / 65536)]!;
            const slot = ref & 0xffff;
            if (t.stamp[slot] === id) continue;
            t.stamp[slot] = id;
          }
          if (n === refs.length) {
            // Never drop a result. A dropped wall is one a body walks through.
            refs = new Uint32Array(n * 2);
            refs.set(out.refs);
            out.refs = refs;
          }
          refs[n++] = ref;
        }
      }
    }
    this.passed = passed;
    return n;
  }

  /** Whether `query` would find any structure there: the same test, stopped at the first. */
  any(minX: number, minZ: number, maxX: number, maxZ: number, minY = -Infinity, maxY = Infinity): boolean {
    const cx0 = Math.max(0, Math.floor(minX / GRID_CELL)), cx1 = Math.min(this.gridX - 1, Math.floor(maxX / GRID_CELL));
    const cz0 = Math.max(0, Math.floor(minZ / GRID_CELL)), cz1 = Math.min(this.gridZ - 1, Math.floor(maxZ / GRID_CELL));
    const chunksX = this.dims.chunksX;
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const cells = this.heads[(cz >> 4) * chunksX + (cx >> 4)];
        if (!cells) continue;
        for (let node = cells[(cz & 15) * CELLS + (cx & 15)]!; node !== 0; node = this.nodeNext[node - 1]!) {
          if (this.nodeTop[node - 1]! >= minY && this.nodeBottom[node - 1]! <= maxY) return true;
        }
      }
    }
    return false;
  }

  isSoft(kind: number): boolean {
    return this.soft !== null && this.soft[kind] === 1;
  }

  halfXOf(kind: number): number {
    return this.halfX[kind]!;
  }

  halfYOf(kind: number): number {
    return this.halfY[kind]!;
  }

  halfZOf(kind: number): number {
    return this.halfZ[kind]!;
  }

  private write(chunk: number, t: ChunkTable, slot: number, kind: number, x: number, y: number, z: number, yaw: number, owner: number, hp: number, mod: number, stays = false): void {
    if (!stays) t.placed++;
    t.ensure(slot);
    if (slot >= t.high) t.high = slot + 1;
    const was = this.differsAt(t, slot);
    t.kind[slot] = kind;
    // A map's slot holds its place and turn for good, so the columns the map lent are never written.
    if (slot >= t.mapped) {
      t.x[slot] = x;
      t.y[slot] = y;
      t.z[slot] = z;
      t.yaw[slot] = yaw;
    }
    t.owner[slot] = owner;
    if (owner !== 0) this.onOwned.emit(kind, t.x[slot]!, t.z[slot]!, owner, 1);
    t.hp[slot] = hp;
    this.tally(t, slot, was);
    t.mod[slot] = mod;
    t.shape++;
    this.shapes++;
    this.shaped(chunk, kind);
    t.live++;
    this.count++;
    this.footprint(kind, x, z, yaw, t.twAt(slot));
    this.link(chunk * 65536 + slot, kind, y);
    if (stays && t.fr !== null && t.fr[slot] !== 0) this.rekey(chunk, t, slot);
  }

  /** Puts `ref`, of `kind` with its centre at height `y`, at the head of the list of each grid cell from fx0..fz1. */
  private link(ref: number, kind: number, y: number): void {
    for (let cz = this.fz0; cz <= this.fz1; cz++) {
      for (let cx = this.fx0; cx <= this.fx1; cx++) {
        const cells = (this.heads[(cz >> 4) * this.dims.chunksX + (cx >> 4)] ??= new Int32Array(CELLS * CELLS));
        const cell = (cz & 15) * CELLS + (cx & 15);
        const node = this.allocNode();
        this.nodeRef[node] = ref;
        this.nodeBottom[node] = y + this.low[kind]!;
        this.nodeTop[node] = y + this.top[kind]!;
        this.nodeNext[node] = cells[cell]!;
        cells[cell] = node + 1;
      }
    }
  }

  private erase(chunk: number, t: ChunkTable, slot: number, mod: number, stays = false): void {
    const kind = t.kind[slot]!;
    if (!stays) this.deck.drop(chunk * 65536 + slot);
    t.phaseTick?.delete(slot);
    if (!stays) t.placed++;
    if (t.fr !== null && t.fr[slot] !== 0) this.unkey(chunk, t, slot, stays);
    this.unlink(chunk, t, slot);
    if (t.owner[slot] !== 0) this.onOwned.emit(t.kind[slot]!, t.x[slot]!, t.z[slot]!, t.owner[slot]!, -1);
    // Empty slots hold zeros, so equal tables are equal byte for byte. A map's slot keeps its place and turn, which are the map's.
    const was = this.differsAt(t, slot);
    if (!stays) t.screenSource?.delete(slot);
    t.mountOnline?.delete(slot);
    t.kind[slot] = 0;
    if (slot >= t.mapped) {
      t.x[slot] = 0;
      t.y[slot] = 0;
      t.z[slot] = 0;
      t.yaw[slot] = 0;
    }
    t.owner[slot] = 0;
    t.hp[slot] = 0;
    this.tally(t, slot, was);
    t.mod[slot] = mod;
    t.shape++;
    this.shapes++;
    this.shaped(chunk, kind);
    t.live--;
    this.count--;
  }

  /** Takes the structure in `slot` out of every grid cell it lies in. Its row stands. */
  private unlink(chunk: number, t: ChunkTable, slot: number): void {
    this.footprint(t.kind[slot]!, t.x[slot]!, t.z[slot]!, t.yaw[slot]!, t.twAt(slot));
    const ref = chunk * 65536 + slot;
    for (let cz = this.fz0; cz <= this.fz1; cz++) {
      for (let cx = this.fx0; cx <= this.fx1; cx++) {
        const cells = this.heads[(cz >> 4) * this.dims.chunksX + (cx >> 4)];
        if (!cells) continue;
        const cell = (cz & 15) * CELLS + (cx & 15);
        let prev = 0;
        let node = cells[cell]!;
        while (node !== 0 && this.nodeRef[node - 1] !== ref) {
          prev = node;
          node = this.nodeNext[node - 1]!;
        }
        if (node === 0) continue;
        const next = this.nodeNext[node - 1]!;
        if (prev === 0) cells[cell] = next;
        else this.nodeNext[prev - 1] = next;
        this.nodeNext[node - 1] = this.nodeFree;
        this.nodeFree = node;
      }
    }
  }

  /** Writes the grid cells a structure's rotated box covers to fx0..fz1. */
  private footprint(kind: number, x: number, z: number, yaw: number, tw: number): void {
    frameOf(yaw, tw);
    const s = Math.abs(frame.sin);
    const c = Math.abs(frame.cos);
    const hx = this.halfX[kind]! * frame.stretch;
    const hz = this.halfZ[kind]! * frame.stretch;
    const pad = tw === 0 ? this.pad[kind]! : 2 * this.pad[kind]!;
    const ex = c * hx + s * hz + pad;
    const ez = s * hx + c * hz + pad;
    let x0 = Math.floor((x - ex) / GRID_CELL);
    let x1 = Math.floor((x + ex) / GRID_CELL);
    let z0 = Math.floor((z - ez) / GRID_CELL);
    let z1 = Math.floor((z + ez) / GRID_CELL);
    if (x0 < 0) x0 = 0;
    if (z0 < 0) z0 = 0;
    if (x1 >= this.gridX) x1 = this.gridX - 1;
    if (z1 >= this.gridZ) z1 = this.gridZ - 1;
    this.fx0 = x0;
    this.fx1 = x1;
    this.fz0 = z0;
    this.fz1 = z1;
  }

  private allocNode(): number {
    if (this.nodeFree !== 0) {
      const node = this.nodeFree - 1;
      this.nodeFree = this.nodeNext[node]!;
      return node;
    }
    if (this.nodeHigh === this.nodeRef.length) this.growNodes(this.nodeHigh * 2);
    return this.nodeHigh++;
  }

  /** Makes room for `cap` grid nodes, if there is less. */
  private growNodes(cap: number): void {
    if (cap <= this.nodeRef.length) return;
    const grow = <T extends Uint32Array | Int32Array | Float32Array>(a: T): T => {
      const b = new (a.constructor as new (n: number) => T)(cap);
      b.set(a.subarray(0, this.nodeHigh));
      return b;
    };
    this.nodeRef = grow(this.nodeRef);
    this.nodeNext = grow(this.nodeNext);
    this.nodeBottom = grow(this.nodeBottom);
    this.nodeTop = grow(this.nodeTop);
  }
}
