// A walking Grayzer meets the world at its leading feet. A carrier changing maps never takes a stride.
import { ZONE_TORSO } from "../shared/anim/human.ts";
import { chunkAt, TICK_RATE } from "../shared/coords.ts";
import { BRONTO_BED, BRONTO_ID, BRONTO_PLATFORM, DECK_BED, onDeck } from "../shared/grayzer.ts";
import { TAU } from "../shared/math/scalar.ts";
import { MF_DOWN, MF_OUT, MF_ROOTED, MODE_WALK, type Body } from "../shared/sim/character.ts";
import { F_ALIVE, F_GROUNDED, F_HELD, F_PLAYER } from "../shared/sim/entities.ts";
import { isSkateboard, isWheelVehicle } from "../shared/sim/vehicle.ts";
import { capsuleBox, push } from "../shared/world/collide.ts";
import { cutWord } from "../shared/world/nodes.ts";
import { castWorld, HIT_NONE, HIT_NODE, rayHit } from "../shared/world/ray.ts";
import { Found, type StructureStore } from "../shared/world/structures.ts";
import type { Combat } from "./combat.ts";
import type { Client, GameServer } from "./game.ts";
import type { Harvest } from "./harvest.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { ServerWorld } from "./world.ts";
import { tellFell } from "./wield.ts";

interface Context {
  world: ServerWorld;
  records: Records;
  game: GameServer;
  combat: Combat;
  harvest: Harvest | null;
  mayDrive(c: Client, rec: EntityRecord): boolean;
  brake(c: Client, code: number, ramp?: boolean): void;
}

// A contact must be getting deeper. Reversing from a wall or spawning beside a car does no harm.
const TOUCH = .13;
const MAX_CAR_MASS = 12000;
const CRUSH_DAMAGE = 5000;
const MAX_HITS = 4;
const STEP = Math.ceil(.8 * TICK_RATE);

export class GrayzerStride {
  private readonly near = new Found();
  private readonly felled = new Uint32Array(2 * MAX_HITS);
  private readonly next = new WeakMap<EntityRecord, number>();
  readonly kind: number;
  private readonly bronto: number;
  private readonly ctx: Context;

  constructor(kind: number, ctx: Context) {
    this.kind = kind;
    this.bronto = ctx.world.reg.index.get(BRONTO_ID) ?? -1;
    this.ctx = ctx;
  }

  supports(kind: number): boolean {
    return kind === this.kind || kind === this.bronto;
  }

  private passenger(e: number, x: number, y: number, z: number, s: number, c: number, bronto: boolean): boolean {
    const { ents, dims } = this.ctx.world;
    const a = chunkAt(dims, x - 13, z - 13), b = chunkAt(dims, x + 13, z + 13), w = dims.chunksX;
    for (let row = a; row <= b; row += w) for (let j = 0; j <= b % w - a % w; j++) {
      for (let i = ents.chunkHead[row+j]!; i >= 0; i = ents.next[i]!) {
        if (i === e || ents.seat[i] !== 0 || (ents.flags[i]! & (F_ALIVE | F_HELD)) !== F_ALIVE) continue;
        const above = ents.y[i]! - y - (bronto ? BRONTO_BED : DECK_BED);
        if (above >= -.15 && above < 2 && onDeck(ents.x[i]! - x, ents.z[i]! - z, s, c, bronto)) return true;
      }
    }
    return false;
  }

  /** Only a local ground step can do work. Check before storeBody overwrites the old footprint. */
  move(e: number, b: Body, move: number, driver: Client | null): void {
    const { world, records } = this.ctx, { ents, reg } = world;
    const x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!, yaw = ents.yaw[e]!;
    if (driver) this.ctx.brake(driver, 0);
    if (!(ents.flags[e]! & F_GROUNDED) || ents.mode[e] !== MODE_WALK || ents.grown[e] || (ents.flags[e]! & F_HELD)) return;
    if (!move && b.x === x && b.z === z && b.yaw === yaw && b.y === y) return;
    if (Math.hypot(b.x - x, b.z - z) > 1 || Math.abs(b.y - y) > 1) return;
    const angle = yaw * TAU / 65536, s = Math.sin(angle), c = Math.cos(angle);
    const rec = records.byPid.get(ents.pid[e]!);
    if (!rec || rec.dead) return;
    const bronto = rec.kind === this.bronto;
    if (bronto && reg.ids[rec.saddle] !== BRONTO_PLATFORM) return;
    let ramp = false;
    for (const frame of world.structs.frames.carried) if (frame.carrier === rec.pid) {
      ramp = !!(frame.mount & 1);
      break;
    }
    if (ramp || this.passenger(e, x, y, z, s, c, bronto)) {
      b.x = x; b.y = y; b.z = z; b.yaw = yaw;
      b.vx = b.vy = b.vz = 0;
      b.grounded = true;
      if (driver) this.ctx.brake(driver, 3, ramp);
      return;
    }
    if (bronto || !b.grounded || !move || b.mode !== MODE_WALK || b.mflags & (MF_OUT | MF_DOWN | MF_ROOTED)) return;
    const by = driver && this.ctx.mayDrive(driver, rec) ? rec : null;
    const p = reg.tamedMove[this.kind]!, r = p.endRadius!, dir = Math.sign(move);
    const a = b.yaw * TAU / 65536, dx = Math.sin(a), dz = Math.cos(a);
    const front = move > 0 ? p.endFront! : p.endBack!;
    const ox = x + s * front, oz = z + c * front;
    const px = b.x + dx * (front + dir * TOUCH), pz = b.z + dz * (front + dir * TOUCH);
    if (this.obstacles(e, by, world.structs, ox, oz, px, pz, y, r, false, dir) ||
        (world.nodes && this.obstacles(e, by, world.nodes, ox, oz, px, pz, y, r, true, dir)) ||
        this.bodies(e, by, ox, oz, px, pz, y, r)) {
      b.x = x; b.z = z; b.vx = b.vz = 0;
      if (driver) this.ctx.brake(driver, dir > 0 ? 1 : 2);
    }
  }

