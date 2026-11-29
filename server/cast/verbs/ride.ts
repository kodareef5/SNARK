// ride: walks to the passenger door of another role's car and gets in beside its driver; on once seated.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const ride: Verb<StepOf<"ride">> = {
  spec: VERB_SPECS.ride,
  run(b, st, api) {
    const drv = b.story!.parts.find((p) => p.role === st.with && p.pid !== undefined);
    const db = drv ? api.byPid.get(drv.pid!) : undefined;
    if (!db || db.car < 0) return api.advance(b);
    if (!b.begun) {
      b.car = db.car;
      if (db.craft) b.craft = db.craft;
      b.passenger = true;
      b.begun = true;
    }
    if (api.bodies.seated(b.pid)) {
      b.boarding = false;
      return api.advance(b);
    }
    api.getIn(b);
  },
};
