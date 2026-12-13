// The field table: team-filtered spheres that stop shots and, through the fields lane, bar bodies. Server and client
// hold the same rows and ask them the same questions, so the answers must be the same bits in every engine: only
// exactly rounded arithmetic and Math.sqrt here.
//
// A row's look is a pure function of the tick. Each change takes effect FIELD_LEAD ticks on and keeps the look before it
// (the `was` columns), so a shot judged at its shooter's view tick meets the field its shooter saw, with no history kept.

import { TICK_RATE } from "../coords.ts";
import { sameTribe } from "../tribe.ts";
import { FIELD_BAR_IN, FIELD_DRY, FIELD_SAFE, FIELD_STOP_IN, FIELD_STOP_OUT, OWNER_WORLD, WET_SKIN } from "./field-flags.ts";

export { WET_SKIN };
import { FieldSet } from "./field-set.ts";

export { FieldSet } from "./field-set.ts";

/** Rows the table holds. */
export const FIELD_MOST = 128;
/** Ticks from a change to the tick it takes effect. */
export const FIELD_LEAD = 8;
/** Positions sit on a grid of this many metres, so the value sent is the value used. */
export const FIELD_STEP = 1 / 16;
/** Metres a side of a grid cell: the server's chunk. */
export const FIELD_CELL = 64;
/** A row sits in every cell its largest look plus this many metres touches, so a point's own cell holds every shell within it. */
export const FIELD_PAD = 16;

/** `state`: a free row, one powering up, one standing, one falling or broken. Only one standing is solid. */
export const FIELD_OFF = 0;
export const FIELD_CHARGING = 1;
export const FIELD_UP = 2;
export const FIELD_DOWN = 3;

/** `rule`, by its place in FIELD_RULES. */
export const RULE_TEAM = 0;
export const RULE_ALL = 1;
export const RULE_NONE = 2;
export const RULE_PERMISSION = 3;

/** A pass is a team, plus this for a holder of the permission a "permission" field asks for. */
export const PASS_EXEMPT = 4294967296;
/** The damage types a field's pool may take, by DMG_ number. */
export const FIELD_TAKES = 6;

const snap = (v: number): number => Math.round(v / FIELD_STEP) * FIELD_STEP;

export class Fields {
  readonly cellsX: number;
  readonly cellsZ: number;
  /** Rows in use. With none, every question is one compare at its caller. */
  rows = 0;
  /** Rows whose look, now or before its last change, has FIELD_SAFE. */
  safe = 0;
  /** Rows whose look, now or before its last change, has FIELD_DRY. With none, the map's water stands as it is. */
  dry = 0;
  /** Counts every change to any row. */
  version = 0;

  readonly used = new Uint8Array(FIELD_MOST);
  readonly x = new Float64Array(FIELD_MOST);
  readonly y = new Float64Array(FIELD_MOST);
  readonly z = new Float64Array(FIELD_MOST);
  /** The radius eases from r0 at tick t0 to r1 at tick t1. */
  readonly r0 = new Float32Array(FIELD_MOST);
  readonly r1 = new Float32Array(FIELD_MOST);
  readonly t0 = new Int32Array(FIELD_MOST);
  readonly t1 = new Int32Array(FIELD_MOST);
  readonly state = new Uint8Array(FIELD_MOST);
  /** A device's present charge in ticks, independent of later resizes and changes to the next charge. */
  readonly chargeTicks = new Int32Array(FIELD_MOST);
  readonly chargeUntil = new Int32Array(FIELD_MOST);
  readonly flags = new Uint8Array(FIELD_MOST);
  readonly rule = new Uint8Array(FIELD_MOST);
  readonly owner = new Int32Array(FIELD_MOST);
  /** The pool left in eighths, for a blink when weak; the shell's style; a count bumped by each change, for the feed. */
  readonly stage = new Uint8Array(FIELD_MOST);
  readonly look = new Uint8Array(FIELD_MOST);
  readonly rev = new Uint32Array(FIELD_MOST);
  /** The tick the last change takes effect. Before it the `was` columns are the look. */
  readonly since = new Int32Array(FIELD_MOST);
  readonly wasR0 = new Float32Array(FIELD_MOST);
  readonly wasR1 = new Float32Array(FIELD_MOST);
  readonly wasT0 = new Int32Array(FIELD_MOST);
  readonly wasT1 = new Int32Array(FIELD_MOST);
  readonly wasState = new Uint8Array(FIELD_MOST);
  readonly wasFlags = new Uint8Array(FIELD_MOST);
  readonly wasRule = new Uint8Array(FIELD_MOST);
  readonly wasOwner = new Int32Array(FIELD_MOST);

  /** The server's alone, never sent: the pool and its most, when it last changed, regrowth a second, when last hurt. */
  readonly pool = new Float64Array(FIELD_MOST);
  readonly most = new Float64Array(FIELD_MOST);
  readonly poolAt = new Int32Array(FIELD_MOST);
  readonly regen = new Float32Array(FIELD_MOST);
  readonly hurtAt = new Int32Array(FIELD_MOST);
  /** FIELD_TAKES shares a row. */
  readonly takes = new Float32Array(FIELD_MOST * FIELD_TAKES);
  /** A device's fixture pid, which passes 2^31. */
  readonly device = new Float64Array(FIELD_MOST);
  readonly tag: string[] = new Array<string>(FIELD_MOST).fill("");
  readonly perm: string[] = new Array<string>(FIELD_MOST).fill("");

