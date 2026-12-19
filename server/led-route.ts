// A long walk or flight follows a rough way across the map and picks just its next leg on the live ground. Each leg on
// foot is then searched cell by cell (LedWays): over floors built a little above the ground and through doors that open
// for the body, so a trip with no way is refused before it sets out.
import { TICK_RATE } from "../shared/coords.ts";
import { GridSearch } from "../shared/driving/drive.ts";
import { MF_LADEN, MF_NO_JUMP, swimDepth, type MoveParams } from "../shared/sim/character.ts";
import { SUIT_STEP_DEFAULT } from "../shared/sim/suit-params.ts";
import { SKIN, capsuleBox, capsuleFree, groundStands, groundUnder, nothingBuilt, stepOnto, type CollisionWorld } from "../shared/world/collide.ts";
import { GROUND_FREE, GROUND_OFF, GROUND_SOLID, GROUND_STEEP, GROUND_WATER, PATH_FOUND, PATH_LEG, PATH_NONE, PATH_REACH, PATH_SHORT, PathFinder, groundAt, shapeStamp, type Footing } from "../shared/world/path.ts";
import { HIT_NONE, HIT_STRUCTURE, castWorld, rayHit } from "../shared/world/ray.ts";
import { Found, type StructureStore } from "../shared/world/structures.ts";
import { openSky } from "./behavior.ts";
import type { Client } from "./game.ts";
import { shutLeaf, type DoorRights } from "./led-doors.ts";
import { flightUnder, landings, within, type Stair } from "./led-stairs.ts";
import type { Lead, TripFault } from "./led.ts";
import type { ServerWorld } from "./world.ts";

interface Point { x: number; z: number }

const HOP = 80, GRID = 8;
/** A single flight can span two walking legs, including the pilot's own recharge. */
export const LONG_TRIP = 112, LONG_FLIGHT = 2 * HOP;
const REPLAN_AFTER = 5;
const BLOCKED_TRIES = 5;
/** A body this far over the ground is on a ledge or a roof. Its ways out are looked along from so far over it, so many round it, but none this near one that failed. */
const LEDGE = 2.5, LEDGE_LIFT = 8, LEDGE_WAYS = 32, LEDGE_APART = 3;
/** Radians each side of a way out that are clear too: about three metres where the shortest one lands. */
const LEDGE_SPREAD = 0.07;
/** The shortest way out: a flight shorter than FLY_OVER (server/led-suit.ts) is walked, and a ledge cannot be walked off. */
const LEDGE_LEG = 44;

/** A coarse search has at most 56 cells along the way, plus room to go round on either side. */
function route(world: ServerWorld, start: Point, end: Point, cell: number, price: (x: number, z: number) => number,
  pass?: (x: number, z: number, tx: number, tz: number) => boolean): Point[] {
  const { hf } = world, pad = 8 * cell;
  const minX = Math.max(0, Math.min(start.x, end.x) - pad), minZ = Math.max(0, Math.min(start.z, end.z) - pad);
  const cols = Math.ceil((Math.min(hf.sizeX, Math.max(start.x, end.x) + pad) - minX) / cell);
  const rows = Math.ceil((Math.min(hf.sizeZ, Math.max(start.z, end.z) + pad) - minZ) / cell);
  const at = (p: Point) => Math.min(rows - 1, Math.floor((p.z - minZ) / cell)) * cols + Math.min(cols - 1, Math.floor((p.x - minX) / cell));
  const x = (i: number) => minX + ((i % cols) + 0.5) * cell, z = (i: number) => minZ + (Math.floor(i / cols) + 0.5) * cell;
  const search = new GridSearch(cols, rows, at(start), at(end), i => {
    const px = x(i), pz = z(i);
    return px >= hf.sizeX || pz >= hf.sizeZ ? Infinity : price(px, pz);
  }, true, pass ? (i, j) => pass(x(i), z(i), x(j), z(j)) : undefined);
  search.run(cols * rows);
  const path = search.path();
  return path ? path.slice(1, -1).map(i => ({ x: x(i), z: z(i) })) : [];
}

/** The longest flown leg, and what a full reserve carries him over its boost alone, by gliding the rest. */
const FLOWN_LEG = 150, GLIDE_ON = 1.4;

/** Metres one flown leg may be for a suit of these numbers: with a little of the reserve left to land on. */
export function flownLeg(raw: { boostSpeed: number; boostSeconds: number }): number {
  return Math.min(FLOWN_LEG, Math.max(48, raw.boostSpeed * raw.boostSeconds * GLIDE_ON));
}

export class LedRoute {
  /** Null on the last leg. */
  hop: Point | null = null;
  private way: Point[] = [];
  private fresh = 0;
  private readonly blocked: Point[] = [];
  private best: number;
  private stale = 0;

  /** `best` is how near the end the trip already is, where it has been blocked there: a first plan then keeps that in mind. */
  constructor(best = Infinity) {
    this.best = best;
  }

  /** A missed leg steers the next search away from the obstruction, wherever the body actually stopped. */
  retry(world: ServerWorld, l: Lead): boolean {
    if (this.blocked.length >= BLOCKED_TRIES) return false;
    const { ents } = world, x = ents.x[l.e]!, z = ents.z[l.e]!;
    const dx = (this.hop?.x ?? l.gx) - x, dz = (this.hop?.z ?? l.gz) - z;
    const d = Math.hypot(dx, dz);
    if (!this.hop && d < GRID) return false;
    if (d < 1) return true;
    this.blocked.push({ x: x + dx / d * 12, z: z + dz / d * 12 });
    this.fresh = 0;
    return true;
  }

