// mount: walks to an animal of a creature role of its story and gets on it, saddling it from its own bag if it wears no
// saddle; on once seated. From then its walking is the animal's, and the animal's own steps wait, till it dismounts.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import { PACE, type Body, type Verb } from "./api.ts";

/** Metres from its rider within which an animal stands still to be got on. */
const HOLD_M = 8;

export const mount: Verb<StepOf<"mount">> = {
  spec: VERB_SPECS.mount,
  moves: true,
  most: 60,
  words: (st) => `getting on ${st.on}`,
  run(b, st, api) {
    const seat = api.bodies.mount;
    if (!seat) return api.advance(b);
    if (b.mount !== undefined) {
      if (seat.on(b.pid) === b.mount) {
        b.saddled = true;
        b.boarding = false;
        return api.advance(b);
      }
      if (seat.boarding(b.pid)) return;
      // Refused as it landed (the animal moved off, the seat was taken): it tries again.
      api.unmount(b, true);
    }
    let animal: Body | undefined;
    for (const p of b.story!.parts) {
      const o = p.role === st.on && p.pid !== undefined && !p.gone ? api.byPid.get(p.pid) : undefined;
      if (o?.beast && o.rider === undefined && api.bodies.alive(o.pid)) {
        animal = o;
        break;
      }
    }
    const at = api.bodies.at(b.pid), to = animal ? api.bodies.at(animal.pid) : null;
    if (!animal || !at || !to) return api.advance(b);
    if (Math.hypot(to.x - at.x, to.z - at.z) < HOLD_M) api.stand(animal);
    if (seat.reaches(b.pid, animal.pid)) {
      // No saddle to be had, or no room: it goes on on foot.
      if (!seat.seat(b.pid, animal.pid)) return api.advance(b);
      api.mounting(b, animal);
      b.boarding = true;
      return;
    }
    b.tx = to.x;
    b.tz = to.z;
    api.walk(b, PACE.walk);
    api.carry(b, PACE.walk);
  },
};
