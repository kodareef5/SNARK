// A stalled walk may use a nearby door. Sir. EE closes only doors he opened.

import { TICK_RATE } from "../shared/coords.ts";
import { outlineBox } from "../shared/world/lattice/forms.ts";
import { castWorld, HIT_STRUCTURE, HIT_TERRAIN, rayHit } from "../shared/world/ray.ts";
import { Found } from "../shared/world/structures.ts";
import type { Client } from "./game.ts";
import type { Lead } from "./led.ts";
import type { ServerWorld } from "./world.ts";

/** Metres from where a walk stalls, and from its place, within which a shut door is on its way. */
export const DOOR_ROUND = 8;
/** Times a trip uses one door, at the most. */
export const DOOR_MOST = 2;
/** A walk ends a metre short, so aim beyond the spot where the body should stand. */
const STAND = 1.3, STAND_BACK = 2.6, PAST = 2;
/** Allow time for a press to take effect. Retry a blocked close once a second. */
const USE_TICKS = 10, OPEN_TRIES = 2, SHUT_TRIES = 3, SHUT_TICKS = TICK_RATE;
/** Metres under and over the feet a door's middle may be to be on this floor. */
const UNDER = 1, OVER = 3;

/** A passage's steps: to the door, opening it, through it, shutting it. */
export const DOOR_TO = 0, DOOR_OPEN = 1, DOOR_THROUGH = 2, DOOR_SHUT = 3;
/** Why a door he opened stands open: something stood in it, or his lead ended in the doorway. */
export const LEFT_HELD = "something stands in it", LEFT_ENDED = "I was stopped in the doorway";

/** Whether `kind` is a shut door: only full upright leaves swing across a doorway. */
export function shutLeaf(reg: ServerWorld["reg"], kind: number): boolean {
  const f = reg.forms.def[kind];
  return !!f && f.layer === "leaf" && f.closes === "full" && f.plane === "upright" && reg.opens[kind] !== 0;
}

/** One door on a trip's way. */
export class Passage {
  readonly ref: number;
  /** The kind it had shut. */
  readonly shut: number;
  /** The plane normal and the approach side determine where to stand. */
  x = 0;
  y = 0;
  z = 0;
  sill = 0;
  readonly floors = new Map<number, number>();
  nx = 0;
  nz = 1;
  side = 1;
  step = DOOR_TO;
  /** He opened it and it stands open. */
  open = false;
  /** The other side was tried for a way to it. */
  flipped = false;
  /** Count retries separately when opening and closing. */
  tries = 0;
  wake = 0;

  constructor(ref: number, shut: number) {
    this.ref = ref;
    this.shut = shut;
  }
}

/** What a passage asks of the lead it is on (server/led.ts). */
export interface DoorLegs {
  /** Walks to within a metre of (x, z). "" or why not. */
  walk(l: Lead, x: number, z: number): string;
  /** Stands where it is and looks at a point. */
  look(l: Lead, x: number, y: number, z: number): void;
  use(c: Client, ref: number, kind: number, done: () => void): void;
  /** The passage is over, through the door or not: the trip goes on from here. */
  done(l: Lead): void;
  /** A door he opened is left open, and why. */
  left(l: Lead, why: string): void;
}

export interface DoorRights {
  /** Whether `c` may swing the door at `ref` by right, with no PIN (Build.mayPass). */
  mayPass(c: Client, ref: number): boolean;
}

export class LedDoors {
  /** After `begin` found none: a shut door stood on the way that is not the player's to swing. */
  barred = false;
  private readonly world: ServerWorld;
  private readonly rights: DoorRights;
  private readonly legs: DoorLegs;
  private readonly found = new Found(64);
  private readonly at = { x: 0, y: 0, z: 0, sill: 0 };

  constructor(world: ServerWorld, rights: DoorRights, legs: DoorLegs) {
    this.world = world;
    this.rights = rights;
    this.legs = legs;
  }

  /** Approach a usable door if one is nearby. */
  begin(l: Lead): boolean {
    const p = this.find(l);
    if (!p) return false;
    const { ents } = this.world, e = l.e, ref = p.ref;
    // Near the goal, approach from outside its room.
    const body = (ents.x[e]! - p.x) * p.nx + (ents.z[e]! - p.z) * p.nz, place = (l.gx - p.x) * p.nx + (l.gz - p.z) * p.nz;
    p.side = (Math.hypot(l.gx - p.x, l.gz - p.z) <= DOOR_ROUND ? place < 0 : body >= 0) ? 1 : -1;
    l.door = p;
    l.doorUses.set(ref, (l.doorUses.get(ref) ?? 0) + 1);
    this.to(l, p);
    return true;
  }

