// The greatsword, too heavy to carry (server/heavy.ts): it goes into no bag or box, an admin lays one on the ground, a
// survivor or a ridden creature that is not small drags it by the hilt, and let go it settles flat where it is.

import { expect, test } from "bun:test";
import { DRAG_SPEED, DRAG_SPEED_BY_SIZE } from "../../server/heavy.ts";
import { CARRY_DRAG, CMD_CARRY, CMD_TAKE, RESULT_DENIED, RESULT_HEAVY } from "../../shared/net/protocol.ts";
import { BTN_USE, MF_NO_SPRINT } from "../../shared/sim/character.ts";
import { F_HELD } from "../../shared/sim/entities.ts";
import { handAt, heavyFrame, mouthAt } from "../../shared/sim/heavy.ts";
import { fitsSlot } from "../../shared/sim/items.ts";
import { groundUnder } from "../../shared/world/collide.ts";
import { camp, creature, find, id, look, pilot, pos, press, restart, ride, screen, seen, send, tame, tap, until, use, yard, type Body } from "../kit/kit.ts";
import { HEAVY_CODE, askHeavy } from "../../client/core/heavy-load.ts";
import type { HeavyPass } from "../../client/core/render/passes/heavy.ts";
import type { ClientSession } from "../../client/core/session.ts";
import type { Harness } from "../fixtures/net.ts";

const SWORD = id("greatsword");
const TAU = Math.PI * 2;

/** The one greatsword lying in the world, once it has come to rest. */
function lying(h: Harness): Body {
  expect(until(h, () => h.host.heavy.fallingCount === 0, 10)).toBe(true);
  return find(h, "greatsword_lying");
}

/** The point `d` metres along the sword from its grip's centre, from its entity's place, yaw and pitch. */
function along(h: Harness, e: number, d: number): { x: number; y: number; z: number } {
  const ents = h.world.ents;
  const f = new Float64Array(9);
  heavyFrame((ents.yaw[e]! / 65536) * TAU, (ents.pitch[e]! / 65536) * TAU, f);
  return { x: ents.x[e]! + f[6]! * d, y: ents.y[e]! + f[7]! * d, z: ents.z[e]! + f[8]! * d };
}

/** Where the centre of the sword's tip is. */
function tip(h: Harness, e: number): { x: number; y: number; z: number } {
  return along(h, e, h.reg.heavy[SWORD]!.capsule.to);
}

/** Metres a second the survivor or what it drives goes forward over a second and a half, after it gets going. */
function speed(h: Harness, s: ClientSession, e: number): number {
  const p = pilot(h, s);
  p.moveZ = 1;
  h.run(400);
  const a = pos(h, e);
  h.run(1500);
  const b = pos(h, e);
  p.moveZ = 0;
  h.run(300);
  return Math.hypot(b.x - a.x, b.z - a.z) / 1.5;
}

test("admin spawn lays one ahead, hilt first; no bag, box or inventory takes it", () => {
  const { h, ada, me, at } = camp();
  pilot(h, ada).yaw = Math.PI / 2;
  h.run(200);
  expect(h.say(ada, "spawn greatsword")[0]).toBe("laid core:greatsword in front of you");
  const sword = lying(h);
  const p = pos(h, sword.e);
  // Its grip lies 2.5 m east and it points east, away from the admin.
  expect(p.x - at.x).toBeCloseTo(2.5, 0);
  expect(Math.abs(p.z - at.z)).toBeLessThan(0.3);
  expect(tip(h, sword.e).x).toBeGreaterThan(p.x + 6);
  expect(sword.rec.expiresAt).toBe(0);
  expect(h.say(ada, "give greatsword")[0]).toContain("too heavy to carry");
  const inv = h.host.items.inv(me);
  expect(inv.add(SWORD, 1, 0, 0, h.world.tick, h.host.items.table)).toBe(1);
  expect(fitsSlot(inv, 0, SWORD, h.host.items.table)).toBe(false);
  expect(h.host.items.mint(me, SWORD, 1)).toBe(0);
  expect(send(h, ada, CMD_TAKE, (w) => w.u32(sword.e))).toBe(RESULT_HEAVY);
  expect(sword.rec.inv).toBeNull();
  expect(h.host.items.inv(me).total(SWORD)).toBe(0);
});

