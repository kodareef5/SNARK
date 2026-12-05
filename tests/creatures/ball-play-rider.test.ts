// A tame played from its soul ball (server/play.ts) with a tribe mate in its saddle, and the balls and saddles of others.

import { expect, test } from "bun:test";
import { BTN_USE } from "../../shared/sim/character.ts";
import { RESULT_OK, TEXT_NOTICE } from "../../shared/net/protocol.ts";
import { BALL, click, entOf, kept, lookAt, press, runTo, throwToPlay } from "../fixtures/tame-play.ts";
import { takeInHand } from "../fixtures/gather.ts";

test("a tribe mate rides the played tame, is carried, and takes the reins when play ends", () => {
  const { h, ada, rec, pilot, c, by } = kept({ mates: ["bob"] });
  const bob = by.get("bob")!, cb = h.client(bob)!;
  const ents = h.world.ents;
  rec.saddle = h.world.reg.index.get("core:saddle_raptor")!;
  const e = throwToPlay(h, pilot, c);
  runTo(h, pilot, e, ents.x[h.ent(bob)]!, ents.z[h.ent(bob)]!, 2.5);
  expect(h.host.riding.mount(cb, e)).toBe(RESULT_OK);
  h.run(1500);
  expect(ents.seat[h.ent(bob)]).toBe(e + 1);
  expect([c.drive, cb.drive]).toEqual([e, -1]);

  // The player runs; the mate goes with it and is not put off.
  const [x0, z0] = [ents.x[e]!, ents.z[e]!];
  pilot.yaw = 0;
  pilot.moveZ = 1;
  h.run(2000);
  pilot.moveZ = 0;
  h.run(300);
  expect(Math.hypot(ents.x[e]! - x0, ents.z[e]! - z0)).toBeGreaterThan(3);
  expect(ents.seat[h.ent(bob)]).toBe(e + 1);
  expect(Math.hypot(ents.x[h.ent(bob)]! - ents.x[e]!, ents.z[h.ent(bob)]! - ents.z[e]!)).toBeLessThan(2);

  // A ball at it while it is played and ridden is refused; the recall too.
  expect(h.host.balls.refusal(h.host.records.byPid.get(cb.pid)!, e, 0)).not.toBe("");

  // E: ada is back in her body, and bob has the reins.
  press(h, pilot, BTN_USE);
  h.run(300);
  expect(h.host.play.plays(c)).toBe(false);
  expect(c.drive).toBe(-1);
  expect(cb.drive).toBe(e);
  expect(ents.seat[h.ent(bob)]).toBe(e + 1);
  void ada;
});

test("a tribe mate's ball is refused with the player's name, and another tribe's as ever", () => {
  const { h, rec, pilot, c, by } = kept({ mates: ["bob"], others: ["cy"] });
  const e = throwToPlay(h, pilot, c);
  const bob = by.get("bob")!, cy = by.get("cy")!;
  const recOf = (s: typeof bob) => h.host.records.byPid.get(h.client(s)!.pid)!;
  expect(h.host.balls.refusal(recOf(bob), e, 0)).toBe("ada is playing as it.");
  expect(h.host.balls.refusal(recOf(cy), e, 0)).toBe("That creature is not your tribe's.");

  // Thrown for real, bob's ball comes back empty and ada still plays.
  h.say(bob, "give soul_ball 1");
  h.run(200);
  takeInHand(h, bob, BALL);
  h.run(700);
  const ents = h.world.ents;
  h.say(bob, `tp ${(ents.x[e]! + 3).toFixed(3)} ${ents.z[e]!.toFixed(3)}`);
  h.run(300);
  lookAt(h, bob, h.pilots[1]!, e);
  const from = bob.logVersion;
  click(h, h.pilots[1]!);
  expect(bob.log.slice(-(bob.logVersion - from)).filter((l) => l.channel === TEXT_NOTICE).map((l) => l.text)).toContain("ada is playing as it.");
  expect(h.host.play.plays(c)).toBe(true);
  expect(entOf(h, rec)).toBe(e);
});
