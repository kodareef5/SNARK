// The city past what the far city draws: blocks from the map's tops (blocks.ts), to the end of the view. A tile of blocks
// is BLOCK_TILE chunks a side, made from the cells of its chunks that have come, its mesh holding them in groups of a far
// city tile's chunks, so a draw is a run of chunks the others leave to it. A chunk is drawn here where the near store does
// not hold it whole and whoever draws its buildings nearer (the far city, or before the map's statics have come the far
// blocks of the far feed's cells) does not draw it this frame; where that one fades out at its reach this fades in over
// the same pixels by the far fade's pattern (far.ts fadeKeeps), so the change is a fade. Once the statics have come, a
// chunk's pieces gone and a landmark's, which its far mesh draws, are left out of its blocks.
//
// Tiles are made where the far city's levels are made (citymake.ts), a few at a time, those in view before the rest and
// the nearest first, of 8 m blocks and past COARSER_FROM of 16 m ones, and made again when the ground under their blocks
// changes (an overview come over the coarse picture). A tile whose pieces go is made again GONE_EVERY after the first of
// them went, so one coming down wave by wave is made once. A tile a tile past the view is let go of. What is made goes
// on the card and is not kept in the page.

import { CHUNK_SIZE, chunkCount, type MapDims } from "../../../shared/coords.ts";
import { INSTANCE_BYTES } from "../../../shared/pack/pack.ts";
import { cityTops, type CityStatics, type Gone } from "../../../shared/world/city.ts";
import type { Heightfield } from "../../../shared/world/heightfield.ts";
import { BLOCK, BLOCK_TILE, BLOCK_TILE_METRES, FAR_BLOCK, FARTHEST_BLOCK, TOP_CELLS, blocksBounds, makeBlocks, type BlocksJob, type BlocksMade, type HeldTops } from "./blocks.ts";
import type { Camera } from "./camera.ts";
import type { CityMaker } from "./citymake.ts";
import { FAR_SLOTS, FAR_SPAN } from "./far.ts";
import { CITY_BUFFER, CITY_TILE } from "./farcity.ts";
import type { Hider } from "./hide.ts";
import type { TopFix, TopRows } from "./topfix.ts";
import { MeshSender } from "./mesh-sender.ts";
import type { FramePacket } from "./packet.ts";
import { COARSE } from "./terrain.ts";
import { len2, len3 } from "../../../shared/math/scalar.ts";

/** Slots of tiles of blocks on the card: the span after the far blocks' (far.ts), short of the far city's. */
export const BLOCK_SLOTS = FAR_SLOTS + FAR_SPAN;
const RESERVE = "city blocks";
/** Tiles asked of a maker on other threads and not yet back; and where they are made here, how many a frame. */
const AHEAD = 2;
const HERE = 1;
/** Tiles a frame whose ground is compared with what their blocks were made on, after ground arrives. One compare reads 16,641 samples. */
const CHECKS = 2;
/** Chunks along a side of a group within a tile: a far city tile's, whose chunks a tile's mesh holds together. */
const GROUP = CITY_TILE;
const ACROSS = BLOCK_TILE / GROUP;
const GROUPS = ACROSS * ACROSS;
/** Samples of the ground every COARSE-th along a tile's side, its far edge among them. */
const GROUND = BLOCK_TILE_METRES / BLOCK + 1;
/** Metres to the closest edge of a kilometre tile before its blocks double in width. */
export const COARSER_FROM = 2200;
export const COARSEST_FROM = 3000;
const HYSTERESIS = 1.1;
/** The block sizes, nearest first, and the distance each after the first starts at. */
const SIZES = [BLOCK, FAR_BLOCK, FARTHEST_BLOCK];
/** Milliseconds from a tile's first piece gone to its being made again without those gone since. */
export const GONE_EVERY = 5000;
const FROM = [COARSER_FROM, COARSEST_FROM];
/** The orbital and low-poly views keep their finer skyline. */
const FULL_FROM = [4000, 4800];
/** Keep a finer tile for as many updates as the far city holds a zoomed level. */
const ZOOM_LINGER = 180;

