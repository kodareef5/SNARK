// fly: flies its helicopter up over everything on the way, across, and over a target; down on clear ground by it and out
// (unless it stays at the controls), held over it a while, or once round it first.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import { targetWords, type Verb } from "./api.ts";

export const fly: Verb<StepOf<"fly">> = {
  spec: VERB_SPECS.fly,
  moves: true,
  most: 300,
  words: (st) => `fly ${st.land ? "down at" : st.hover ? "over" : "to"} ${targetWords(st.to)}`,
  run(b, st, api) {
    const how = { mode: st.land ? "land" : st.hover ? "hover" : "over", ...(st.hover ? { hover: st.hover } : {}), ...(st.round ? { round: st.round } : {}), ...(st.stay ? { stay: true } : {}) } as const;
    api.flyTo(b, api.target(b, st.to), how);
  },
};
