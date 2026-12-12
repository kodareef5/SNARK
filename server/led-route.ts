// A long walk or flight follows a rough way across the map and picks just its next leg on the live ground.
import { TICK_RATE } from "../shared/coords.ts";
import { GridSearch } from "../shared/driving/drive.ts";
import { MF_LADEN, MF_NO_JUMP, swimDepth } from "../shared/sim/character.ts";
import { F_GROUNDED } from "../shared/sim/entities.ts";
import { SUIT_STEP_DEFAULT } from "../shared/sim/suit-params.ts";
import { capsuleFree } from "../shared/world/collide.ts";
import { GROUND_FREE, GROUND_WATER, groundAt } from "../shared/world/path.ts";
import { HIT_STRUCTURE, castWorld } from "../shared/world/ray.ts";
import type { Lead } from "./led.ts";
import type { ServerWorld } from "./world.ts";

interface Point { x: number; z: number }

const HOP = 80, GRID = 8;
/** A single flight can span two walking legs, including the pilot's own recharge. */
export const LONG_TRIP = 112, LONG_FLIGHT = 2 * HOP;
const REPLAN_AFTER = 5;
const BLOCKED_TRIES = 5;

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

export class LedRoute {
  /** Null on the last leg. */
  hop: Point | null = null;
  private way: Point[] = [];
  private fresh = 0;
  private readonly blocked: Point[] = [];
  private best = Infinity;
  private stale = 0;
  jumpAt = -TICK_RATE;
  jumpYaw = 0;

  /** A single tap clears a low lip when neither side offers a step. Never hold Jump to start the jet. */
  climb(world: ServerWorld, l: Lead): void {
    const { ents, reg, hf, tick } = world, e = l.e;
    if (tick - this.jumpAt < 4 * TICK_RATE || !(ents.flags[e]! & F_GROUNDED) || (ents.mflags[e]! & (MF_NO_JUMP | MF_LADEN))) return;
    const p = reg.tamedMove[ents.kind[e]!]!, x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!;
    const rise = p.jumpSpeed ** 2 / (2 * p.gravity), heading = Math.atan2(l.wx - x, l.wz - z);
    for (const turn of [0, 0.65, -0.65, 1.3, -1.3, 1.95, -1.95, Math.PI]) {
      const a = heading + turn, tx = x + 2 * Math.sin(a), tz = z + 2 * Math.cos(a);
      if (groundAt(world, p, tx, tz) !== GROUND_FREE || Math.abs(hf.heightAt(tx, tz) - y) > rise) continue;
      if (!capsuleFree(world, (tx + x) / 2, y + rise, (tz + z) / 2, p.radius, p.height)) continue;
      this.jumpAt = tick + 1;
      this.jumpYaw = Math.round(a * 32768 / Math.PI) & 0xffff;
      return;
    }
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
    const range = fly ? Math.min(HOP, Math.max(48, raw.boostSpeed * raw.boostSeconds * 0.8)) : HOP;
    if (left <= range && !this.blocked.length) return true;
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
      if (fly) return capsuleFree(world, x, hf.heightAt(x, z) + 8, z, p.radius, p.height) ? 1 : 12;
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
      const cost = Math.abs(range - d) + (cutsBank(q, d) ? range : 0) + (g === GROUND_WATER ? 64 : 0) + (hit === HIT_STRUCTURE ? 52 : 0);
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
}