  private clear(by: EntityRecord, e: number, x: number, y: number, z: number, skip = -1, node = -1): boolean {
    const { world, combat } = this.ctx, { ents, shells } = world;
    const ax = ents.x[e]!, ay = ents.y[e]! + 2, az = ents.z[e]!;
    const dx = x - ax, dy = y - ay, dz = z - az, d = Math.hypot(dx, dy, dz);
    if (d < .01) return true;
    if (shells?.rows && shells.ray(combat.passOf(by), ax, ay, az, dx/d, dy/d, dz/d, d, world.tick) <= d) return false;
    const hit = castWorld(world, ax, ay, az, dx/d, dy/d, dz/d, d, true, skip);
    return hit === HIT_NONE || (hit === HIT_NODE && rayHit.ref === node);
  }

  private obstacles(e: number, by: EntityRecord | null, store: StructureStore, ox: number, oz: number,
                    x: number, z: number, y: number, r: number, nodes: boolean, dir: number): boolean {
    const { combat, harvest, world, game } = this.ctx;
    const n = store.query(x-r, z-r, x+r, z+r, this.near, y+.3, y+9.5);
    let falls = 0, stop = false, hits = 0;
    for (let i = 0; i < n; i++) {
      const ref = this.near.refs[i]!, slot = ref & 65535, chunk = ref >>> 16, t = store.chunks[chunk]!;
      if (!t.kind[slot] || !capsuleBox(store, ref, x, y+.3, z, r, 9.2, 0) || push.y > .85 * push.depth) continue;
      const depth = push.depth;
      const cx = x - push.x * (r / depth - 1), cz = z - push.z * (r / depth - 1);
      if (capsuleBox(store, ref, ox, y+.3, oz, r, 9.2, 0) && push.depth >= depth - .001) continue;
      if (!by || hits++ >= MAX_HITS) { stop = true; break; }
      if (nodes) {
        if (!harvest || !this.clear(by, e, t.x[slot]!, y+1.2, t.z[slot]!, -1, ref)) { stop = true; break; }
        if (harvest.fell(chunk, slot, cutWord(1, 0, 0))) {
          this.felled[2*falls] = ref;
          this.felled[2*falls+1] = (Math.round(world.ents.yaw[e]! / 256) + (dir < 0 ? 128 : 0)) & 255;
          falls++;
        } else if (!harvest.breakTree(chunk, slot)) { stop = true; break; }
      } else if (!this.clear(by, e, cx, y+2, cz, ref) || !combat.city.trample(by, ref, cx, y+2, cz)) {
        stop = true;
        break;
      }
    }
    if (falls) tellFell(game, world, e, this.felled, falls);
    return stop;
  }

  private bodies(e: number, by: EntityRecord | null, ox: number, oz: number, x: number, z: number, y: number, r: number): boolean {
    const { world, combat } = this.ctx, { ents, dims, reg } = world;
    const a = chunkAt(dims, x-12, z-12), b = chunkAt(dims, x+12, z+12), w = dims.chunksX;
    for (let row = a; row <= b; row += w) for (let j = 0; j <= b % w - a % w; j++) {
      for (let i = ents.chunkHead[row+j]!; i >= 0; i = ents.next[i]!) {
        if (i === e || ents.seat[i] !== 0 || (ents.flags[i]! & (F_ALIVE | F_HELD | F_PLAYER)) !== F_ALIVE) continue;
        const k = ents.kind[i]!, def = reg.defs[k], vehicle = reg.vehicle[k];
        if (!vehicle && (def?.type !== "species" || def.class !== "creature")) continue;
        if (ents.y[i]! >= y+8 || ents.y[i]! + reg.bodyHeight[k]! <= y) continue;
        let tx = ents.x[i]!, tz = ents.z[i]!;
        if (vehicle) {
          const angle = ents.yaw[i]! * TAU / 65536, c = Math.cos(angle), s = Math.sin(angle);
          const { halfWidth: w, halfLength: l } = vehicle.spec;
          const dx = x - tx, dz = z - tz;
          const across = Math.max(-w, Math.min(w, dx*c - dz*s)), along = Math.max(-l, Math.min(l, dx*s + dz*c));
          tx += across*c + along*s;
          tz += along*c - across*s;
        }
        const d = Math.hypot(tx-x, tz-z);
        if (d >= r + (vehicle ? 0 : reg.bodyRadius[k]!) || d >= Math.hypot(tx-ox, tz-oz)) continue;
        if (by && k !== this.kind && (!vehicle || (isWheelVehicle(vehicle) && !isSkateboard(vehicle) && (vehicle.spec.mass ?? 1100) < MAX_CAR_MASS)) &&
          !world.trust.sameTribe(by.team, ents.team[i]!) && (this.next.get(by) ?? 0) <= world.tick) {
          const ty = ents.y[i]! + Math.min(1, reg.bodyHeight[k]! / 2);
          if (this.clear(by, e, tx, ty, tz)) {
            this.next.set(by, world.tick + STEP);
            const attack = reg.groundActions[this.kind]!.primary!;
            combat.creatureContact(by, i, attack, undefined, [tx,ty,tz], ZONE_TORSO, 1, false, vehicle ? CRUSH_DAMAGE : attack.damage);
          }
        }
        return true;
      }
    }
    return false;
  }
}
