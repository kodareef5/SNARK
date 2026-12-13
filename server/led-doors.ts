// A led body's passage through a shut door on its way: it stands clear of the swing, opens the door, goes through and
// shuts it behind. Sir. EE closes only doors he opened.

import { CHUNK_SIZE, TICK_RATE } from "../shared/coords.ts";
import { stanceEye } from "../shared/sim/character.ts";
import { F_ALIVE } from "../shared/sim/entities.ts";
import { capsuleFree, capsuleKind } from "../shared/world/collide.ts";
import { frame, frameOf } from "../shared/world/frame.ts";
import { outlineBox } from "../shared/world/lattice/forms.ts";
import { castWorld, HIT_STRUCTURE, HIT_TERRAIN, rayBox, rayHit } from "../shared/world/ray.ts";
import type { Client } from "./game.ts";
import type { Lead } from "./led.ts";
import type { ServerWorld } from "./world.ts";

/** Times a trip uses one door, at the most. */
export const DOOR_MOST = 2;
/** Metres from a door's plane he stands to open it: the nearest the open leaf keeps CLEAR of. A later try stands further out. */
const STANDS = [1.3, 1.8, 2.4];
/** Metres past the plane he goes before he shuts it: the furthest with room to stand. */
const PASTS = [2, 1.5, 1.1];
/** Metres to each side of a door on which its floor is followed. */
const FLOOR = 2;
/** Metres a standing place keeps from where a leaf will swing; and from a leaf he swings where he already stands. */
const CLEAR = 0.5, CLEAR_HERE = 0.1;
/** He is before a doorway within this far of its middle line and at least this far from its plane. */
const BESIDE = 0.4, FRONT = 0.7;
/** A use reaches this far from the eye (server/containers.ts REACH), less a margin. */
const REACH = 3.4;
/** Allow time for a press to take effect. Retry a blocked close once a second. */
const USE_TICKS = 10, OPEN_TRIES = 3, SHUT_TRIES = 3, SHUT_TICKS = TICK_RATE;
/** Times he moves to where he can shut it: out of the doorway, or to where his look meets the leaf. */
const MOVES = 2;
/** Along a leaf's length, as shares of its half length, where a look may meet it. */
const ALONG = [0, 0.6, -0.6, 0.9, -0.9];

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
  /** The middle of the doorway, its sill, the plane's normal, and the side of the plane he came from (1 or -1). */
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
  /** Presses at this step, and places stood at to open it. */
  tries = 0;
  stands = 0;
  /** Times he moved to shut it. */
  moves = 0;
  /** He came to the place past it. */
  past = false;
  wake = 0;

  constructor(ref: number, shut: number) {
    this.ref = ref;
    this.shut = shut;
  }
}

/** What a passage asks of the lead it is on (server/led.ts). */
export interface DoorLegs {
  /** Walks straight to (x, z), by the `via` points (x, z pairs) where given. "" or why not. */
  walk(l: Lead, x: number, z: number, via?: readonly number[]): string;
  /** Stands where it is and looks at a point. */
  look(l: Lead, x: number, y: number, z: number): void;
  use(c: Client, ref: number, kind: number, done: () => void): void;
  /** The passage at door `ref` is over: the trip goes on from here. `through` is whether he is past the door. */
  done(l: Lead, ref: number, through: boolean): void;
  /** A door he opened is left open, and why. */
  left(l: Lead, why: string): void;
}

export interface DoorRights {
  /** Whether `c` may swing the door at `ref` by right, with no PIN (Build.mayPass). */
  mayPass(c: Client, ref: number): boolean;
}

export class LedDoors {
  private readonly world: ServerWorld;
  private readonly rights: DoorRights;
  private readonly legs: DoorLegs;
  private readonly at = { x: 0, y: 0, z: 0, sill: 0 };

  constructor(world: ServerWorld, rights: DoorRights, legs: DoorLegs) {
    this.world = world;
    this.rights = rights;
    this.legs = legs;
  }