  /** Where `ray` met a shell: the row, and the unit way out of the shell toward where the ray came from. */
  hit = -1;
  nx = 0;
  ny = 1;
  nz = 0;

  /** Cell c's rows are runs[head[c]] up to runs[head[c + 1]]. */
  private head: Uint32Array;
  /** Summed over the cells from the corner, how many hold a row: so a box of cells with none is one sum. */
  private readonly filled: Int32Array;
  private runs = new Uint8Array(0);
  /** The metres the rows' cells cover, for clipping a ray first. */
  private minX = 0;
  private maxX = -1;
  private minZ = 0;
  private maxZ = -1;
  /** Each row's stamp of the query that last met it, so a row in many cells is asked once. */
  private readonly stamp = new Uint32Array(FIELD_MOST);
  private query = 0;
  private readonly set = new FieldSet();

  private readonly mayPass: (team: number, owner: number) => boolean;

  constructor(cellsX: number, cellsZ: number, mayPass = sameTribe) {
    this.mayPass = mayPass;
    this.cellsX = cellsX;
    this.cellsZ = cellsZ;
    this.head = new Uint32Array(cellsX * cellsZ + 1);
    this.filled = new Int32Array((cellsX + 1) * (cellsZ + 1));
  }

  // ---- The look of a row at a tick.

  /** Whether row `i` is as its last change left it at `tick`; before that its `was` columns are its look. */
  current(i: number, tick: number): boolean {
    return tick >= this.since[i]!;
  }

  /** Row `i`'s radius at `tick`, fractions allowed. */
  radiusAt(i: number, tick: number): number {
    return tick >= this.since[i]! ? ease(this.r0[i]!, this.r1[i]!, this.t0[i]!, this.t1[i]!, tick) : ease(this.wasR0[i]!, this.wasR1[i]!, this.wasT0[i]!, this.wasT1[i]!, tick);
  }

  stateAt(i: number, tick: number): number {
    return tick >= this.since[i]! ? this.state[i]! : this.wasState[i]!;
  }

  flagsAt(i: number, tick: number): number {
    return tick >= this.since[i]! ? this.flags[i]! : this.wasFlags[i]!;
  }

  /** Whether `pass` goes through row `i` as it stands at `tick`. */
  passes(i: number, pass: number, tick: number): boolean {
    const cur = tick >= this.since[i]!;
    return passRule(cur ? this.rule[i]! : this.wasRule[i]!, cur ? this.owner[i]! : this.wasOwner[i]!, pass, this.mayPass);
  }

  /** Whether row `i` stands at `tick` with a shell of some size. */
  solid(i: number, tick: number): boolean {
    return this.stateAt(i, tick) === FIELD_UP && this.radiusAt(i, tick) > 0;
  }

  // ---- Changes. Each takes effect FIELD_LEAD ticks after `now`.

  /** A new row, standing (or `state`) from now + FIELD_LEAD, at row `at` or the first free; -1 when there is no room. */
  add(x: number, y: number, z: number, radius: number, owner: number, rule: number, flags: number, now: number, state = FIELD_UP, at = -1): number {
    let i = at;
    if (i >= 0) {
      if (i >= FIELD_MOST || this.used[i] !== 0) return -1;
    } else {
      i = 0;
      while (i < FIELD_MOST && this.used[i] !== 0) i++;
      if (i === FIELD_MOST) return -1;
    }
    this.clear(i);
    this.used[i] = 1;
    this.rows++;
    this.x[i] = snap(x);
    this.y[i] = snap(y);
    this.z[i] = snap(z);
    const r = Math.fround(radius);
    this.r0[i] = this.r1[i] = this.wasR0[i] = this.wasR1[i] = r;
    this.wasState[i] = FIELD_OFF;
    this.wasOwner[i] = this.owner[i] = owner;
    this.wasRule[i] = this.rule[i] = rule;
    this.wasFlags[i] = this.flags[i] = flags;
    this.state[i] = state;
    this.since[i] = now + FIELD_LEAD;
    this.rev[i]++;
    this.changed();
    return i;
  }

  /** Frees row `i` at once, with no lead: its shell is gone for every tick. */
  free(i: number): void {
    if (this.used[i] === 0) return;
    this.clear(i);
    this.rows--;
    this.rev[i]++;
    this.changed();
  }

  setState(i: number, state: number, now: number): void {
    this.begin(i, now);
    this.state[i] = state;
    if (state !== FIELD_CHARGING) this.chargeTicks[i] = this.chargeUntil[i] = 0;
    this.changed();
  }

  setFlags(i: number, flags: number, now: number): void {
    this.begin(i, now);
    this.flags[i] = flags;
    this.changed();
  }

  /** Who passes: a RULE_ and the owner (a team or OWNER_WORLD). */
  setRule(i: number, rule: number, owner: number, now: number): void {
    this.begin(i, now);
    this.rule[i] = rule;
    this.owner[i] = owner;
    this.changed();
  }

