// Playing as a tame through its soul ball (server/play.ts): the throw, the hand-over, the ways back, and what others and a
// modified client cannot do meanwhile.

import { expect, test } from "bun:test";
import { PLAY_PASS_TICKS } from "../../server/play.ts";
import { BOX_SELF, CMD_MOVE, CMD_PLAY, CMD_SELECT, CMD_TEXT, EVENT_DEATH, PLAY_PLAY, RESULT_DENIED, RESULT_OK, SESSION_DEAD } from "../../shared/net/protocol.ts";
import { BTN_RELOAD, BTN_USE } from "../../shared/sim/character.ts";
import { V_TORPOR } from "../../shared/sim/vitals.ts";
import { BALL, FULL, click, entOf, inHand, kept, notices, press, runTo, send, throwToPlay } from "../fixtures/tame-play.ts";

test("a thrown ball plays its tame, the body stands, and R by the body keeps it", () => {
  const { h, ada, me, rec, pilot, c } = kept();
  const ents = h.world.ents, body = h.ent(ada);
  const e = throwToPlay(h, pilot, c);
  expect(e).toBe(entOf(h, rec));
  expect(c.apart).toBe(true);
  expect(h.host.play.plays(c)).toBe(true);
  expect(inHand(h, me)).toBe(BALL);
  const [bx, bz] = [ents.x[body]!, ents.z[body]!];

  // It runs off and back; the body stays where it threw.
  pilot.pitch = 0;
  pilot.yaw = 0;
  pilot.moveZ = 1;
  h.run(1500);
  expect(Math.hypot(ents.x[e]! - bx, ents.z[e]! - bz)).toBeGreaterThan(6);
  runTo(h, pilot, e, bx, bz, 3);
  expect(Math.hypot(ents.x[body]! - bx, ents.z[body]! - bz)).toBeLessThan(0.05);
  expect(Math.hypot(ents.x[e]! - bx, ents.z[e]! - bz)).toBeLessThan(6);

  press(h, pilot, BTN_RELOAD);
  h.run(1800);
  expect(h.host.play.plays(c)).toBe(false);
  expect([c.drive, c.apart]).toEqual([-1, false]);
  expect(rec.stored).toBeGreaterThan(0);
  expect(entOf(h, rec)).toBe(-1);
  expect(inHand(h, me)).toBe(FULL);
  expect(h.host.play.stats.recalled).toBe(1);
});

test("E lets go from anywhere and leaves the tame out on its orders", () => {
  const { h, rec, pilot, c, me } = kept();
  const e = throwToPlay(h, pilot, c);
  pilot.pitch = 0;
  pilot.moveZ = 1;
  h.run(2500);
  pilot.moveZ = 0;
  press(h, pilot, BTN_USE);
  h.run(200);
  expect([c.drive, h.host.play.plays(c)]).toEqual([-1, false]);
  expect(entOf(h, rec)).toBe(e);
  expect(h.world.ents.driven[e]).toBe(0);
  expect(inHand(h, me)).toBe(BALL);
  // R far from the tame, back in the body, is an ordinary key.
  press(h, pilot, BTN_RELOAD);
  h.run(1800);
  expect(entOf(h, rec)).toBe(e);
});

test("the tame's death or knock-out, or the body's knock-out, ends play", () => {
  const { h, ada, rec, pilot, c, me } = kept();
  const e = throwToPlay(h, pilot, c);
  let from = ada.logVersion;
  h.host.survival.add(rec, V_TORPOR, 1e9);
  h.run(300);
  expect([c.drive, h.host.play.plays(c)]).toEqual([-1, false]);
  expect(notices(ada, from)).toContain("Bitey was knocked out.");
  expect(entOf(h, rec)).toBe(e);
  h.host.survival.add(rec, V_TORPOR, -1e9);
  h.run(3000);
  expect(rec.out).toBe(false);

  // The body knocked out while away: play ends and the tame is left.
  expect(h.server.take(c, e, true)).toBe(true);
  h.host.play.adopt(c, e);
  h.host.survival.add(me, V_TORPOR, 1e9);
  h.run(300);
  expect(me.out).toBe(true);
  expect([c.drive, h.host.play.plays(c)]).toEqual([-1, false]);
  h.host.survival.add(me, V_TORPOR, -1e9);
  h.run(3000);

  // Killed, the tame's player is told it died, and nothing says that the player was killed.
  expect(h.server.take(c, e, true)).toBe(true);
  h.host.play.adopt(c, e);
  from = ada.logVersion;
  ada.events.length = 0;
  h.host.survival.hurt(rec, 1e6, 0);
  h.run(300);
  expect([c.drive, h.host.play.plays(c)]).toEqual([-1, false]);
  expect(notices(ada, from)).toContain("Bitey died.");
  expect(me.dead).toBe(false);
  expect(ada.events.some((ev) => ev.kind === EVENT_DEATH)).toBe(false);
});

test("the body killed while away goes to its death at once and frees the tame", () => {
  const { h, ada, rec, pilot, c, me } = kept();
  const e = throwToPlay(h, pilot, c);
  h.host.survival.hurt(me, 1e6, 0);
  h.run(400);
  expect(me.dead).toBe(true);
  expect([c.drive, h.host.play.plays(c)]).toEqual([-1, false]);
  expect(h.world.ents.driven[e]).toBe(0);
  expect(entOf(h, rec)).toBe(e);
  expect(ada.sessionState).toBe(SESSION_DEAD);
});

test("away, the client may not reach the body's hands, bags or console", () => {
  const { h, ada, pilot, c } = kept();
  throwToPlay(h, pilot, c);
  expect(send(h, ada, CMD_SELECT, (w) => w.u8(2))).toBe(RESULT_DENIED);
  expect(send(h, ada, CMD_MOVE, (w) => { w.u8(BOX_SELF); w.u16(0); w.u8(BOX_SELF); w.u16(1); w.u16(1); })).toBe(RESULT_DENIED);
  expect(send(h, ada, CMD_TEXT, (w) => w.string("suicide"))).toBe(RESULT_DENIED);
  expect(h.host.play.plays(c)).toBe(true);
  expect(send(h, ada, CMD_PLAY, (w) => w.u8(PLAY_PLAY))).toBe(RESULT_OK);
});

test("an unarmed throw looses as ever", () => {
  const { h, rec, pilot, c } = kept({ arm: false });
  click(h, pilot);
  h.run((PLAY_PASS_TICKS / 30) * 1000 + 300);
  expect(c.drive).toBe(-1);
  expect(entOf(h, rec)).toBeGreaterThanOrEqual(0);
});

test("with SoulBallPlay off the play throw is refused and the ball looses as ever", () => {
  const { h, ada, rec, pilot, c } = kept({ arm: false });
  h.say(ada, "setting SoulBallPlay false");
  h.run(100);
  expect(send(h, ada, CMD_PLAY, (w) => w.u8(PLAY_PLAY))).toBe(RESULT_DENIED);
  click(h, pilot);
  h.run((PLAY_PASS_TICKS / 30) * 1000 + 300);
  expect(c.drive).toBe(-1);
  expect(entOf(h, rec)).toBeGreaterThanOrEqual(0);
});
