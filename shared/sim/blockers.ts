// Bodies others cannot walk through. Each is a stadium in plan: a segment along its facing with a radius about it
// (SpeciesDef.footprint, measured from its rig's torso and legs), standing from where it stands to its collision height.
// The walker is one too, so a ridden rex meets a standing trike with its whole body and not only about its hips. A walker
// is pushed level out of every one it overlaps inside its own step (shared/sim/character.ts), before the walls have
// their say, so no body is ever pushed into a wall; and a long walker does not turn its body into one (`turnFree`).
//
// A body standing still is solid: its stadium is where the snapshot shows it, on the server and in the prediction of
// every client alike, so walking into a standing rex is predicted to the bit. A body that moves pushes a walker out no
// faster than BLOCK_SOFT_SPEED, but the walker's own step never takes it deeper, so walking into a moving rex stops it.
//
// Who blocks whom is the caller's to say when it fills the list (server/blocking.ts, client/core/session.ts): the same
// rules on both sides, from what the snapshot carries.

import { DECK_BED, GRAYZER_ID, onDeck } from "../grayzer.ts";
import { detCos, detSin } from "../math/scalar.ts";
import { emoteOf } from "../anim/emotes.ts";
import { SHELL_SPECIES, shellClosure } from "../anim/shell.ts";
import { ShellContact, SHELL_REACH } from "./shell-contact.ts";
import { CUE_DEAD, CUE_HELD, CUE_OUT, EMOTE_ID_BITS, EMOTE_LEAD, EMOTE_ROLE_SHIFT } from "../anim/pose.ts";
import type { Registry } from "../content/registry.ts";
import { bodyMass } from "./body-mass.ts";

/** Metres a second at which a moving body pushes a walker out of it. */
export const BLOCK_SOFT_SPEED = 2.5;
/** The most bodies one walker meets in a step: the nearest. */
export const BLOCK_MOST = 8;
/** Of a walker's radius, the most a standing body pushes it in one substep: a body found deep inside one comes out over a few. */
const HARD_SHARE = 0.45;
/** Metres a walker must be inside a body at the start of its step for that body to be no wall to it. */
const INSIDE_SKIN = 0.05;
/** Kinds of soft body (Blockers.soft). */
const SOFT_PUSH = 1;
const SOFT_HOLD = 2;
/** A body lighter than this share of the walker does not stop it: a survivor walks through a dodo, and a rex through a survivor. */
export const BLOCK_LIGHT = 0.75;
const TAU = Math.PI * 2;

/** Whether two bodies' emote words (AnimState.packEmote) both play a side of a pair: partners stand closer than bodies may. */
export function pairing(a: number, b: number): boolean {
  if (((a >>> EMOTE_ROLE_SHIFT) & 3) < EMOTE_LEAD || ((b >>> EMOTE_ROLE_SHIFT) & 3) < EMOTE_LEAD) return false;
  const mask = (1 << EMOTE_ID_BITS) - 1;
  return !!emoteOf(a & mask)?.pair && !!emoteOf(b & mask)?.pair;
}

/** Whether `kind` is a survivor's: a body some client predicts. */
export function survivorKind(reg: Registry, kind: number): boolean {
  const d = reg.defs[kind];
  return d?.type === "species" && d.class === "survivor";
}

/** A survivor on foot meets a grown turtle's shell even when it is friendly or unconscious. */
export function bodyBlocks(reg: Registry, kind: number, cue: number, teammate: boolean, walker: number): boolean {
  if (cue & (CUE_DEAD | CUE_HELD)) return false;
  return (!teammate && !(cue & CUE_OUT)) || (reg.ids[kind] === SHELL_SPECIES && survivorKind(reg, walker));
}

/** A survivor can land on an allied deck even when the body beneath is no obstacle. */
export function hasDeck(reg: Registry, kind: number, cue: number, walker: number): boolean {
  return reg.ids[kind] === GRAYZER_ID && !(cue & (CUE_DEAD | CUE_HELD)) && survivorKind(reg, walker);
}

/** The furthest horizontal reach of the blocking body at any heading or pose. */
export function blockingReach(reg: Registry, kind: number): number {
  const r = reg.footRadius[kind]!, a = reg.footBack[kind]! + r, b = reg.footFront[kind]! - r;
  const torso = (a > b ? Math.abs((a + b) / 2) : Math.max(Math.abs(a), Math.abs(b))) + r;
  return reg.ids[kind] === SHELL_SPECIES ? Math.max(torso, SHELL_REACH) : torso;
}

