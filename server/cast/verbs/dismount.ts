// dismount: gets off its animal and stands beside it; the animal goes on with its own steps. On foot already, it goes on.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const dismount: Verb<StepOf<"dismount">> = {
  spec: VERB_SPECS.dismount,
  most: 15,
  words: () => "getting off",
  run(b, _st, api) {
    const seat = api.bodies.mount;
    if (!seat || b.mount === undefined) return api.advance(b);
    if (seat.boarding(b.pid)) return;
    if (seat.on(b.pid) !== b.mount) {
      api.unmount(b, true);
      return api.advance(b);
    }
    b.alighting = true;
    // No room to get off here: it tries again next turn, and is let go at its most.
    seat.alight(b.pid);
  },
};