  /** Eases the radius to `radius` at `metresPerSecond` from the tick the change takes effect; 0 or less is at once. */
  resize(i: number, radius: number, metresPerSecond: number, now: number): void {
    this.begin(i, now);
    const from = this.since[i]!;
    const r = ease(this.r0[i]!, this.r1[i]!, this.t0[i]!, this.t1[i]!, from);
    const to = Math.fround(radius);
    const span = metresPerSecond > 0 ? Math.ceil((Math.abs(to - r) / metresPerSecond) * TICK_RATE) : 0;
    this.r0[i] = r;
    this.t0[i] = from;
    this.r1[i] = to;
    this.t1[i] = from + span;
    this.changed();
  }

  /** Starts a change of row `i` at `now`: the look standing until then is kept, and the change takes effect FIELD_LEAD on. */
  private begin(i: number, now: number): void {
    // A change made while the last one waits replaces it: the look kept is still the one before both.
    if (now >= this.since[i]!) {
      this.wasR0[i] = this.r0[i]!;
      this.wasR1[i] = this.r1[i]!;
      this.wasT0[i] = this.t0[i]!;
      this.wasT1[i] = this.t1[i]!;
      this.wasState[i] = this.state[i]!;
      this.wasFlags[i] = this.flags[i]!;
      this.wasRule[i] = this.rule[i]!;
      this.wasOwner[i] = this.owner[i]!;
    }
    this.since[i] = now + FIELD_LEAD;
    this.rev[i]++;
  }

  private clear(i: number): void {
    this.used[i] = 0;
    this.x[i] = this.y[i] = this.z[i] = 0;
    this.r0[i] = this.r1[i] = this.wasR0[i] = this.wasR1[i] = 0;
    this.t0[i] = this.t1[i] = this.wasT0[i] = this.wasT1[i] = 0;
    this.state[i] = this.wasState[i] = FIELD_OFF;
    this.flags[i] = this.wasFlags[i] = 0;
    this.rule[i] = this.wasRule[i] = RULE_TEAM;
    this.owner[i] = this.wasOwner[i] = OWNER_WORLD;
    this.stage[i] = 8;
    this.look[i] = 0;
    this.since[i] = 0;
    this.chargeTicks[i] = this.chargeUntil[i] = 0;
    this.pool[i] = this.most[i] = 0;
    this.poolAt[i] = this.hurtAt[i] = 0;
    this.regen[i] = 0;
    this.takes.fill(0, i * FIELD_TAKES, (i + 1) * FIELD_TAKES);
    this.device[i] = -1;
    this.tag[i] = "";
    this.perm[i] = "";
  }

  /** Row `i`'s look changed in what no question reads (its stage or style): it is told again, and the grid stays. */
  restyle(i: number): void {
    this.rev[i]++;
    this.version++;
  }

  /** After columns were written by hand (a client from the feed): the grid is laid again. */
  changed(): void {
    this.version++;
    this.rebuild();
  }

  // ---- The grid, laid again only on a change.