/** The widest reach of any kind that can block. The server and the predicting client gather bodies within it. */
export function mostBlockingReach(reg: Registry): number {
  let most = 0;
  // A vehicle never blocks a walker here, so its reach does not widen the search.
  for (let k = 0; k < reg.footRadius.length; k++) if (reg.footRadius[k]! > 0 && !reg.vehicle[k]) most = Math.max(most, blockingReach(reg, k));
  return most;
}

/** The two ends in plan of the segment of a body of `kind` at (x, z) facing `yaw` radians, into `out` as ax, az, bx, bz. */
export function stadium(reg: Registry, kind: number, x: number, z: number, yaw: number, out: Float64Array): void {
  const r = reg.footRadius[kind]!;
  let s0 = reg.footBack[kind]! + r, s1 = reg.footFront[kind]! - r;
  if (s0 > s1) s0 = s1 = (s0 + s1) / 2;
  if (s0 === 0 && s1 === 0) {
    out[0] = out[2] = x;
    out[1] = out[3] = z;
    return;
  }
  const fx = detSin(yaw), fz = detCos(yaw);
  out[0] = x + fx * s0;
  out[1] = z + fz * s0;
  out[2] = x + fx * s1;
  out[3] = z + fz * s1;
}

/** Closest separation of segments AB and CD in plan, from CD to AB. */
const near = { dx: 0, dz: 0 };
function closest(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): number {
  const ux = bx - ax, uz = bz - az, vx = dx - cx, vz = dz - cz, wx = ax - cx, wz = az - cz;
  const a = ux * ux + uz * uz, e = vx * vx + vz * vz, f = vx * wx + vz * wz;
  let s = 0, t = 0;
  if (a <= 1e-12 && e <= 1e-12) {
    s = t = 0;
  } else if (a <= 1e-12) {
    t = f / e;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
  } else {
    const c = ux * wx + uz * wz;
    if (e <= 1e-12) {
      s = -c / a;
      s = s < 0 ? 0 : s > 1 ? 1 : s;
    } else {
      const b = ux * vx + uz * vz, den = a * e - b * b;
      s = den > 1e-12 ? (b * f - c * e) / den : 0;
      s = s < 0 ? 0 : s > 1 ? 1 : s;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = -c / a;
        s = s < 0 ? 0 : s > 1 ? 1 : s;
      } else if (t > 1) {
        t = 1;
        s = (b - c) / a;
        s = s < 0 ? 0 : s > 1 ? 1 : s;
      }
    }
  }
  near.dx = (ax + ux * s) - (cx + vx * t);
  near.dz = (az + uz * s) - (cz + vz * t);
  return near.dx * near.dx + near.dz * near.dz;
}

const seg = new Float64Array(4);

export class Blockers {
  count = 0;
  /** The content the shapes are read from, as the last `add` gave it. */
  reg: Registry | null = null;
  readonly id = new Int32Array(BLOCK_MOST);
  /** The segment's two ends in plan, the radius about it, and the band of heights it stands over. */
  readonly ax = new Float64Array(BLOCK_MOST);
  readonly az = new Float64Array(BLOCK_MOST);
  readonly bx = new Float64Array(BLOCK_MOST);
  readonly bz = new Float64Array(BLOCK_MOST);
  readonly r = new Float64Array(BLOCK_MOST);
  readonly y0 = new Float64Array(BLOCK_MOST);
  readonly y1 = new Float64Array(BLOCK_MOST);
  /** 0 for a body standing, solid; SOFT_PUSH for one that pushes softly; SOFT_HOLD for a moving creature, which stops the walker's own step but never shoves it. */
  readonly soft = new Uint8Array(BLOCK_MOST);
  readonly shells: (ShellContact | undefined)[] = [];
  /** How far each is from the walker it is gathered for, to keep the nearest. */
  private readonly far = new Float64Array(BLOCK_MOST);

  // Decks must keep supporting a crowd even when closer bodies fill the blocker list.
  private readonly decks: number[] = [];
  deckCount = 0;

  clear(): void {
    this.count = this.deckCount = 0;
  }

  addDeck(x: number, y: number, z: number, yaw: number): void {
    const i = this.deckCount++ * 5, d = this.decks;
    d[i] = x;
    d[i + 1] = y + DECK_BED;
    d[i + 2] = z;
    d[i + 3] = detSin(yaw);
    d[i + 4] = detCos(yaw);
  }

