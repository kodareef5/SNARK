// Things too heavy to carry (shared/sim/heavy.ts), each drawn whole from its entity: its grip's centre, its yaw, and
// its pitch, which the wire carries coarsely and the ground under its tip makes fine. One lifted in a creature's jaws is
// drawn where that creature's drawn pose, its state and its tick have it (wieldNow): at its grip, blade out the side it
// rests on, and in the air as it turns over through a re-grip. One dragged in a creature's mouth is drawn from its jaws as
// they are drawn to its tip where the server has it. Each is its item's world mesh at the level its distance chooses;
// without that mesh, the missing cube drawn the size of its length. Each casts a shadow.

import type { HeavyFacet } from "../../../../shared/content/kinds/items.ts";
import type { Registry } from "../../../../shared/content/registry.ts";
import { ANIM_ACTION_SHIFT, AnimState, CUE_HELD, PITCH_STEPS } from "../../../../shared/anim/pose.ts";
import type { CreatureAnim } from "../../../../shared/anim/creature.ts";
import { boneToModel } from "../../../../shared/anim/skeleton.ts";
import { PI, detAtan2, detCos, detSin } from "../../../../shared/math/scalar.ts";
import { HOLD_WIELD } from "../../../../shared/sim/creature-actions.ts";
import { wieldNow } from "../../../../shared/anim/wielded.ts";
import { dragRest, dragSocket, groundPitch, heavyFrame, heldOf, heldWorld, pitched } from "../../../../shared/sim/heavy.ts";
import type { Assets } from "../../assets/assets.ts";
import type { Characters } from "../characters.ts";
import type { WieldShow } from "../../wield-late.ts";
import { BONE_FLOATS, DRAW_PLAIN, DRAW_SKINNED, MAX_BONES, TRANSIENT_BUFFER } from "../packet.ts";
import type { Frame, Pass } from "../pass.ts";

/** Radians a step of the pitch the wire carries. */
const STEP = PI / 2 / PITCH_STEPS;
/** Metres across and through the stand-in, as a blade lying flat is. */
const STAND_WIDE = 0.5;
const STAND_THICK = 0.24;
/**
 * Metres between where the server holds a dragged one and the jaws at rest within which it is drawn in the drawn jaws,
 * and past which, as it closes on them after a grab, where the server has it.
 */
const JAWS_NEAR = 0.6;
const JAWS_FAR = 1.2;
/** Milliseconds over which a dragged one takes up a step of the wire's coarse pitch. */
const PITCH_EASE = 100;

/** What is kept between frames of one dragged in a mouth. */
interface Drag {
  /** The last frame it was held, and whether it has closed on its holder's jaws. */
  frame: number;
  closed: boolean;
  /** The pitch the server's place gave last, whether that was the wire's coarse one, and the frame's time. */
  pitch: number;
  coarse: boolean;
  ms: number;
  /** Radians of a coarse step not yet taken up. */
  ease: number;
}

export class HeavyPass implements Pass {
  /** Per kind, its heavy item, or 0. */
  private readonly items: Uint16Array;
  private readonly facets: readonly (HeavyFacet | null)[];
  /** Per item, its world mesh, -1 for none, or -2 not yet looked for; and its colour. */
  private readonly meshes: Int32Array;
  private readonly colors: Uint8Array;
  private readonly stand: number;
  private readonly assets: Assets;
  private readonly reg: Registry;
  private readonly characters: Characters;
  private readonly st = new AnimState();
  private readonly frame = new Float64Array(9);
  /** A lifted one in the world: its grip, then its axes (heldIn). */
  private readonly held = new Float64Array(12);
  private readonly place = new Float64Array(5);
  /** Per creature kind, item and side, where its jaws hold one it drags at rest (dragRest). */
  private readonly rests = new Map<number, Float64Array>();
  private readonly jaws = new Float64Array(3);
  private readonly rest = new Float64Array(3);
  private readonly rows = new Float32Array(BONE_FLOATS);
  /** How many it drew in the last frame, and of those how many lifted in a creature's jaws and dragged in its mouth, for a test. */
  drawn = 0;
  lifted = 0;
  dragged = 0;
  /** For a test: the last one drawn in a creature's jaws or mouth, as `held` has it. */
  readonly last = new Float64Array(12);
  /**
   * For a test, frames counted since it was made, each a way a held one can jump: drawn from a holder's pose worked out
   * on an earlier frame (`stale`); in a creature's jaws, yet drawn where the server has it (`fellBack`); lying or dragged
   * at the wire's coarse pitch (`coarse`).
   */
  readonly stats = { stale: 0, fellBack: 0, coarse: 0 };
  private readonly drags = new Map<number, Drag>();
  /** Per one lifted: where it was last drawn in its holder's jaws, in the world, who held it, and the frame. */
  private readonly lifts = new Map<number, { readonly m: Float64Array; holder: number; frame: number }>();
  private frames = 0;
  /** What shows a wielder's blows (wield-late.ts), told each sword drawn in a wielder's jaws; null draws them plain. */
  show: WieldShow | null = null;