  /**
   * The passage through the shut door `ref` begins from the side `l` stands on. False where there is none to make: the
   * door is shut no more, is not his to open, or has no floor on both sides.
   */
  enter(l: Lead, ref: number): boolean {
    const { ents, structs, reg } = this.world, e = l.e;
    const t = structs.chunks[ref >>> 16], slot = ref & 0xffff;
    if (!t || slot >= t.high || !shutLeaf(reg, t.kind[slot]!) || !this.rights.mayPass(l.c, ref)) return false;
    const kind = t.kind[slot]!, p = new Passage(ref, kind), angle = t.yaw[slot]! * (2 * Math.PI / 65536);
    this.middle(ref, kind);
    p.x = this.at.x;
    p.y = this.at.y;
    p.z = this.at.z;
    p.sill = this.at.sill;
    p.nx = Math.sin(angle);
    p.nz = Math.cos(angle);
    if (!this.footing(l, p)) return false;
    p.side = this.off(l, p) >= 0 ? 1 : -1;
    l.door = p;
    // Where he stands may do: before the doorway, where the leaf swings clear of him and his look meets it.
    if (this.before(l, p) && this.clear(l, p, reg.opens[kind]!, ents.x[e]!, ents.z[e]!, CLEAR_HERE) && this.aim(l, ref, kind)) this.knock(l, p, DOOR_OPEN);
    else if (!this.approach(l, p)) {
      l.door = null;
      return false;
    }
    l.doorUses.set(ref, (l.doorUses.get(ref) ?? 0) + 1);
    return true;
  }

  /** A leg of the passage arrived: at the door he opens it, and past it he shuts it. */
  arrived(l: Lead): void {
    const p = l.door!;
    if (p.step === DOOR_TO) return this.knock(l, p, DOOR_OPEN);
    if (p.step !== DOOR_THROUGH) return;
    if (p.moves === 0) p.past = true;
    this.knock(l, p, DOOR_SHUT);
  }

  /** A leg of the passage found no way, or was stopped. */
  stuck(l: Lead): void {
    const p = l.door!, { ents } = this.world, e = l.e;
    // Stopped on the way through or out of the doorway: he shuts it from where he can.
    if (p.step === DOOR_THROUGH) return this.knock(l, p, DOOR_SHUT);
    if (p.step !== DOOR_TO) return;
    // Stopped short of where he meant to stand: from here, where that will do.
    if (this.before(l, p) && this.clear(l, p, this.world.reg.opens[p.shut]!, ents.x[e]!, ents.z[e]!, CLEAR_HERE) && this.aim(l, p.ref, p.shut)) return this.knock(l, p, DOOR_OPEN);
    this.over(l);
  }

