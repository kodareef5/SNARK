// fetch: an animal runs to a bag lying near, takes what it holds (only the item, if one is named) and brings it to a
// role's first body, into its bag. With nothing lying there, it calls and goes on.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import { PACE, type Verb } from "./api.ts";

interface Fetch {
  bag: number;
  got: boolean;
}

export const fetch: Verb<StepOf<"fetch">> = {
  spec: VERB_SPECS.fetch,
  moves: true,
  most: 60,
  words: (st) => `fetching ${st.item ?? "a bag"} for ${st.to}`,
  run(b, st, api) {
    const bag = api.bodies.carry;
    if (!b.begun) {
      b.begun = true;
      const here = api.bodies.at(b.pid);
      const found = bag && here ? bag.lying(here.x, here.z, st.r ?? 12, st.item) : null;
      if (!found) {
        api.bodies.beast?.sound(b.pid);
        return api.advance(b);
      }
      b.work = { bag: found.pid, got: false } satisfies Fetch;
      b.tx = found.x;
      b.tz = found.z;
      return api.walk(b, PACE.run);
    }
    const w = b.work as Fetch;
    if (!w.got) {
      if (!api.there(b, 1.6)) return api.carry(b, PACE.run);
      api.stand(b);
      if (bag!.pickUp(b.pid, w.bag, st.item) <= 0) return api.advance(b);
      w.got = true;
      return;
    }
    const to = b.story?.parts.find((p) => p.role === st.to && p.pid !== undefined && !p.gone)?.pid;
    if (to === undefined) return api.advance(b);
    const at = api.target(b, { role: st.to });
    b.tx = at.x;
    b.tz = at.z;
    if (!api.there(b, 2)) {
      api.walk(b, PACE.walk);
      return api.carry(b, PACE.walk);
    }
    api.stand(b);
    // What it carries is what it fetched: all of it goes into the role's bag.
    for (const [item, n] of Object.entries(api.bodies.bag?.carried(b.pid).items ?? {})) bag!.give(b.pid, { pid: to }, item, n);
    api.advance(b);
  },
};