  /** Periodically reconsider the shores between here and the destination. Only the next leg needs the live obstacles. */
  plan(world: ServerWorld, l: Lead, fly: boolean): boolean {
    const { hf, ents, reg } = world, e = l.e, p = reg.tamedMove[ents.kind[e]!]!;
    const start = { x: ents.x[e]!, z: ents.z[e]! }, end = { x: l.gx, z: l.gz };
    const distance = (q: Point) => Math.hypot(q.x - start.x, q.z - start.z);
    const left = distance(end);
    if (left < this.best - HOP / 2) {
      this.best = left;
      this.stale = this.blocked.length = 0;
    } else if (++this.stale > 14) return false;
    this.hop = null;
    const raw = (p.suit ?? SUIT_STEP_DEFAULT).raw;
    const range = fly ? flownLeg(raw) : HOP;
    if (left <= range && !this.blocked.length) return true;
    if (fly && this.blocked.length && ents.y[e]! > hf.heightAt(start.x, start.z) + LEDGE) {
      this.hop = this.wayOut(world, p, start, ents.y[e]!, end, range);
      if (this.hop) return true;
    }
    const cell = Math.max(24, Math.ceil(left / 56));
    if (this.fresh-- <= 0) {
      this.way = route(world, start, end, cell, (x, z) => hf.waterAt(x, z) > hf.heightAt(x, z) + 0.5 ? 7 : 1);
      this.fresh = REPLAN_AFTER - 1;
    }
    while (this.way.length > 1 && distance(this.way[1]!) < distance(this.way[0]!)) this.way.shift();
    while (this.way.length && distance(this.way[0]!) < Math.min(cell, range * 0.75)) this.way.shift();
    const guide = this.way.find(q => distance(q) >= range * 1.5) ?? end;
    const scale = Math.min(1, range * 2 / distance(guide));
    const near = { x: start.x + (guide.x - start.x) * scale, z: start.z + (guide.z - start.z) * scale };
    const clearWater = (x: number, z: number) => capsuleFree(world, x, hf.waterAt(x, z) - swimDepth(p), z, p.radius, p.height);
    const deep = (x: number, z: number) => hf.waterAt(x, z) > hf.heightAt(x, z) + 0.5;
    const dry = !fly && !deep(start.x, start.z) && !deep(near.x, near.z);
    // A walker can round a corner up to three metres before reaching the waypoint.
    const shore = (x: number, z: number) => deep(x - 5, z) || deep(x + 5, z) || deep(x, z - 5) || deep(x, z + 5);
    const cutsBank = (q: Point, d: number) => {
      if (!dry || deep(q.x, q.z)) return false;
      for (let m = 4; m < d; m += 2) {
        if (deep(start.x + (q.x - start.x) * m / d, start.z + (q.z - start.z) * m / d)) return true;
      }
      return false;
    };
    // A swimmer can reach the wall of a quay but cannot climb it. Check the slope where the route leaves the water.
    const exit = (x: number, z: number, tx: number, tz: number) => {
      if (!deep(x, z) || deep(tx, tz)) return true;
      const steps = Math.ceil(Math.hypot(tx - x, tz - z) * 2);
      for (let i = 1; i <= steps; i++) {
        const g = groundAt(world, p, x + (tx - x) * i / steps, z + (tz - z) * i / steps);
        if (g !== GROUND_FREE && g !== GROUND_WATER) return false;
      }
      return true;
    };
    const way = route(world, start, near, GRID, (x, z) => {
      if (this.blocked.some(q => Math.hypot(x - q.x, z - q.z) < 14)) return 40;
      const g = groundAt(world, p, x, z);
      if (g === GROUND_WATER) return fly ? 2 : clearWater(x, z) ? 8 : 40;
      // Open sky, not just room for a body: between the floors of a tower there is room.
      if (fly) return openSky(world, p.radius, x, hf.heightAt(x, z) + 8, z) ? 1 : 12;
      if (g !== GROUND_FREE) return 6;
      return dry && shore(x, z) ? 4 : 1;
    }, fly ? undefined : exit);
    const wet = (q: Point) => deep(q.x, q.z);
    if (!fly && wet(start)) {
      const index = way.findIndex(q => !wet(q));
      if (index > 0 && distance(way[index]!) <= range) {
        this.hop = distance(way[index - 1]!) > GRID ? way[index - 1]! : way[index]!;
        return true;
      }
    }
    // From shore, aim at open land on the far bank. A gap wider than a full glide ends in a swim.
    if (fly && way.some(q => distance(q) < range / 2 && wet(q))) {
      const bank = (q: Point) => distance(q) >= range && !wet(q);
      const to = way.find(bank) ?? this.way.find(bank) ?? end;
      if (!wet(to)) {
        this.hop = to === end ? null : to;
        return true;
      }
    }
    // Skip the small turns the walker or pilot can make on its own, keeping a landing clear of towers and water.
    let best = Infinity;
    const fromY = hf.heightAt(start.x, start.z) + (fly ? 8 : 1);
    for (const q of way) {
      const d = distance(q);
      if (d > range + GRID) break;
      if (d < GRID * 1.5 || Math.hypot(q.x - l.gx, q.z - l.gz) < GRID) continue;
      const g = groundAt(world, p, q.x, q.z);
      if (g !== GROUND_FREE && (g !== GROUND_WATER || !clearWater(q.x, q.z))) continue;
      const dy = hf.heightAt(q.x, q.z) + (fly ? 8 : 1) - fromY, length = Math.hypot(d, dy);
      const hit = castWorld(world, start.x, fromY, start.z, (q.x - start.x) / length, dy / length, (q.z - start.z) / length, length, true);
      // No flight comes down in water: he would walk to a hop there, and swim. The bank this side is a better start.
      const wade = g !== GROUND_WATER ? 0 : fly && wet(q) ? 2 * range : 64;
      const cost = Math.abs(range - d) + (cutsBank(q, d) ? range : 0) + wade + (hit === HIT_STRUCTURE ? 52 : 0);
      if (cost < best) {
        best = cost;
        this.hop = q;
      }
    }
    // No exit in this window. Keep looking along the shore, one leg at a time.
    if (!this.hop && left > range) {
      const turn = this.blocked.length;
      const angle = Math.atan2(end.z - start.z, end.x - start.x) + (turn % 2 ? 1 : -1) * Math.ceil(turn / 2) * 0.8;
      this.hop = {
        x: Math.max(p.radius, Math.min(start.x + Math.cos(angle) * range, hf.sizeX - p.radius)),
        z: Math.max(p.radius, Math.min(start.z + Math.sin(angle) * range, hf.sizeZ - p.radius)),
      };
    }
    return true;
  }

  /**
   * From a ledge in the side of a tower the only clear leg may lead away from the end, where no search toward it looks:
   * of the directions with nothing in the way, the landing nearest the end. Null where every side is walled.
   */
  private wayOut(world: ServerWorld, p: MoveParams, start: Point, y: number, end: Point, range: number): Point | null {
    const { hf } = world, from = y + LEDGE_LIFT;
    let best = Infinity, out: Point | null = null;
    for (let k = 0; k < LEDGE_WAYS; k++) {
      const a = k * 2 * Math.PI / LEDGE_WAYS, dx = Math.sin(a), dz = Math.cos(a);
      if (this.blocked.some(q => Math.hypot(start.x + dx * 12 - q.x, start.z + dz * 12 - q.z) < LEDGE_APART)) continue;
      let clear = range;
      // The middle and both sides, so a gap too narrow to steer through is not taken for a way. The sides spread from the
      // body itself: it may stand right against a wall.
      for (let side = -1; side <= 1 && clear >= LEDGE_LEG; side++) {
        const s = a + side * LEDGE_SPREAD;
        if (castWorld(world, start.x, from, start.z, Math.sin(s), 0, Math.cos(s), clear, true) !== HIT_NONE) clear = rayHit.t - GRID;
      }
      for (let d = clear; d >= LEDGE_LEG; d -= GRID) {
        const x = start.x + dx * d, z = start.z + dz * d, left = Math.hypot(end.x - x, end.z - z);
        if (left >= best || groundAt(world, p, x, z) !== GROUND_FREE || !openSky(world, p.radius, x, hf.heightAt(x, z), z)) continue;
        best = left;
        out = { x, z };
      }
    }
    return out;
  }
}