  constructor(reg: Registry, assets: Assets, characters: Characters) {
    this.reg = reg;
    this.characters = characters;
    this.items = reg.heavyItem;
    this.facets = reg.heavy;
    this.assets = assets;
    this.meshes = new Int32Array(reg.defs.length).fill(-2);
    this.colors = new Uint8Array(reg.defs.length);
    this.stand = assets.table.find("core:missing");
  }

  /** Item `item`'s own world mesh, or -1. */
  meshOf(item: number): number {
    if (this.meshes[item] === -2) {
      const id = this.reg.ids[item]!;
      this.meshes[item] = this.assets.bind.own(id, "world");
      const d = this.reg.defs[item];
      this.colors[item] = d && "color" in d ? (d.color ?? 0) : 0;
    }
    return this.meshes[item]!;
  }

  draw(f: Frame): void {
    this.show?.begin(f);
    this.swords(f);
    this.show?.end();
  }

  private swords(f: Frame): void {
    this.drawn = 0;
    this.lifted = 0;
    this.dragged = 0;
    const r = f.remote;
    if (!r) return;
    const now = ++this.frames;
    for (const id of this.drags.keys()) if (this.drags.get(id)!.frame < now - 1) this.drags.delete(id);
    const p = f.packet, cam = f.cam, fr = this.frame, rows = this.rows;
    for (let i = 0; i < r.count; i++) {
      const item = this.items[r.kind[i]!]!;
      if (item === 0) continue;
      const facet = this.facets[item];
      if (!facet) continue;
      if ((r.cue[i]! & CUE_HELD) === 0) this.lifts.delete(r.id[i]!);
      if (p.transientCount >= p.transientIds.length || p.drawCount + f.put.doubled >= f.put.limit || p.boneCount >= Math.min(p.tier.bones, MAX_BONES)) return;
      const { from, to, radius } = facet.capsule;
      let x: number, y: number, z: number;
      const held = this.heldAt(f, i, item);
      const dragged = !held && this.draggedAt(f, i, item, facet);
      if (held || dragged) {
        const m = this.held;
        this.last.set(m);
        fr.set(m.subarray(3, 12));
        x = m[0]! - cam.x;
        y = m[1]! - cam.y;
        z = m[2]! - cam.z;
      } else {
        r.pose(this.st, i);
        const yaw = r.yaw[i]!;
        const pitch = groundPitch(f.world.hf, r.x[i]!, r.y[i]!, r.z[i]!, yaw, this.st.pitch * STEP, to, radius, STEP);
        if (this.inJaws(f, i)) this.stats.fellBack++;
        else if (pitched.coarse) this.stats.coarse++;
        heavyFrame(yaw, pitch, fr);
        x = r.x[i]! - cam.x;
        y = r.y[i]! - cam.y;
        z = r.z[i]! - cam.z;
      }
      // About the middle of its length, far enough to hold both ends and the guard.
      const mid = (from + to) / 2, half = (to - from) / 2 + 1.2;
      const cx = x + fr[6]! * mid, cy = y + fr[7]! * mid, cz = z + fr[8]! * mid;
      const seen = cam.boxVisible(cx - half, cy - half, cz - half, cx + half, cy + half, cz + half);
      const casts = f.casting.on ? f.casting.castBox(cx - half, cy - half, cz - half, cx + half, cy + half, cz + half) & f.casting.cascades.fits(half) : 0;
      if (!seen && casts === 0) continue;
      const own = this.meshOf(item);
      const m = own >= 0 ? own : this.stand;
      if (m < 0) continue;
      // The bone's columns are its own axes in the world; the stand-in's are stretched to the size of its length.
      const sx = own >= 0 ? 1 : STAND_THICK, sy = own >= 0 ? 1 : STAND_WIDE, sz = own >= 0 ? 1 : to - from + 2 * radius;
      const ox = own >= 0 ? 0 : mid;
      rows[0] = fr[0]! * sx;
      rows[1] = fr[3]! * sy;
      rows[2] = fr[6]! * sz;
      rows[3] = x + fr[6]! * ox;
      rows[4] = fr[1]! * sx;
      rows[5] = fr[4]! * sy;
      rows[6] = fr[7]! * sz;
      rows[7] = y + fr[7]! * ox;
      rows[8] = fr[2]! * sx;
      rows[9] = fr[5]! * sy;
      rows[10] = fr[8]! * sz;
      rows[11] = z + fr[8]! * ox;
      const first = p.transientCount++;
      const distance = Math.max(1, Math.hypot(cx, cy, cz) - half);
      const level = f.assets.choose(f.assets.table.error[m]!, distance, -1);
      f.assets.wantTextured(m, level, distance);
      const bone = p.boneCount++;
      p.bones.set(rows, bone * BONE_FLOATS);
      f.transient.setSkinned(first, bone, this.colors[item]!);
      p.transientIds[first] = 0;
      if (seen) f.put.draw(m, level, TRANSIENT_BUFFER, first, 1, 0, 0, 0, DRAW_PLAIN | DRAW_SKINNED, cam.passes(cx - half, cy - half, cz - half, cx + half, cy + half, cz + half));
      if (casts !== 0) f.casting.castBody(m, level, first, 1, DRAW_PLAIN | DRAW_SKINNED, casts, 0);
      this.drawn++;
      if (held) this.lifted++;
      if (dragged) this.dragged++;
    }
  }

