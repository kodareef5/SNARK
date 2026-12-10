// Things too heavy to carry on the client, after the first frame (heavy-load.ts asks for this file): the pass that draws
// them in each scene (render/passes/heavy.ts), and the use key's words at one, by the reach the server allows
// (server/heavy.ts). On foot the key drags one looked at by the drag point nearest the hand; on a mount that is not small,
// the one whose drag point is nearest its mouth, and a mount that wields it lifts it by its grip. While one is dragged
// the key lets it go. A creature that drags one in its mouth is drawn with its head turned to the side the blade trails
// on, which is the side of its body the blade's tip is on when it is first seen dragged.
//
// Sword play's rules and poses come with it: loading them hands the rider's prediction its step and every pose its
// sword clips (shared/sim/wield.ts WIELD, shared/anim/creature.ts SWORD).

import "../../shared/sim/wield-late.ts";
import "../../shared/anim/wielded.ts";
import { ANIM_ACTION_SHIFT, AnimState, CUE_HELD, PITCH_STEPS } from "../../shared/anim/pose.ts";
import { handleIndex } from "../../shared/ids.ts";
import { BTN_MELEE } from "../../shared/sim/character.ts";
import { HOLD_WIELD } from "../../shared/sim/creature-actions.ts";
import { GEAR_WORN } from "../../shared/sim/entities.ts";
import { ACT_NONE } from "../../shared/sim/weapon.ts";
import { PI, TAU, detCos, detSin } from "../../shared/math/scalar.ts";
import { HAND_REACH, LOOK_PAD, MOUTH_REACH, dragsBySize, handAt, heavyFrame, liftPoint, mouthAt, mouthToward, nearest, nearestDrag, rayHeavy } from "../../shared/sim/heavy.ts";
import type { AppFrame, FramePart } from "./frame.ts";
import { HEAVY_CODE, type HeavyCode } from "./heavy-load.ts";
import { wieldWords } from "./hud/sword.ts";
import { HeavyPass } from "./render/passes/heavy.ts";
import type { RemoteSample } from "./session.ts";
import { itemLabel } from "./ui/item-words.ts";
import { WieldShow } from "./wield-late.ts";

const STEP = PI / 2 / PITCH_STEPS;

const st = new AnimState();
const frame = new Float64Array(9);
const at = new Float64Array(3);
/** Per creature kind, its mouth at rest (mouthAt). */
const mouths = new Map<number, Float64Array>();
/** Per heavy thing seen lifted in a creature's jaws, that creature. */
const lifted = new Map<number, number>();

/** Remote body `i`'s frame into `frame`, by the pitch the wire carries. */
function frameOf(r: RemoteSample, i: number): void {
  r.pose(st, i);
  heavyFrame(r.yaw[i]!, st.pitch * STEP, frame);
}

/**
 * The use key's words while item `item` is held: a mount that wields it says its moves too, by the device played with
 * (hud/sword.ts). They stand under the crosshair, over the mount and what it fights, so they go while it makes a move.
 * A finger's pill stays, by the thumb.
 */
function heldWords(f: AppFrame, item: number): string | null {
  const s = f.session, reg = f.reg, label = itemLabel(reg, item);
  const wield = s.driving >= 0 && s.mountHold === HOLD_WIELD ? reg.wield[s.bodyKind] : null;
  if (!wield) return `E  let go of the ${label}`;
  if (s.own.act !== ACT_NONE && f.device !== 2) return null;
  return wieldWords(wield, label, reg.saddlePulse[f.body.gear[GEAR_WORN]!]?.trigger === BTN_MELEE, f.device);
}

/**
 * Into `drags`, by entity, the side each creature that drags one in its mouth drags it on: 1 its left, -1 its right.
 * `kept` keeps each side while its creature drags, so the head does not swap sides as the blade swings behind.
 * `lifted` keeps who last lifted each one. As a rider lets one go, its mount's own state says so a frame or more
 * before the row of what it held does: for those frames it is not dragged, and the head does not turn to it.
 */
function dragSides(f: AppFrame, kept: Map<number, number>, drags: Map<number, number>): void {
  drags.clear();
  const r = f.remote, s = f.session, reg = f.reg, characters = f.scene.characters;
  for (let i = 0; i < r.count; i++) {
    const item = reg.heavyItem[r.kind[i]!]!;
    if (item === 0) continue;
    if ((r.cue[i]! & CUE_HELD) === 0 || r.seat[i]! <= 0) {
      lifted.delete(r.id[i]!);
      continue;
    }
    const holder = r.seat[i]! - 1;
    let kind = -1, hold = 0, x = 0, z = 0, yaw = 0;
    if (s.driving === holder) {
      kind = s.bodyKind;
      hold = s.mountHold;
      x = s.own.x;
      z = s.own.z;
      yaw = (s.own.yaw / 65536) * TAU;
    } else {
      for (let j = 0; j < r.count; j++) {
        if (r.id[j] !== holder) continue;
        kind = r.kind[j]!;
        hold = (r.anim[j]! >>> (ANIM_ACTION_SHIFT + 3)) & 7;
        x = r.x[j]!;
        z = r.z[j]!;
        yaw = r.yaw[j]!;
        break;
      }
    }
    if (hold === HOLD_WIELD) lifted.set(r.id[i]!, holder);
    if (kind < 0 || lifted.get(r.id[i]!) === holder || !characters.creature(kind)) continue;
    let side = kept.get(holder);
    if (side === undefined) {
      frameOf(r, i);
      const to = reg.heavy[item]!.capsule.to;
      const tx = r.x[i]! + frame[6]! * to - x, tz = r.z[i]! + frame[8]! * to - z;
      side = tx * detCos(yaw) - tz * detSin(yaw) >= 0 ? 1 : -1;
      kept.set(holder, side);
    }
    drags.set(holder, side);
  }
  for (const holder of kept.keys()) if (!drags.has(holder)) kept.delete(holder);
}