/** What the blocks are drawn from: the map's tops as they come, and where tiles are made (here, without a maker that makes them). */
export interface BlocksSource {
  readonly tops: HeldTops;
  readonly maker?: CityMaker;
  /** Where a sector's rows are asked for once, for the tops that are wrong (topfix.ts), and the map's kinds they index. */
  readonly rows?: TopRows;
  readonly kinds?: readonly string[];
}

/** What stands of the map's pieces once its statics have come, as the far city follows it (farcity.ts goneOf, goneVersion). */
export interface Standing {
  goneOf(chunk: number): Gone;
  readonly goneVersion: Uint32Array;
  /** The sum of `goneVersion`, so a frame with no change looks at no chunk. */
  readonly goneChanges: number;
}

/**
 * Who draws a chunk's buildings this frame other than the blocks: -1 for drawn whole (the near store, or short of its
 * drawer's fade), a reach in metres for drawn fading out at it, and 0 for not drawn.
 */
export type Shown = (chunk: number) => number;

/** A tile on the card as made: its slot and bytes there, what was made, each chunk's group, and each group's heights from its base. */
interface Held {
  readonly slot: number;
  readonly bytes: number;
  readonly made: BlocksMade;
  readonly group: Uint8Array;
  readonly low: Float32Array;
  readonly high: Float32Array;
}

interface Tile {
  held: Held | null;
  /** What it is made of has changed since it was asked for; the job asked for and not yet taken, or -1. */
  dirty: boolean;
  asked: number;
  /** When the first piece went that it is not yet made again for, or -1. */
  goneAt: number;
  /** A hash of the ground it was last asked of, 0 before; and the side of the blocks last asked of it, 0 before. */
  ground: number;
  size: number;
  zoomedUntil: number;
}

interface GroundSample {
  tile: number;
  i0: number;
  j0: number;
  w: number;
  heights: Uint16Array;
  hash: number;
}

/** Jobs asked of makers, counted over every city of the page, so a maker's answer to one before is known for that. */
let jobsAsked = 0;

export class CityBlocks {
  /** The pack mesh a draw names (far.ts FAR_MESH). */
  readonly mesh: number;
  /** Bytes of tiles on the card. */
  bytes = 0;
  /** Last frame: tiles taken, tiles wanted in view and not on the card, and the draws and triangles drawn. */
  readonly stats = { made: 0, missing: 0, draws: 0, triangles: 0 };
  /** Tiles made here in a frame where there is no maker on other threads; Infinity makes every one wanted in the frame it is. */
  here = HERE;
  /** The uplink's eye's height over the ground, 0 for none: its tiles' blocks are sized by the picture's scale, as if each stood its distance over the zoom off. */
  eye = 0;
  private readonly source: BlocksSource;
  private readonly dims: MapDims;
  private readonly hf: Heightfield;
  private readonly colours: Uint8Array;
  private readonly landmark: Uint8Array;
  private readonly tilesX: number;
  private readonly tiles: Tile[];
  /** Per chunk, the tops parts taken when its cells were last looked at, and its count of changes to what stands. */
  private readonly seenCame: Uint32Array;
  private readonly seenGone: Uint32Array;
  private seenTops = 0;
  /** What stands as last looked at, and its count of changes then. */
  private seenStanding: Standing | null = null;
  private seenChanges = 0;
  /** The heightfield's changes taken in. */
  private seenGround: number;
  /** A tile compared this update can use those samples for its job. */
  private readonly checked: GroundSample[] = [];
  /** Tiles going onto the GPU a part a frame, and the slots of those no longer wanted when their last part went, dropped the frame after. */
  private readonly sender = new MeshSender<{ t: number; made: BlocksMade; slot: number }>();
  private readonly cancelled: number[] = [];
  /** Tiles whose ground changed and is not yet compared with what their blocks were made on. */
  private readonly unchecked = new Set<number>();
  /** The map's statics and what stands of them, once they have come; per chunk, 1 where a landmark's piece stands in it. */
  private statics: CityStatics | null = null;
  private standing: Standing | null = null;
  private readonly landmarks: Uint8Array;
  /** The statics' squares as last taken in (CityStatics.news). */
  private seenSquares = new Uint32Array(0);
  /** The tops made of what stands where the map's are wrong past the statics held, and their count of changes taken in. */
  fix: TopFix | null = null;
  private seenFix = 0;
  private readonly asked = new Map<number, number>();
  private next = 0;
  private updates = 0;
  private sent = false;
  private readonly made: BlocksMade[] = [];
  private readonly order: number[] = [];
  /** Per group of the tile being drawn: the depth ranges it is drawn in, 0 for none, and how far off its nearest is. */
  private readonly passes = new Uint8Array(GROUPS);
  private readonly nears = new Float64Array(GROUPS);

