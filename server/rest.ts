// A bed holds one resting survivor. The sleep clip places their head toward the pillow.
import { Pose, sampleClip } from "../shared/anim/clip.ts";
import { CHAINS, EMOTE_NUMBER, type ChainFamily } from "../shared/anim/emotes.ts";
import { B_FOOT_L, B_FOOT_R, B_HEAD, B_HIPS, HUMAN, HUMAN_BONES } from "../shared/anim/human.ts";
import { EMOTE_START_SHIFT } from "../shared/anim/pose.ts";
import { Solved, solve } from "../shared/anim/skeleton.ts";
import type { StructureDef } from "../shared/content/defs.ts";
import { TAU } from "../shared/math/scalar.ts";
import { RESULT_BUSY, RESULT_DENIED, RESULT_INVALID, RESULT_OBSTRUCTED, RESULT_OK } from "../shared/net/protocol.ts";
import { MF_DOWN, MF_OUT, STANCE_STAND } from "../shared/sim/character.ts";
import { F_ALIVE, F_GROUNDED } from "../shared/sim/entities.ts";
import { groundUnder, stepOnto } from "../shared/world/collide.ts";
import type { Emotes } from "./emote.ts";
import type { Client } from "./game.ts";
import { Seating } from "./seating.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { ServerWorld } from "./world.ts";

interface Spot { x: number; y: number; z: number }
interface Occupant {
  client: Client;
  bed: EntityRecord;
  ref: number;
  kind: number;
  gen: number;
  family: ChainFamily;
  anchor: Spot;
  start: Spot;
  exit: Spot;
  top: number;
  last: Spot;
}

export class BedRest {
  private readonly sleepers = new Map<number, Occupant>();
  private readonly beds = new Map<number, number>();
  private readonly pose = new Pose(HUMAN_BONES);
  private readonly solved = new Solved(HUMAN_BONES);
  private readonly seating: Seating;
  private readonly world: ServerWorld;
  private readonly emotes: Emotes;

  constructor(world: ServerWorld, emotes: Emotes, records: Records) {
    this.world = world;
    this.emotes = emotes;
    this.seating = new Seating(world, records);
  }

  enter(c: Client, ref: number, bed: EntityRecord, sit: boolean): number {
    const world = this.world, ents = world.ents, e = c.ent;
    if (this.beds.has(ref) || this.sleepers.has(e)) return RESULT_BUSY;
    const t = world.structs.chunks[Math.floor(ref / 65536)]!, i = ref & 65535, kind = t.kind[i]!;
    const def = world.reg.defs[kind] as StructureDef, rest = def.rest;
    const hold = world.anim.emotes[EMOTE_NUMBER.get(sit ? "edge_idle" : "rest_sleep")!];
    if (!rest || !hold || (sit && !def.sitEdge)) return RESULT_INVALID;
    if (ents.stance[e] !== STANCE_STAND || (ents.mflags[e]! & (MF_DOWN | MF_OUT)) !== 0 || c.drive >= 0) return RESULT_DENIED;
    sampleClip(hold, 0, this.pose);
    solve(HUMAN, this.pose, this.solved);
    const p = this.solved.pos, family = sit ? "edge" : "rest";
    const fx = (p[B_FOOT_L * 3]! + p[B_FOOT_R * 3]!) / 2, fz = (p[B_FOOT_L * 3 + 2]! + p[B_FOOT_R * 3 + 2]!) / 2;
    const hx = p[B_HEAD * 3]!, hz = p[B_HEAD * 3 + 2]!;
    const mx = sit ? p[B_HIPS * 3]! : (hx + fx) / 2, mz = sit ? p[B_HIPS * 3 + 2]! : (hz + fz) / 2;
    const turn = t.yaw[i]! * TAU / 65536, co = Math.cos(turn), si = Math.sin(turn);
    const here = { x: ents.x[e]!, y: ents.y[e]!, z: ents.z[e]! }, bedX = t.x[i]!, bedY = t.y[i]!, bedZ = t.z[i]!;
    const side = (here.x - bedX) * co - (here.z - bedZ) * si < 0 ? -1 : 1;
    const move = world.reg.move[c.kind]!;
    for (const sign of [side, -side]) {
      const across = sign * (def.half[0] + move.radius + .18);
      const x = bedX + co * across, z = bedZ - si * across;
      const base = bedY - def.half[1], ground = groundUnder(world.hf, x, z, move.radius);
      const floor = stepOnto(world, x, z, base - .42, base + .35, move.radius, move.height, move.slopeCos);
      const exit = { x, y: Number.isFinite(floor) ? Math.max(ground, floor) : ground, z };
      if (Math.abs(exit.y - base) > .42 || !this.clear(c, exit)) continue;
      const yaw = Math.round((turn + (sit ? sign * Math.PI / 2 : -Math.atan2(hx - fx, hz - fz))) * 65536 / TAU) & 65535;
      const a = yaw * TAU / 65536, ca = Math.cos(a), sa = Math.sin(a);
      const hipX = rest[0] + (sit ? sign * def.sitEdge! : 0);
      const anchor = {
        x: bedX + co * hipX + si * rest[2] - ca * mx - sa * mz,
        y: sit ? exit.y : bedY + rest[1],
        z: bedZ - si * hipX + co * rest[2] + sa * mx - ca * mz,
      };
      if (!this.clear(c, anchor, sit ? ref : -1)) continue;
      const onBed = !sit && Math.abs(here.y - anchor.y) < .10 && Math.hypot(here.x - anchor.x, here.z - anchor.z) < def.half[0];
      const start = onBed ? here : exit, stepY = Math.max(here.y, start.y) + .012;
      if (!this.seating.corridor({ ...here, y: stepY }, { ...start, y: stepY }, c.pid, [c.pid])) continue;
      const levels = sit ? [exit.y] : [anchor.y + .012, bedY + def.half[1] + .012];
      for (const top of levels) {
        let open = true;
        for (let k = 1; open && k < 20; k++) open = this.clear(c, crossing(exit, anchor, top, k / 20), sit ? ref : -1);
        if (!open) continue;
        if (!this.emotes.beginChain(e, family, yaw)) return RESULT_DENIED;
        this.beds.set(ref, e);
        this.sleepers.set(e, { client: c, bed, ref, kind, gen: ents.gen[e]!, family, anchor, start, exit, top, last: start });
        this.stand(e, start);
        world.history.discontinuity(e);
        return RESULT_OK;
      }
    }
    return RESULT_OBSTRUCTED;
  }

