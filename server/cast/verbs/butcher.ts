// butcher: walks to the nearest carcass of a creature and works it with what it holds, into its bag, a blow at a
// survivor's swing, until nothing is left of it or it has given enough blows. A person's body is never butchered.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import { SWING_TICKS } from "../../../shared/sim/weapon.ts";
import { PACE, type Verb } from "./api.ts";

/** Metres about it a carcass is looked for within. */
const CARCASS_M = 30;

interface Butcher {
  carcass: number;
  x: number;
  z: number;
  blows: number;
  next: number;
  there: boolean;
}

export const butcher: Verb<StepOf<"butcher">> = {
  spec: VERB_SPECS.butcher,
  words: () => "butchering",
  run(b, st, api) {
    const wild = api.bodies.wild, tick = api.tick;
    if (!b.begun) {
      b.begun = true;
      const here = api.bodies.at(b.pid);
      const c = wild && here ? wild.carcass(here.x, here.z, CARCASS_M) : null;
      if (!c) return api.advance(b);
      b.work = { carcass: c.pid, x: c.x, z: c.z, blows: 0, next: 0, there: false } satisfies Butcher;
      const d = Math.hypot(here!.x - c.x, here!.z - c.z) || 1;
      b.tx = c.x + ((here!.x - c.x) / d) * 1.2;
      b.tz = c.z + ((here!.z - c.z) / d) * 1.2;
      api.walk(b, PACE.walk);
      return;
    }
    const w = b.work as Butcher;
    if (!w.there) {
      if (!api.there(b, 1.2)) return api.carry(b, PACE.walk);
      w.there = true;
      api.stand(b);
      api.bodies.face(b.pid, w.x, w.z);
      api.bodies.emote(b.pid, "kneel");
      w.next = tick + SWING_TICKS * 2;
      return;
    }
    if (tick < w.next) return;
    w.next = tick + SWING_TICKS * 2;
    if (!wild!.butcher(b.pid, w.carcass) || ++w.blows >= (st.n ?? 12)) {
      api.bodies.stopEmote(b.pid);
      api.advance(b);
    }
  },
};
