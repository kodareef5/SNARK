// What refuses a play throw, what ends play besides the ways back (server/play.ts), and who a played tame's bite is for.

import { expect, test } from "bun:test";
import { PLAY_IDLE_TICKS, PLAY_PASS_TICKS, PLAY_REFUSED_CHILLED } from "../../server/play.ts";
import { BTN_RELOAD } from "../../shared/sim/character.ts";
import { BALL, click, entOf, inHand, kept, notices, press, throwToPlay } from "../fixtures/tame-play.ts";

test("a play throw while ball chilled is refused and the tame stays in its ball", () => {
  const { h, ada, rec, me, pilot, c } = kept();
  h.say(ada, "setting EnableCryoSicknessPVE true");
  const chill = h.world.reg.index.get("core:ball_chill")!;
  h.host.buffs.give(me, chill, me.pid, 300);
  expect(h.host.balls.chilled(me)).toBe(true);
  const from = ada.logVersion;
  click(h, pilot);
  h.run((PLAY_PASS_TICKS / 30) * 1000);
  expect(notices(ada, from)).toContain(PLAY_REFUSED_CHILLED);
  expect(rec.stored).toBeGreaterThan(0);
  expect(c.drive).toBe(-1);
});

test("R with the tame out of reach throws nothing and play goes on", () => {
  const { h, pilot, c, me } = kept();
  const e = throwToPlay(h, pilot, c);
  pilot.pitch = 0;
  pilot.yaw = 0;
  pilot.moveZ = 1;
  h.run(2000);
  pilot.moveZ = 0;
  h.run(300);
  press(h, pilot, BTN_RELOAD);
  h.run(1800);
  expect(h.host.play.plays(c)).toBe(true);
  expect(c.drive).toBe(e);
  expect(inHand(h, me)).toBe(BALL);
});

test("idleness, a change of tribe and a closed connection each end play", () => {
  const { h, ada, rec, me, pilot, c } = kept({ mates: ["bob"] });
  let e = throwToPlay(h, pilot, c);
  let from = ada.logVersion;
  c.activeAt = h.world.tick - PLAY_IDLE_TICKS - 1;
  h.run(200);
  expect(h.host.play.plays(c)).toBe(false);
  expect(notices(ada, from).some((t) => t.includes("idle"))).toBe(true);
  expect(entOf(h, rec)).toBe(e);

  // Credit: while played, the tame's blows are its player's.
  expect(h.host.game.take(c, e, true)).toBe(true);
  h.host.play.adopt(c, e);
  expect(h.host.combat.riderOf?.(rec)?.pid).toBe(me.pid);

  from = ada.logVersion;
  expect(h.host.tribes.leave(me)).toBe("");
  h.run(200);
  expect(h.host.play.plays(c)).toBe(false);
  expect(notices(ada, from)).toContain("Bitey is no longer your tribe's.");

  // Back in one tribe, a closed connection ends play at once.
  e = entOf(h, rec);
  rec.team = me.team;
  expect(h.host.game.take(c, e, true)).toBe(true);
  h.host.play.adopt(c, e);
  ada.close();
  h.run(300);
  expect(h.world.ents.driven[e]).toBe(0);
  expect(h.host.play.plays(c)).toBe(false);
});