  private rebuild(): void {
    const cells = this.cellsX * this.cellsZ;
    const head = this.head;
    head.fill(0);
    let safe = 0;
    let dry = 0;
    let total = 0;
    let minCX = this.cellsX, maxCX = -1, minCZ = this.cellsZ, maxCZ = -1;
    // First the count a cell, in head[c + 1].
    for (let i = 0; i < FIELD_MOST; i++) {
      if (this.used[i] === 0) continue;
      if (((this.flags[i]! | this.wasFlags[i]!) & FIELD_SAFE) !== 0) safe++;
      if (((this.flags[i]! | this.wasFlags[i]!) & FIELD_DRY) !== 0) dry++;
      const reach = this.largest(i) + FIELD_PAD;
      const cx0 = clampCell(Math.floor((this.x[i]! - reach) / FIELD_CELL), this.cellsX);
      const cx1 = clampCell(Math.floor((this.x[i]! + reach) / FIELD_CELL), this.cellsX);
      const cz0 = clampCell(Math.floor((this.z[i]! - reach) / FIELD_CELL), this.cellsZ);
      const cz1 = clampCell(Math.floor((this.z[i]! + reach) / FIELD_CELL), this.cellsZ);
      if (cx0 < minCX) minCX = cx0;
      if (cx1 > maxCX) maxCX = cx1;
      if (cz0 < minCZ) minCZ = cz0;
      if (cz1 > maxCZ) maxCZ = cz1;
      for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) head[cz * this.cellsX + cx + 1]!++;
      total += (cx1 - cx0 + 1) * (cz1 - cz0 + 1);
    }
    this.safe = safe;
    this.dry = dry;
    for (let c = 0; c < cells; c++) head[c + 1] = head[c + 1]! + head[c]!;
    if (this.runs.length < total) this.runs = new Uint8Array(total);
    const fill = this.stampFill(cells);
    for (let i = 0; i < FIELD_MOST; i++) {
      if (this.used[i] === 0) continue;
      const reach = this.largest(i) + FIELD_PAD;
      const cx0 = clampCell(Math.floor((this.x[i]! - reach) / FIELD_CELL), this.cellsX);
      const cx1 = clampCell(Math.floor((this.x[i]! + reach) / FIELD_CELL), this.cellsX);
      const cz0 = clampCell(Math.floor((this.z[i]! - reach) / FIELD_CELL), this.cellsZ);
      const cz1 = clampCell(Math.floor((this.z[i]! + reach) / FIELD_CELL), this.cellsZ);
      for (let cz = cz0; cz <= cz1; cz++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const c = cz * this.cellsX + cx;
          this.runs[head[c]! + fill[c]!++] = i;
        }
      }
    }
    const w = this.cellsX + 1;
    const filled = this.filled;
    for (let cz = 0; cz < this.cellsZ; cz++) {
      for (let cx = 0; cx < this.cellsX; cx++) {
        const c = cz * this.cellsX + cx;
        filled[(cz + 1) * w + cx + 1] = (head[c + 1]! > head[c]! ? 1 : 0) + filled[cz * w + cx + 1]! + filled[(cz + 1) * w + cx]! - filled[cz * w + cx]!;
      }
    }
    // The edge cells hold everything past the map's edge too.
    this.minX = minCX <= 0 ? -Infinity : minCX * FIELD_CELL;
    this.maxX = maxCX >= this.cellsX - 1 ? Infinity : (maxCX + 1) * FIELD_CELL;
    this.minZ = minCZ <= 0 ? -Infinity : minCZ * FIELD_CELL;
    this.maxZ = maxCZ >= this.cellsZ - 1 ? Infinity : (maxCZ + 1) * FIELD_CELL;
  }

  private fillAt: Uint32Array | null = null;
  /** A zeroed count a cell, kept between rebuilds. */
  private stampFill(cells: number): Uint32Array {
    if (!this.fillAt || this.fillAt.length < cells) this.fillAt = new Uint32Array(cells);
    else this.fillAt.fill(0);
    return this.fillAt;
  }

  /** The largest radius row `i` has in either look. */
  private largest(i: number): number {
    let r = this.r0[i]!;
    if (this.r1[i]! > r) r = this.r1[i]!;
    if (this.wasR0[i]! > r) r = this.wasR0[i]!;
    if (this.wasR1[i]! > r) r = this.wasR1[i]!;
    return r;
  }

  /** The cell holding (x, z), the edge's for a point past it. */
  private cellOf(x: number, z: number): number {
    return clampCell(Math.floor(z / FIELD_CELL), this.cellsZ) * this.cellsX + clampCell(Math.floor(x / FIELD_CELL), this.cellsX);
  }

  private nextQuery(): number {
    this.query = (this.query + 1) >>> 0;
    if (this.query === 0) {
      this.stamp.fill(0);
      this.query = 1;
    }
    return this.query;
  }

  // ---- The hot reads.

  /**
   * The first metre along the unit ray from (ox, oy, oz) within `maxT` at which it meets a shell that stops it, judged
   * at `tick`, or Infinity. A shell stops a ray of a pass it does not pass: going in where the row stops shots from
   * outside, going out where it stops them from inside. `hit` and the way out (nx, ny, nz) say what it met.
   */
  ray(pass: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number, tick: number, standing: FieldStanding | null = null, inward = FIELD_STOP_IN, outward = FIELD_STOP_OUT): number {
    this.hit = -1;
    if (this.rows === 0 || !(maxT > 0)) return Infinity;
    // Clip the ray's way over the ground to the cells any row is in.
    let lo = 0;
    let hi = maxT;
    if (dx !== 0) {
      let a = (this.minX - ox) / dx, b = (this.maxX - ox) / dx;
      if (a > b) { const s = a; a = b; b = s; }
      if (a > lo) lo = a;
      if (b < hi) hi = b;
    } else if (ox < this.minX || ox >= this.maxX) return Infinity;
    if (dz !== 0) {
      let a = (this.minZ - oz) / dz, b = (this.maxZ - oz) / dz;
      if (a > b) { const s = a; a = b; b = s; }
      if (a > lo) lo = a;
      if (b < hi) hi = b;
    } else if (oz < this.minZ || oz >= this.maxZ) return Infinity;
    if (lo > hi) return Infinity;
    // No row in any cell of the box the ray's way covers: nothing to walk.
    {
      const ax = ox + dx * lo, bx = ox + dx * hi, az = oz + dz * lo, bz = oz + dz * hi;
      const x0 = clampCell(Math.floor((ax < bx ? ax : bx) / FIELD_CELL), this.cellsX), x1 = clampCell(Math.floor((ax < bx ? bx : ax) / FIELD_CELL), this.cellsX);
      const z0 = clampCell(Math.floor((az < bz ? az : bz) / FIELD_CELL), this.cellsZ), z1 = clampCell(Math.floor((az < bz ? bz : az) / FIELD_CELL), this.cellsZ);
      const w = this.cellsX + 1, f = this.filled;
      if (f[(z1 + 1) * w + x1 + 1]! - f[z0 * w + x1 + 1]! - f[(z1 + 1) * w + x0]! + f[z0 * w + x0]! === 0) return Infinity;
    }
    const q = this.nextQuery();
    const sx = ox + dx * lo;
    const sz = oz + dz * lo;
    let cx = Math.floor(sx / FIELD_CELL);
    let cz = Math.floor(sz / FIELD_CELL);
    const stepX = dx > 0 ? 1 : -1;
    const stepZ = dz > 0 ? 1 : -1;
    // The ray's metres at which it next crosses a line of cells in x and in z, and the metres a cell across.
    let nextX = dx !== 0 ? ((cx + (dx > 0 ? 1 : 0)) * FIELD_CELL - ox) / dx : Infinity;
    let nextZ = dz !== 0 ? ((cz + (dz > 0 ? 1 : 0)) * FIELD_CELL - oz) / dz : Infinity;
    const acrossX = dx !== 0 ? FIELD_CELL / (dx > 0 ? dx : -dx) : Infinity;
    const acrossZ = dz !== 0 ? FIELD_CELL / (dz > 0 ? dz : -dz) : Infinity;
    let best = Infinity;
    let entered = lo;
    const head = this.head;
    const runs = this.runs;
    for (let guard = 0; guard < 4096; guard++) {
      if (entered > best || entered > hi) break;
      // Past the map's edge, the edge cell.
      const c = (cz < 0 ? 0 : cz >= this.cellsZ ? this.cellsZ - 1 : cz) * this.cellsX + (cx < 0 ? 0 : cx >= this.cellsX ? this.cellsX - 1 : cx);
      for (let k = head[c]!, end = head[c + 1]!; k < end; k++) {
        const i = runs[k]!;
        if (this.stamp[i] === q) continue;
        this.stamp[i] = q;
        const t = this.meet(i, pass, ox, oy, oz, dx, dy, dz, maxT, tick, standing, inward, outward);
        if (t < best) {
          best = t;
          this.hit = i;
        }
      }
      if (nextX < nextZ) {
        entered = nextX;
        nextX += acrossX;
        cx += stepX;
      } else {
        if (nextZ === Infinity) break;
        entered = nextZ;
        nextZ += acrossZ;
        cz += stepZ;
      }
    }
    if (this.hit >= 0) {
      // The way out of the shell, back toward the side the ray came from.
      const i = this.hit;
      const r = this.radiusAt(i, tick);
      const px = ox + dx * best - this.x[i]!;
      const py = oy + dy * best - this.y[i]!;
      const pz = oz + dz * best - this.z[i]!;
      const inside = (ox - this.x[i]!) * (ox - this.x[i]!) + (oy - this.y[i]!) * (oy - this.y[i]!) + (oz - this.z[i]!) * (oz - this.z[i]!) < r * r;
      const k = r > 0 ? (inside ? -1 : 1) / r : 0;
      this.nx = px * k;
      this.ny = py * k;
      this.nz = pz * k;
    }
    return best;
  }

  /** Where the ray meets row `i`'s shell in a way that stops it, within `maxT`, or Infinity. */
  private meet(i: number, pass: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number, tick: number, standing: FieldStanding | null, inward: number, outward: number): number {
    const cur = tick >= this.since[i]!;
    if ((cur ? this.state[i]! : this.wasState[i]!) !== FIELD_UP) return Infinity;
    if (standing ? standing.passes(i, tick) : passRule(cur ? this.rule[i]! : this.wasRule[i]!, cur ? this.owner[i]! : this.wasOwner[i]!, pass, this.mayPass)) return Infinity;
    const r = cur ? ease(this.r0[i]!, this.r1[i]!, this.t0[i]!, this.t1[i]!, tick) : ease(this.wasR0[i]!, this.wasR1[i]!, this.wasT0[i]!, this.wasT1[i]!, tick);
    if (!(r > 0)) return Infinity;
    const flags = cur ? this.flags[i]! : this.wasFlags[i]!;
    const mx = ox - this.x[i]!;
    const my = oy - this.y[i]!;
    const mz = oz - this.z[i]!;
    const b = mx * dx + my * dy + mz * dz;
    const c = mx * mx + my * my + mz * mz - r * r;
    const disc = b * b - c;
    if (!(disc > 0)) return Infinity;
    let t: number;
    if (c < 0) {
      if ((flags & outward) === 0) return Infinity;
      t = -b + Math.sqrt(disc);
    } else {
      if ((flags & inward) === 0) return Infinity;
      t = -b - Math.sqrt(disc);
      if (t < 0) return Infinity;
    }
    return t <= maxT ? t : Infinity;
  }

  /**
   * The solid fields `pass` does not pass whose shell is within `reach` metres of (x, y, z) at `tick`, the nearest
   * FieldSet.MOST of them, or null for none. The set is the table's own, good until the next call. With `standing`, who
   * passes is its bits, not `pass`.
   */
  gather(x: number, y: number, z: number, reach: number, tick: number, pass: number, standing: FieldStanding | null = null): FieldSet | null {
    if (this.rows === 0) return null;
    const set = this.set;
    set.n = 0;
    // A row is in every cell within FIELD_PAD of its shell, so a reach within that needs only the point's own cell.
    const out = reach > FIELD_PAD ? reach - FIELD_PAD : 0;
    const cx0 = clampCell(Math.floor((x - out) / FIELD_CELL), this.cellsX);
    const cx1 = clampCell(Math.floor((x + out) / FIELD_CELL), this.cellsX);
    const cz0 = clampCell(Math.floor((z - out) / FIELD_CELL), this.cellsZ);
    const cz1 = clampCell(Math.floor((z + out) / FIELD_CELL), this.cellsZ);
    // One cell holds each row once: only a walk over several needs the stamps.
    const one = cx0 === cx1 && cz0 === cz1;
    const q = one ? 0 : this.nextQuery();
    const head = this.head;
    const runs = this.runs;
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const c = cz * this.cellsX + cx;
        for (let k = head[c]!, end = head[c + 1]!; k < end; k++) {
          const i = runs[k]!;
          if (!one) {
            if (this.stamp[i] === q) continue;
            this.stamp[i] = q;
          }
          const cur = tick >= this.since[i]!;
          if ((cur ? this.state[i]! : this.wasState[i]!) !== FIELD_UP) continue;
          if (standing ? standing.passes(i, tick) : passRule(cur ? this.rule[i]! : this.wasRule[i]!, cur ? this.owner[i]! : this.wasOwner[i]!, pass, this.mayPass)) continue;
          const r = cur ? ease(this.r0[i]!, this.r1[i]!, this.t0[i]!, this.t1[i]!, tick) : ease(this.wasR0[i]!, this.wasR1[i]!, this.wasT0[i]!, this.wasT1[i]!, tick);
          if (!(r > 0)) continue;
          const mx = x - this.x[i]!;
          const my = y - this.y[i]!;
          const mz = z - this.z[i]!;
          const d2 = mx * mx + my * my + mz * mz;
          // Wholly outside or wholly inside the band, by squares, with no root.
          const outer = r + reach;
          if (d2 >= outer * outer || (r > reach && d2 <= (r - reach) * (r - reach))) continue;
          const gap = Math.sqrt(d2) - r;
          const away = gap < 0 ? -gap : gap;
          if (!(away < reach)) continue;
          // The radius the tick before differs only while it eases or as a change takes effect.
          const was = tick === this.since[i] || (cur ? this.r0[i] !== this.r1[i] && tick <= this.t1[i]! : this.wasR0[i] !== this.wasR1[i]) ? this.radiusAt(i, tick - 1) : r;
          this.keep(set, i, r, was, cur ? this.flags[i]! : this.wasFlags[i]!, gap, away);
        }
      }
    }
    return set.n > 0 ? set : null;
  }

  /** Puts row `i` in the set in order of its shell's distance, the farthest falling off a full set. */
  private keep(set: FieldSet, i: number, r: number, rWas: number, flags: number, gap: number, away: number): void {
    let at = set.n;
    if (at === FieldSet.MOST) {
      const last = set.gap[at - 1]!;
      if ((last < 0 ? -last : last) <= away) return;
      at--;
    } else set.n++;
    while (at > 0) {
      const g = set.gap[at - 1]!;
      if ((g < 0 ? -g : g) <= away) break;
      set.id[at] = set.id[at - 1]!;
      set.x[at] = set.x[at - 1]!;
      set.y[at] = set.y[at - 1]!;
      set.z[at] = set.z[at - 1]!;
      set.r[at] = set.r[at - 1]!;
      set.rWas[at] = set.rWas[at - 1]!;
      set.flags[at] = set.flags[at - 1]!;
      set.gap[at] = g;
      at--;
    }
    set.id[at] = i;
    set.x[at] = this.x[i]!;
    set.y[at] = this.y[i]!;
    set.z[at] = this.z[i]!;
    set.r[at] = r;
    set.rWas[at] = rWas;
    set.flags[at] = flags;
    set.gap[at] = gap;
  }

  /**
   * Whether a thing reaching `reach` metres from (x, y, z), a piece to build, would stand inside or across a solid shell
   * that bars bodies of `pass` (or of `standing` where given) at `tick`.
   */
  holds(x: number, y: number, z: number, reach: number, tick: number, pass: number, standing: FieldStanding | null = null): boolean {
    if (this.rows === 0) return false;
    const c = this.cellOf(x, z);
    for (let k = this.head[c]!, end = this.head[c + 1]!; k < end; k++) {
      const i = this.runs[k]!;
      if (this.stateAt(i, tick) !== FIELD_UP || (this.flagsAt(i, tick) & FIELD_BAR_IN) === 0) continue;
      if (standing ? standing.passes(i, tick) : this.passes(i, pass, tick)) continue;
      const r = this.radiusAt(i, tick) + reach;
      const mx = x - this.x[i]!, my = y - this.y[i]!, mz = z - this.z[i]!;
      if (mx * mx + my * my + mz * mz < r * r) return true;
    }
    return false;
  }

  /** Whether a thing reaching `reach` metres from (x, y, z) would stand in or across a standing safe field at `tick`. */
  safeHolds(x: number, y: number, z: number, reach: number, tick: number): boolean {
    if (this.safe === 0) return false;
    const c = this.cellOf(x, z);
    for (let k = this.head[c]!, end = this.head[c + 1]!; k < end; k++) {
      const i = this.runs[k]!;
      if ((this.flagsAt(i, tick) & FIELD_SAFE) === 0 || this.stateAt(i, tick) !== FIELD_UP) continue;
      const r = this.radiusAt(i, tick) + reach;
      const mx = x - this.x[i]!, my = y - this.y[i]!, mz = z - this.z[i]!;
      if (mx * mx + my * my + mz * mz < r * r) return true;
    }
    return false;
  }

  /** Whether any row's cells come within `reach` of (x, z): one read of the summed grid, for a cheap no. */
  anyNear(x: number, z: number, reach: number): boolean {
    if (this.rows === 0) return false;
    const out = reach > FIELD_PAD ? reach - FIELD_PAD : 0;
    const x0 = clampCell(Math.floor((x - out) / FIELD_CELL), this.cellsX), x1 = clampCell(Math.floor((x + out) / FIELD_CELL), this.cellsX);
    const z0 = clampCell(Math.floor((z - out) / FIELD_CELL), this.cellsZ), z1 = clampCell(Math.floor((z + out) / FIELD_CELL), this.cellsZ);
    const w = this.cellsX + 1, f = this.filled;
    return f[(z1 + 1) * w + x1 + 1]! - f[z0 * w + x1 + 1]! - f[(z1 + 1) * w + x0]! + f[z0 * w + x0]! > 0;
  }

  /** Every row whose shell holds (x, y, z) at `tick`, solid or not, any pass, into `out`; returns how many. */
  at(x: number, y: number, z: number, tick: number, out: number[]): number {
    out.length = 0;
    if (this.rows === 0) return 0;
    for (let i = 0; i < FIELD_MOST; i++) {
      if (this.used[i] === 0) continue;
      const r = this.radiusAt(i, tick);
      const mx = x - this.x[i]!, my = y - this.y[i]!, mz = z - this.z[i]!;
      if (mx * mx + my * my + mz * mz < r * r) out.push(i);
    }
    return out.length;
  }

  /** Whether (x, y, z) is inside a standing shell at `tick` owned by a team `hides` says yes to. */
  ownedAt(x: number, y: number, z: number, tick: number, hides: (owner: number) => boolean): boolean {
    if (this.rows === 0) return false;
    const c = this.cellOf(x, z);
    for (let k = this.head[c]!, end = this.head[c + 1]!; k < end; k++) {
      const i = this.runs[k]!;
      if (!this.solid(i, tick)) continue;
      const r = this.radiusAt(i, tick);
      const mx = x - this.x[i]!, my = y - this.y[i]!, mz = z - this.z[i]!;
      if (mx * mx + my * my + mz * mz < r * r && hides(tick >= this.since[i]! ? this.owner[i]! : this.wasOwner[i]!)) return true;
    }
    return false;
  }

  /** Whether (x, y, z) is inside a solid FIELD_SAFE shell at `tick`, where nothing is harmed. */
  safeAt(x: number, y: number, z: number, tick: number): boolean {
    if (this.safe === 0) return false;
    const c = this.cellOf(x, z);
    for (let k = this.head[c]!, end = this.head[c + 1]!; k < end; k++) {
      const i = this.runs[k]!;
      if ((this.flagsAt(i, tick) & FIELD_SAFE) === 0 || this.stateAt(i, tick) !== FIELD_UP) continue;
      const r = this.radiusAt(i, tick);
      const mx = x - this.x[i]!, my = y - this.y[i]!, mz = z - this.z[i]!;
      if (mx * mx + my * my + mz * mz < r * r) return true;
    }
    return false;
  }

  /** Whether (x, y, z) is inside a standing FIELD_DRY shell at `tick`, where there is air whatever the water outside. */
  dryAt(x: number, y: number, z: number, tick: number): boolean {
    if (this.dry === 0) return false;
    const c = this.cellOf(x, z);
    for (let k = this.head[c]!, end = this.head[c + 1]!; k < end; k++) {
      const i = this.runs[k]!;
      if ((this.flagsAt(i, tick) & FIELD_DRY) === 0 || this.stateAt(i, tick) !== FIELD_UP) continue;
      const r = this.radiusAt(i, tick);
      const mx = x - this.x[i]!, my = y - this.y[i]!, mz = z - this.z[i]!;
      if (mx * mx + my * my + mz * mz < r * r) return true;
    }
    return false;
  }

  /**
   * The top of the water that holds (x, y, z) or lies under it at `tick`, where the map's water in that column stands to
   * `top`. A standing FIELD_DRY shell whose column holds the point, and whose top is over it, ends that water at its foot:
   * inside one, the answer is its foot below the point; under one, its foot above. Over every one, `top`.
   */
  waterTop(x: number, y: number, z: number, top: number, tick: number): number {
    if (this.dry === 0) return top;
    let out = top;
    const c = this.cellOf(x, z);
    for (let k = this.head[c]!, end = this.head[c + 1]!; k < end; k++) {
      const i = this.runs[k]!;
      if ((this.flagsAt(i, tick) & FIELD_DRY) === 0 || this.stateAt(i, tick) !== FIELD_UP) continue;
      const r = this.radiusAt(i, tick);
      const mx = x - this.x[i]!, mz = z - this.z[i]!;
      const h2 = r * r - mx * mx - mz * mz;
      if (!(h2 > 0)) continue;
      // Over its top by squares, with no root: the water there is the water over it.
      const up = y - this.y[i]!;
      if (up >= 0 && up * up >= h2) continue;
      const foot = this.y[i]! - Math.sqrt(h2);
      if (foot < out) out = foot;
    }
    return out;
  }

  /**
   * The first metre along the unit ray from (ox, oy, oz), within `maxT`, at which it leaves a standing FIELD_DRY shell
   * into water at `tick`, or Infinity: where a round from a bubble below the surface meets the sea. Nobody passes a
   * shell's water, so no rule is asked. `map` is the map's water, as Heightfield.waterAt.
   */
  wetFrom(map: { waterAt(x: number, z: number): number }, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number, tick: number): number {
    if (this.dry === 0 || !(maxT > 0)) return Infinity;
    let best = Infinity;
    for (let i = 0; i < FIELD_MOST; i++) {
      if (this.used[i] === 0 || (this.flagsAt(i, tick) & FIELD_DRY) === 0 || this.stateAt(i, tick) !== FIELD_UP) continue;
      const r = this.radiusAt(i, tick);
      const mx = ox - this.x[i]!, my = oy - this.y[i]!, mz = oz - this.z[i]!;
      const b = mx * dx + my * dy + mz * dz;
      const disc = b * b - (mx * mx + my * my + mz * mz - r * r);
      if (!(disc > 0)) continue;
      const t = -b + Math.sqrt(disc);
      if (!(t > 0) || t > maxT || t >= best) continue;
      // A hair past the way out: water there, or air above the surface or in another bubble.
      const s = t + WET_SKIN;
      const x = ox + dx * s, y = oy + dy * s, z = oz + dz * s;
      if (y < this.waterTop(x, y, z, map.waterAt(x, z), tick)) best = t;
    }
    return best;
  }
}

