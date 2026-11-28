// goto: walks to a target. A walk is given as long as its distance needs at its pace, with time to spare; one going to
// a role or a player looks again where it is each second. A stroll begun out of every survivor's view is walked.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import { VIEW_M } from "../density.ts";
import { PACE, SPEED, STEP_MOST, TURN, targetWords, type Verb } from "./api.ts";

export const goto: Verb<StepOf<"goto">> = {
  spec: VERB_SPECS.goto,
  moves: true,
  over: (b, api) => b.begun && api.tick > b.until,
  words: (st) => `goto ${targetWords(st.to)}`,
  run(b, st, api) {
    const tick = api.tick, age = (tick - b.part!.since) / api.world.rate;
    const live = typeof st.to === "object" && "role" in st.to || st.to === "player";
    let pace: number = PACE[st.pace ?? "walk"];
    if (!b.begun || (live && age % 1 < TURN / api.world.rate)) {
      const t = api.target(b, st.to);
      b.tx = t.x;
      b.tz = t.z;
      const here = api.bodies.at(b.pid);
      if (!b.begun && pace === PACE.stroll && here && !api.players.some((p) => Math.hypot(p.x - here.x, p.z - here.z) < VIEW_M)) b.hurry = true;
      if (b.hurry) pace = PACE.walk;
      api.walk(b, pace);
      if (!b.begun) {
        const d = here ? Math.hypot(t.x - here.x, t.z - here.z) : 0;
        b.until = tick + Math.round(Math.max(STEP_MOST, (1.6 * d) / SPEED[pace]! + 30) * api.world.rate);
      }
      b.begun = true;
    } else if (b.hurry) pace = PACE.walk;
    if (api.there(b, live ? 2.5 : 1.2)) {
      b.hurry = false;
      api.advance(b);
    } else api.carry(b, pace);
  },
};