  /**
   * Whether remote body `i`, of heavy item `item`, is in the jaws of a creature that wields it and was drawn this frame:
   * if so, `held` has it in the world where that creature's drawn pose holds it.
   */
  private heldAt(f: Frame, i: number, item: number): boolean {
    const r = f.remote!;
    if ((r.cue[i]! & CUE_HELD) === 0 || r.seat[i]! <= 0) return false;
    const holder = r.seat[i]! - 1;
    let kind = -1, hold = 0, row = -1;
    if (f.own && f.own.id === holder) {
      kind = f.own.kind;
      hold = f.own.state.action >>> 3;
    } else {
      for (let j = 0; j < r.count; j++) {
        if (r.id[j] !== holder) continue;
        kind = r.kind[j]!;
        hold = (r.anim[j]! >>> (ANIM_ACTION_SHIFT + 3)) & 7;
        row = j;
        break;
      }
    }
    const wield = kind >= 0 && hold === HOLD_WIELD ? this.reg.wield[kind] : null;
    const anim = wield?.item === item ? this.characters.creature(kind) : null;
    const h = anim && wield ? heldOf(anim, wield.def) : null;
    const solved = h ? this.characters.drawnPlace(holder, kind, this.place) : null;
    const was = this.lifts.get(r.id[i]!);
    if (kind >= 0 && hold !== HOLD_WIELD && was && was.holder === holder && was.frame === this.frames - 1) {
      // Let go: a rider's own mount says so a few frames before the row of what it held does. Until that row says
      // so too it stays where it was last drawn held, which is where it falls from.
      was.frame = this.frames;
      this.held.set(was.m);
      return true;
    }
    if (!anim || !wield || !h || !solved) return false;
    const at = this.place;
    if (this.characters.drawnAge(holder) > 0) this.stats.stale++;
    // The state and the tick its holder is posed by this frame, held back as a blow's hit stop holds it.
    if (row >= 0) r.pose(this.st, row);
    const st = row >= 0 ? this.st : f.own!.state, clock = row >= 0 ? r.tick : f.own!.tick;
    const tick = clock - (this.characters.holdBack?.(holder, clock) ?? 0);
    // Out the side its word says, in the air through a re-grip, and through a fade from where it was.
    if (this.show) this.show.fade.sword(holder, anim, st, tick, solved, h, wield.actions.wield?.string[0]!.timing.regrip ?? null, this.held);
    else wieldNow(anim, st, tick, solved, h, this.held);
    heldWorld(this.held, at[4]!, at[0]!, at[1]!, at[2]!, at[3]!, this.held);
    const blade = this.facets[item]?.blade;
    if (this.show && blade) this.show.drawn(f, holder, anim, wield, h, blade, st, tick, row < 0, solved, this.held, at);
    if (was) {
      was.m.set(this.held);
      was.holder = holder;
      was.frame = this.frames;
    } else this.lifts.set(r.id[i]!, { m: this.held.slice(), holder, frame: this.frames });
    return true;
  }