  /** `colours` is what far blocks draw each colour of the far feed in (far.ts farColours); `landmark` is 1 by content index for a kind a landmark brings. */
  constructor(source: BlocksSource, dims: MapDims, hf: Heightfield, mesh: number, colours: Uint8Array, landmark: Uint8Array) {
    if (hf.cell * COARSE !== BLOCK) throw new Error(`city blocks: a map's ground every ${COARSE}th sample is ${hf.cell * COARSE} m, and a block ${BLOCK}`);
    this.source = source;
    this.dims = dims;
    this.hf = hf;
    this.mesh = mesh;
    this.colours = colours;
    this.landmark = landmark;
    this.tilesX = Math.ceil(dims.chunksX / BLOCK_TILE);
    this.tiles = Array.from({ length: this.tilesX * Math.ceil(dims.chunksZ / BLOCK_TILE) }, () => ({ held: null, dirty: true, asked: -1, goneAt: -1, ground: 0, size: 0, zoomedUntil: 0 }));
    this.seenCame = new Uint32Array(chunkCount(dims));
    this.seenGone = new Uint32Array(chunkCount(dims));
    this.landmarks = new Uint8Array(chunkCount(dims));
    this.seenGround = hf.changes.length;
  }

  /** After a lost context: every tile is made again, and the instance buffer goes on the card again. */
  reset(): void {
    for (const tile of this.tiles) {
      tile.held = null;
      tile.dirty = true;
      tile.asked = -1;
      tile.zoomedUntil = 0;
    }
    this.asked.clear();
    this.sent = false;
    // A tile part sent is lost with the context, and every tile is made again.
    this.sender.clear(() => {});
    this.cancelled.length = 0;
  }

