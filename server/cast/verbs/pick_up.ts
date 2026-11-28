// pick_up: walks to the nearest bag lying within reach (one holding the item, if named) and takes what it holds. With
// none there, it says its `robbed` line if it has one.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import { PACE, type Verb } from "./api.ts";

interface PickUp {
  bag: number;
}

export const pick_up: Verb<StepOf<"pick_up">> = {
  spec: VERB_SPECS.pick_up,
  moves: true,
  most: 40,
  words: (st) => `picking up ${st.item ?? "a bag"}`,
  run(b, st, api) {
    const bag = api.bodies.carry;
    if (!b.begun) {
      b.begun = true;
      const here = api.bodies.at(b.pid);
      const found = bag && here ? bag.lying(here.x, here.z, st.r ?? 12, st.item) : null;
      // Gone (someone took it): it says so if it has words for that.
      if (!found) {
        if (bag) api.speak(b, "robbed");
        return api.advance(b);
      }
      b.work = { bag: found.pid } satisfies PickUp;
      b.tx = found.x;
      b.tz = found.z;
      api.walk(b, PACE.walk);
      return;
    }
    if (!api.there(b, 1.4)) return api.carry(b, PACE.walk);
    api.stand(b);
    api.bodies.emote(b.pid, "kneel");
    bag!.pickUp(b.pid, (b.work as PickUp).bag, st.item);
    api.advance(b);
  },
};