test("a survivor drags it by the pommel at about 35% of walking speed, blade behind", () => {
  const { h, ada } = camp();
  const me = h.ent(ada);
  const walking = speed(h, ada, me);
  pilot(h, ada).yaw = 0;
  h.run(200);
  // Its grip beside the survivor and its blade to the north. The hand passes the grip for the pommel, 1.15 m south.
  const at = pos(h, me);
  h.host.heavy.spawn(SWORD, at.x + 0.7, at.z, at.y, 0);
  const sword = lying(h);
  // The use key takes it: a press that is done sends no result.
  expect(use(h, ada, sword.e)).toBe(-1);
  expect(h.world.ents.flags[sword.e]! & F_HELD).toBe(F_HELD);
  expect(h.world.ents.mflags[me]! & MF_NO_SPRINT).toBe(MF_NO_SPRINT);
  // Away from the blade, which trails behind.
  const p = pilot(h, ada);
  p.yaw = Math.PI;
  p.pitch = 0;
  h.run(200);
  const from = pos(h, sword.e);
  const dragging = speed(h, ada, me);
  expect(dragging / walking).toBeGreaterThan(DRAG_SPEED - 0.05);
  expect(dragging / walking).toBeLessThan(DRAG_SPEED + 0.05);
  expect(from.z - pos(h, sword.e).z).toBeGreaterThan(1);
  // The hand holds the pommel, and the grip and the blade trail behind it, south to north.
  const body = pos(h, me), grip = pos(h, sword.e), t = tip(h, sword.e);
  const pommel = along(h, sword.e, h.reg.heavy[SWORD]!.hand[0]![2]);
  const hand = new Float64Array(3);
  handAt(body.x, body.y, body.z, h.reg.bodyRadius[h.world.ents.kind[me]!]!, h.world.ents.yaw[me]!, t.x, t.z, hand);
  expect(Math.hypot(pommel.x - hand[0]!, pommel.y - hand[1]!, pommel.z - hand[2]!)).toBeLessThan(0.3);
  expect(pommel.z).toBeGreaterThan(body.z);
  expect(grip.z).toBeGreaterThan(pommel.z + 1);
  const r = h.reg.heavy[SWORD]!.capsule.radius;
  expect(t.z).toBeGreaterThan(grip.z + 6);
  expect(t.y - r - groundUnder(h.world.hf, t.x, t.z, r)).toBeLessThan(0.05);
  // The use key lets go, and it settles flat on the ground.
  press(h, ada, BTN_USE);
  expect(h.world.ents.flags[sword.e]! & F_HELD).toBe(0);
  expect(h.world.ents.mflags[me]! & MF_NO_SPRINT).toBe(0);
  lying(h);
  const rest = pos(h, sword.e);
  expect(Math.abs(h.world.ents.pitch[sword.e]!)).toBeLessThan(65536 / 360);
  expect(rest.y - r - groundUnder(h.world.hf, rest.x, rest.z, r)).toBeLessThan(0.05);
});

test("pushed into a wall, the sword is let go clear of it", () => {
  const place = yard();
  const { h, ada, at } = camp({ place });
  pilot(h, ada).yaw = 0;
  h.say(ada, `tp ${at.x.toFixed(3)} ${(at.z - 5).toFixed(3)}`);
  h.run(300);
  h.say(ada, "spawn greatsword");
  const sword = lying(h);
  use(h, ada, sword.e);
  expect(h.world.ents.flags[sword.e]! & F_HELD).toBe(F_HELD);
  const p = pilot(h, ada);
  p.yaw = 0;
  p.pitch = 0;
  p.moveZ = 1;
  expect(until(h, () => (h.world.ents.flags[sword.e]! & F_HELD) === 0, 10)).toBe(true);
  p.moveZ = 0;
  expect(h.host.heavy.stats.snagged).toBe(1);
  lying(h);
  expect(tip(h, sword.e).z).toBeLessThan(place.wall.z - 0.2);
});

