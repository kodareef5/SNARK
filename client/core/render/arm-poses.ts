import type { closeGrip } from "./grip.ts";
// The first-person arm solver arrives with the effects after the first world frame.

import type { ownArms, ownSeatArms, PunchGuard, ToolCarry } from "./own-arms.ts";
import type { chainsaw } from "./chainsaw.ts";
import type { weaponGrip } from "./weapon-grip.ts";

export const ARM_POSES: { code: {
  closeGrip: typeof closeGrip;
  chainsaw: typeof chainsaw;
  weaponGrip: typeof weaponGrip;
  ownArms: typeof ownArms;
  ownSeatArms: typeof ownSeatArms;
  PunchGuard: typeof PunchGuard;
  ToolCarry: typeof ToolCarry;
} | null } = { code: null };
