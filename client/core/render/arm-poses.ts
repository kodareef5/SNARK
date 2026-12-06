// The first-person arm solver arrives with the effects after the first world frame.

import type { ownArms, ownSeatArms, PunchGuard, ToolCarry } from "./own-arms.ts";

export const ARM_POSES: { code: {
  ownArms: typeof ownArms;
  ownSeatArms: typeof ownSeatArms;
  PunchGuard: typeof PunchGuard;
  ToolCarry: typeof ToolCarry;
} | null } = { code: null };