  /** Wait for a press to take effect before retrying. */
  turn(l: Lead, tick: number): void {
    const p = l.door!;
    if (p.step !== DOOR_SHUT && !this.supported(l, p)) return this.knock(l, p, DOOR_SHUT);
    if (tick < p.wake || (p.step !== DOOR_OPEN && p.step !== DOOR_SHUT)) return;
    const kind = this.kindAt(p.ref);
    // A replacement piece can reuse this slot.
    if (kind !== p.shut && kind !== this.world.reg.opens[p.shut]) return this.over(l);
    if (p.step === DOOR_OPEN) {
      if (kind !== p.shut) return this.through(l, p);
      if (p.tries >= OPEN_TRIES) return this.over(l);
      // From further out the leaf swings clear of him, and his look meets it.
      if (!this.approach(l, p)) this.over(l);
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
    if (p?.open && this.kindAt(p.ref) === this.world.reg.opens[p.shut]) this.legs.left(l, LEFT_ENDED);
  }

  private over(l: Lead): void {
    const p = l.door!;
    l.door = null;
    this.legs.done(l, p.ref, this.off(l, p) * p.side < -FRONT);
  }

  private kindAt(ref: number): number {
    const t = this.world.structs.chunks[ref >>> 16], slot = ref & 0xffff;
    return t && slot < t.high ? t.kind[slot]! : 0;
  }

  /** Metres `l` stands from the door's plane, by its normal. */
  private off(l: Lead, p: Passage): number {
    const { ents } = this.world;
    return (ents.x[l.e]! - p.x) * p.nx + (ents.z[l.e]! - p.z) * p.nz;
  }

  /** Whether `l` stands before the doorway on the side he came from: near its middle line, off its plane. An open leaf is then not between him and the doorway. */
  private before(l: Lead, p: Passage): boolean {
    const { ents } = this.world, dx = ents.x[l.e]! - p.x, dz = ents.z[l.e]! - p.z;
    return Math.abs(dx * p.nz - dz * p.nx) <= BESIDE && (dx * p.nx + dz * p.nz) * p.side >= FRONT;
  }

  /** Walks to where he opens it from: on the doorway's middle line, out of the leaf's swing. False where he cannot set out. */
  private approach(l: Lead, p: Passage): boolean {
    const open = this.world.reg.opens[p.shut]!;
    let d = STANDS[STANDS.length - 1]!;
    for (let i = Math.min(p.stands, STANDS.length - 1); i < STANDS.length; i++) {
      d = STANDS[i]!;
      if (this.clear(l, p, open, p.x + p.nx * p.side * d, p.z + p.nz * p.side * d, CLEAR)) break;
    }
    p.stands++;
    p.step = DOOR_TO;
    return this.legs.walk(l, p.x + p.nx * p.side * d, p.z + p.nz * p.side * d) === "";
  }

  /** It stands open: through the middle of the doorway to a place past it. */
  private through(l: Lead, p: Passage): void {
    const world = this.world, { ents, reg } = world, body = reg.tamedMove[ents.kind[l.e]!]!;
    let d = PASTS[PASTS.length - 1]!;
    for (const far of PASTS) {
      if (!capsuleFree(world, p.x - p.nx * p.side * far, p.sill + body.stepUp, p.z - p.nz * p.side * far, body.radius, body.height)) continue;
      d = far;
      break;
    }
    p.step = DOOR_THROUGH;
    // By a point before the doorway, so that he goes through its middle.
    const via = [p.x + p.nx * p.side * FRONT, p.z + p.nz * p.side * FRONT];
    if (this.legs.walk(l, p.x - p.nx * p.side * d, p.z - p.nz * p.side * d, via) !== "") this.knock(l, p, DOOR_SHUT);
  }

  /** Whether `l`'s body at (x, z) stays `by` metres out of where the door's piece stands as `kind`. */
  private clear(l: Lead, p: Passage, kind: number, x: number, z: number, by: number): boolean {
    const { ents, reg, structs } = this.world, t = structs.chunks[p.ref >>> 16]!, slot = p.ref & 0xffff;
    const body = reg.tamedMove[ents.kind[l.e]!]!;
    return !capsuleKind(reg.parts, kind, t.x[slot]!, t.y[slot]!, t.z[slot]!, t.yaw[slot]!, t.twAt(slot), x, ents.y[l.e]!, z, body.radius, body.height, -by);
  }

  /** Presses use on the leaf as it stands now: to open it, or to shut it once he is out of its way. */
  private knock(l: Lead, p: Passage, step: number): void {
    const { reg, tick, ents } = this.world, kind = this.kindAt(p.ref);
    if (step === DOOR_OPEN && !this.supported(l, p)) return this.over(l);
    if (step === DOOR_SHUT && p.step !== DOOR_SHUT) p.tries = 0;
    p.step = step;
    if (step === DOOR_SHUT && (!p.open || kind === p.shut)) return this.over(l);
    p.wake = tick + (step === DOOR_SHUT && p.tries > 0 ? SHUT_TICKS : USE_TICKS);
    if (kind !== (step === DOOR_OPEN ? p.shut : reg.opens[p.shut])) {
      p.tries++;
      return;
    }
    const seen = this.aim(l, p.ref, kind);
    // A swing shut on his own body is refused, and so is a press his look does not carry: he moves first, on past the
    // door where he came through it, else back out the way he came.
    if (step === DOOR_SHUT && p.moves < MOVES && (!seen || !this.clear(l, p, p.shut, ents.x[l.e]!, ents.z[l.e]!, CLEAR_HERE))) {
      const s = p.past ? -p.side : p.side, d = PASTS[p.moves === 0 ? 1 : 2]!;
      p.moves++;
      p.step = DOOR_THROUGH;
      if (this.legs.walk(l, p.x + p.nx * s * d, p.z + p.nz * s * d) === "") return;
      p.step = DOOR_SHUT;
    }
    p.tries++;
    this.legs.look(l, this.at.x, this.at.y, this.at.z);
    this.legs.use(l.c, p.ref, kind, () => { p.open = step === DOOR_OPEN; });
  }

  /**
   * Finds a point of the piece at `ref`, as `kind`, that a look from `l`'s eye meets first within a use's reach, into
   * `at`. False where there is none: `at` is then the leaf's middle.
   */
  private aim(l: Lead, ref: number, kind: number): boolean {
    const world = this.world, { ents, reg, structs } = world, e = l.e, at = this.at;
    const t = structs.chunks[ref >>> 16]!, slot = ref & 0xffff, parts = reg.parts, box = parts.box;
    const ex = ents.x[e]!, ey = ents.y[e]! + stanceEye(reg.tamedMove[ents.kind[e]!]!, ents.stance[e]!), ez = ents.z[e]!;
    const sx = t.x[slot]!, sy = t.y[slot]!, sz = t.z[slot]!;
    frameOf(t.yaw[slot]!, t.twAt(slot));
    const c = frame.cos, s = frame.sin, wide = frame.stretch;
    for (let b = parts.start[kind]! * 6, end = parts.start[kind + 1]! * 6; b < end; b += 6) {
      const cx = box[b]! * wide, cy = box[b + 1]!, cz = box[b + 2]! * wide, hx = box[b + 3]! * wide, hy = box[b + 4]!, hz = box[b + 5]! * wide;
      const level = Math.max(cy - hy + 0.1, Math.min(cy + hy - 0.1, ey - sy));
      for (const share of ALONG) for (const ly of [level, cy]) {
        const lx = hx >= hz ? cx + share * hx : cx, lz = hx >= hz ? cz : cz + share * hz;
        const x = sx + lx * c + lz * s, y = sy + ly, z = sz - lx * s + lz * c;
        const dx = x - ex, dy = y - ey, dz = z - ez, d = Math.hypot(dx, dy, dz);
        if (d < 0.05 || d > REACH) continue;
        if (castWorld(world, ex, ey, ez, dx / d, dy / d, dz / d, REACH) !== HIT_STRUCTURE || rayHit.ref !== ref) continue;
        if (this.hidden(e, ex, ey, ez, dx / d, dy / d, dz / d, rayHit.t)) continue;
        at.x = x;
        at.y = y;
        at.z = z;
        return true;
      }
    }
    this.middle(ref, kind);
    return false;
  }

  /** Whether another body stands in a look from (ox, oy, oz) nearer than `t` metres: a use meets it, not the leaf (Containers.target). */
  private hidden(e: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, t: number): boolean {
    const { ents, reg, dims } = this.world, cx = Math.floor(ox / CHUNK_SIZE), cz = Math.floor(oz / CHUNK_SIZE);
    for (let j = cz - 1; j <= cz + 1; j++) for (let i = cx - 1; i <= cx + 1; i++) {
      if (i < 0 || j < 0 || i >= dims.chunksX || j >= dims.chunksZ) continue;
      for (let b = ents.chunkHead[j * dims.chunksX + i]!; b >= 0; b = ents.next[b]!) {
        if (b === e || (ents.flags[b]! & F_ALIVE) === 0) continue;
        const r = reg.bodyRadius[ents.kind[b]!]!, x = ents.x[b]!, y = ents.y[b]!, z = ents.z[b]!;
        if (rayBox(ox, oy, oz, dx, dy, dz, x - r, y, z - r, x + r, y + reg.bodyHeight[ents.kind[b]!]!, z + r) < t) return true;
      }
    }
    return false;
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
      for (let d = .25; d <= FLOOR; d += .25) {
        const hit = castWorld(this.world, p.x + p.nx * side * d, y + step, p.z + p.nz * side * d, 0, -1, 0, 2 * step, true, p.ref);
        if ((hit !== HIT_TERRAIN && hit !== HIT_STRUCTURE) || !rayHit.t || rayHit.ny < body.slopeCos) return false;
        y += step - rayHit.t;
        if (hit === HIT_STRUCTURE) p.floors.set(rayHit.ref, structs.chunks[rayHit.ref >>> 16]!.mod[rayHit.ref & 65535]!);
      }
    }
    return true;
  }

  /** The middle of the piece at `ref` as `kind`: an open leaf has moved around its hinge. */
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