  /** One-way support. Test where the feet began so nobody underneath gets lifted. */
  deckBelow(x: number, y: number, z: number): number {
    let top = -Infinity;
    const d = this.decks;
    for (let i = 0; i < this.deckCount * 5; i += 5) {
      const h = d[i + 1]!;
      if (h <= y && h > top && onDeck(x - d[i]!, z - d[i + 2]!, d[i + 3]!, d[i + 4]!)) top = h;
    }
    return top;
  }

  /**
   * Adds body `id` of `kind` standing at (x, y, z) facing `yaw` radians (+Z at 0, +X at a quarter turn), moving or not,
   * for a walker of kind `walker` standing at (wx, wy, wz) facing `wyaw` (Body.yaw, 65536ths of a turn). A body lighter
   * than BLOCK_LIGHT of the walker is not added unless `always`. One standing still that the walker already stands in is
   * no wall to it, so that whatever put it there (a bite, a paired emote, a teleport) it walks out. One moving, or any
   * with `untangle` (a creature, which no client predicts), pushes it out softly, so bodies inside one another come
   * apart. Past BLOCK_MOST the farthest goes. Entries are kept in ascending id, so that both ends push in one order.
   */
  add(reg: Registry, id: number, kind: number, x: number, y: number, z: number, yaw: number, moving: boolean, walker: number, wx: number, wy: number, wz: number, wyaw: number, always = false, untangle = false, anim = 0, cue = 0, tick = 0): void {
    this.reg = reg;
    const r = reg.footRadius[kind]!;
    if (!(r > 0) || (!always && bodyMass(reg, kind) < bodyMass(reg, walker) * BLOCK_LIGHT)) return;
    const far = (x - wx) * (x - wx) + (z - wz) * (z - wz);
    let n = this.count;
    if (n === BLOCK_MOST) {
      let worst = 0;
      for (let k = 1; k < n; k++) if (this.far[k]! > this.far[worst]! || (this.far[k] === this.far[worst] && this.id[k]! > this.id[worst]!)) worst = k;
      if (far > this.far[worst]! || (far === this.far[worst] && id > this.id[worst]!)) return;
      this.remove(worst);
      n--;
    }
    // Into its place in ascending id.
    let at = n;
    while (at > 0 && this.id[at - 1]! > id) {
      this.move(at - 1, at);
      at--;
    }
    stadium(reg, kind, x, z, yaw, seg);
    this.id[at] = id;
    this.ax[at] = seg[0]!;
    this.az[at] = seg[1]!;
    this.bx[at] = seg[2]!;
    this.bz[at] = seg[3]!;
    this.r[at] = r;
    this.y0[at] = y;
    this.y1[at] = y + reg.bodyHeight[kind]!;
    const turtle = reg.ids[kind] === SHELL_SPECIES;
    if (turtle) {
      const shell = this.shells[at] ??= new ShellContact();
      shell.place(x, y, z, yaw, shellClosure(anim, cue, tick));
      this.y1[at] = shell.top;
    } else if (this.shells[at]) this.shells[at]!.active = false;
    this.far[at] = far;
    this.count = n + 1;
    const inside = depth(this, at, reg, walker, wx, wy, wz, (wyaw * TAU) / 65536, reg.bodyHeight[walker]!) > INSIDE_SKIN;
    // A body that moves keeps pushing even so: met in a snapshot a little behind it, it is often found a little inside.
    if (inside && !untangle && !moving) {
      // A neck can reach over or into the walker while its shell still bars the walker's next step.
      if (turtle) this.soft[at] = SOFT_HOLD;
      else this.remove(at);
      return;
    }
    this.soft[at] = untangle && inside ? SOFT_PUSH : !moving ? 0 : survivorKind(reg, kind) ? SOFT_PUSH : SOFT_HOLD;
  }

  private move(from: number, to: number): void {
    if (this.shells.length) {
      const spare = this.shells[to];
      this.shells[to] = this.shells[from];
      this.shells[from] = spare;
    }
    this.id[to] = this.id[from]!;
    this.ax[to] = this.ax[from]!;
    this.az[to] = this.az[from]!;
    this.bx[to] = this.bx[from]!;
    this.bz[to] = this.bz[from]!;
    this.r[to] = this.r[from]!;
    this.y0[to] = this.y0[from]!;
    this.y1[to] = this.y1[from]!;
    this.soft[to] = this.soft[from]!;
    this.far[to] = this.far[from]!;
  }

