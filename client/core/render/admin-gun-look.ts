import { gunTint } from "../../../shared/admin-gun.ts";
import { nearestColour } from "../../../shared/pack/palette.ts";
import { GEAR_HELD } from "../../../shared/sim/entities.ts";
import { ACT_NONE, HOLD_PISTOL } from "../../../shared/sim/weapon.ts";
import { compile, GRIP_RIGHT } from "../../../shared/anim/strikes.ts";
import type { AppFrame } from "../frame.ts";
import type { OwnBody } from "./scene.ts";

const ADMIN_GRIP = compile("human/admin_gun", GRIP_RIGHT, [{
  t: 0,
  r: { eye: [-.14, -.24, .22], haft: [.04, .03, 1], edge: [.16, 1, 0], curl: 1 },
}]);

export class AdminGunLook {
  readonly move = ADMIN_GRIP;
  tint = 0;
  private readonly tints = new Uint16Array(4);

  /** The local pose borrows the plasma pistol. Only its draw takes the mode colour. */
  pose(mode: number, f: AppFrame, body: OwnBody): this | null {
    const pistol = f.reg.index.get("core:pistol_plasma");
    if (!pistol) return null;
    body.gear[GEAR_HELD] = pistol;
    body.state.setAction(ACT_NONE, HOLD_PISTOL, 0);
    if (!this.tints[mode]) {
      const rgb = gunTint(mode);
      this.tints[mode] = nearestColour(f.scene.palette, rgb >>> 16, (rgb >>> 8) & 255, rgb & 255) + 1;
    }
    this.tint = this.tints[mode]!;
    return this;
  }
}
