// follow: walks after a leader a few metres off, looking again each second: the story's player, another role's body, or
// whoever holds an item in hand now (a group after a raised umbrella, which may change hands). Followers of one leader
// stand in a loose arc on their own side of it, not in single file. It stops when the leader is out of reach for a few
// seconds, stands idle a while, or its time runs out.

import type { Story } from "../../../shared/cast/state.ts";
import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Someone } from "../stage.ts";
import { PACE, type Body, type StageApi, type Verb } from "./api.ts";

/** Metres a leader may be off and still be followed; seconds out of reach, and standing still, before it gives up. */
const REACH_M = 40, LOST_S = 8, IDLE_S = 30;
/** Metres a leader moves to count as moving; metres from its place in the arc a follower stands still within. */
const MOVED_M = 1.5, CLOSE_M = 1;
/** Followers to a row of the arc, and the radians and metres between them. */
const ROW = 5, APART = 0.5, ROW_M = 1.3;

interface Follow {
  /** Where the leader was when last it moved, and when; when it was last found; the tick to look again. */
  ax: number;
  az: number;
  movedAt: number;
  seenAt: number;
  next: number;
  standing: boolean;
}

/** Who holds each story's item, looked for once a second for the whole group. */
const holders = new WeakMap<Story, { t: number; item: string; who: Someone | null }>();

export const follow: Verb<StepOf<"follow">> = {
  spec: VERB_SPECS.follow,
  moves: true,
  over: (b, api) => b.begun && api.tick > b.until,
  words: (st) => `following ${st.whom === "holder" ? `whoever holds ${st.item}` : typeof st.whom === "string" ? st.whom : st.whom.role}`,
  run(b, st, api) {
    const tick = api.tick, rate = api.world.rate;
    if (!b.begun) {
      const s = st.until ?? [60, 120];
      b.until = tick + Math.round(api.rng.range(s[0], s[1]) * rate);
      b.work = { ax: NaN, az: NaN, movedAt: tick, seenAt: tick, next: 0, standing: false } satisfies Follow;
      b.begun = true;
    }
    const w = b.work as Follow;
    if (tick < w.next) return api.carry(b, PACE.walk);
    w.next = tick + rate;
    const lead = leaderOf(b, st, api);
    if (!lead) {
      if (tick - w.seenAt > LOST_S * rate) return api.advance(b);
      if (!w.standing) api.stand(b);
      w.standing = true;
      return;
    }
    w.seenAt = tick;
    if (!(Math.hypot(lead.x - w.ax, lead.z - w.az) < MOVED_M)) {
      w.ax = lead.x;
      w.az = lead.z;
      w.movedAt = tick;
    }
    if (tick - w.movedAt > IDLE_S * rate) return api.advance(b);
    // The one that holds the item leads, and does not follow itself.
    if (lead.self) {
      if (!w.standing) api.stand(b);
      w.standing = true;
      return;
    }
    const spot = place(b, lead, st.keep ?? 3, api);
    const here = api.bodies.at(b.pid);
    if (!here) return;
    const d = Math.hypot(spot.x - here.x, spot.z - here.z);
    api.bodies.face(b.pid, lead.x, lead.z);
    if (d < CLOSE_M) {
      if (!w.standing) api.stand(b);
      w.standing = true;
      return;
    }
    w.standing = false;
    b.tx = spot.x;
    b.tz = spot.z;
    api.walk(b, d > 12 ? PACE.run : PACE.walk);
  },
};

/** Where its leader is now, within reach; null for none. */
function leaderOf(b: Body, st: StepOf<"follow">, api: StageApi): { x: number; z: number; self: boolean } | null {
  const here = api.bodies.at(b.pid), s = b.story!;
  if (!here) return null;
  const near = (p: { x: number; z: number } | null) => (p && Math.hypot(p.x - here.x, p.z - here.z) <= REACH_M ? p : null);
  if (st.whom === "player") {
    let best: { x: number; z: number } | null = null, bestD = REACH_M;
    for (const p of api.players) {
      if (!s.for.includes(p.name) && !s.engaged.includes(p.name)) continue;
      const d = Math.hypot(p.x - here.x, p.z - here.z);
      if (d <= bestD) (best = p), (bestD = d);
    }
    return best ? { x: best.x, z: best.z, self: false } : null;
  }
  if (st.whom === "holder") {
    const bag = api.bodies.carry;
    if (!bag || !st.item) return null;
    let h = holders.get(s);
    if (!h || h.item !== st.item || api.tick - h.t >= api.world.rate) {
      h = { t: api.tick, item: st.item, who: bag.holder(st.item, here.x, here.z, REACH_M) };
      holders.set(s, h);
    }
    if (!h.who) return null;
    if ("pid" in h.who && h.who.pid === b.pid) return { x: here.x, z: here.z, self: true };
    const at = near(bag.where(h.who));
    return at ? { x: at.x, z: at.z, self: false } : null;
  }
  const role = st.whom.role;
  const part = s.parts.find((p) => p.role === role && p.pid !== undefined && !p.gone && p.pid !== b.pid);
  const at = part ? near(api.bodies.at(part.pid!)) : null;
  return at ? { x: at.x, z: at.z, self: false } : null;
}

/** Its place about the leader: `keep` metres off on the followers' own side, each of its role a little apart, rows behind. */
function place(b: Body, lead: { x: number; z: number }, keep: number, api: StageApi): { x: number; z: number } {
  const s = b.story!, role = b.part!.role;
  // Its rank among those of its role, and where they stand on the whole, from the leader.
  let k = 0, n = 0, sx = 0, sz = 0;
  for (const p of s.parts) {
    if (p.role !== role || p.pid === undefined || p.gone) continue;
    if (p === b.part) k = n;
    n++;
    const at = api.bodies.at(p.pid);
    if (at) (sx += at.x - lead.x), (sz += at.z - lead.z);
  }
  const base = sx === 0 && sz === 0 ? (b.pid * 2.39996) % (Math.PI * 2) : Math.atan2(sx, sz);
  const row = Math.floor(k / ROW), inRow = Math.min(ROW, n - row * ROW);
  const a = base + (k % ROW - (inRow - 1) / 2) * APART;
  const r = keep + row * ROW_M + ((b.pid * 7) % 5) * 0.12;
  return { x: lead.x + Math.sin(a) * r, z: lead.z + Math.cos(a) * r };
}