class HeavyLate implements FramePart {
  private readonly sides = new Map<number, number>();
  /** What shows a wielder's blows: one for every scene, as the session is one. */
  private readonly show = new WieldShow();

  step(f: AppFrame): void {
    const pass = (f.scene.heavyPass ??= new HeavyPass(f.reg, f.scene.assets, f.scene.characters)) as HeavyPass;
    pass.show = this.show;
    this.show.step(f);
    dragSides(f, this.sides, f.scene.characters.drags);
  }
}

const code: HeavyCode = {
  part: () => new HeavyLate(),

  lookHit(f, i, ox, oy, oz, d) {
    const r = f.remote, facet = f.reg.heavy[f.reg.heavyItem[r.kind[i]!]!];
    if (!facet) return Infinity;
    r.pose(st, i);
    return rayHeavy(facet, r.x[i]!, r.y[i]!, r.z[i]!, r.yaw[i]!, st.pitch * STEP, ox, oy, oz, d[0]!, d[1]!, d[2]!, LOOK_PAD);
  },

  looked(f, i) {
    const s = f.session, r = f.remote, reg = f.reg;
    const item = reg.heavyItem[r.kind[i]!]!, facet = reg.heavy[item];
    if (!facet || s.driving >= 0) return "";
    const label = itemLabel(reg, item);
    handAt(s.own.x, s.own.y, s.own.z, reg.bodyRadius[s.bodyKind]!, s.own.yaw, r.x[i]!, r.z[i]!, at);
    frameOf(r, i);
    nearestDrag(facet.hand, frame, r.x[i]!, r.y[i]!, r.z[i]!, at[0]!, at[1]!, at[2]!, false);
    return nearest.far <= HAND_REACH ? `E  drag the ${label}` : `Go to its hilt to drag the ${label}`;
  },

  held(f) {
    const s = f.session, r = f.remote, reg = f.reg;
    if (s.ownHandle === 0) return "";
    const body = s.driving >= 0 ? s.driving : handleIndex(s.ownHandle);
    for (let i = 0; i < r.count; i++) {
      const item = reg.heavyItem[r.kind[i]!]!;
      if (item === 0 || r.seat[i] !== body + 1 || (r.cue[i]! & CUE_HELD) === 0) continue;
      // One its mount has just let go, whose own row does not say so yet, has no words.
      return s.mountHold !== HOLD_WIELD && lifted.get(r.id[i]!) === body ? "" : heldWords(f, item);
    }
    const kind = s.bodyKind;
    if (s.driving < 0 || reg.defs[kind]?.type !== "species" || !dragsBySize(reg, kind)) return "";
    let mouth = mouths.get(kind);
    if (!mouth) {
      mouth = new Float64Array(3);
      mouthAt(f.scene.characters.anims[kind], reg, kind, mouth);
      mouths.set(kind, mouth);
    }
    // A mount whose wield has moves reaches one on either side of its body, as the server lets it (mouthToward).
    const either = reg.wield[kind]?.actions.wield !== undefined;
    let near = MOUTH_REACH;
    let best = 0, lifts = false;
    for (let i = 0; i < r.count; i++) {
      const item = reg.heavyItem[r.kind[i]!]!, facet = reg.heavy[item];
      if (!facet || (r.cue[i]! & CUE_HELD) !== 0) continue;
      mouthToward(mouth, either, 1, s.own.x, s.own.y, s.own.z, s.own.yaw, r.x[i]!, r.z[i]!, at);
      frameOf(r, i);
      // A mount that wields it takes its grip whenever the grip is in reach, as the server does.
      const grip = reg.wield[kind]?.item === item ? liftPoint(facet) : -1;
      const k = nearestDrag(facet.mouth, frame, r.x[i]!, r.y[i]!, r.z[i]!, at[0]!, at[1]!, at[2]!, true, grip, MOUTH_REACH);
      if (k >= 0 && nearest.far <= near) {
        near = nearest.far;
        best = item;
        lifts = k === grip;
      }
    }
    return best !== 0 ? `E  ${lifts ? "lift" : "drag"} the ${itemLabel(reg, best)}` : "";
  },
};

HEAVY_CODE.code = code;
