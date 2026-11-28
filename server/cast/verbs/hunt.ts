// hunt: finds a wild creature near (never a tame), stalks it to a shot's range and brings it down with the gun in its
// hand, in bursts as any gunfight, holding fire while a survivor or one of the stage's people stands in the line; with no
// gun, or none loaded, it closes in with what it holds. Prey that turns on the hunter is trouble to everyone near (a
// `beast` incident), and the hunt goes on as a fight for its life.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import { gunfight, gunfire } from "../gunfire.ts";
import { PACE, type Body, type StageApi, type Verb } from "./api.ts";

/** Metres about it a hunter looks for game within unless the step says; metres it stalks to before it fires. */
const GAME_M = 80, STALK_M = 14;
/** Seconds between looks for game while none is found. */
const LOOK_S = 3;

interface Hunt {
  prey: number;
  next: number;
  turned: boolean;
  melee: boolean;
}

export const hunt: Verb<StepOf<"hunt">> = {
  spec: VERB_SPECS.hunt,
  moves: true,
  most: 90,
  words: () => "hunting",
  run(b, st, api) {
    const wild = api.bodies.wild, tick = api.tick, rate = api.world.rate;
    if (!wild) return api.advance(b);
    if (!b.begun) {
      b.begun = true;
      b.work = { prey: -1, next: 0, turned: false, melee: false } satisfies Hunt;
    }
    const w = b.work as Hunt;
    const here = api.bodies.at(b.pid);
    if (!here) return;
    if (w.prey < 0) {
      if (tick < w.next) return;
      w.next = tick + LOOK_S * rate;
      w.prey = wild.near(here.x, here.z, st.r ?? GAME_M, st.kinds);
      if (w.prey < 0) return;
      b.story!.history.push(`${b.c.name} went after game`);
    }
    const m = wild.where(w.prey);
    // Down (or gone): the hunt is over, the carcass where it fell.
    if (!m) return done(b, api);
    if (!w.turned && wild.targetOf(w.prey) === b.pid) {
      w.turned = true;
      api.incident(m.x, m.z, "beast", w.prey);
      api.speak(b, "turned");
    }
    const held = w.melee ? null : api.bodies.gun?.held(b.pid);
    if (held && held.loaded + held.carried > 0) {
      if (!b.gun) {
        // Stalking: closer at a walk, looking again each second, until it is in range.
        if (Math.hypot(m.x - here.x, m.z - here.z) > STALK_M && !w.turned) {
          if (tick >= w.next) {
            b.tx = m.x;
            b.tz = m.z;
            api.walk(b, PACE.walk);
            w.next = tick + rate;
          }
          return api.carry(b, PACE.walk);
        }
        b.gun = gunfire({ pid: w.prey }, tick, api.rng, rate, { game: true });
      }
      const r = gunfight(b, api, b.gun);
      if (r === "on") return;
      b.gun = null;
      if (r === "empty") w.melee = true;
      else if (!wild.where(w.prey)) return done(b, api);
      // It got away, or out of sight: the hunt is let go.
      else return api.advance(b);
    }
    if (!api.bodies.fighting(b.pid) && !api.bodies.attack(b.pid, { pid: w.prey })) return api.advance(b);
  },
};

function done(b: Body, api: StageApi): void {
  b.gun = null;
  if (api.bodies.fighting(b.pid)) api.bodies.calm(b.pid);
  api.advance(b);
}
