import type { CreatureAsset } from "../../../../../tools/art/spec.ts";

const loops = [
  "idle", "swim_idle", "swim", "swim_sprint", "swim_surge", "swim_turn", "swim_ascend",
  "swim_descend", "fall", "torpor_idle",
];
const gestures = [
  "attack", "flinch", "death", "jump", "land", "land_swim", "torpor_in", "torpor_eat",
  "torpor_out_swim",
];

export const clips = [
  ...loops.map(name => ({ name, source: name, loop: true })),
  ...gestures.map(name => ({ name, source: name, loop: false })),
] satisfies CreatureAsset["clips"];

export const gaits = {
  swim: { stride: 3.3 * 44 / 30, speed: 3.3, stated: "The tail sweeps once in a cruise stroke." },
  swim_sprint: { stride: 4.7 * 30 / 30, speed: 4.7, stated: "The fins tuck through a faster tail stroke." },
  swim_surge: { stride: 9 * 18 / 30, speed: 9, stated: "The tail beats at the fastest pose speed." },
} satisfies CreatureAsset["gaits"];