  step(): void {
    const ents = this.world.ents;
    for (const [e, p] of this.sleepers) {
      const same = ents.gen[e] === p.gen && p.client.ent === e;
      const active = same && (ents.flags[e]! & F_ALIVE) !== 0 && (ents.mflags[e]! & (MF_DOWN | MF_OUT)) === 0;
      const t = this.world.structs.chunks[Math.floor(p.ref / 65536)];
      const supported = p.bed.at === p.ref && t?.kind[p.ref & 65535] === p.kind && Math.hypot(ents.x[e]! - p.last.x, ents.y[e]! - p.last.y, ents.z[e]! - p.last.z) < .18;
      if (active && supported && !p.client.closed && this.emotes.chainOf(e) === p.family) {
        const n = this.emotes.playingOf(e);
        if (CHAINS[p.family].holds.includes(n)) {
          if ((ents.flags[e]! & F_GROUNDED) !== 0) continue;
        } else {
          const start = (ents.emote[e]! >>> EMOTE_START_SHIFT) & 65535;
          const elapsed = (this.world.tick - start) & 65535;
          const fraction = Math.min(1, elapsed / Math.max(1, this.world.anim.emotes[n]!.frames - 1));
          const entering = n === CHAINS[p.family].enter;
          const point = crossing(entering ? p.start : p.exit, p.anchor, p.top, entering ? fraction : 1 - fraction);
          if (this.clear(p.client, point, p.family === "edge" ? p.ref : -1)) {
            this.stand(e, point);
            p.last = point;
            continue;
          }
        }
      }
      this.beds.delete(p.ref);
      this.sleepers.delete(e);
      if (ents.gen[e] === p.gen && this.emotes.chainOf(e) === p.family) this.emotes.stop(e);
    }
  }

  private clear(c: Client, p: Spot, supportingBed = -1): boolean {
    const world = this.world, move = world.reg.move[c.kind]!;
    return this.seating.free(p, c.pid, [c.pid], 0, undefined, -1, supportingBed) && !world.unloaded?.meets(p.x, p.y, p.z, move.radius, move.height);
  }

  private stand(e: number, p: Spot): void {
    const ents = this.world.ents;
    ents.setPosition(e, p.x, p.y, p.z);
    ents.flags[e] = ents.flags[e]! | F_GROUNDED;
    ents.vx[e] = ents.vy[e] = ents.vz[e] = 0;
  }
}

/** The body clears the side before moving over the bedding. Leaving retraces the same route. */
function crossing(floor: Spot, mattress: Spot, top: number, t: number): Spot {
  const ease = (v: number): number => { const u = Math.max(0, Math.min(1, v)); return u * u * (3 - 2 * u); };
  const across = ease((t - .28) / .46);
  return {
    x: floor.x + (mattress.x - floor.x) * across,
    y: floor.y + (top - floor.y) * ease(t / .30) + (mattress.y - top) * ease((t - .72) / .28),
    z: floor.z + (mattress.z - floor.z) * across,
  };
}
