// sync: stands here until everyone of the story still about has reached a sync of the same name.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import { SYNC_MOST, type Verb } from "./api.ts";

export const sync: Verb<StepOf<"sync">> = {
  spec: VERB_SPECS.sync,
  most: SYNC_MOST,
  run(b, st, api) {
    const s = b.story!;
    const key = `${s.id}:${st.name}`;
    let got = api.synced.get(key);
    if (!got) api.synced.set(key, (got = new Set()));
    if (!b.begun) {
      got.add(b.c.id);
      api.stand(b);
      b.begun = true;
    }
    const waiting = s.parts.filter((p) => !p.gone && !got!.has(p.character));
    if (!waiting.length) api.advance(b);
  },
};
