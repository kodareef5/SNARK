// queue: joins the place's queue, keeps its slot as the line moves up, and goes on once served.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import { PACE, QUEUE_MOST, type Verb } from "./api.ts";

export const queue: Verb<StepOf<"queue">> = {
  spec: VERB_SPECS.queue,
  most: QUEUE_MOST,
  run(b, _st, api) {
    const q = api.queueAt(b.story!);
    if (!b.begun) {
      q.join(b.c.id);
      b.served = false;
      b.begun = true;
    }
    if (b.served || q.place(b.c.id) < 0) return api.advance(b);
    const slot = q.slot(q.place(b.c.id));
    if (Math.abs(slot.x - b.tx) + Math.abs(slot.z - b.tz) > 0.3) {
      b.tx = slot.x;
      b.tz = slot.z;
      api.walk(b, PACE.walk);
    }
    api.carry(b, PACE.walk);
  },
};