/**
 * Which of `set` stands between a (a blast) and b (what it would reach), as its row's place in the set, or -1: one side
 * in and the other out where the row stops that way, or both outside with the line between going through a shell that
 * stops shots from outside.
 */
export function shields(set: FieldSet, ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  for (let k = 0; k < set.n; k++) {
    const cx = set.x[k]!, cy = set.y[k]!, cz = set.z[k]!, r = set.r[k]!;
    const r2 = r * r;
    const fa = set.flags[k]!;
    const inA = (ax - cx) * (ax - cx) + (ay - cy) * (ay - cy) + (az - cz) * (az - cz) < r2;
    const inB = (bx - cx) * (bx - cx) + (by - cy) * (by - cy) + (bz - cz) * (bz - cz) < r2;
    if (inA && inB) continue;
    if (inA) {
      if ((fa & FIELD_STOP_OUT) !== 0) return k;
      continue;
    }
    if ((fa & FIELD_STOP_IN) === 0) continue;
    if (inB) return k;
    // Both outside: the nearest point of the line between to the middle.
    const lx = bx - ax, ly = by - ay, lz = bz - az;
    const l2 = lx * lx + ly * ly + lz * lz;
    let s = l2 > 0 ? ((cx - ax) * lx + (cy - ay) * ly + (cz - az) * lz) / l2 : 0;
    s = s < 0 ? 0 : s > 1 ? 1 : s;
    const px = ax + lx * s - cx, py = ay + ly * s - cy, pz = az + lz * s - cz;
    if (px * px + py * py + pz * pz < r2) return k;
  }
  return -1;
}

