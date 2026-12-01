import type { CreatureAsset } from "../../../../../tools/art/spec.ts";

const loops = ["idle", "swim_idle", "swim", "swim_sprint", "swim_turn", "swim_ascend", "swim_descend", "torpor_idle"];
const gestures = ["attack", "flinch", "torpor_in", "torpor_eat", "torpor_out_swim", "death"];

export const clips = [
  ...loops.map(name => ({ name, source: name, loop: true })),
  ...gestures.map(name => ({ name, source: name, loop: false })),
] satisfies CreatureAsset["clips"];

export const gaits = {
  swim: { stride: 3.2 * 40 / 30, stated: "One complete caudal stroke at cruising speed." },
  swim_sprint: { stride: 4.8 * 24 / 30, stated: "One complete caudal stroke at sprint speed." },
} satisfies CreatureAsset["gaits"];