  /**
   * Brings the tiles within `view` of the camera up to date and on the card, and lets go of those a tile farther.
   * `statics` and `standing` are the map's statics and the far city once they have come, and `now` the frame's time in
   * milliseconds. Uploads and drops go into the packet, and what they weigh is spent and reserved in `budget`.
   */
  update(p: FramePacket, budget: { spend(bytes: number): void; reserve(name: string, bytes: number): void }, cam: Camera, view: number, statics: CityStatics | null, standing: Standing | null, now = 0): void {
    this.updates++;
    this.changed(statics, standing, now);
    const maker = this.source.maker?.blocks ? this.source.maker : null;
    if (maker) for (let m = maker.built!(); m; m = maker.built!()) this.made.push(m);
    this.stats.made = this.take(p, budget);
    // The tiles to make, those in view before the rest, then the nearest.
    const order = this.order;
    order.length = 0;
    this.stats.missing = 0;
    for (let t = 0; t < this.tiles.length; t++) {
      const tile = this.tiles[t]!;
      const off = this.off(t, cam.x, cam.z);
      if (off > view + BLOCK_TILE_METRES) {
        this.letGo(p, tile);
        continue;
      }
      if (off > view) continue;
      if (tile.goneAt >= 0 && now - tile.goneAt >= GONE_EVERY) tile.dirty = true;
      // Only content changes outlast the frame. A queued change of size may no longer be needed.
      const resize = tile.size !== 0 && this.size(t, off, cam) !== tile.size;
      if (!tile.dirty && !resize) continue;
      if (tile.asked < 0) order.push(t);
      if (!tile.held && this.seen(t, cam)) this.stats.missing++;
    }
    const rank = (t: number): number => this.off(t, cam.x, cam.z) + (this.seen(t, cam) ? 0 : 1e6);
    order.sort((a, b) => rank(a) - rank(b));
    const most = maker ? AHEAD - this.asked.size - this.sender.waiting : this.here;
    for (let k = 0, n = 0; k < order.length && n < most; k++) {
      const t = order[k]!;
      const job = this.job(t, this.size(t, this.off(t, cam.x, cam.z), cam));
      if (!job) continue;
      n++;
      if (maker) maker.blocks!(job);
      else this.made.push(makeBlocks(job));
    }
    if (!maker) this.stats.made += this.take(p, budget);
    let bytes = 0;
    for (const tile of this.tiles) bytes += tile.held?.bytes ?? 0;
    if (bytes > 0 && !this.sent) {
      p.uploads.push({ buffer: CITY_BUFFER, data: new Uint8Array(INSTANCE_BYTES), slots: new Uint16Array(1) });
      this.sent = true;
    }
    if (bytes !== this.bytes) budget.reserve(RESERVE, bytes);
    this.bytes = bytes;
  }

  /**
   * Calls `put` for each run of a tile's chunks drawn here, where the tile is on the card, within `view` of the camera,
   * in its view and not wholly behind what `hider` says hides a camera-relative box: the slot, its first index and how
   * many, where its stored origin is from the camera, the depth ranges its faces are in, where it fades in (below 0) or 0
   * for drawn whole, and how far off its nearest is. `shown` says who else draws a chunk.
   */
  draw(cam: Camera, view: number, shown: Shown, put: (slot: number, firstIndex: number, indexCount: number, ox: number, oy: number, oz: number, passes: number, fade: number, near: number) => void, hider?: Hider): void {
    this.stats.draws = this.stats.triangles = 0;
    const { passes, nears } = this;
    const G = GROUP * CHUNK_SIZE;
    for (let t = 0; t < this.tiles.length; t++) {
      const held = this.tiles[t]!.held;
      if (!held) continue;
      const tx = this.cornerX(t), tz = this.cornerZ(t), base = held.made.base;
      if (this.off(t, cam.x, cam.z) >= view) continue;
      // Each group in view, short of the view's end and not hidden, and the depth ranges it is in.
      for (let g = 0; g < GROUPS; g++) {
        passes[g] = 0;
        if (!(held.high[g]! > held.low[g]!)) continue;
        const x0 = tx + (g % ACROSS) * G - cam.x, z0 = tz + Math.floor(g / ACROSS) * G - cam.z;
        const y0 = base + held.low[g]! - cam.y, y1 = base + held.high[g]! - cam.y;
        const near = (nears[g] = len3(Math.max(x0, -x0 - G, 0), Math.max(y0, -y1, 0), Math.max(z0, -z0 - G, 0)));
        if (near >= view || !cam.boxVisible(x0, y0, z0, x0 + G, y1, z0 + G) || (hider !== undefined && hider.hides(x0, y0, z0, x0 + G, y1, z0 + G))) continue;
        passes[g] = cam.passes(x0, y0, z0, x0 + G, y1, z0 + G);
      }
      const { chunks, first, count } = held.made;
      const group = held.group;
      const ox = tx - cam.x, oy = base - cam.y, oz = tz - cam.z;
      let run = 0;
      let kept = 0;
      let fade = 0;
      let near = Infinity;
      for (let k = 0; k <= chunks.length; k++) {
        let kk = 0;
        let ff = 0;
        if (k < chunks.length) {
          // A chunk with no blocks goes with whatever run it falls in.
          if (count[k] === 0) continue;
          const s = passes[group[k]!]!;
          const by = s > 0 ? shown(chunks[k]!) : -1;
          kk = by < 0 ? 0 : s;
          ff = by > 0 ? -by : 0;
          if (k > run && kk === kept && ff === fade) {
            near = Math.min(near, nears[group[k]!]!);
            continue;
          }
        }
        if (k > run && kept !== 0) {
          const n = first[k - 1]! + count[k - 1]! - first[run]!;
          if (n > 0) {
            put(held.slot, first[run]!, n, ox, oy, oz, kept, fade, near);
            this.stats.draws++;
            this.stats.triangles += n / 3;
          }
        }
        run = k;
        kept = kk;
        fade = ff;
        near = k < chunks.length ? nears[group[k]!]! : Infinity;
      }
    }
  }