  /** A leg of the passage arrived: at the door he opens it, and past it he shuts it. */
  arrived(l: Lead): void {
    const p = l.door!;
    this.knock(l, p, p.step === DOOR_TO ? DOOR_OPEN : DOOR_SHUT);
  }

  /** A leg of the passage found no way, or stalled. */
  stuck(l: Lead): void {
    const p = l.door!;
    // No way through it: he shuts it from where he stands.
    if (p.step === DOOR_THROUGH) return this.knock(l, p, DOOR_SHUT);
    if (p.step !== DOOR_TO) return;
    if (p.flipped || p.tries > 0) return this.over(l);
    // No way to that side of it: the other.
    p.flipped = true;
    p.side = -p.side;
    this.to(l, p);
  }

  /** Wait for a press to take effect before retrying. */
  turn(l: Lead, tick: number): void {
    const p = l.door!;
    if (p.step !== DOOR_SHUT && !this.supported(l, p)) return this.knock(l, p, DOOR_SHUT);
    if (tick < p.wake || (p.step !== DOOR_OPEN && p.step !== DOOR_SHUT)) return;
    const t = this.world.structs.chunks[p.ref >>> 16], slot = p.ref & 0xffff, kind = t && slot < t.high ? t.kind[slot]! : 0;
    // A replacement piece can reuse this slot.
    if (kind !== p.shut && kind !== this.world.reg.opens[p.shut]) return this.over(l);
    if (p.step === DOOR_OPEN) {
      if (kind !== p.shut) {
        p.step = DOOR_THROUGH;
        if (this.legs.walk(l, p.x - p.nx * p.side * PAST, p.z - p.nz * p.side * PAST) !== "") this.knock(l, p, DOOR_SHUT);
      } else if (p.tries >= OPEN_TRIES) this.over(l);
      // From further back the leaf swings clear of him, and his look meets it.
      else this.to(l, p);
      return;
    }
    if (kind === p.shut) return this.over(l);
    if (p.tries < SHUT_TRIES) return this.knock(l, p, DOOR_SHUT);
    this.legs.left(l, LEFT_HELD);
    this.over(l);
  }

  /** The lead ended on a passage: a door he opened and could not shut is told. */
  ended(l: Lead): void {
    const p = l.door;
    l.door = null;
    if (p?.open && this.world.structs.chunks[p.ref >>> 16]?.kind[p.ref & 0xffff] === this.world.reg.opens[p.shut]) this.legs.left(l, LEFT_ENDED);
  }

  private over(l: Lead): void {
    l.door = null;
    this.legs.done(l);
  }

  private to(l: Lead, p: Passage): void {
    const d = p.tries > 0 ? STAND_BACK : STAND;
    p.step = DOOR_TO;
    if (this.legs.walk(l, p.x + p.nx * p.side * d, p.z + p.nz * p.side * d) !== "") this.over(l);
  }

  /** Aim at the leaf as it stands now. */
  private knock(l: Lead, p: Passage, step: number): void {
    const t = this.world.structs.chunks[p.ref >>> 16], slot = p.ref & 0xffff, kind = t && slot < t.high ? t.kind[slot]! : 0;
    if (step === DOOR_OPEN && !this.supported(l, p)) return this.over(l);
    if (step === DOOR_SHUT && p.step !== DOOR_SHUT) p.tries = 0;
    p.step = step;
    p.tries++;
    p.wake = this.world.tick + (step === DOOR_SHUT && p.tries > 1 ? SHUT_TICKS : USE_TICKS);
    if (step === DOOR_SHUT && (!p.open || kind === p.shut)) return this.over(l);
    if (kind !== (step === DOOR_OPEN ? p.shut : this.world.reg.opens[p.shut])) return;
    this.middle(p.ref, kind);
    this.legs.look(l, this.at.x, this.at.y, this.at.z);
    this.legs.use(l.c, p.ref, kind, () => { p.open = step === DOOR_OPEN; });
  }