  private remove(k: number): void {
    for (let j = k + 1; j < this.count; j++) this.move(j, j - 1);
    this.count--;
  }
}

/** How far a walker of `kind` at (x, y, z) facing `yaw` radians, `h` tall, is inside entry `k`: 0 where it is clear. Leaves `near` set. */
function depth(bl: Blockers, k: number, reg: Registry, kind: number, x: number, y: number, z: number, yaw: number, h: number): number {
  if (y + h <= bl.y0[k]! || y >= bl.y1[k]!) return 0;
  stadium(reg, kind, x, z, yaw, seg);
  const d2 = closest(seg[0]!, seg[1]!, seg[2]!, seg[3]!, bl.ax[k]!, bl.az[k]!, bl.bx[k]!, bl.bz[k]!);
  const reach = reg.footRadius[kind]! + bl.r[k]!;
  const body = d2 < reach * reach ? reach - Math.sqrt(d2) : 0;
  const shell = bl.shells[k];
  if (shell?.active) {
    const neck = shell.depth(seg, reg.footRadius[kind]!, y, y + h);
    if (neck > body) {
      near.dx = shell.dx;
      near.dz = shell.dz;
      return neck;
    }
  }
  return body;
}

/** Where `pushOut` left the walker. */
export const blockOut = { x: 0, z: 0 };

/**
 * A walker of `kind`, `h` tall, standing at (x, y, z) facing `yaw` (Body.yaw), pushed level out of each body in `bl` it
 * overlaps, in order: by as much as it is in, at most HARD_SHARE of its radius, or for a soft one by at most `soft`
 * metres. Leaves the place in `blockOut`; whether it moved.
 */
export function pushOut(bl: Blockers, kind: number, x: number, y: number, z: number, yaw: number, h: number, soft: number, fromX = x, fromZ = z): boolean {
  let moved = false;
  const reg = bl.reg!;
  const r = reg.footRadius[kind]!;
  const hard = r * HARD_SHARE;
  const turn = (yaw * TAU) / 65536;
  for (let k = 0; k < bl.count; k++) {
    let d = depth(bl, k, reg, kind, x, y, z, turn, h);
    if (d <= 0) continue;
    // Out along the line between the nearest points, from the body's to the walker's.
    let dx = near.dx, dz = near.dz;
    const l = Math.sqrt(dx * dx + dz * dz);
    if (l < 1e-6) {
      // On the body's own line: out to its side, the one square to its facing (or +X for a round one).
      const sx = bl.bx[k]! - bl.ax[k]!, sz = bl.bz[k]! - bl.az[k]!, sl = Math.sqrt(sx * sx + sz * sz);
      dx = sl > 0 ? sz / sl : 1;
      dz = sl > 0 ? -sx / sl : 0;
    } else {
      dx /= l;
      dz /= l;
    }
    // The walker's own step never takes it deeper: a substep at a boost's speed goes further than a standing body's push.
    const deeper = d - depth(bl, k, reg, kind, fromX, y, fromZ, turn, h);
    let most = deeper > hard ? deeper : hard;
    if (bl.soft[k] !== 0) {
      // A body that moves pushes softly, or a creature not at all: it is stopped as by one standing.
      const push = bl.soft[k] === SOFT_PUSH ? soft : 0;
      most = deeper > push ? deeper : push;
    }
    if (d > most) d = most;
    x += dx * d;
    z += dz * d;
    moved = true;
  }
  blockOut.x = x;
  blockOut.z = z;
  return moved;
}

/**
 * Whether a walker of `kind`, `h` tall, at (x, y, z) may turn from facing `from` to facing `to` (Body.yaw both): not if
 * at `to` it would be further into a body that stands still than it is now. A round walker always may.
 */
export function turnFree(bl: Blockers, kind: number, x: number, y: number, z: number, from: number, to: number, h: number): boolean {
  const reg = bl.reg!;
  if (from === to || reg.footFront[kind]! - reg.footBack[kind]! <= 2 * reg.footRadius[kind]!) return true;
  const a = (from * TAU) / 65536, b = (to * TAU) / 65536;
  for (let k = 0; k < bl.count; k++) {
    if (bl.soft[k] !== 0) continue;
    const now = depth(bl, k, reg, kind, x, y, z, b, h);
    if (now > INSIDE_SKIN && now > depth(bl, k, reg, kind, x, y, z, a, h) + 1e-6) return false;
  }
  return true;
}