  /**
   * Marks the tiles to make again: those whose chunks' cells have come, those whose chunks' standing pieces have changed or
   * whose statics have come with a landmark's piece or one gone, and those whose ground has changed under their blocks.
   */
  private changed(statics: CityStatics | null, standing: Standing | null, now: number): void {
    const tops = this.source.tops;
    if (statics !== this.statics) {
      for (let c = 0; c < this.landmarks.length; c++) if (this.landmarks[c] === 1) this.tiles[this.tileOf(c)]!.dirty = true;
      this.statics = statics;
      this.landmarks.fill(0);
      this.seenSquares = new Uint32Array(statics?.size ?? 0);
    }
    // A square set in or let go: its chunks with a landmark's piece, then and now, are made again.
    statics?.news(this.seenSquares, (sq, held) => {
      for (let cz = sq.cz0; cz < sq.cz1; cz++) {
        for (let cx = sq.cx0; cx < sq.cx1; cx++) {
          const c = cz * this.dims.chunksX + cx, t = held ? statics.rows(c) : null;
          if (this.landmarks[c] === 1) this.tiles[this.tileOf(c)]!.dirty = true;
          this.landmarks[c] = 0;
          for (let i = t?.from(c) ?? 0; t && i < t.to(c); i++) {
            if (this.landmark[t.kind[i]!] !== 1) continue;
            this.landmarks[c] = 1;
            this.tiles[this.tileOf(c)]!.dirty = true;
            break;
          }
        }
      }
    });
    const stands = (this.standing = statics ? standing : null);
    const gone = stands?.goneVersion;
    const came = tops.version !== this.seenTops;
    const fell = stands !== null && (stands !== this.seenStanding || stands.goneChanges !== this.seenChanges);
    this.seenTops = tops.version;
    this.seenStanding = stands;
    this.seenChanges = stands?.goneChanges ?? 0;
    if (came || fell) {
      for (let c = 0; c < this.seenCame.length; c++) {
        const g = gone?.[c] ?? 0;
        if (tops.came[c] === this.seenCame[c] && g === this.seenGone[c]) continue;
        const tile = this.tiles[this.tileOf(c)]!;
        // Cells come are drawn at once. Pieces gone from a tile on the card wait, where tiles are not all made in their frame.
        if (tops.came[c] !== this.seenCame[c] || !tile.held || this.here === Infinity) tile.dirty = true;
        else if (tile.goneAt < 0) tile.goneAt = now;
        this.seenCame[c] = tops.came[c]!;
        this.seenGone[c] = g;
      }
    }
    // Tops made of what stands past the statics held: a tile they change is made at once, the fetch having been the wait.
    const fix = this.fix;
    if (fix && fix.version !== this.seenFix) {
      for (const f of fix.fixes.values()) if (f.stamp > this.seenFix && !statics?.holds(f.chunk)) this.tiles[this.tileOf(f.chunk)]!.dirty = true;
      this.seenFix = fix.version;
    }
    // Ground that came: a tile whose blocks stand on samples that changed, or whose feet reach into them, is made again.
    const ch = this.hf.changes;
    for (; this.seenGround < ch.length; this.seenGround += 4) {
      const tx0 = Math.max(0, Math.floor((ch[this.seenGround]! - 1) / BLOCK_TILE)), tz0 = Math.max(0, Math.floor((ch[this.seenGround + 1]! - 1) / BLOCK_TILE));
      const tx1 = Math.min(this.tilesX - 1, Math.floor(ch[this.seenGround + 2]! / BLOCK_TILE)), tz1 = Math.min(this.tiles.length / this.tilesX - 1, Math.floor(ch[this.seenGround + 3]! / BLOCK_TILE));
      for (let tz = tz0; tz <= tz1; tz++) {
        for (let tx = tx0; tx <= tx1; tx++) {
          if (this.tiles[tz * this.tilesX + tx]!.ground !== 0) this.unchecked.add(tz * this.tilesX + tx);
        }
      }
    }
    for (const sample of this.checked) sample.tile = -1;
    let checks = 0;
    for (const t of this.unchecked) {
      if (checks >= CHECKS) break;
      this.unchecked.delete(t);
      const tile = this.tiles[t]!;
      if (tile.ground === 0 || tile.dirty) continue;
      const sample = this.ground(t, this.checked[checks]?.heights);
      this.checked[checks++] = sample;
      if (tile.ground !== sample.hash) tile.dirty = true;
    }
  }