/** A floor built at most this far over the ground is walked. It is a piece at least FLOOR_HALF metres from its middle each way: no box, wall top or rail. */
const LIFT = 2.5, FLOOR_HALF = 1;
/** Metres under its feet a standing body is lowered to find what holds it. */
const FOOT = 0.05;
/** A walker swims where this share of its height is under water, as groundAt has it. */
const SWIM_SHARE = 0.7;
/** The share of a jump's rise a ledge may have to be jumped onto, and the deepest drop walked off. */
const JUMP_SHARE = 0.85, DROP_MOST = 3;
/** Prices as the search counts them, 10 a metre: a door swung, a jump up, a drop, and a swum metre for a walked one. */
const DOOR_PRICE = 150, JUMP_PRICE = 40, DROP_PRICE = 10, SWIM_PRICE = 3;
/** Cells a search may expand: for a way, and from a place back to show it is shut in. */
const WAY_CELLS = 6000, POCKET_CELLS = 400;
/** Cells for a search toward a place shut in, which only looks for somewhere within reach outside it: so many, and so many a metre. */
const OUTSIDE_CELLS = 300, OUTSIDE_A_METRE = 6;
/** A way ends this far inside the trip's reach. */
const INSIDE = 0.4;
/** Metres between the places tried along a way for doors. */
const DOOR_SAMPLE = 0.25;
/** A search that ran out is walked as far as it came where that is this much nearer. */
const GAIN = 8;
/** A body this far above or below where the search stands it is on something the search does not know. */
const OFF_LEVEL = 1.5;
/** Stairs down are looked for this far round a body, a way to their head ends this near it, in at most so many cells. */
const STAIRS_ROUND = 32, STAIR_HEAD = 0.8, STOREY_CELLS = 1500;
/** A place's floor is level where a body stands within a stride of its height everywhere it can stand this far round. */
const LEVEL_ROUND = 1;
/** A search that ends in under this many cells without a way began in a nook: somewhere too narrow for it to leave. */
const NOOK_CELLS = 48;
/** Cells a search may expand to learn whether a body can leave where it stands: more than lie within 8 m of it. */
const LEAVE_CELLS = 256;
/**
 * The steps out of a nook are FINE metres long, at the body's own width, and go at most OUT_STEPS of them each way. They
 * end at a cell the search can begin in, and the first OUT_TRIES such cells are tried.
 */
const FINE = 0.25, OUT_STEPS = 24, OUT_SIDE = 2 * OUT_STEPS + 1, OUT_TRIES = 3;
const OUT_DX = [1, 0, -1, 0, 1, -1, -1, 1], OUT_DZ = [0, 1, 0, -1, 1, 1, -1, -1];
/** Answers to `reachable` kept, and the ticks one holds while nothing is built or swung near. */
const KEPT = 8, KEPT_TICKS = 2 * TICK_RATE;

/**
 * Refusals kept, and the ticks one holds while the body stays in its cell and nothing near is built, swung, felled or
 * mined. A refusal can cost two whole searches, and what asked is likely to ask again within seconds.
 */
const REFUSED = 16, REFUSED_TICKS = 10 * TICK_RATE;

export const WAY_NONE = 0, WAY_FOUND = 1, WAY_BARRED = 2, WAY_UNSAFE = 3;

/** A hunter's range, which a led body's way keeps out of: its middle and the metres round it. */
export interface LedThreat {
  x: number;
  z: number;
  radius: number;
}

/** Metres behind where he stands in a range that stay open to him: his own cell, and the cells beside it. */
const BEHIND = 1;
/** Within this of a range's middle no side of it is away from it, and none of it is closed. */
const IN_JAWS = 1;
/** Metres between the places of a way that are looked at for a range moved onto it. */
const RANGE_STEP = 1;
const NO_THREATS: readonly LedThreat[] = [];

/** A range as one search has it. From inside it the side away from its middle is open, past the line `from` along (ux, uz). */
interface Range {
  threat: LedThreat;
  r2: number;
  inside: boolean;
  ux: number;
  uz: number;
  from: number;
}

/**
 * Where a led body stands at each place: on the ground, afloat, or on a floor built within LIFT of the ground. Where it
 * could stand both on a floor and under it, `up` chooses: a search has one level at each place.
 */
class Floors implements Footing {
  y = 0;
  wet = false;
  toll = false;
  body: MoveParams;
  /** The tallest ledge it jumps onto now, 0 where it cannot jump. */
  jump = 0;
  up = false;
  /** For one search: the height of the one floor it walks, as the upper floor of a house. NaN: the floors from the ground up. */
  storey = NaN;
  /** The search runs from the place back to the body: a step is priced as it is taken the other way. */
  back = false;
  /** The world as it is, and with the doors that open for the body left out. */
  private readonly world: ServerWorld;
  private readonly open: CollisionWorld;
  private readonly found = new Found(32);

  constructor(world: ServerWorld, open: CollisionWorld, body: MoveParams) {
    this.world = world;
    this.open = open;
    this.body = body;
  }

  at(x: number, z: number, r: number): number {
    const w = this.open, p = this.body, hf = w.hf, h = p.height;
    this.toll = this.wet = false;
    if (x < r || z < r || x > hf.sizeX - r || z > hf.sizeZ - r) return GROUND_OFF;
    if (!Number.isNaN(this.storey)) {
      // Room a stride over that floor, and the floor a stride under it: not its edge, a stairwell or a wall.
      const low = this.storey - p.stepUp, top = this.storey + p.stepUp;
      return capsuleFree(w, x, top, z, r, h) && !capsuleFree(w, x, low, z, r, h) ? this.settle(x, z, r, low, top, true) : GROUND_SOLID;
    }
    const ground = groundUnder(hf, x, z, r), stands = groundStands(p.slopeCos);
    const afloat = hf.waterAt(x, z) - ground > swimDepth(p, SWIM_SHARE);
    const y = afloat ? Math.max(ground, hf.waterAt(x, z) - swimDepth(p)) : ground;
    if (nothingBuilt(this.world, x, z, r, y, y + p.stepUp + h + 2 * r)) {
      if (!afloat && !stands) return GROUND_STEEP;
      this.y = y;
      this.wet = afloat;
      return GROUND_FREE;
    }
    const step = p.stepUp, slices = Math.ceil(LIFT / step);
    if (this.up) {
      // From LIFT down: the first height it is free at with something a step under it is the floor.
      let free = false;
      for (let k = slices; k >= 0; k--) {
        const low = y + k * step, here = capsuleFree(w, x, low, z, r, h);
        if (free && !here) return this.settle(x, z, r, low, low + step, k > 0);
        free = here;
      }
      if (!free) return GROUND_SOLID;
      if (!afloat && !stands) return GROUND_STEEP;
      this.wet = afloat;
      return this.stand(x, y, z, r);
    }
    // From the ground up: the ground where there is room over it, else the first floor it is free on.
    const here = capsuleFree(w, x, y, z, r, h);
    if (here && !afloat && !stands) return GROUND_STEEP;
    if (here && capsuleFree(w, x, y + step, z, r, h)) {
      this.wet = afloat;
      return this.stand(x, y, z, r);
    }
    for (let k = here ? 1 : 0; k <= slices; k++) {
      const low = y + k * step;
      if (capsuleFree(w, x, low + step, z, r, h)) return this.settle(x, z, r, low, low + step, k > 0);
    }
    return GROUND_SOLID;
  }

  /**
   * Stands the body on what holds it between `low`, where it is not free, and `top`, where it is. `raised`, over a
   * stride above the ground, only a floor holds it.
   */
  private settle(x: number, z: number, r: number, low: number, top: number, raised: boolean): number {
    const h = this.body.height, on = stepOnto(this.open, x, z, low, top, r, h, this.body.slopeCos);
    if (Number.isNaN(on)) return GROUND_SOLID;
    if (raised) {
      const { structs, reg } = this.world, found = this.found;
      const n = structs.query(x - r, z - r, x + r, z + r, found, on - FOOT, on);
      let floor = false;
      for (let i = 0; i < n && !floor; i++) {
        const ref = found.refs[i]!, kind = structs.chunks[ref >>> 16]!.kind[ref & 0xffff]!;
        floor = reg.halfX[kind]! >= FLOOR_HALF && reg.halfZ[kind]! >= FLOOR_HALF && capsuleBox(structs, ref, x, on - FOOT, z, r, h, SKIN);
      }
      if (!floor) return GROUND_SOLID;
    }
    return this.stand(x, on, z, r);
  }