  /** Whether remote body `i` is held by a creature's jaws or mouth, or by a holder the frame does not have. */
  private inJaws(f: Frame, i: number): boolean {
    const r = f.remote!;
    if ((r.cue[i]! & CUE_HELD) === 0 || r.seat[i]! <= 0) return false;
    return !this.kindOf(f, r.seat[i]! - 1) || this.characters.creature(kindHold[0]!) !== null;
  }

  /** The kind and hold of entity `id`, the own body's or a remote body's, into kindHold; false where it is not in the frame. */
  private kindOf(f: Frame, id: number): boolean {
    const r = f.remote!;
    if (f.own && f.own.id === id) {
      kindHold[0] = f.own.kind;
      kindHold[1] = f.own.state.action >>> 3;
      return true;
    }
    for (let j = 0; j < r.count; j++) {
      if (r.id[j] !== id) continue;
      kindHold[0] = r.kind[j]!;
      kindHold[1] = (r.anim[j]! >>> (ANIM_ACTION_SHIFT + 3)) & 7;
      return true;
    }
    return false;
  }

  /**
   * Whether remote body `i`, of heavy item `item`, is dragged in the mouth of a creature drawn this frame with its head
   * turned to the blade (Characters.drawnDrag): if so, `held` has it from the drawn jaws to its tip where the server has it.
   * As the point held closes on the jaws after a grab it is drawn where the server has it.
   */
  private draggedAt(f: Frame, i: number, item: number, facet: HeavyFacet): boolean {
    const r = f.remote!, id = r.id[i]!;
    if ((r.cue[i]! & CUE_HELD) === 0 || r.seat[i]! <= 0) return false;
    // What is kept of it stays while it is held, on the frames its holder is not drawn too.
    let d = this.drags.get(id);
    if (d) d.frame = this.frames;
    const holder = r.seat[i]! - 1, side = this.characters.drawnDrag(holder);
    if (side === 0 || !this.kindOf(f, holder) || kindHold[1] === HOLD_WIELD) return false;
    const kind = kindHold[0]!, anim = this.characters.creature(kind);
    const socket = anim ? dragSocket(anim, this.reg, kind, item) : null;
    const solved = anim && socket ? this.characters.drawnPlace(holder, kind, this.place) : null;
    if (!anim || !socket || !solved) return false;
    if (this.characters.drawnAge(holder) > 0) this.stats.stale++;
    // The jaws as drawn, and as the server holds them at rest, both in the world.
    const jaws = this.jaws, rest = this.rest;
    boneToModel(solved, socket.bone, socket.x, socket.y, socket.z, jaws);
    inWorld(jaws, this.place, jaws);
    inWorld(this.restOf(anim, kind, item, side), this.place, rest);
    // Where the server has it: its frame, the mouth point nearest the jaws at rest, and its tip.
    const { to, radius } = facet.capsule, fr = this.frame;
    r.pose(this.st, i);
    const pitch = groundPitch(f.world.hf, r.x[i]!, r.y[i]!, r.z[i]!, r.yaw[i]!, this.st.pitch * STEP, to, radius, STEP);
    if (pitched.coarse) this.stats.coarse++;
    if (!d) this.drags.set(id, (d = { frame: this.frames, closed: false, pitch, coarse: pitched.coarse, ms: f.now, ease: 0 }));
    // A step of the wire's coarse pitch, or to it or from it, is taken up over PITCH_EASE, so the blade does not jump.
    if (pitched.coarse || d.coarse) d.ease += d.pitch - pitch;
    d.ease *= Math.max(0, 1 - (f.now - d.ms) / PITCH_EASE);
    d.pitch = pitch;
    d.coarse = pitched.coarse;
    d.ms = f.now;
    heavyFrame(r.yaw[i]!, pitch + d.ease, fr);
    let best = 0, near = Infinity, px = 0, py = 0, pz = 0;
    for (let k = 0; k < facet.mouth.length; k++) {
      const [ox, oy, oz] = facet.mouth[k]!;
      const qx = r.x[i]! + fr[0]! * ox + fr[3]! * oy + fr[6]! * oz, qy = r.y[i]! + fr[1]! * ox + fr[4]! * oy + fr[7]! * oz, qz = r.z[i]! + fr[2]! * ox + fr[5]! * oy + fr[8]! * oz;
      const far = Math.hypot(qx - rest[0]!, qy - rest[1]!, qz - rest[2]!);
      if (far < near) {
        near = far;
        best = k;
        px = qx;
        py = qy;
        pz = qz;
      }
    }
    // Once closed on the drawn jaws it stays in them: the server's jaws run ahead by the link's delay, most in a turn.
    const w = Math.max(0, Math.min(1, (near - JAWS_NEAR) / (JAWS_FAR - JAWS_NEAR)));
    const k = d.closed ? 0 : w * w * (3 - 2 * w);
    if (k === 0) d.closed = true;
    const hx = jaws[0]! + (px - jaws[0]!) * k, hy = jaws[1]! + (py - jaws[1]!) * k, hz = jaws[2]! + (pz - jaws[2]!) * k;
    // From there along the ground toward the server's tip, at the tip's height, its length off.
    const point = facet.mouth[best]!, length = to - point[2];
    const tx = r.x[i]! + fr[6]! * to, ty = r.y[i]! + fr[7]! * to, tz = r.z[i]! + fr[8]! * to;
    let dx = tx - hx, dz = tz - hz;
    const flat = Math.hypot(dx, dz), rise = ty - hy;
    if (flat < 1e-6 || Math.abs(rise) >= length) return false;
    const out = Math.sqrt(length * length - rise * rise);
    dx *= out / flat;
    dz *= out / flat;
    heavyFrame(detAtan2(dx, dz), detAtan2(rise, out), fr);
    const held = this.held;
    held[0] = hx - fr[0]! * point[0] - fr[3]! * point[1] - fr[6]! * point[2];
    held[1] = hy - fr[1]! * point[0] - fr[4]! * point[1] - fr[7]! * point[2];
    held[2] = hz - fr[2]! * point[0] - fr[5]! * point[1] - fr[8]! * point[2];
    held.set(fr, 3);
    return true;
  }

  private restOf(anim: CreatureAnim, kind: number, item: number, side: number): Float64Array {
    const key = (kind * 65536 + item) * 2 + (side > 0 ? 1 : 0);
    let m = this.rests.get(key);
    if (!m) {
      m = new Float64Array(3);
      dragRest(anim, this.reg, kind, item, side, m);
      this.rests.set(key, m);
    }
    return m;
  }
}

const kindHold = new Int32Array(2);

/** Point `m` of a creature's model space in the world, by `at` from drawnPlace (x, y, z, yaw, size), into `out`. `out` may be `m`. */
function inWorld(m: Float64Array, at: Float64Array, out: Float64Array): void {
  const c = detCos(at[3]!), s = detSin(at[3]!), size = at[4]!, x = m[0]!, y = m[1]!, z = m[2]!;
  out[0] = at[0]! + size * (c * x + s * z);
  out[1] = at[1]! + size * y;
  out[2] = at[2]! + size * (c * z - s * x);
}
