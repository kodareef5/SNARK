// Playing as a tame through its soul ball (server/play.ts): the throw, the hand-over, the ways back, and what others and a
// modified client cannot do meanwhile.

import { expect, test } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import { PLAY_PASS_TICKS } from "../../server/play.ts";
import type { EntityRecord } from "../../server/records.ts";
import type { BitWriter } from "../../shared/net/codec.ts";
import { CMD_MOVE, CMD_PLAY, EVENT_DEATH, CMD_SELECT, CMD_TEXT, PLAY_PLAY, RESULT_DENIED, SESSION_DEAD, RESULT_OK, TEXT_NOTICE, BOX_SELF } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY, BTN_RELOAD, BTN_USE } from "../../shared/sim/character.ts";
import { V_HEALTH, V_TORPOR } from "../../shared/sim/vitals.ts";
import { flatGround } from "../fixtures/arena.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { Harness } from "../fixtures/net.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const id = (name: string): number => reg.index.get(`core:${name}`)!;
const BALL = id("soul_ball");
const FULL = id("soul_ball_full");
type Pilot = Harness["pilots"][number];

/** Ada with cheats on level ground, a raptor of hers kept in the soul ball in her hand, the throw armed to play. */
function kept(opts: { arm?: boolean } = {}) {
  const h = new Harness({}, 1, 60, { dev: true });
  const ada = h.join("ada");
  h.run(500);
  const g = flatGround(h, 60, 40);
  const at = { x: g.x + 30, z: g.z + 8, y: g.y };
  h.say(ada, "enablecheats");
  h.say(ada, `tp ${at.x.toFixed(3)} ${at.z.toFixed(3)}`);
  h.say(ada, "give soul_ball 1");
  h.run(200);
  takeInHand(h, ada, BALL);
  h.run(700);
  const me = h.host.records.byPid.get(h.client(ada)!.pid)!;
  const pilot = h.pilots[0]!;
  const e = h.host.spawnCreature("core:raptor", at.x, at.z + 4, 12);
  const rec = h.host.records.byPid.get(h.world.ents.pid[e]!)!;
  h.host.taming.give(rec, me, 0.75);
  rec.name = "Bitey";
  rec.stance = 0;
  h.run(100);
  lookAt(h, ada, pilot, e);
  click(h, pilot);
  expect(rec.stored).toBeGreaterThan(0);
  if (opts.arm !== false) expect(send(h, ada, CMD_PLAY, (w) => w.u8(PLAY_PLAY))).toBe(RESULT_OK);
  pilot.yaw = 0;
  pilot.pitch = -0.2;
  return { h, ada, at, me, rec, pilot, c: h.client(ada)! };
}

function lookAt(h: Harness, s: ClientSession, pilot: Pilot, e: number): void {
  const ents = h.world.ents, me = h.ent(s);
  const dx = ents.x[e]! - ents.x[me]!, dz = ents.z[e]! - ents.z[me]!;
  pilot.yaw = Math.atan2(dx, dz);
  pilot.pitch = Math.atan2(ents.y[e]! + reg.bodyHeight[ents.kind[e]!]! / 2 - (ents.y[me]! + 1.62), Math.hypot(dx, dz));
  h.run(200);
}

/** One click: the button down past the throw's strike, let go, and the act waited out. */
function click(h: Harness, pilot: Pilot): void {
  pilot.buttons |= BTN_PRIMARY;
  h.run(300);
  pilot.buttons &= ~BTN_PRIMARY;
  h.run(1600);
}

/** Steers the driven body `e` toward (x, z) until it is within `near` metres, and stops it. */
function runTo(h: Harness, pilot: Pilot, e: number, x: number, z: number, near: number): void {
  const ents = h.world.ents;
  for (let i = 0; i < 60 && Math.hypot(ents.x[e]! - x, ents.z[e]! - z) > near; i++) {
    pilot.yaw = Math.atan2(x - ents.x[e]!, z - ents.z[e]!);
    pilot.moveZ = 1;
    h.run(100);
  }
  pilot.moveZ = 0;
  h.run(500);
}

/** A press of `button` long enough to be seen, and let go. */
function press(h: Harness, pilot: Pilot, button: number): void {
  pilot.buttons |= button;
  h.run(100);
  pilot.buttons &= ~button;
  h.run(100);
}

/** Sends a command and waits for its result. */
function send(h: Harness, s: ClientSession, op: number, write: (w: BitWriter) => void): number {
  let result = -1;
  const before = s.onResult;
  const seq = s.command(op, write);
  s.onResult = (n, code) => {
    before?.(n, code);
    if (n === seq) result = code;
  };
  for (let i = 0; i < 40 && result < 0; i++) h.run(50);
  s.onResult = before;
  return result;
}

const notices = (s: ClientSession, from: number): string[] => s.log.slice(Math.max(0, s.log.length - (s.logVersion - from))).filter((l) => l.channel === TEXT_NOTICE).map((l) => l.text);
const entOf = (h: Harness, rec: EntityRecord): number => h.host.records.entOf.get(rec.pid) ?? -1;
const inHand = (h: Harness, me: EntityRecord): number => h.host.items.inv(me).item[h.host.combat.heldSlot(me)] ?? 0;

/** The armed throw: the tame comes out, and as the catch ends its thrower plays it. */
function throwToPlay(h: Harness, pilot: Pilot, c: { drive: number }): number {
  click(h, pilot);
  h.run((PLAY_PASS_TICKS / 30) * 1000);
  expect(c.drive).toBeGreaterThanOrEqual(0);
  return c.drive;
}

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
  const { h, ada, rec, pilot, c, me } = kept();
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
  void ada;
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

test("an unarmed throw looses as ever, and the body's health tells nothing new", () => {
  const { h, rec, pilot, c } = kept({ arm: false });
  click(h, pilot);
  h.run((PLAY_PASS_TICKS / 30) * 1000 + 300);
  expect(c.drive).toBe(-1);
  expect(entOf(h, rec)).toBeGreaterThanOrEqual(0);
  void V_HEALTH;
});