  /** Sample every COARSE-th point through the tile's far edge and hash those same heights. */
  private ground(t: number, scratch?: Uint16Array): GroundSample {
    const hf = this.hf;
    const lastI = Math.floor((hf.nx - 1) / COARSE), lastJ = Math.floor((hf.nz - 1) / COARSE);
    const i0 = Math.min(lastI, this.cornerX(t) / BLOCK), j0 = Math.min(lastJ, this.cornerZ(t) / BLOCK);
    const w = Math.min(GROUND, lastI - i0 + 1), rows = Math.min(GROUND, lastJ - j0 + 1);
    const heights = scratch?.length === w * rows ? scratch : new Uint16Array(w * rows);
    hf.every(i0 * COARSE, j0 * COARSE, COARSE, w, rows, heights, null);
    let h = 2166136261;
    for (let k = 0; k < heights.length; k++) h = Math.imul(h ^ heights[k]!, 16777619);
    return { tile: t, i0, j0, w, heights, hash: h >>> 0 || 1 };
  }

  /** A sight brings only the tiles in its window closer. */
  private size(t: number, off: number, cam: Camera): number {
    const tile = this.tiles[t]!;
    const from = this.eye > 0 || cam.split === 0 ? FULL_FROM : FROM;
    const zoomed = this.eye === 0 && cam.zoom > 1 && this.seen(t, cam);
    if (this.eye > 0) off = len2(off, this.eye) / cam.zoom;
    else if (zoomed) off /= cam.zoom;
    let k = 0;
    for (let i = 0; i < from.length; i++) if (off > from[i]! * (tile.size > SIZES[i]! ? 1 / HYSTERESIS : HYSTERESIS)) k = i + 1;
    const size = SIZES[k]!;
    // Easing out of a zoom must let the finer size expire.
    if (zoomed && (tile.size === 0 || size <= tile.size)) tile.zoomedUntil = this.updates + ZOOM_LINGER;
    if (this.eye === 0 && this.updates < tile.zoomedUntil && tile.size > 0) return Math.min(size, tile.size);
    return size;
  }

