// command: an owner tells a creature role's animals what to do over their own steps, for a while: follow it, stay where
// they are, or go for a target (a survivor only as their scene allows). The owner goes on at once.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const command: Verb<StepOf<"command">> = {
  spec: VERB_SPECS.command,
  words: (st) => `telling ${st.whom} to ${st.order}`,
  run(b, st, api) {
    const s = st.s ?? [30, 30];
    api.command(b, st.whom, st.order, st.target, api.rng.range(s[0], s[1]));
    api.advance(b);
  },
};
