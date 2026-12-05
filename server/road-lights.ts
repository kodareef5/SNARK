import { ROAD_LAMPS } from "../content/vehicles/road-lamps.ts";
import { CUE_DEAD } from "../shared/anim/pose.ts";
import { CHUNK_SIZE } from "../shared/coords.ts";
import { BitWriter } from "../shared/net/codec.ts";
import { S_ROAD_LIGHTS } from "../shared/net/protocol.ts";
import { ROAD_LIGHTS_EVERY, ROAD_LIGHTS_MOST, ROAD_LIGHTS_REACH, writeRoadLight } from "../shared/net/road-lights.ts";
import { CH_UNRELIABLE } from "../shared/net/transport.ts";
import { F_ALIVE, F_PROP } from "../shared/sim/entities.ts";
import type { Client, GameServer } from "./game.ts";
import type { Urban } from "./urban.ts";
import { worldHour, type ServerWorld } from "./world.ts";

/** The feed begins inside the ordinary body's interest ring to cover a car crossing a chunk boundary. */
const OVERLAP = 160;

/** What of a stranger a session may not be told (server/may-see.ts). */
export interface BodySight {
  hidesBody(c: Client, id: number, tick: number): boolean;
}

export class RoadLights {
  private readonly world: ServerWorld;
  private readonly game: GameServer;
  private readonly urban: Urban;
  private readonly sight: BodySight;
  private readonly eligible: Uint8Array;
  private readonly active: number[] = [];
  private gathered = -1;
  private night = false;
  private readonly ids = new Int32Array(ROAD_LIGHTS_MOST);
  private readonly ranks = new Float64Array(ROAD_LIGHTS_MOST);
  private readonly w = new BitWriter(160);
  private readonly sent = new WeakSet<Client>();
  private readonly due = new WeakMap<Client, number>();

  constructor(world: ServerWorld, game: GameServer, urban: Urban, sight: BodySight) {
    this.world = world;
    this.game = game;
    this.urban = urban;
    this.sight = sight;
    this.eligible = Uint8Array.from(world.reg.ids, id => Object.hasOwn(ROAD_LAMPS, id) ? 1 : 0);
  }

  private readonly consider = (e: number): void => {
    const ents = this.world.ents, row = ents.vrow[e]!;
    if (!this.eligible[ents.kind[e]!] || (ents.flags[e]! & (F_ALIVE | F_PROP)) !== F_ALIVE || (ents.cue[e]! & CUE_DEAD)) return;
    if (ents.vehicleEngineOn[row] && (this.night || ents.vehicleGear[row] === -1)) this.active.push(e);
  };

  /** The ordinary snapshot has gone first. A congested client can drop these lights. */
  snapshot(c: Client): void {
    const { world, game } = this, tick = world.tick;
    let next = this.due.get(c);
    if (next === undefined) {
      next = tick + (c.id % ROAD_LIGHTS_EVERY - tick % ROAD_LIGHTS_EVERY + ROAD_LIGHTS_EVERY) % ROAD_LIGHTS_EVERY;
      this.due.set(c, next);
    }
    if (tick < next) return;
    this.due.set(c, tick + ROAD_LIGHTS_EVERY);
    if (tick !== this.gathered) {
      this.gathered = tick;
      this.active.length = 0;
      // The render's dusk fade begins near 17:30 and ends near 06:30.
      const hour = worldHour(world);
      this.night = hour > 17 + 29 / 60 || hour < 6 + 31 / 60;
      this.urban.eachDriven(this.consider);
    }
    if (!this.active.length && !this.sent.has(c)) return;
    const eye = game.players.remoteEye?.(c) ?? c.body, ents = world.ents;
    const cx = Math.floor(eye.x / CHUNK_SIZE), cz = Math.floor(eye.z / CHUNK_SIZE), ring = game.opts.entityRadius;
    const reach = ROAD_LIGHTS_REACH * ROAD_LIGHTS_REACH;
    let count = 0;
    for (const e of this.active) {
      const x = ents.x[e]!, z = ents.z[e]!, dx = x - eye.x, dy = ents.y[e]! - eye.y, dz = z - eye.z;
      const distance = dx * dx + dy * dy + dz * dz;
      if (e === c.drive || distance < OVERLAP * OVERLAP || distance > reach) continue;
      // Full bodies normally cover the overlap. Cars beyond the ring take the available places first.
      const inside = Math.abs(Math.floor(x / CHUNK_SIZE) - cx) <= ring && Math.abs(Math.floor(z / CHUNK_SIZE) - cz) <= ring;
      const rank = distance + (inside ? reach : 0);
      let k = count;
      while (k > 0 && (rank < this.ranks[k - 1]! || (rank === this.ranks[k - 1] && e < this.ids[k - 1]!))) k--;
      if (k === ROAD_LIGHTS_MOST || this.sight.hidesBody(c, e, tick)) continue;
      if (count < ROAD_LIGHTS_MOST) count++;
      for (let j = count - 1; j > k; j--) {
        this.ids[j] = this.ids[j - 1]!;
        this.ranks[j] = this.ranks[j - 1]!;
      }
      this.ids[k] = e;
      this.ranks[k] = rank;
    }
    if ((!count && !this.sent.has(c)) || c.conn.admit?.(CH_UNRELIABLE) === false) return;
    const w = this.w;
    w.reset();
    w.u8(S_ROAD_LIGHTS);
    w.u32(tick);
    w.u8(count);
    for (let i = 0; i < count; i++) {
      const e = this.ids[i]!, v = ents.vrow[e]!;
      writeRoadLight(w, ents.handleOf(e), ents.kind[e]!, ents.x[e]!, ents.y[e]!, ents.z[e]!,
        ents.vehicleYaw[v]!, ents.vehiclePitch[v]!, ents.vehicleRoll[v]!, ents.vehicleGear[v] === -1);
    }
    c.conn.send(CH_UNRELIABLE, w.bytes());
    if (count) this.sent.add(c);
    else this.sent.delete(c);
  }
}