  /** What tile `t` is made of now, of blocks `size` metres across, or null where none of its chunks has cells, which then holds nothing. */
  private job(t: number, size: number): BlocksJob | null {
    const tile = this.tiles[t]!;
    tile.dirty = false;
    tile.goneAt = -1;
    tile.size = size;
    const tops = this.source.tops;
    const { chunksX, chunksZ } = this.dims;
    const cx0 = (t % this.tilesX) * BLOCK_TILE, cz0 = Math.floor(t / this.tilesX) * BLOCK_TILE;
    // Its chunks a group at a time, so a run of them is a run of far city tiles.
    const chunks: number[] = [];
    for (let g = 0; g < GROUPS; g++) {
      const gx = cx0 + (g % ACROSS) * GROUP, gz = cz0 + Math.floor(g / ACROSS) * GROUP;
      for (let cz = gz; cz < Math.min(gz + GROUP, chunksZ); cz++) for (let cx = gx; cx < Math.min(gx + GROUP, chunksX); cx++) if (tops.top(cz * chunksX + cx)) chunks.push(cz * chunksX + cx);
    }
    if (chunks.length === 0) return null;
    const top = new Uint8Array(chunks.length * TOP_CELLS);
    const tint = new Uint8Array(chunks.length * TOP_CELLS);
    for (let k = 0; k < chunks.length; k++) {
      const c = chunks[k]!;
      top.set(this.standingTops(c) ?? tops.top(c)!, k * TOP_CELLS);
      const listed = tops.tint(c)!;
      for (let i = 0; i < TOP_CELLS; i++) tint[k * TOP_CELLS + i] = this.colours[listed[i]!]!;
    }
    const id = jobsAsked++;
    this.asked.set(id, t);
    tile.asked = id;
    this.unchecked.delete(t);
    const hf = this.hf, checked = this.checked.find((sample) => sample.tile === t);
    const ground = checked ?? this.ground(t);
    tile.ground = ground.hash;
    // The worker takes ownership of the buffer. Keep the comparison scratch here.
    const { i0, j0, w } = ground, heights = checked ? checked.heights.slice() : ground.heights;
    return { id, chunksX, ox: cx0 * CHUNK_SIZE, oz: cz0 * CHUNK_SIZE, chunks: Int32Array.from(chunks), size, top, tint, i0, j0, w, heights, minY: hf.minY, stepY: hf.stepY };
  }

  /**
   * `chunk`'s tops as its standing pieces but a landmark's make them, where it has a piece gone or a landmark's: of its
   * statics where they are held, else as made where the map's are wrong (topfix.ts); else null.
   */
  private standingTops(chunk: number): Uint8Array | null {
    const statics = this.statics, gone = this.standing?.goneOf(chunk) ?? null;
    if (!statics?.holds(chunk)) return this.fix?.fixOf(chunk)?.blocks ?? null;
    if (!statics || statics.in(chunk) === 0 || (gone === null && this.landmarks[chunk] === 0)) return null;
    const t = statics.rows(chunk)!, from = t.from(chunk);
    const left = new Uint8Array(statics.in(chunk));
    for (let i = 0; i < left.length; i++) left[i] = gone?.[i] === 1 || this.landmark[t.kind[from + i]!] === 1 ? 1 : 0;
    return cityTops(statics, chunk, this.hf, left);
  }

  /**
   * Puts the tiles made on the GPU a megabyte a frame (MeshSender), but for those let go of since. A tile draws the mesh
   * it had until the new one's last part has gone. Returns how many became drawable.
   */
  private take(p: FramePacket, budget: { spend(bytes: number): void }): number {
    for (const slot of this.cancelled.splice(0)) p.assetDrops.push(slot);
    let n = 0;
    for (const made of this.made) {
      const t = this.asked.get(made.id);
      this.asked.delete(made.id);
      const tile = t === undefined ? undefined : this.tiles[t];
      if (!tile || tile.asked !== made.id) continue;
      // New ground or tops may have arrived while the worker was making this tile.
      if (tile.dirty) {
        tile.asked = -1;
        continue;
      }
      // A tile with no faces is made but never on the GPU.
      if (made.data.length === 0) {
        tile.asked = -1;
        if (tile.held) p.assetDrops.push(tile.held.slot);
        tile.held = null;
        continue;
      }
      const slot = BLOCK_SLOTS + this.next;
      this.next = (this.next + 1) % FAR_SPAN;
      this.sender.add({ slot, mesh: this.mesh, level: 0, data: made.data, indexCount: made.first.at(-1)! + made.count.at(-1)!, indexBytes: made.indexBytes, quads: true, bounds: blocksBounds(made.tall) }, { t: t!, made, slot });
    }
    this.made.length = 0;
    budget.spend(this.sender.step(p, (s) => {
      const tile = this.tiles[s.t];
      // Let go of, or asked for again, while it went: it is dropped next frame, after this frame's part of it has gone.
      if (!tile || tile.asked !== s.made.id) return void this.cancelled.push(s.slot);
      tile.asked = -1;
      if (tile.dirty) return void this.cancelled.push(s.slot);
      if (tile.held) p.assetDrops.push(tile.held.slot);
      tile.held = { slot: s.slot, bytes: s.made.data.length, ...this.grouped(s.t, s.made) };
      n++;
    }));
    return n;
  }

