// mine: harvest with a pick in hand, at stone or at a rock that bears ore. One that carries no pick says so and gives up.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";
import { gather } from "./harvest.ts";

export const mine: Verb<StepOf<"mine">> = {
  spec: VERB_SPECS.mine,
  words: (st) => `mining ${st.material ?? "stone"}`,
  run: (b, st, api) => gather(b, st.material ?? "stone", st.n ?? 12, true, api),
};
