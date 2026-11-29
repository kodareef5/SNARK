// What the flight suit is heard by (client/core/sound/suit.ts): its loops on the body, a burst once, the wind-up's whine and
// the air at the ear, for the own body and for another survivor from its pose word.

import { expect, test } from "bun:test";
import { AnimState } from "../../shared/anim/pose.ts";
import { JET_BOOST, JET_FULL_SUIT, JET_HOVER, JET_UP, MODE_WALK } from "../../shared/sim/character.ts";
import { ACT_NONE, HOLD_HANDS } from "../../shared/sim/weapon.ts";
import { CUES, KEYS, candidates, cueFaults, cueKey } from "../../shared/sound/cues.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { SUIT_LOOPS, SuitSounds, type SuitBody } from "../../client/core/sound/suit.ts";

const SURVIVOR = 1;
function body(o: Partial<SuitBody> = {}): SuitBody {
  return { vx: 0, vy: 0, vz: 0, grounded: false, mode: MODE_WALK, seat: 0, jetGear: JET_FULL_SUIT, jetThrust: 0, jetCharge: 0, glide: 0, ...o };
}
/** One frame: the loops asked for that are on, by cue, and the one-shots heard. */
function frame(s: SuitSounds, self: SuitBody | null, remote = new RemoteSample(), tick = 100) {
  const on = new Map<string, { id: number; level: number; flat: boolean }>(), once: string[] = [];
  s.update(remote, 0, 0, 0, 7, self, tick, SURVIVOR, () => true, (_o, key) => once.push(KEYS[key]!.key), (id, key, _x, _y, _z, level, isOn, flat) => {
    if (isOn) on.set(KEYS[key]!.key, { id, level, flat });
  });
  return { on, once };
}

test("each suit cue falls back on a sound that exists, played at its own rate", () => {
  expect(cueFaults()).toEqual([]);
  for (const name of ["suit/thrust", "suit/boost", "suit/burst", "suit/charge", "suit/air"]) expect(CUES.find((c) => c.name === name)?.status).toBe("fire");
  expect(candidates("core:survivor", KEYS[cueKey("suit/boost")]!).at(-1)).toEqual({ id: "core:supply/sound/jet", rate: 0.8 });
  expect(candidates("core:world", KEYS[cueKey("suit/air")]!).at(-1)).toEqual({ id: "core:movement/sound/fall", rate: 1 });
});

test("the own suit hums in a hover, roars in a boost, and the air rises with speed", () => {
  const s = new SuitSounds();
  let f = frame(s, body({ jetThrust: JET_HOVER, vz: 4 }));
  expect([...f.on.keys()].sort()).toEqual(["suit/thrust"]);
  f = frame(s, body({ jetThrust: JET_BOOST, vz: 22 }));
  expect([...f.on.keys()].sort()).toEqual(["suit/air", "suit/boost"]);
  const fast = f.on.get("suit/air")!.level;
  f = frame(s, body({ vz: 12 }));
  expect([...f.on.keys()]).toEqual(["suit/air"]);
  expect(f.on.get("suit/air")!.level).toBeLessThan(fast);
  expect(frame(s, body({ grounded: true, vz: 12 })).on.size).toBe(0);
  expect(frame(s, null).on.size).toBe(0);
});

test("a burst is heard once as it leaves, and a wind-up's whine grows", () => {
  const s = new SuitSounds();
  frame(s, body({ jetThrust: JET_HOVER }));
  expect(frame(s, body({ jetThrust: JET_UP })).once).toEqual(["suit/burst"]);
  expect(frame(s, body({ jetThrust: JET_UP })).once).toEqual([]);
  const early = frame(s, body({ jetCharge: 2 })).on.get("suit/charge")!.level;
  const full = frame(s, body({ jetCharge: 16 })).on.get("suit/charge")!.level;
  expect(full).toBeGreaterThan(early);
  expect(full).toBeLessThanOrEqual(1);
});

test("another survivor's boost and wind-up are heard where it is, from its pose word", () => {
  const s = new SuitSounds(), remote = new RemoteSample(), st = new AnimState();
  st.grounded = false;
  st.setMotion(0, 22, 0, 0);
  st.setJet(JET_BOOST, JET_FULL_SUIT);
  st.setAction(ACT_NONE, HOLD_HANDS, 0);
  st.setWind(6, 100);
  remote.count = 1;
  remote.id[0] = 3;
  remote.x[0] = 10;
  remote.anim[0] = st.pack();
  remote.cue[0] = st.packCue();
  const f = frame(s, null, remote);
  expect(f.on.get("suit/boost")).toEqual({ id: SUIT_LOOPS + 9 + 1, level: 1, flat: false });
  expect(f.on.get("suit/charge")!.flat).toBe(false);
});