  leap(from: number, to: number): number {
    if (this.back) [from, to] = [to, from];
    return to > from ? (to - from <= this.jump ? JUMP_PRICE : -1) : from - to <= DROP_MOST ? DROP_PRICE : -1;
  }

  private stand(x: number, y: number, z: number, r: number): number {
    this.y = y;
    this.toll = this.open !== this.world && !capsuleFree(this.world, x, y, z, r, this.body.height);
    return GROUND_FREE;
  }
}

/** A world's pieces without the shut doors `pass` names. */
function without(world: ServerWorld, pass: (ref: number) => boolean): CollisionWorld {
  const structs: StructureStore = Object.create(world.structs);
  structs.query = (x0, z0, x1, z1, found, y0, y1) => {
    const n = world.structs.query(x0, z0, x1, z1, found, y0, y1);
    let kept = 0;
    for (let i = 0; i < n; i++) {
      const ref = found.refs[i]!, kind = world.structs.chunks[ref >>> 16]!.kind[ref & 0xffff]!;
      if (world.reg.opens[kind] !== 0 && shutLeaf(world.reg, kind) && pass(ref)) continue;
      found.refs[kept++] = ref;
    }
    return kept;
  };
  return { hf: world.hf, structs, nodes: world.nodes };
}

interface Search {
  readonly floors: Floors;
  readonly finder: PathFinder;
}

interface Kept {
  c: Client | null;
  x: number;
  y: number;
  z: number;
  reach: number;
  cell: number;
  stamp: number;
  /** The ranges it kept out of then, as one number. */
  ranges: number;
  tick: number;
  yes: boolean;
}

interface Refused {
  c: Client;
  x: number;
  y: number;
  z: number;
  reach: number;
  cell: number;
  /** The tallest ledge the body jumped then, and whether it walked the floors over walkable ground. */
  jump: number;
  up: boolean;
  /** The ranges it kept out of then, as one number. */
  ranges: number;
  stamp: number;
  tick: number;
  code: number;
  fault: TripFault;
}

/** Ways on foot for led bodies: one search, asked before a trip sets out and again as it goes. */
export class LedWays {
  /** The last way found: `count` points with the height stood at each, the first where the body is. */
  readonly x: number[] = [];
  readonly y: number[] = [];
  readonly z: number[] = [];
  count = 0;
  /** The shut doors on it that open for the body, in order: each one's ref, and the metres along the way to it. */
  readonly doors: number[] = [];
  readonly doorAt: number[] = [];
  /** It ends short of the place: at the search's edge, or as near as a search that ran out came. */
  partial = false;
  /** The body stands on something the search does not know, and the way is the straight line. */
  blind = false;
  /** Why the last plan found no way. */
  fault: TripFault = { code: "unreachable", x: 0, z: 0 };
  /** Plans made and the cells their searches expanded, for measurement. */
  plans = 0;
  cells = 0;
  /** The threats a session's body knows of now, or null: its ways keep out of their ranges. */
  threats: ((c: Client) => readonly LedThreat[]) | null = null;
  /** The ranges closed to the search under way, and a number that is the same while they are. */
  private ranges: Range[] = [];
  private rangeKey = 0;
  private readonly keepOut = (x: number, z: number): boolean => this.rangeAt(x, z) !== null;
  private readonly world: ServerWorld;
  private readonly rights: DoorRights | null;
  private readonly mine: Search;
  private readonly any: Search;
  /** The world as it is, every door a wall. */
  private readonly truth: Floors;
  private who: Client | null = null;
  private closed: ReadonlySet<number> | undefined;
  private readonly yes = new Set<number>();
  private readonly no = new Set<number>();
  private readonly found = new Found(64);
  private readonly kept: Kept[] = [];
  private keptNext = 0;
  private readonly refused: Refused[] = [];
  private refusedNext = 0;
  /** The last search ended in a few cells round its start. */
  private nook = false;
  /** The steps out of a nook: each place's state (0 untried, 1 stood at, 2 no standing), the place before it, and its height. */
  private readonly outState = new Uint8Array(OUT_SIDE * OUT_SIDE);
  private readonly outFrom = new Int16Array(OUT_SIDE * OUT_SIDE);
  private readonly outHigh = new Float32Array(OUT_SIDE * OUT_SIDE);
  private readonly outQueue = new Int16Array(OUT_SIDE * OUT_SIDE);

  /** A way to a place at a given height ends at most `span` metres below it and `over` above it. */
  constructor(world: ServerWorld, rights: DoorRights | null, span: number, over = span) {
    this.world = world;
    this.rights = rights;
    const body = world.reg.tamedMove[world.reg.index.get("core:survivor")!]!;
    this.mine = this.search(without(world, ref => this.passes(ref)), body, span, over);
    this.any = this.search(without(world, () => true), body, span, over);
    this.truth = new Floors(world, world, body);
  }

  private search(open: CollisionWorld, body: MoveParams, span: number, over: number): Search {
    const floors = new Floors(this.world, open, body), finder = new PathFinder(open, body);
    finder.footing = floors;
    finder.swim = SWIM_PRICE;
    finder.toll = DOOR_PRICE;
    finder.span = span;
    finder.over = over;
    return { floors, finder };
  }

  /** Whether the shut door at `ref` opens for the body planned for, and has not failed it on this trip. */
  /** Personal door permissions must not depend on who used LedWays most recently. */
  room(l: Pick<Lead, "c" | "closed">): CollisionWorld {
    return without(this.world, ref => !l.closed.has(ref) && !!this.rights?.mayPass(l.c, ref));
  }

  roomDoor(at: { x: number; y: number; z: number }, p: MoveParams): number {
    return this.leafAt(at.x, at.y, at.z, p);
  }

  private passes(ref: number): boolean {
    if (this.yes.has(ref)) return true;
    if (this.no.has(ref)) return false;
    const ok = this.who !== null && this.rights !== null && !this.closed?.has(ref) && this.rights.mayPass(this.who, ref);
    (ok ? this.yes : this.no).add(ref);
    return ok;
  }

