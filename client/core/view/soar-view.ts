// The rider's view on a flyer with moves (shared/sim/soar.ts). It moves a ridden mount's own framing (place.ts
// MOUNT_VIEW) and comes with that flyer's late code.
//
// On the ground the view is the mount's own. In the air it stands further back, so the spread wings are in it. Looking
// down, its middle goes ahead of the mount, so what it dives at is seen past its body and not hidden behind it. In a
// stoop it stands back further still, which shows the ground coming up.

import { MODE_FLYER } from "../../../shared/sim/character.ts";
import { SOAR_GLIDE } from "../../../shared/sim/soar.ts";
import { ACT_COOL, ACT_HOLD, ACT_SWING } from "../../../shared/sim/weapon.ts";
import type { AppFrame } from "../frame.ts";
import type { Director } from "./director.ts";
import { MOUNT_VIEW } from "./place.ts";

/** The view in the air and in a stoop: the boom's length as a multiple, how many of the mount's heights the middle goes ahead looking straight down, and the milliseconds each comes in over. */
export const SOAR_VIEW = { back: 1.55, stoop: 1.16, ahead: 1.15, ms: 900, stoopMs: 500 };

const was = { mount: -1, air: 0, stoop: 0 };

/** `share` moved toward 1 or 0 over `ms`. */
function toward(share: number, on: boolean, dt: number, ms: number): number {
  const step = dt / ms;
  return on ? Math.min(1, share + step) : Math.max(0, share - step);
}

function smooth(x: number): number {
  return x * x * (3 - 2 * x);
}

function soarView(_d: Director, f: AppFrame, view: Director["mount"]): void {
  const s = f.session, o = s.own, v = SOAR_VIEW;
  if (!f.reg.groundActions[s.bodyKind]?.soar) return;
  const dt = Math.max(0, Math.min(100, f.dt)), flying = o.mode === MODE_FLYER;
  // A new mount's view is its own at once: the switch to it eases the camera.
  if (s.driving !== was.mount) {
    was.air = flying ? 1 : 0;
    was.stoop = 0;
    was.mount = s.driving;
  }
  was.air = toward(was.air, flying, dt, v.ms);
  // Hold the dive framing through the talon pass and the opening of the wings.
  const fast = o.act === ACT_HOLD || (o.act === ACT_SWING && o.creatureSide !== 0) || (o.act === ACT_COOL && o.creatureMode === SOAR_GLIDE);
  was.stoop = toward(was.stoop, flying && fast, dt, v.stoopMs);
  const air = smooth(was.air), stoop = smooth(was.stoop);
  if (air <= 0) return;
  view.boom *= (1 + (v.back - 1) * air) * (1 + (v.stoop - 1) * stoop);
  view.forward += v.ahead * f.reg.bodyHeight[s.bodyKind]! * air * Math.max(0, -Math.sin(f.lookPitch));
}

MOUNT_VIEW.fly = soarView;
