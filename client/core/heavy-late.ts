// Things too heavy to carry on the client, after the first frame (heavy-load.ts asks for this file): the pass that draws
// them in each scene (render/passes/heavy.ts), and the use key's words at one, by the reach the server allows
// (server/heavy.ts). On foot the key drags one looked at by the drag point nearest the hand; on a mount that is not small,
// the one whose drag point is nearest its mouth. While one is dragged the key lets it go.

import { AnimState, CUE_HELD, PITCH_STEPS } from "../../shared/anim/pose.ts";
import { handleIndex } from "../../shared/ids.ts";
import { BTN_MELEE } from "../../shared/sim/character.ts";
import { HOLD_WIELD } from "../../shared/sim/creature-actions.ts";
import { GEAR_WORN } from "../../shared/sim/entities.ts";
import { PI } from "../../shared/math/scalar.ts";
import { HAND_REACH, LOOK_PAD, MOUTH_REACH, dragsBySize, handAt, heavyFrame, mouthAt, mouthIn, nearest, nearestDrag, rayHeavy } from "../../shared/sim/heavy.ts";
import type { AppFrame, FramePart } from "./frame.ts";
import { HEAVY_CODE, type HeavyCode } from "./heavy-load.ts";
import { HeavyPass } from "./render/passes/heavy.ts";
import type { RemoteSample } from "./session.ts";
import { itemLabel } from "./ui/item-words.ts";

const STEP = PI / 2 / PITCH_STEPS;

const st = new AnimState();
const frame = new Float64Array(9);
const at = new Float64Array(3);
/** Per creature kind, its mouth at rest (mouthAt). */
const mouths = new Map<number, Float64Array>();

/** Remote body `i`'s frame into `frame`, by the pitch the wire carries. */
function frameOf(r: RemoteSample, i: number): void {
  r.pose(st, i);
  heavyFrame(r.yaw[i]!, st.pitch * STEP, frame);
}

/** The use key's words while item `item` is held: a mount that wields it says its attacks too. */
function heldWords(f: AppFrame, item: number): string {
  const s = f.session, reg = f.reg, label = itemLabel(reg, item);
  const wield = s.driving >= 0 && s.mountHold === HOLD_WIELD ? reg.wield[s.bodyKind] : null;
  if (!wield) return `E  let go of the ${label}`;
  const w = wield.def, pulse = reg.saddlePulse[f.body.gear[GEAR_WORN]!]?.trigger === BTN_MELEE ? "G plasma pulse   " : "";
  return `LMB ${w.primary.name.toLowerCase()}   RMB ${w.secondary.name.toLowerCase()}   ${pulse}E drop the ${label}`;
}

class HeavyLate implements FramePart {
  step(f: AppFrame): void {
    f.scene.heavyPass ??= new HeavyPass(f.reg, f.scene.assets, f.scene.characters);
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
      if (item !== 0 && r.seat[i] === body + 1 && (r.cue[i]! & CUE_HELD) !== 0) return heldWords(f, item);
    }
    const kind = s.bodyKind;
    if (s.driving < 0 || reg.defs[kind]?.type !== "species" || !dragsBySize(reg, kind)) return "";
    let mouth = mouths.get(kind);
    if (!mouth) {
      mouth = new Float64Array(3);
      mouthAt(f.scene.characters.anims[kind], reg, kind, mouth);
      mouths.set(kind, mouth);
    }
    mouthIn(mouth, 1, s.own.x, s.own.y, s.own.z, s.own.yaw, at);
    let near = MOUTH_REACH;
    let best = 0;
    for (let i = 0; i < r.count; i++) {
      const item = reg.heavyItem[r.kind[i]!]!, facet = reg.heavy[item];
      if (!facet || (r.cue[i]! & CUE_HELD) !== 0) continue;
      frameOf(r, i);
      if (nearestDrag(facet.mouth, frame, r.x[i]!, r.y[i]!, r.z[i]!, at[0]!, at[1]!, at[2]!, true) >= 0 && nearest.far <= near) {
        near = nearest.far;
        best = item;
      }
    }
    return best !== 0 ? `E  ${reg.wield[kind]?.item === best ? "lift" : "drag"} the ${itemLabel(reg, best)}` : "";
  },
};

HEAVY_CODE.code = code;