test("a dodo cannot drag it, and a ridden trike can until its rider gets off", () => {
  const { h, ada, at } = camp();
  const dodo = creature(h, "dodo", { x: at.x + 2, z: at.z + 2 });
  look(h, ada, dodo.e);
  expect(h.say(ada, "possess")[0]).toBe("driving core:dodo");
  const near = h.host.heavy.spawn(SWORD, at.x + 4, at.z, at.y, 0);
  lying(h);
  expect(send(h, ada, CMD_CARRY, (w) => (w.u8(CARRY_DRAG), w.u32(near)))).toBe(RESULT_DENIED);
  h.say(ada, "possess off");
  h.run(300);

  const trike = tame(h, ada, "trike", { at: { x: at.x - 3.5, z: at.z }, saddled: true });
  ride(h, ada, trike.e);
  // The trike turns to the way its rider looks, north, and stands.
  pilot(h, ada).yaw = 0;
  const ents = h.world.ents;
  expect(until(h, () => Math.min(ents.yaw[trike.e]!, 65536 - ents.yaw[trike.e]!) < 30, 5)).toBe(true);
  h.run(200);
  // A second sword, its pommel under the trike's mouth and its blade out to the trike's side.
  const mouth = new Float64Array(3);
  mouthAt(h.world.anims[trike.rec.kind], h.reg, trike.rec.kind, mouth);
  const yaw = (ents.yaw[trike.e]! / 65536) * TAU, s = Math.sin(yaw), c = Math.cos(yaw);
  const mx = ents.x[trike.e]! + c * mouth[0]! + s * mouth[2]!, mz = ents.z[trike.e]! + c * mouth[2]! - s * mouth[0]!;
  const side = yaw + Math.PI / 2;
  const e = h.host.heavy.spawn(SWORD, mx + Math.sin(side) * 1.15, mz + Math.cos(side) * 1.15, ents.y[trike.e]!, Math.round((side / TAU) * 65536) & 0xffff);
  expect(until(h, () => h.host.heavy.fallingCount === 0, 10)).toBe(true);
  const before = ents.speedQ[trike.e]!;
  // The use key takes it in the trike's mouth, and the rider stays on.
  press(h, ada, BTN_USE);
  expect(ents.flags[e]! & F_HELD).toBe(F_HELD);
  expect(ada.driving).toBe(trike.e);
  expect(ents.speedQ[trike.e]! / before).toBeCloseTo(DRAG_SPEED_BY_SIZE[h.reg.bodySize[trike.rec.kind]!]!, 2);
  const from = pos(h, e);
  speed(h, ada, trike.e);
  expect(ents.seat[e]).toBe(trike.e + 1);
  expect(Math.hypot(pos(h, e).x - from.x, pos(h, e).z - from.z)).toBeGreaterThan(1);
  // Getting off takes a moment; off, the trike lets go.
  h.host.riding.dismount(h.client(ada)!);
  expect(until(h, () => ada.driving < 0, 3)).toBe(true);
  h.run(100);
  expect(ents.flags[e]! & F_HELD).toBe(0);
  expect(ents.speedQ[trike.e]).toBe(before);
  expect(until(h, () => h.host.heavy.fallingCount === 0, 10)).toBe(true);
});

test("a greatsword lies where it was after a save and a start", () => {
  const { h, ada } = camp({ save: true });
  h.say(ada, "spawn greatsword");
  const sword = lying(h);
  const was = { ...pos(h, sword.e), yaw: h.world.ents.yaw[sword.e]! };
  const next = restart(h);
  expect(next.host.heavy.fallingCount).toBe(0);
  const again = find(next, "greatsword_lying");
  const now = pos(next, again.e);
  expect(Math.hypot(now.x - was.x, now.y - was.y, now.z - was.z)).toBeLessThan(0.01);
  expect(next.world.ents.yaw[again.e]).toBe(was.yaw);
});

test("a client fetches the sword's code, draws it, and names the use key at its hilt", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  h.say(ada, "spawn greatsword");
  const sword = lying(h);
  // The sword in view asks for its code, which comes as a browser's fetch does.
  await askHeavy();
  expect(until(h, () => HEAVY_CODE.code !== null && view.app.scene?.heavyPass != null, 2)).toBe(true);
  // The pommel, 1.15 m back from the grip toward the admin.
  const f = new Float64Array(9);
  heavyFrame((h.world.ents.yaw[sword.e]! / 65536) * TAU, 0, f);
  const grip = pos(h, sword.e);
  look(h, ada, { x: grip.x - f[6]! * 1.15, y: grip.y, z: grip.z - f[8]! * 1.15 });
  h.run(200);
  expect(view.app.hud.prompt).toBe("E  drag the greatsword");
  expect((view.app.scene!.heavyPass as HeavyPass).drawn).toBe(1);
  tap(h, view, "KeyE");
  expect(until(h, () => (h.world.ents.flags[sword.e]! & F_HELD) !== 0, 2)).toBe(true);
  h.run(200);
  expect(view.app.hud.prompt).toBe("E  let go of the greatsword");
  // It moves with its dragger, as the server has it.
  pilot(h, ada).yaw += Math.PI;
  pilot(h, ada).moveZ = 1;
  h.run(1000);
  pilot(h, ada).moveZ = 0;
  h.run(500);
  const there = seen(ada, sword.e)!;
  expect(Math.hypot(there.x - pos(h, sword.e).x, there.z - pos(h, sword.e).z)).toBeLessThan(0.2);
  tap(h, view, "KeyE");
  expect(until(h, () => (h.world.ents.flags[sword.e]! & F_HELD) === 0, 2)).toBe(true);
});
