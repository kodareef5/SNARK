// A loosed tame plays its landing as the thrower's show finishes forming its body (planning/workstreams/soul-show.md).

import { expect, test } from "bun:test";
import { BALL_LANDS } from "../../server/balls.ts";
import type { EntityRecord } from "../../server/records.ts";
import { CUE_LAND } from "../../shared/anim/pose.ts";
import type { CreatureAnim } from "../../shared/anim/creature.ts";
import { BALL_RELEASE, BALL_SHUT } from "../../shared/sim/balls.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { flatGround } from "../fixtures/arena.ts";
import { Harness } from "../fixtures/net.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const id = (name: string): number => reg.index.get(`core:${name}`)!;

/** Ada on level ground with a full ball holding a raptor of hers, whose kind has a landing clip unless `land` is false. */
function pen(land = true) {
  const h = new Harness({}, 1, 60, { dev: true } as ConstructorParameters<typeof Harness>[3]);
  const ada = h.join("ada");
  h.run(500);
  const g = flatGround(h, 60, 40);
  const at = { x: g.x + 30, z: g.z + 8 };
  h.say(ada, "enablecheats");
  h.say(ada, `tp ${at.x.toFixed(3)} ${at.z.toFixed(3)}`);
  h.say(ada, "give soul_ball 1");
  h.run(300);
  const me = h.host.records.byPid.get(h.client(ada)!.pid)!;
  const inv = h.host.items.inv(me);
  const slot = inv.item.indexOf(id("soul_ball"));
  const e = h.host.spawnCreature("core:raptor", at.x, at.z + 3, 12);
  const rec = h.host.records.byPid.get(h.world.ents.pid[e]!)!;
  h.host.taming.give(rec, me, 0.75);
  rec.stance = 0;
  h.run(200);
  // The pack in tests may have no clips: the landing is only asked for by name.
  const anim = h.world.anims[rec.kind] ?? ({} as CreatureAnim);
  Object.assign(anim, { land: land ? (anim.land ?? {}) : null });
  h.world.anims[rec.kind] = anim;
  expect(h.host.balls.keepIn(me, slot, e)).toBe("");
  h.run(200);
  return { h, me, slot, rec, at, y: g.y };
}

/** Looses the tame and runs on, noting each tick whether its body's landing cue began then. Returns the loose's tick and those ticks. */
function loose(f: ReturnType<typeof pen>, during?: (tick: number) => void): { from: number; landed: number[] } {
  const { h, me, slot, rec, at, y } = f;
  const from = h.world.tick;
  expect(h.host.balls.looseAt(me, slot, at.x, y, at.z + 4, 0)).toBe("");
  const landed: number[] = [];
  let seen = from;
  // The slot its body took, watched on after the body has gone from it: a cue sent there then is a fault.
  let body = -1;
  h.run(2000, () => {
    if (h.world.tick === seen) return;
    seen = h.world.tick;
    body = h.host.records.entOf.get(rec.pid) ?? body;
    during?.(seen - from);
    if (body < 0) return;
    const cue = h.world.ents.cue[body]!;
    if (((cue >>> 1) & 7) === CUE_LAND && ((cue >>> 4) & 255) === (seen & 255)) landed.push(seen - from);
  });
  return { from, landed };
}

test("a loosed tame lands as its body finishes forming, and not before", () => {
  const f = pen();
  expect(BALL_LANDS).toBe(BALL_SHUT - 2 - BALL_RELEASE);
  expect(loose(f).landed).toEqual([BALL_LANDS]);
  f.h.host.shutdown();
});

test("a loosed tame that is ball sick, dead or gone does not land", () => {
  const sick = pen();
  sick.h.host.buffs.give(sick.me, id("ball_chill"), sick.me.pid);
  expect(loose(sick).landed).toEqual([]);
  expect(sick.rec.out).toBe(true);
  sick.h.host.shutdown();

  const dead = pen();
  expect(loose(dead, (t) => { if (t === 5) dead.h.host.survival.add(dead.rec, V_HEALTH, -1e9); }).landed).toEqual([]);
  expect(dead.rec.dead || !dead.h.host.records.byPid.has(dead.rec.pid)).toBe(true);
  dead.h.host.shutdown();

  const gone = pen();
  const keep = (t: number) => {
    const e = gone.h.host.records.entOf.get(gone.rec.pid);
    if (t === 5 && e !== undefined) expect(gone.h.host.balls.keepIn(gone.me, gone.slot, e)).toBe("");
  };
  expect(loose(gone, keep).landed).toEqual([]);
  expect((gone.rec as EntityRecord).stored).toBeGreaterThan(0);
  gone.h.host.shutdown();
});

test("a species with no landing clip gets no cue", () => {
  const f = pen(false);
  expect(loose(f).landed).toEqual([]);
  f.h.host.shutdown();
});
