// Other people's threats to the player, for the music (music.ts). A survivor or a person not of the player's tribe
// holding a gun or a bow pointed at the player is a threat about; one shooting or drawing so, or swinging at the
// player from close, comes at it. Hunting creatures are counted by creatures.ts, turrets by their rows (mounts-late.ts).

import { AnimState, CUE_DEAD, PITCH_STEPS } from "../../../shared/anim/pose.ts";
import { ACT_DRAW, ACT_HOLD, ACT_SWING, HOLD_BOW, HOLD_PISTOL, HOLD_RIFLE } from "../../../shared/sim/weapon.ts";
import type { RemoteSample } from "../session.ts";

/** Metres within which a weapon pointed at the player is a threat, and one fired at it; and how near a swing must be. */
export const AIM_NEAR = 40;
export const FIRE_REACH = 120;
export const SWING_NEAR = 4;
/** Metres the line of a weapon may pass beside the player, and above or below it, and still be pointed at it. */
const AIM_MISS = 2.5;
const AIM_RISE = 4;
/** Metres above the feet the player is aimed at. */
const CHEST = 1.3;

export class ArmedThreats {
  /** This frame: bodies pointing a weapon at the player, and those of them shooting or swinging at it. */
  aiming = 0;
  firing = 0;
  private readonly st = new AnimState();

  /**
   * Counts the threats of `remote` to the player `ownId` of tribe `team` (0 for none) at (ex, ey, ez), its feet; `isBody`
   * says which kinds are survivors or people.
   */
  update(remote: RemoteSample, ownId: number, team: number, ex: number, ey: number, ez: number, isBody: (kind: number) => boolean): void {
    this.aiming = this.firing = 0;
    const st = this.st;
    for (let i = 0; i < remote.count; i++) {
      if (remote.id[i] === ownId || !isBody(remote.kind[i]!) || remote.seat[i] !== 0 || (remote.flags[i]! & 8) !== 0 || (remote.cue[i]! & CUE_DEAD) !== 0) continue;
      if (team !== 0 && remote.team[i] === team) continue;
      const dx = ex - remote.x[i]!, dz = ez - remote.z[i]!;
      const d = Math.hypot(dx, dz);
      if (d > FIRE_REACH) continue;
      const yaw = remote.yaw[i]!, fx = Math.sin(yaw), fz = Math.cos(yaw);
      const along = dx * fx + dz * fz;
      if (along <= 0 || Math.abs(dx * fz - dz * fx) > AIM_MISS) continue;
      st.unpack(remote.anim[i]!, remote.cue[i]!);
      if (st.out) continue;
      const act = st.action & 7, hold = (st.action >> 3) & 7;
      if (hold === HOLD_BOW || hold === HOLD_RIFLE || hold === HOLD_PISTOL) {
        const rise = along * Math.tan((st.pitch / PITCH_STEPS) * (Math.PI / 2));
        if (Math.abs(ey + CHEST - (remote.y[i]! + CHEST + rise)) > AIM_RISE) continue;
        const shooting = act === ACT_SWING || act === ACT_DRAW || act === ACT_HOLD;
        if (!shooting && d > AIM_NEAR) continue;
        this.aiming++;
        if (shooting) this.firing++;
      } else if (act === ACT_SWING && d < SWING_NEAR) {
        this.aiming++;
        this.firing++;
      }
    }
  }
}
