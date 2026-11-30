// harvest: takes the best tool it carries for the material in hand, walks to the nearest node of it and works it at a
// survivor's swing, into its bag, until the node is used up or it has swung enough. The node is the world's own: it
// depletes and grows back as for players. Nodes stand only where a survivor is near, so out of sight it finds none. A
// node another worker is at or bound for is passed over, so a crew spreads over a stand of trees.

import type { Material } from "../../../shared/cast/catalogue.ts";
import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import { SWING_TICKS } from "../../../shared/sim/weapon.ts";
import { PACE, type Body, type StageApi, type Verb } from "./api.ts";

/** Metres about it a worker looks for a node within, once as the step begins. */
export const NODE_M = 45;
/** Swings it gives a node unless the step says. */
const SWINGS = 12;

const WORK_MOTION: Record<Material, string> = {
  wood: "work_chop", stone: "work_mine", metal: "work_mine", fiber: "work_harvest",
};

interface Gather {
  key: number;
  x: number;
  z: number;
  swings: number;
  next: number;
  there: boolean;
  movingTool: boolean;
}

/** Seconds a worker's claim on its node lasts unless it renews it: others look for another meanwhile. */
const CLAIM_S = 10;
/** Per stage, the node each worker is at or on its way to, and the tick it last said so. */
const claims = new WeakMap<object, Map<number, { pid: number; t: number }>>();

export const harvest: Verb<StepOf<"harvest">> = {
  spec: VERB_SPECS.harvest,
  words: (st) => `gathering ${st.material}`,
  run: (b, st, api) => gather(b, st.material, st.n ?? SWINGS, false, api),
};

/** One turn of working a node of a material; with `tool`, only with a tool for it in hand (a miner's pick). */
export function gather(b: Body, material: Material, most: number, tool: boolean, api: StageApi): void {
  const node = api.bodies.node, tick = api.tick;
  if (!b.begun) {
    b.begun = true;
    const here = api.bodies.at(b.pid);
    if (!node || !here) return api.advance(b);
    if (!node.grip(b.pid, material) && tool) {
      api.speak(b, "no_tool");
      return api.advance(b);
    }
    let mine = claims.get(api.bodies);
    if (!mine) claims.set(api.bodies, (mine = new Map()));
    const held = mine, stale = tick - CLAIM_S * api.world.rate;
    const found = node.nearest(here.x, here.z, NODE_M, material, (key) => {
      const c = held.get(key);
      return !!c && c.pid !== b.pid && c.t > stale;
    });
    if (!found) return api.advance(b);
    held.set(found.key, { pid: b.pid, t: tick });
    b.work = { key: found.key, x: found.x, z: found.z, swings: 0, next: 0, there: false, movingTool: false } satisfies Gather;
    // To the near side of its trunk, where a swing reaches it.
    const d = Math.hypot(here.x - found.x, here.z - found.z) || 1, off = found.r + 0.7;
    b.tx = found.x + ((here.x - found.x) / d) * off;
    b.tz = found.z + ((here.z - found.z) / d) * off;
    api.walk(b, PACE.walk);
    return;
  }
  const w = b.work as Gather;
  const claim = claims.get(api.bodies)?.get(w.key);
  if (claim?.pid === b.pid) claim.t = tick;
  if (!w.there) {
    if (!api.there(b, 1.2)) return api.carry(b, PACE.walk);
    w.there = true;
    api.stand(b);
    api.bodies.face(b.pid, w.x, w.z);
    w.next = tick + SWING_TICKS;
  }
  if (!w.movingTool) w.movingTool = api.bodies.emote(b.pid, WORK_MOTION[material]);
  if (tick < w.next) return;
  w.next = tick + SWING_TICKS;
  if (!node!.strike(b.pid, w.key) || ++w.swings >= most || !node!.standing(w.key)) {
    if (claim?.pid === b.pid) claims.get(api.bodies)!.delete(w.key);
    api.bodies.stopEmote(b.pid);
    api.advance(b);
  }
}