  /** Of the usable doors near the body or goal, choose the shortest detour. */
  private find(l: Lead): Passage | null {
    const { ents, structs } = this.world, e = l.e, found = this.found;
    const bx = ents.x[e]!, by = ents.y[e]!, bz = ents.z[e]!;
    let best: Passage | null = null, least = Infinity;
    this.barred = false;
    for (let k = 0; k < 2; k++) {
      const cx = k === 0 ? bx : l.gx, cz = k === 0 ? bz : l.gz;
      const n = structs.query(cx - DOOR_ROUND, cz - DOOR_ROUND, cx + DOOR_ROUND, cz + DOOR_ROUND, found, by - UNDER, by + OVER);
      for (let i = 0; i < n; i++) {
        const ref = found.refs[i]!, t = structs.chunks[ref >>> 16]!, slot = ref & 0xffff;
        if (!shutLeaf(this.world.reg, t.kind[slot]!) || t.y[slot]! < by - UNDER || t.y[slot]! > by + OVER) continue;
        const x = t.x[slot]!, z = t.z[slot]!;
        if (Math.hypot(x - cx, z - cz) > DOOR_ROUND || (l.doorUses.get(ref) ?? 0) >= DOOR_MOST) continue;
        if (!this.rights.mayPass(l.c, ref)) {
          this.barred = true;
          continue;
        }
        this.middle(ref, t.kind[slot]!);
        const dx = this.at.x - bx, dz = this.at.z - bz, dy = this.at.y - by - 1;
        const gx = l.gx - this.at.x, gz = l.gz - this.at.z;
        const angle = t.yaw[slot]! * (2 * Math.PI / 65536), nx = Math.sin(angle), nz = Math.cos(angle);
        const d = Math.hypot(dx, dy, dz);
        let way = d + Math.hypot(gx, gz);
        // In a vestibule prefer the exit over walking back through the entrance.
        if ((dx * nx + dz * nz) * (gx * nx + gz * nz) < 0) way += DOOR_ROUND;
        if (way >= least) continue;
        // The outer door may still be behind an inner wall.
        if (d > .1 && castWorld(this.world, bx, by + 1, bz, dx / d, dy / d, dz / d, d, true) === HIT_STRUCTURE && rayHit.ref !== ref) way += DOOR_ROUND;
        if (way >= least) continue;
        const p = new Passage(ref, t.kind[slot]!);
        p.x = this.at.x;
        p.y = this.at.y;
        p.z = this.at.z;
        p.sill = this.at.sill;
        p.nx = nx;
        p.nz = nz;
        if (this.footing(l, p)) (best = p), (least = way);
      }
    }
    return best;
  }

  /** Probe again only if a floor on this short crossing changed. */
  private supported(l: Lead, p: Passage): boolean {
    for (const [ref, mod] of p.floors) {
      const t = this.world.structs.chunks[ref >>> 16], s = ref & 65535;
      if (!t?.kind[s] || t.mod[s] !== mod) return this.footing(l, p);
    }
    return true;
  }

  /** Follow both sides out from the sill in quarter-metre steps, including a stair descending from it. */
  private footing(l: Lead, p: Passage): boolean {
    const { reg, ents, structs } = this.world;
    const body = reg.tamedMove[ents.kind[l.e]!]!, step = body.stepUp + .05;
    p.floors.clear();
    for (let side = -1; side <= 1; side += 2) {
      let y = p.sill;
      for (let d = .25; d <= PAST; d += .25) {
        const hit = castWorld(this.world, p.x + p.nx * side * d, y + step, p.z + p.nz * side * d, 0, -1, 0, 2 * step, true, p.ref);
        if ((hit !== HIT_TERRAIN && hit !== HIT_STRUCTURE) || !rayHit.t || rayHit.ny < body.slopeCos) return false;
        y += step - rayHit.t;
        if (hit === HIT_STRUCTURE) p.floors.set(rayHit.ref, structs.chunks[rayHit.ref >>> 16]!.mod[rayHit.ref & 65535]!);
      }
    }
    return true;
  }

  /** The open leaf has moved around its hinge. */
  private middle(ref: number, kind: number): void {
    const t = this.world.structs.chunks[ref >>> 16]!, slot = ref & 0xffff, f = this.world.reg.forms.def[kind], at = this.at;
    at.x = t.x[slot]!;
    at.y = t.y[slot]!;
    at.z = t.z[slot]!;
    if (!f) return;
    const [u0, v0, u1, v1] = outlineBox(f), along = (u0 + u1) / 2, off = f.off ?? 0;
    const lx = (f.plane === "across" ? off : along) - f.at[0], lz = (f.plane === "across" ? along : off) - f.at[2];
    const yaw = (t.yaw[slot]! / 65536) * 2 * Math.PI, c = Math.cos(yaw), s = Math.sin(yaw);
    at.x += lx * c + lz * s;
    at.sill = at.y + v0 - f.at[1];
    at.y += (v0 + v1) / 2 - f.at[1];
    at.z += -lx * s + lz * c;
  }
}
