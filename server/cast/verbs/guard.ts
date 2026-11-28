// guard: an animal stands by a place or a role and drives off whoever comes near and is not of its story. A wild creature
// (or a survivor's tame, where the step says) it goes for; one of Cast's people it charges at, who takes fright; a survivor
// it calls at and charges, stopping short, and bites only where its scene is hostile and the survivor is not spared.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import { PACE, targetWords, type Verb } from "./api.ts";

/** Seconds between its warnings to one it may not bite, and that a bite may go on; metres it strays from its post before it
 * goes back, and stops short of one it charges. */
const WARN_S = 6, BITE_S = 15, POST_M = 3, SHORT_M = 2.2;

interface Guard {
  /** The tick it looks about again, it last gave warning, and a bite under way ends by. */
  next: number;
  warned: number;
  biting: number;
}

export const guard: Verb<StepOf<"guard">> = {
  spec: VERB_SPECS.guard,
  over: (b, api) => b.begun && api.tick > b.until,
  words: (st) => `guarding ${st.at ? targetWords(st.at) : "the place"}`,
  run(b, st, api) {
    const tick = api.tick, rate = api.world.rate;
    if (!b.begun) {
      const s = st.s ?? [60, 60];
      b.until = tick + Math.round(api.rng.range(s[0], s[1]) * rate);
      b.work = { next: 0, warned: -Infinity, biting: 0 } satisfies Guard;
      b.begun = true;
    }
    const w = b.work as Guard;
    if (w.biting > 0) {
      if (tick < w.biting && api.bodies.fighting(b.pid)) return;
      api.bodies.calm(b.pid);
      w.biting = 0;
    }
    if (tick < w.next) return api.carry(b, PACE.walk);
    w.next = tick + rate;
    const here = api.bodies.at(b.pid);
    if (!here) return;
    const post = api.target(b, st.at ?? "place");
    const who = api.intruder(b, post.x, post.z, st.r ?? 8, st.tames ?? false);
    if (who) {
      api.bodies.face(b.pid, who.x, who.z);
      if (who.bite) {
        if (api.engage(b, who.foe)) w.biting = tick + BITE_S * rate;
        return;
      }
      if (tick - w.warned >= WARN_S * rate) {
        w.warned = tick;
        api.bodies.beast?.sound(b.pid);
        if (who.body) api.scare(who.body, b);
      }
      const d = Math.hypot(who.x - here.x, who.z - here.z) || 1;
      if (d <= SHORT_M + 0.5) return api.stand(b);
      b.tx = who.x - ((who.x - here.x) / d) * SHORT_M;
      b.tz = who.z - ((who.z - here.z) / d) * SHORT_M;
      return api.walk(b, PACE.run);
    }
    if (Math.hypot(post.x - here.x, post.z - here.z) > POST_M) {
      b.tx = post.x;
      b.tz = post.z;
      return api.walk(b, PACE.walk);
    }
    api.stand(b);
  },
};