  /**
   * Finds the way on foot for `c`'s body `e` to within `reach` of a place (gy NaN for any height) into `x`, `y`, `z` and
   * `doors`, and returns WAY_FOUND; or leaves why not in `fault` and returns WAY_NONE, or WAY_BARRED where the only way
   * is through a door that does not open for it. The doors in `closed` count as walls, and the cells at the points of
   * `avoid` (x, z pairs) are kept off.
   */
  plan(c: Client, e: number, gx: number, gy: number, gz: number, reach: number, closed?: ReadonlySet<number>, avoid?: readonly number[], escaping = false): number {
    const { ents } = this.world, x = ents.x[e]!, z = ents.z[e]!;
    this.plans++;
    for (const s of [this.mine, this.any]) {
      s.finder.forget();
      for (let i = 0; avoid && i + 1 < avoid.length; i += 2) s.finder.avoid(avoid[i]!, avoid[i + 1]!);
    }
    this.count = 0;
    this.doors.length = this.doorAt.length = 0;
    this.partial = this.blind = false;
    this.aim(c, e, gx, gy, gz, closed);
    this.beware(c, e);
    this.fence();
    const at = this.threatAt(c, gx, gz, 0, escaping);
    if (at) return this.unsafe(at);
    if (Math.hypot(gx - x, gz - z) <= reach) return this.straight(e, x, z);
    // Off the terrain grid, report the goal to the caller. LedOut must find the route on this floor.
    if (this.lost(e)) {
      this.blind = true;
      return this.straight(e, gx, gz);
    }
    // A refusal is remembered only for the world as it is: a door or a cell closed for one trip is that trip's own.
    const plain = !closed?.size && !avoid?.length, world = this.world, floors = this.mine.floors;
    const cell = Math.floor(x) * 65536 + Math.floor(z);
    const stamp = plain ? shapeStamp(world, Math.min(x, gx) - 16, Math.min(z, gz) - 16, Math.max(x, gx) + 16, Math.max(z, gz) + 16) : 0;
    for (const k of plain ? this.refused : []) {
      if (k.c !== c || k.x !== gx || k.z !== gz || !Object.is(k.y, gy) || k.reach !== reach || k.cell !== cell || k.jump !== floors.jump || k.up !== floors.up || k.ranges !== this.rangeKey) continue;
      if (k.stamp !== stamp || world.tick - k.tick > REFUSED_TICKS || world.tick < k.tick) continue;
      this.fault = { ...k.fault };
      return k.code;
    }
    const near = Math.max(0.5, reach - INSIDE);
    let found = this.from(e, x, z, ents.y[e]!, gx, gy, gz, near);
    // It is never refused for where it stands: from a nook the way begins with its own steps out.
    if (found === WAY_NONE && this.nook) found = this.out(e, gx, gy, gz, near);
    // With no way, one that the ranges alone close says so: it is searched for once more with them open.
    if (found !== WAY_FOUND && this.ranges.length > 0) {
      const fault = this.fault, ranges = this.ranges;
      this.ranges = [];
      this.fence();
      let open = this.from(e, x, z, ents.y[e]!, gx, gy, gz, near);
      if (open === WAY_NONE && this.nook) open = this.out(e, gx, gy, gz, near);
      this.ranges = ranges;
      this.fence();
      if (open === WAY_FOUND) found = this.unsafe((this.enters(x, z, this.x, this.z, 1, this.count, gx, gz) ?? ranges[0]!).threat);
      else this.fault = fault;
      this.count = 0;
      this.doors.length = this.doorAt.length = 0;
      this.partial = false;
    }
    if (plain && found !== WAY_FOUND) {
      this.refused[this.refusedNext] = { c, x: gx, y: gy, z: gz, reach, cell, jump: floors.jump, up: floors.up, ranges: this.rangeKey, stamp, tick: world.tick, code: found, fault: { ...this.fault } };
      this.refusedNext = (this.refusedNext + 1) % REFUSED;
    }
    return found;
  }

  /** The ranges `c`'s body `e` keeps out of, for the searches that follow: all of each, but the side away from its middle of one it stands in. */
  private beware(c: Client, e: number): void {
    const { ents } = this.world, x = ents.x[e]!, z = ents.z[e]!, list = this.threats?.(c) ?? NO_THREATS;
    this.ranges = [];
    let key = list.length;
    for (const t of list) {
      const dx = x - t.x, dz = z - t.z, d = Math.hypot(dx, dz), inside = d < t.radius;
      key = (Math.imul(key, 31) + Math.round(t.x * 4) * 7 + Math.round(t.z * 4) * 13 + Math.round(t.radius * 4) + (inside ? Math.round(dx * 4) * 3 + Math.round(dz * 4) * 5 : 0)) | 0;
      if (d < IN_JAWS) continue;
      this.ranges.push({ threat: t, r2: t.radius * t.radius, inside, ux: dx / d, uz: dz / d, from: d - BEHIND });
    }
    this.rangeKey = key;
  }

  /** Closes the ranges to both searches, or opens them where there are none. */
  private fence(): void {
    this.mine.finder.avoids = this.any.finder.avoids = this.ranges.length > 0 ? this.keepOut : undefined;
  }

  /** The range that closes (x, z) to the search under way, or null. */
  private rangeAt(x: number, z: number): Range | null {
    for (const k of this.ranges) {
      const dx = x - k.threat.x, dz = z - k.threat.z;
      if (dx * dx + dz * dz >= k.r2 || (k.inside && dx * k.ux + dz * k.uz >= k.from)) continue;
      return k;
    }
    return null;
  }

  private unsafe(t: LedThreat): number {
    this.fault = { code: "unsafe", x: t.x, z: t.z };
    return WAY_UNSAFE;
  }

  /** The threat of `c`'s whose range (x, z) is in, `pad` metres added to it, or null. */
  threatAt(c: Client, x: number, z: number, pad = 0, escaping = false): LedThreat | null {
    for (const t of this.threats?.(c) ?? NO_THREATS) {
      const d = Math.hypot(x - t.x, z - t.z);
      if (d >= t.radius + pad) continue;
      // Shelter inside a range is a way out only from closer still. The path must also stay on the outward side.
      const { ents } = this.world;
      if (!escaping || c.ent < 0 || d <= Math.hypot(ents.x[c.ent]! - t.x, ents.z[c.ent]! - t.z)) return t;
    }
    return null;
  }

  /**
   * Whether the way `c`'s body `e` walks now goes into a range: from where it stands by the points (x, z) from `next`
   * on, to (tx, tz). A range it stands in is open on the side away from its middle, as for a search.
   */
  threatened(c: Client, e: number, x: readonly number[], z: readonly number[], next: number, count: number, tx: number, tz: number): boolean {
    if (!this.threats || this.threats(c).length === 0) return false;
    const { ents } = this.world;
    this.beware(c, e);
    return this.enters(ents.x[e]!, ents.z[e]!, x, z, next, count, tx, tz) !== null;
  }

