// carry: takes an item from its own bag into its hand and walks it to a target, looking again each second where the
// target moves; with `hand`, gives it there to another role's body (which takes it in hand) or to the player, bag to
// bag through the items, all or nothing. One that lacks the item, or whose taker has no room, keeps it and goes on.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Someone } from "../stage.ts";
import { PACE, targetWords, type Body, type StageApi, type Verb } from "./api.ts";

/** Metres from the taker it hands over within. */
const HAND_M = 2.5;

export const carry: Verb<StepOf<"carry">> = {
  spec: VERB_SPECS.carry,
  moves: true,
  words: (st) => `carrying ${st.item} to ${st.hand ?? targetWords(st.to)}`,
  run(b, st, api) {
    const bag = api.bodies.carry, n = st.n ?? 1;
    if (!b.begun) {
      b.begun = true;
      if (!bag || bag.count(b.pid, st.item) < n || !bag.ready(b.pid, st.item)) return api.advance(b);
      api.bodies.hold(b.pid, st.item);
      aim(b, st, api);
      api.walk(b, PACE.walk);
      b.until = api.tick + api.world.rate;
      return;
    }
    if (api.tick >= b.until && live(st)) {
      aim(b, st, api);
      api.walk(b, PACE.walk);
      b.until = api.tick + api.world.rate;
    }
    if (!api.there(b, 1.5)) return api.carry(b, PACE.walk);
    const to = st.hand ? taker(b, st.hand, api) : null;
    if (to && bag!.give(b.pid, to, st.item, n)) {
      api.bodies.hold(b.pid, null);
      if ("pid" in to && bag!.ready(to.pid, st.item)) api.bodies.hold(to.pid, st.item);
      const s = b.story!;
      s.history.push(`${b.c.name} handed over ${st.item}`);
      if ("player" in to) s.lead = to.player;
    }
    api.stand(b);
    api.advance(b);
  },
};

/** The target moves (a role, the player): it is looked for again each second. */
const live = (st: StepOf<"carry">) => st.to === "player" || st.to === "culprit" || (typeof st.to === "object" && "role" in st.to) || st.hand !== undefined;

function aim(b: Body, st: StepOf<"carry">, api: StageApi): void {
  const t = st.hand === "player" ? api.target(b, "player") : st.hand ? api.target(b, { role: st.hand }) : api.target(b, st.to);
  b.tx = t.x;
  b.tz = t.z;
}

/** Whom it hands to: the story's nearest player, or the role's first body, within reach. */
function taker(b: Body, hand: string, api: StageApi): Someone | null {
  const here = api.bodies.at(b.pid), s = b.story!;
  if (!here) return null;
  if (hand === "player") {
    let best: Someone | null = null, bestD = HAND_M + 1.5;
    for (const p of api.players) {
      const d = Math.hypot(p.x - here.x, p.z - here.z);
      if ((s.for.includes(p.name) || s.engaged.includes(p.name)) && d < bestD) (best = { player: p.name }), (bestD = d);
    }
    return best;
  }
  for (const p of s.parts) {
    if (p.role !== hand || p.pid === undefined || p.gone || p.pid === b.pid) continue;
    const at = api.bodies.at(p.pid);
    if (at && Math.hypot(at.x - here.x, at.z - here.z) < HAND_M + 1.5) return { pid: p.pid };
  }
  return null;
}
