import { Neighbours, places } from "../contacts.ts";
import { preferences } from "../guide.ts";
// Danger is what can hurt him now. He breaks contact and works elsewhere: he never stands and waits it out.

import type { Behavior } from "../../behavior.ts";
import { CHOOSE_TRAVEL } from "../../../shared/net/protocol.ts";
import type { Beds } from "../../beds.ts";
import type { Led } from "../../led.ts";
import type { Records } from "../../records.ts";
import type { Client } from "../../game.ts";
import type { ServerWorld } from "../../world.ts";
import type { EeState } from "../ee.ts";
import type { Jobs } from "../jobs.ts";
import { Watch, barrier, covered, hidingPlace } from "../senses.ts";
import type { Spot } from "./land.ts";
import type { Tune } from "./tune.ts";

export interface DangerContext {
  readonly world: ServerWorld;
  readonly beds: Beds;
  readonly led: Led;
  readonly records: Records;
  readonly behavior: Behavior;
  readonly jobs: Jobs;
  readonly tune: Tune;
  visible(c: Client, e: number): boolean;
  pvp(): boolean;
  /** An animal that is no threat although it would have him: one that stands in a pen of his (trap.ts). */
  spared?(c: Client, e: number): boolean;
}

export interface Refuge extends Spot {
  y: number;
}

/** Metres from the map's edge he runs to at the nearest. */
const EDGE = 4;
const TAU = Math.PI * 2;

export class Danger {
  private readonly ctx: DangerContext;
  readonly people: Neighbours;
  private readonly watches = new WeakMap<Client, Watch>();

  constructor(ctx: DangerContext) {
    this.ctx = ctx;
    this.people = new Neighbours(ctx);
  }

  private watch(c: Client): Watch {
    let w = this.watches.get(c);
    if (!w) this.watches.set(c, w = new Watch());
    return w;
  }

  /** The last visible position, never a lookup in the world. */
  sighting(c: Client, pid: number) {
    return this.watches.get(c)?.sighting(pid, this.ctx.world.tick);
  }

  /** What threatens him now, by sight: a hunter within its own range of him, or anything that has him as its prey. */
  scan(c: Client): (Spot & { wild?: number }) | null {
    return c.ent < 0 ? null : this.watch(c).scan({ world: this.ctx.world, mind: this.ctx.behavior, visible: this.ctx.visible, pvp: this.ctx.pvp, spared: this.ctx.spared }, c);
  }

  /** A blow landed from `from`. It counts as a threat there even unseen. */
  hit(c: Client, from: Spot): void {
    this.watch(c).hit(from, this.ctx.world.tick);
  }

  /** The ranges of the threats he remembers: the walker keeps his ways out of them (`Led.threats`). */
  ranges(c: Client): readonly { x: number; z: number; radius: number }[] {
    const known = this.watches.get(c)?.ranges(this.ctx.world.tick) ?? [];
    const me = this.ctx.records.byPid.get(c.pid);
    const avoid = me && preferences.list(me).find(p => p.map === this.ctx.world.mapHash)?.avoid;
    const visits = me ? places(me, this.ctx.world.mapHash, this.ctx.world.tick) : [];
    return avoid?.length || visits.length ? [...known, ...avoid ?? [], ...visits] : known;
  }

  /** Whether (x, z) lies inside the range of a threat he remembers. */
  inside(c: Client, x: number, z: number): boolean {
    return this.ranges(c).some(t => Math.hypot(x - t.x, z - t.z) < t.radius);
  }

  /** Whether the straight leg from (ax, az) to (x, z) passes a threat he knows of. */
  unsafe(c: Client, ax: number, az: number, x: number, z: number, escaping = false): boolean {
    if (c.ent < 0 || this.watch(c).unsafe(ax, az, x, z, this.ctx.world.tick, escaping)) return true;
    const { world, records } = this.ctx, me = records.byPid.get(c.pid);
    return !!me && places(me, world.mapHash, world.tick).some(p => {
      const d = Math.hypot(x - p.x, z - p.z);
      return d < p.radius && !(escaping && d > Math.hypot(ax - p.x, az - p.z));
    });
  }

  /**
   * Where he runs from a threat at `from`: his own box when a wall stands between it and the threat, cover behind
   * something solid, else the heading that leads away with the most room. A later `turn` tries the next heading.
   */
  refuge(c: Client, st: EeState, from: Spot, turn: number): Refuge {
    const { world, jobs } = this.ctx, { hf, ents } = world, e = c.ent;
    const x = ents.x[e]!, z = ents.z[e]!, watch = this.watch(c);
    const AWAY = this.ctx.tune.FleeMetres, ROOM = this.ctx.tune.FleeRoomMetres;
    const dx = x - from.x, dz = z - from.z, gap = Math.hypot(dx, dz);
    const yaw = gap < 0.1 ? ents.yaw[e]! * TAU / 65536 : Math.atan2(dx, dz);
    const safe = (p: Spot) => !watch.unsafe(x, z, p.x, p.z, world.tick, true);
    // Never run back through the threat, even when home lies on that side.
    const away = (p: Spot) => (p.x - x) * dx + (p.z - z) * dz >= -0.45 * gap * Math.hypot(p.x - x, p.z - z);
    if (!turn) {
      for (const box of jobs.stores.list(c, st.home || st.anchored ? { x: st.homeX, z: st.homeZ } : { x, z })) {
        const y = box.y - world.reg.halfY[box.kind]!, d = Math.hypot(box.x - x, box.z - z);
        if (d > 2 && d <= this.ctx.tune.RefugeMetres && away(box) && safe(box) && covered(world, from, box, y, box.at)) return { x: box.x, y, z: box.z };
      }
      for (const landing of this.ctx.led.stairs(c, 24)) {
        if (away(landing) && safe(landing.entry) && safe(landing)) return landing;
      }
      const me = this.ctx.records.byPid.get(c.pid);
      let nearest: Refuge | undefined, best = this.ctx.tune.RefugeMetres;
      if (me) for (const bed of this.ctx.beds.places(me, CHOOSE_TRAVEL)) {
        const d = Math.hypot(bed.x - x, bed.z - z);
        if (bed.ref < 0 || d < 2 || d > best || !away(bed) || !safe(bed) || this.inside(c, bed.x, bed.z)) continue;
        nearest = bed;
        best = d;
      }
      if (nearest) return nearest;
      const hidden = hidingPlace(world, watch, { x, z }, from, yaw);
      if (hidden) return { ...hidden, y: NaN };
    }
    const within = (v: number, most: number): number => Math.max(EDGE, Math.min(most - EDGE, v));
    const turns = [0, 1, -1, 2, -2];
    let best: Refuge | null = null, longest = -1;
    for (let i = turn % turns.length; i < turns.length; i++) {
      const a = yaw + turns[i]! * TAU / 8;
      const tx = within(x + Math.sin(a) * AWAY, hf.sizeX), tz = within(z + Math.cos(a) * AWAY, hf.sizeZ);
      const out = { x: tx, y: NaN, z: tz }, ground = hf.heightAt(tx, tz);
      const dry = ground >= hf.waterTop(tx, ground, tz), clear = safe(out);
      const room = Math.min(Math.hypot(x - tx, z - tz), barrier(world, { x, z }, out));
      if (clear && dry && room >= ROOM) return out;
      // In a tight spot prefer a way without another hunter, then dry ground, then room to run.
      const score = room + (clear ? 2 * AWAY : 0) + (dry ? AWAY : 0);
      if (score > longest) (best = out), (longest = score);
    }
    return best!;
  }
}
