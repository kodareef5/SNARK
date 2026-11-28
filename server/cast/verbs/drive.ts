// drive: drives its car to a target, out at the end unless it stays at the wheel; on foot when it has no car.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import { targetWords, type Verb } from "./api.ts";

export const drive: Verb<StepOf<"drive">> = {
  spec: VERB_SPECS.drive,
  moves: true,
  words: (st) => `drive ${targetWords(st.to)}`,
  run(b, st, api) {
    api.driveTo(b, api.target(b, st.to), st.stay ? "stay" : "alight", st.fast);
  },
};