  /** Each chunk's group in tile `t` as `made` holds them, and each group's lowest and highest face from the tile's base. */
  private grouped(t: number, made: BlocksMade): Pick<Held, "made" | "group" | "low" | "high"> {
    const { chunksX } = this.dims;
    const cx0 = (t % this.tilesX) * BLOCK_TILE, cz0 = Math.floor(t / this.tilesX) * BLOCK_TILE;
    const group = Uint8Array.from(made.chunks, (c) => Math.floor((Math.floor(c / chunksX) - cz0) / GROUP) * ACROSS + Math.floor(((c % chunksX) - cx0) / GROUP));
    const low = new Float32Array(GROUPS).fill(Infinity), high = new Float32Array(GROUPS).fill(-Infinity);
    for (let k = 0; k < group.length; k++) {
      if (made.count[k] === 0) continue;
      low[group[k]!] = Math.min(low[group[k]!]!, made.low[k]!);
      high[group[k]!] = Math.max(high[group[k]!]!, made.high[k]!);
    }
    for (let g = 0; g < GROUPS; g++) if (!(high[g]! > low[g]!)) low[g] = high[g] = 0;
    return { made, group, low, high };
  }

  /** Lets go of what `tile` holds on the card and of what is being made of it, to be made again if it comes back. */
  private letGo(p: FramePacket, tile: Tile): void {
    if (tile.held) p.assetDrops.push(tile.held.slot);
    if (tile.asked >= 0) this.asked.delete(tile.asked);
    tile.held = null;
    tile.asked = -1;
    tile.zoomedUntil = 0;
    tile.dirty = true;
  }

  /** Whether tile `t`'s square, from under the ground to the tallest tower over it, is in view. */
  private seen(t: number, cam: Camera): boolean {
    const x = this.cornerX(t) - cam.x, z = this.cornerZ(t) - cam.z;
    return cam.boxVisible(x, this.hf.minY - cam.y, z, x + BLOCK_TILE_METRES, this.hf.minY + this.hf.stepY * 65535 - cam.y, z + BLOCK_TILE_METRES);
  }

  /** Metres from (x, z) to tile `t`'s square. */
  private off(t: number, x: number, z: number): number {
    const ox = this.cornerX(t), oz = this.cornerZ(t);
    return len2(Math.max(ox - x, x - ox - BLOCK_TILE_METRES, 0), Math.max(oz - z, z - oz - BLOCK_TILE_METRES, 0));
  }

  private tileOf(chunk: number): number {
    const cx = chunk % this.dims.chunksX;
    const cz = Math.floor(chunk / this.dims.chunksX);
    return Math.floor(cz / BLOCK_TILE) * this.tilesX + Math.floor(cx / BLOCK_TILE);
  }

  private cornerX(t: number): number {
    return (t % this.tilesX) * BLOCK_TILE_METRES;
  }

  private cornerZ(t: number): number {
    return Math.floor(t / this.tilesX) * BLOCK_TILE_METRES;
  }
}
