// ride: walks to the passenger door of another role's car and gets in beside its driver; on once seated.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import { PACE, type Verb } from "./api.ts";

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
    if (b.boarding) return;
    const door = api.bodies.door(b.car, "passenger"), at = api.bodies.at(b.pid);
    if (door && at && Math.hypot(door.x - at.x, door.z - at.z) < 2.5) b.boarding = api.bodies.board(b.pid, b.car, "passenger");
    if (door && !b.boarding) {
      // Not yet near enough: on to the door; out of everyone's sight it is walked there.
      api.bodies.goTo(b.pid, door.x, door.z, PACE.walk);
      b.tx = door.x;
      b.tz = door.z;
      api.carry(b, PACE.walk);
    }
  },
};