/**
 * Which rows one body passes, a bit a row, as the server last told its session. A change takes effect at `since`; before
 * it the bits in `was` hold, so server and client agree on every tick the news can reach the client in time.
 */
export class FieldStanding {
  static readonly WORDS = FIELD_MOST / 32;
  readonly bits = new Uint32Array(FieldStanding.WORDS);
  readonly was = new Uint32Array(FieldStanding.WORDS);
  since = 0;
  /** Whether its session may build in a safe field, as an admin may: the ghost asks what the server asks. */
  safeBuild = false;

  passes(i: number, tick: number): boolean {
    return ((tick >= this.since ? this.bits : this.was)[i >>> 5]! & (1 << (i & 31))) !== 0;
  }

  /** Whether `bits` are the ones standing from now on. */
  same(bits: Uint32Array): boolean {
    for (let w = 0; w < FieldStanding.WORDS; w++) if (this.bits[w] !== bits[w]) return false;
    return true;
  }

  /** Takes `bits` from `now` + FIELD_LEAD; a change made while another waits replaces it, keeping the bits before both. */
  set(bits: Uint32Array, now: number): void {
    if (now >= this.since) this.was.set(this.bits);
    this.bits.set(bits);
    this.since = now + FIELD_LEAD;
  }
}

/** Whether `pass` goes through a row of `rule` owned by `owner`. */
export function passRule(rule: number, owner: number, pass: number, mayPass = sameTribe): boolean {
  if (rule === RULE_TEAM) return owner !== OWNER_WORLD && mayPass(pass >= PASS_EXEMPT ? pass - PASS_EXEMPT : pass, owner);
  if (rule === RULE_ALL) return true;
  if (rule === RULE_PERMISSION) return pass >= PASS_EXEMPT;
  return false;
}

function ease(r0: number, r1: number, t0: number, t1: number, tick: number): number {
  if (tick >= t1) return r1;
  if (tick <= t0) return r0;
  return r0 + (r1 - r0) * ((tick - t0) / (t1 - t0));
}

function clampCell(c: number, n: number): number {
  return c < 0 ? 0 : c >= n ? n - 1 : c;
}

/**
 * The shells a body's step meets: those within its reach of its middle, for its size and the most it goes in a tick. The
 * server and the client that predicts the body ask with the same numbers. Null for none.
 */
export function bodyFields(t: Fields, x: number, y: number, z: number, height: number, radius: number, vx: number, vy: number, vz: number, tick: number, pass: number, standing: FieldStanding | null): FieldSet | null {
  if (t.rows === 0) return null;
  const reach = height * 0.5 + radius + 2 + (Math.sqrt(vx * vx + vy * vy + vz * vz) * 2) / TICK_RATE;
  return t.gather(x, y + height * 0.5, z, reach, tick, pass, standing);
}
