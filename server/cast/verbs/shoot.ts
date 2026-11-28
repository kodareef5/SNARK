// shoot: fires the gun in its hand at a target in bursts (server/cast/gunfire.ts), for its seconds once it fires, or until
// the target is down or gone, or the rounds are spent.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import { gunfight, gunfire } from "../gunfire.ts";
import { targetWords, type Verb } from "./api.ts";

export const shoot: Verb<StepOf<"shoot">> = {
  spec: VERB_SPECS.shoot,
  most: 60,
  words: (st) => `shooting at ${targetWords(st.target)}`,
  run(b, st, api) {
    if (!b.begun) {
      const foe = api.foe(b, st.target);
      if (!foe) return api.advance(b);
      b.gun = gunfire(foe, api.tick, api.rng, api.world.rate, { seconds: st.s ? api.rng.range(st.s[0], st.s[1]) : 0, wide: st.wide });
      b.begun = true;
    }
    if (!b.gun || gunfight(b, api, b.gun) !== "on") api.advance(b);
  },
};