  /** The first range the line from (ax, az) by the points (x, z) from `next` on to (tx, tz) goes into, or null. */
  private enters(ax: number, az: number, x: readonly number[], z: readonly number[], next: number, count: number, tx: number, tz: number): Range | null {
    for (let i = next; i <= count; i++) {
      const bx = i < count ? x[i]! : tx, bz = i < count ? z[i]! : tz, n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / RANGE_STEP));
      for (let k = 1; k <= n; k++) {
        const on = this.rangeAt(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n);
        if (on) return on;
      }
      ax = bx;
      az = bz;
    }
    return null;
  }

  /** No search is under way: neither finder keeps a range closed. */
  private fence0(): void {
    this.mine.finder.avoids = this.any.finder.avoids = undefined;
  }

  /**
   * After `aim`: whether the body stands where the search does not know, on a roof or a rock or high over the floor it
   * would walk. On ground too steep to stand on, afloat at a bank, or against a wall it is not: the search begins in the
   * nearest cell.
   */
  private lost(e: number): boolean {
    const { ents, reg, hf } = this.world, floors = this.mine.floors, p = reg.tamedMove[ents.kind[e]!]!;
    const x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!, state = floors.at(x, z, p.radius);
    if (state === GROUND_FREE) return Math.abs(floors.y - y) > OFF_LEVEL;
    return state !== GROUND_STEEP && y - Math.max(groundUnder(hf, x, z, p.radius), hf.waterAt(x, z) - p.height) > p.stepUp;
  }

  /**
   * Whether `c`'s body `e` can walk to nowhere `far` metres from where it stands, through its own doors or by its own
   * steps out of a nook. A roof or a rock needs a local search.
   */
  shut(c: Client, e: number, far: number): boolean {
    const { ents } = this.world, x = ents.x[e]!, z = ents.z[e]!;
    this.mine.finder.forget();
    this.aim(c, e, x, NaN, z, undefined);
    if (this.lost(e) || this.leaves(x, z, far)) return false;
    return this.out(e, x, NaN, z, 0, far) !== WAY_FOUND;
  }

  /** Whether a walk from (x, z) comes to a cell `far` metres off. */
  private leaves(x: number, z: number, far: number): boolean {
    const s = this.mine, f = s.finder;
    s.floors.back = false;
    f.near = 0;
    f.level = NaN;
    f.budget = LEAVE_CELLS;
    f.away = far;
    // Its goal is beyond the grid, so that only a cell far enough off ends it.
    const begun = f.begin(x, z, x + 2 * PATH_REACH, z);
    if (begun) f.run(LEAVE_CELLS);
    f.away = 0;
    this.cells += f.expanded;
    return begun && (f.ended || f.expanded >= LEAVE_CELLS);
  }

  /** Whether `c`'s body `e` stands on a roof: over `over` metres up, on what the search does not know. */
  roofed(c: Client, e: number, over: number): boolean {
    const { ents, reg, hf } = this.world, x = ents.x[e]!, z = ents.z[e]!;
    if (!(ents.y[e]! - groundUnder(hf, x, z, reg.tamedMove[ents.kind[e]!]!.radius) > over)) return false;
    this.aim(c, e, x, NaN, z, undefined);
    return this.lost(e);
  }

  /**
   * For a body on a floor over the ones the search walks, as the upper floor of its house: the nearest flight of stairs
   * down that it has a way to on that floor, with the way to the flight's head left as the way found. Null: none.
   */
  stairFor(c: Client, e: number, above?: { x: number; y: number; z: number }): Stair | null {
    const { ents } = this.world, x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!;
    this.aim(c, e, x, NaN, z, undefined);
    const raised = this.lost(e);
    // Standing on a flight, down off it from where he stands (led-stairs off): the way to it is no way at all.
    if (!above && flightUnder(this.world, e) >= 0) {
      const down = landings(this.world, e, STAIRS_ROUND, false, false)[0];
      this.count = 0;
      return down ? { ...down, upper: true } : null;
    }
    if (!above && !raised) return null;
    const s = this.mine, far = (t: Stair): number => Math.hypot(t.entry.x - x, t.entry.z - z) +
      (above ? 2 * Math.hypot(above.x - t.x, above.z - t.z) : 0);
    for (const stair of landings(this.world, e, STAIRS_ROUND, !!above, false).sort((a, b) => far(a) - far(b))) {
      if (above && (Math.hypot(above.x - stair.x, above.z - stair.z) > 18 || stair.y > above.y + .6)) continue;
      // Up, only a flight of the building the place is in. Up his watchtower for a box in his keep beside it, at much the
      // same height, he stood on a floor that does not join the keep's (seed 7, 2026-12-18). The walking grid's search
      // along an upper floor misses ways round a small tower's stairwell, so it is the building that is asked.
      if (above && !within(this.world, stair, above)) continue;
      s.finder.forget();
      s.floors.storey = raised ? y : NaN;
      this.doors.length = this.doorAt.length = 0;
      const found = this.run(s, x, z, stair.entry.x, stair.entry.z, STAIR_HEAD, NaN, STOREY_CELLS) === PATH_FOUND;
      if (found) this.take(s, e, false);
      s.floors.storey = NaN;
      if (!found) continue;
      this.blind = false;
      return raised ? { ...stair, upper: true } : stair;
    }
    return null;
  }

  /** Whether a plan for `c`'s body `e` to a place would search from where it stands, and not give the straight line of a `blind` way. */
  knows(c: Client, e: number, gx: number, gy: number, gz: number): boolean {
    this.aim(c, e, gx, gy, gz, undefined);
    return !this.lost(e);
  }

  /** `plan` from (x, z) at the height `feet`: where the body stands, or the end of its steps out of a nook. */
  private from(e: number, x: number, z: number, feet: number, gx: number, gy: number, gz: number, near: number): number {
    const mine = this.mine, far = Math.hypot(gx - x, gz - z);
    const pocket = this.shutIn(mine, x, z, gx, gz);
    const status = this.run(mine, x, z, gx, gz, near, gy, pocket ? Math.round(OUTSIDE_CELLS + OUTSIDE_A_METRE * far) : WAY_CELLS, feet);
    if (status === PATH_FOUND || status === PATH_LEG) return this.take(mine, e, status === PATH_LEG);
    this.nook = mine.finder.expanded < NOOK_CELLS;
    // With every door open: a way then is through one that is not the body's to open.
    const any = this.any;
    const through = this.shutIn(any, x, z, gx, gz) ? PATH_NONE : this.run(any, x, z, gx, gz, near, gy, WAY_CELLS, feet);
    const door = through === PATH_FOUND || through === PATH_LEG ? this.barring(any) : -1;
    if (door >= 0) {
      const t = this.world.structs.chunks[door >>> 16]!, slot = door & 0xffff;
      this.fault = { code: "barred", x: t.x[slot]!, z: t.z[slot]!, door };
      return WAY_BARRED;
    }
    // A search that ran out is walked as far as it came, and made again from there.
    if (status === PATH_SHORT && !pocket && mine.finder.expanded >= WAY_CELLS) {
      const f = mine.finder, last = f.count - 1;
      if (last > 0 && Math.hypot(gx - f.x[last]!, gz - f.z[last]!) <= far - GAIN) return this.take(mine, e, true);
    }
    this.fault = { code: "unreachable", x: gx, z: gz };
    return WAY_NONE;
  }

  /**
   * The way for a body in a nook. The search stands a body wider than it is in the middle of each cell, so between two
   * rocks or in a narrow passage it has nowhere to go. Steps at the body's own width are tried from where it stands to
   * the nearest cells the search did not come to, and the way goes on from the first that has one. Walled in, it has no
   * such steps. With `far`, no way is made: it is found where a walk from one of those cells comes that far off.
   */
  private out(e: number, gx: number, gy: number, gz: number, near: number, far = 0): number {
    const { ents, reg } = this.world, p = reg.tamedMove[ents.kind[e]!]!, floors = this.truth, f = this.mine.finder;
    const x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!, r = p.radius;
    const i0 = Math.round(x / FINE) - OUT_STEPS, j0 = Math.round(z / FINE) - OUT_STEPS;
    const state = this.outState.fill(0), from = this.outFrom, high = this.outHigh, queue = this.outQueue, ends: number[] = [];
    floors.body = p;
    floors.up = this.mine.floors.up;
    let head = 0, tail = 0;
    // The places round where it stands begin the steps.
    for (let j = OUT_STEPS - 1; j <= OUT_STEPS + 1; j++) for (let i = OUT_STEPS - 1; i <= OUT_STEPS + 1; i++) {
      if (floors.at((i0 + i) * FINE, (j0 + j) * FINE, r) !== GROUND_FREE || Math.abs(floors.y - y) > p.stepUp) continue;
      const n = j * OUT_SIDE + i;
      state[n] = 1;
      from[n] = -1;
      high[n] = floors.y;
      queue[tail++] = n;
    }
    while (head < tail && ends.length < OUT_TRIES) {
      const n = queue[head++]!, i = n % OUT_SIDE, j = (n - i) / OUT_SIDE;
      // Every fourth place each way is the middle of a cell.
      if (((i0 + i) & 3) === 2 && ((j0 + j) & 3) === 2 && f.untried((i0 + i) * FINE, (j0 + j) * FINE)) {
        ends.push(n);
        continue;
      }
      for (let d = 0; d < 8; d++) {
        const ni = i + OUT_DX[d]!, nj = j + OUT_DZ[d]!, m = nj * OUT_SIDE + ni;
        if (ni < 0 || nj < 0 || ni >= OUT_SIDE || nj >= OUT_SIDE || state[m] !== 0) continue;
        if (floors.at((i0 + ni) * FINE, (j0 + nj) * FINE, r) !== GROUND_FREE) state[m] = 2;
        // A place too high or low from here may be within a stride of another beside it.
        if (state[m] !== 0 || Math.abs(floors.y - high[n]!) > p.stepUp) continue;
        state[m] = 1;
        from[m] = n;
        high[m] = floors.y;
        queue[tail++] = m;
      }
    }
    for (const end of ends) {
      const ei = end % OUT_SIDE, ej = (end - ei) / OUT_SIDE;
      if (far > 0) {
        if (this.leaves((i0 + ei) * FINE, (j0 + ej) * FINE, far)) return WAY_FOUND;
        continue;
      }
      const found = this.from(e, (i0 + ei) * FINE, (j0 + ej) * FINE, high[end]!, gx, gy, gz, near);
      // That cell is in a nook of its own.
      if (found === WAY_NONE && this.nook) continue;
      if (found !== WAY_FOUND) return found;
      const steps: number[] = [];
      for (let n = from[end]!; n >= 0; n = from[n]!) steps.push(n);
      const more = steps.length + 1;
      for (let k = this.count - 1; k >= 0; k--) {
        this.x[k + more] = this.x[k]!;
        this.y[k + more] = this.y[k]!;
        this.z[k + more] = this.z[k]!;
      }
      this.x[0] = x;
      this.y[0] = y;
      this.z[0] = z;
      for (let k = 1; k < more; k++) {
        const n = steps[more - 1 - k]!, i = n % OUT_SIDE;
        this.x[k] = (i0 + i) * FINE;
        this.y[k] = high[n]!;
        this.z[k] = (j0 + (n - i) / OUT_SIDE) * FINE;
      }
      this.y[more] = high[end]!;
      this.count += more;
      // The doors on the way are that much further along it.
      let length = 0;
      for (let k = 1; k <= more; k++) length += Math.hypot(this.x[k]! - this.x[k - 1]!, this.z[k]! - this.z[k - 1]!);
      for (let k = 0; k < this.doorAt.length; k++) this.doorAt[k] = this.doorAt[k]! + length;
      return WAY_FOUND;
    }
    this.fault = { code: "unreachable", x: gx, z: gz };
    return WAY_NONE;
  }

  /** Whether a search from the place back toward the body goes everywhere it can, in few cells, and does not come to it. */
  private shutIn(s: Search, x: number, z: number, gx: number, gz: number): boolean {
    const f = s.finder;
    if (Math.abs(gx - x) > PATH_REACH - 4 || Math.abs(gz - z) > PATH_REACH - 4) return false;
    s.floors.back = true;
    f.near = 0;
    f.level = NaN;
    f.budget = POCKET_CELLS;
    // It begins in the cell a way there would end in, which may be a gap in a thicket out of the place's sight.
    f.unseen = true;
    const begun = f.begin(gx, gz, x, z);
    f.unseen = false;
    if (!begun) return false;
    f.run(POCKET_CELLS);
    this.cells += f.expanded;
    return !f.ended && f.expanded < POCKET_CELLS;
  }

  /**
   * Whether `plan` finds a way, kept for a couple of seconds while the body stays in its cell and nothing is built or
   * swung between it and the place. It leaves the last way found as it was.
   */
  reachable(c: Client, e: number, gx: number, gy: number, gz: number, reach: number): boolean {
    const world = this.world, { ents } = world, x = ents.x[e]!, z = ents.z[e]!;
    const cell = Math.floor(x) * 65536 + Math.floor(z);
    const stamp = shapeStamp(world, Math.min(x, gx) - 16, Math.min(z, gz) - 16, Math.max(x, gx) + 16, Math.max(z, gz) + 16);
    this.beware(c, e);
    const ranges = this.rangeKey;
    for (const k of this.kept) {
      if (k.c === c && k.x === gx && k.z === gz && Object.is(k.y, gy) && k.reach === reach && k.cell === cell && k.stamp === stamp && k.ranges === ranges && world.tick - k.tick <= KEPT_TICKS && world.tick >= k.tick) return k.yes;
    }
    const was = { x: this.x.slice(0, this.count), y: this.y.slice(0, this.count), z: this.z.slice(0, this.count), doors: [...this.doors], doorAt: [...this.doorAt], partial: this.partial, blind: this.blind, fault: this.fault };
    const yes = this.plan(c, e, gx, gy, gz, reach) === WAY_FOUND;
    this.count = was.x.length;
    for (let i = 0; i < this.count; i++) {
      this.x[i] = was.x[i]!;
      this.y[i] = was.y[i]!;
      this.z[i] = was.z[i]!;
    }
    this.doors.splice(0, this.doors.length, ...was.doors);
    this.doorAt.splice(0, this.doorAt.length, ...was.doorAt);
    this.partial = was.partial;
    this.blind = was.blind;
    this.fault = was.fault;
    this.kept[this.keptNext] = { c, x: gx, y: gy, z: gz, reach, cell, stamp, ranges, tick: world.tick, yes };
    this.keptNext = (this.keptNext + 1) % KEPT;
    return yes;
  }

  /** The height `e` would stand at over (x, z) in the world as it is, doors shut: on the floor there or the ground. NaN where it cannot. */
  stands(e: number, x: number, z: number): number {
    const floors = this.real(e);
    return floors.at(x, z, floors.body.radius) === GROUND_FREE ? floors.y : NaN;
  }

  /** The world as it is, set for `e`: it walks the floors over walkable ground where it stands on one now. */
  private real(e: number): Floors {
    const { ents, reg } = this.world, floors = this.truth;
    floors.body = reg.tamedMove[ents.kind[e]!]!;
    floors.up = this.onFloor(floors, ents.x[e]!, ents.y[e]!, ents.z[e]!);
    return floors;
  }

  /** Metres `e` can walk on from where it stands in the unit direction (dx, dz), at most `range`: each step within a stride of the last. */
  clear(e: number, dx: number, dz: number, range: number, step: number): number {
    const { ents } = this.world, floors = this.real(e), p = floors.body;
    let y = ents.y[e]!, far = 0;
    for (let i = 1; i * step <= range; i++) {
      const t = i * step;
      if (floors.at(ents.x[e]! + dx * t, ents.z[e]! + dz * t, p.radius) !== GROUND_FREE || floors.wet || Math.abs(floors.y - y) > p.stepUp) break;
      y = floors.y;
      far = t;
    }
    return far;
  }

  /**
   * The height a way for `e` to a place would have it stand at there, where that is a level floor: NaN where it cannot
   * stand at the place itself, and on a wall's line under a roof, at a roof's edge or on stairs, where a metre off it
   * would stand at another height.
   */
  level(c: Client, e: number, gx: number, gy: number, gz: number): number {
    this.aim(c, e, gx, gy, gz, undefined);
    const floors = this.any.floors, r = floors.body.radius;
    if (floors.at(gx, gz, r) !== GROUND_FREE) return NaN;
    const top = floors.y;
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      if (floors.at(gx + Math.sin(a) * LEVEL_ROUND, gz + Math.cos(a) * LEVEL_ROUND, r) === GROUND_FREE && Math.abs(floors.y - top) > floors.body.stepUp) return NaN;
    }
    return top;
  }

  /** Sets both searches for `c`'s body and a place: its moves, its jump, its doors, and which level it walks. */
  private aim(c: Client, e: number, gx: number, gy: number, gz: number, closed: ReadonlySet<number> | undefined): void {
    const { ents, reg } = this.world, p = reg.tamedMove[ents.kind[e]!]!;
    // Only `plan` keeps out of threats' ranges: every other search walks all the ground.
    this.fence0();
    this.who = c;
    this.closed = closed;
    this.yes.clear();
    this.no.clear();
    const jump = (ents.mflags[e]! & (MF_NO_JUMP | MF_LADEN)) !== 0 ? 0 : (JUMP_SHARE * p.jumpSpeed * p.jumpSpeed) / (2 * p.gravity);
    const floors = this.any.floors;
    floors.body = p;
    // It walks the floors over walkable ground only where it is on one, or the place is.
    const up = this.onFloor(floors, ents.x[e]!, ents.y[e]!, ents.z[e]!) || (!Number.isNaN(gy) && this.onFloor(floors, gx, gy, gz));
    for (const s of [this.mine, this.any]) {
      s.floors.body = s.finder.body = p;
      s.floors.jump = jump;
      s.floors.up = up;
      s.finder.doorways = reg.doorway;
    }
  }

  /** Whether a body at height `y` over (x, z) is on a built floor it could also stand under. */
  private onFloor(floors: Floors, x: number, y: number, z: number): boolean {
    const r = floors.body.radius;
    floors.up = false;
    if (floors.at(x, z, r) !== GROUND_FREE) return false;
    const low = floors.y;
    floors.up = true;
    return floors.at(x, z, r) === GROUND_FREE && floors.y > low + floors.body.stepUp && Math.abs(y - floors.y) < Math.abs(y - low);
  }

  /** One search from a to b. With `feet`, the height stood at a, it does not begin on a floor the body stands beside. */
  private run(s: Search, ax: number, az: number, bx: number, bz: number, near: number, level: number, cells: number, feet = NaN): number {
    const f = s.finder;
    s.floors.back = false;
    f.near = near;
    f.level = level;
    f.budget = cells;
    f.feet = feet;
    const status = f.find(ax, az, bx, bz);
    f.feet = NaN;
    this.cells += f.expanded;
    return status;
  }

  /** The way that is one straight line from the body to (x, z), or only where it stands. */
  private straight(e: number, x: number, z: number): number {
    const { ents } = this.world;
    this.x[0] = ents.x[e]!;
    this.y[0] = ents.y[e]!;
    this.z[0] = ents.z[e]!;
    this.count = 1;
    if (x !== this.x[0] || z !== this.z[0]) {
      this.x[1] = x;
      this.y[1] = this.y[0];
      this.z[1] = z;
      this.count = 2;
    }
    return WAY_FOUND;
  }

  /** Keeps the way `s` found, with the height stood at each point and the doors along it. */
  private take(s: Search, e: number, partial: boolean): number {
    const f = s.finder, floors = s.floors, r = floors.body.radius, n = f.count;
    for (let i = 0; i < n; i++) {
      this.x[i] = f.x[i]!;
      this.z[i] = f.z[i]!;
      this.y[i] = i === 0 ? this.world.ents.y[e]! : floors.at(f.x[i]!, f.z[i]!, r) === GROUND_FREE ? floors.y : this.y[i - 1]!;
    }
    this.count = n;
    this.partial = partial;
    let along = 0;
    for (let i = 1; i < n; i++) {
      const ax = this.x[i - 1]!, az = this.z[i - 1]!, dx = this.x[i]! - ax, dz = this.z[i]! - az;
      const length = Math.hypot(dx, dz), steps = Math.max(1, Math.ceil(length / DOOR_SAMPLE));
      for (let k = 1; k <= steps; k++) {
        const px = ax + (dx * k) / steps, pz = az + (dz * k) / steps;
        const ref = this.shutOn(floors, px, pz, r, Math.max(this.y[i - 1]!, this.y[i]!));
        if (ref < 0 || this.doors.includes(ref)) continue;
        this.doors.push(ref);
        this.doorAt.push(along + (length * k) / steps);
      }
      along += length;
    }
    return WAY_FOUND;
  }

  /** The first door on the way `s` found that does not open for the body, or -1. */
  private barring(s: Search): number {
    const f = s.finder, floors = s.floors, r = floors.body.radius;
    let y = f.count > 0 && floors.at(f.x[0]!, f.z[0]!, r) === GROUND_FREE ? floors.y : NaN;
    for (let i = 1; i < f.count; i++) {
      const ax = f.x[i - 1]!, az = f.z[i - 1]!, dx = f.x[i]! - ax, dz = f.z[i]! - az;
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / DOOR_SAMPLE));
      for (let k = 1; k <= steps; k++) {
        const px = ax + (dx * k) / steps, pz = az + (dz * k) / steps;
        const ref = this.shutOn(floors, px, pz, r, y);
        if (floors.at(px, pz, r) === GROUND_FREE) y = floors.y;
        if (ref >= 0 && !this.passes(ref)) return ref;
      }
    }
    return -1;
  }

  /**
   * The shut door at a place on a way, or -1. Where a body has no room to stand it is asked for at height `y` all the
   * same: a doorway whose middle lies between two cells is crossed on a line half a metre off it, where the jamb is in
   * the way. Such a door was once not told, and a led body walked into the leaf until its trip ended.
   */
  private shutOn(floors: Floors, x: number, z: number, r: number, y: number): number {
    if (floors.at(x, z, r) === GROUND_FREE) return floors.toll ? this.leafAt(x, floors.y, z, floors.body) : -1;
    return Number.isNaN(y) ? -1 : this.leafAt(x, y, z, floors.body);
  }

  /** The shut door a body standing at (x, y, z) is in, or -1. */
  private leafAt(x: number, y: number, z: number, p: MoveParams): number {
    const { structs, reg } = this.world, found = this.found, r = p.radius;
    const n = structs.query(x - r, z - r, x + r, z + r, found, y, y + p.height);
    for (let i = 0; i < n; i++) {
      const ref = found.refs[i]!;
      if (shutLeaf(reg, structs.chunks[ref >>> 16]!.kind[ref & 0xffff]!) && capsuleBox(structs, ref, x, y, z, r, p.height, SKIN)) return ref;
    }
    return -1;
  }
}
