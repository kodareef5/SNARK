// The greatsword, too heavy to carry (server/heavy.ts): it goes into no bag or box, an admin lays one on the ground, a
// survivor or a ridden creature that is not small drags it by the hilt, and let go it settles flat where it is. A ridden
// Rex lifts it in its jaws instead, and fights with it.

import { expect, test } from "bun:test";
import { DRAG_SPEED, DRAG_SPEED_BY_SIZE } from "../../server/heavy.ts";
import { CARRY_DRAG, CMD_CARRY, CMD_TAKE, RESULT_DENIED, RESULT_HEAVY } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY, BTN_SECONDARY, BTN_USE, MF_NO_SPRINT } from "../../shared/sim/character.ts";
import { HOLD_WIELD } from "../../shared/sim/creature-actions.ts";
import { F_HELD } from "../../shared/sim/entities.ts";
import { ACT_NONE, ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { handAt, heavyFrame, heldOf, heldRest, heldWorld, mouthAt } from "../../shared/sim/heavy.ts";
import { fitsSlot } from "../../shared/sim/items.ts";
import { groundUnder } from "../../shared/world/collide.ts";
import { camp, creature, find, id, look, pilot, pos, press, record, restart, ride, screen, seen, send, survivor, tame, tap, until, use, yard, type Body } from "../kit/kit.ts";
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
  expect(ents.hold[trike.e]).not.toBe(HOLD_WIELD);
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

/**
 * Ada on a saddled Rex facing north, a greatsword laid crosswise with its grip under the Rex's mouth, and the use key
 * pressed: after `before`, if given.
 */
function lifted(h: Harness, ada: ClientSession, before?: () => void): { rex: Body; sword: number } {
  const rex = tame(h, ada, "rex", { saddled: true });
  ride(h, ada, rex.e);
  pilot(h, ada).yaw = 0;
  const ents = h.world.ents;
  expect(until(h, () => Math.min(ents.yaw[rex.e]!, 65536 - ents.yaw[rex.e]!) < 30, 5)).toBe(true);
  h.run(200);
  const mouth = new Float64Array(3);
  mouthAt(h.world.anims[rex.rec.kind], h.reg, rex.rec.kind, mouth);
  const yaw = (ents.yaw[rex.e]! / 65536) * TAU, s = Math.sin(yaw), c = Math.cos(yaw);
  const mx = ents.x[rex.e]! + c * mouth[0]! + s * mouth[2]!, mz = ents.z[rex.e]! + c * mouth[2]! - s * mouth[0]!;
  const side = yaw + Math.PI / 2;
  const sword = h.host.heavy.spawn(SWORD, mx, mz, ents.y[rex.e]!, Math.round((side / TAU) * 65536) & 0xffff);
  expect(until(h, () => h.host.heavy.fallingCount === 0, 10)).toBe(true);
  before?.();
  press(h, ada, BTN_USE);
  return { rex, sword };
}

test("a ridden Rex lifts it crosswise in its jaws with E, chops with it, and E drops it", () => {
  const { h, ada } = camp();
  const ents = h.world.ents;
  const { rex, sword } = lifted(h, ada);
  expect(ents.flags[sword]! & F_HELD).toBe(F_HELD);
  expect([ents.hold[rex.e], ents.seat[sword], ada.driving]).toEqual([HOLD_WIELD, rex.e + 1, rex.e]);
  expect(h.host.heavy.stats.lifted).toBe(1);
  // Its grip lies in the jaws as the Rex's held idle has it, its blade out to the Rex's left and about level.
  const anim = h.world.anims[rex.rec.kind]!, m = new Float64Array(12);
  heldRest(anim, heldOf(anim, h.reg.wield[rex.rec.kind]!.def)!, m);
  heldWorld(m, 1, ents.x[rex.e]!, ents.y[rex.e]!, ents.z[rex.e]!, (ents.yaw[rex.e]! / 65536) * TAU, m);
  const grip = pos(h, sword), out = along(h, sword, 1);
  expect(Math.hypot(grip.x - m[0]!, grip.y - m[1]!, grip.z - m[2]!)).toBeLessThan(0.05);
  expect(out.x - grip.x).toBeGreaterThan(0.5);
  expect(Math.abs(out.y - grip.y)).toBeLessThan(0.3);
  // It does not slow the Rex as a drag does.
  expect(ents.mflags[rex.e]! & MF_NO_SPRINT).toBe(0);
  // LMB chops, and E lets it fall.
  press(h, ada, BTN_PRIMARY);
  expect(ents.act[rex.e]).toBe(ACT_SWING);
  expect(until(h, () => ents.act[rex.e] === ACT_NONE, 5)).toBe(true);
  press(h, ada, BTN_USE);
  expect(ents.flags[sword]! & F_HELD).toBe(0);
  expect(ents.hold[rex.e]).toBe(0);
  expect(ada.driving).toBe(rex.e);
  lying(h);
});

test("the Rex keeps it when its rider gets off, and drops it as it dies", () => {
  const { h, ada } = camp();
  const ents = h.world.ents;
  const { rex, sword } = lifted(h, ada);
  h.host.riding.dismount(h.client(ada)!);
  expect(until(h, () => ada.driving < 0, 3)).toBe(true);
  h.run(1000);
  expect(ents.flags[sword]! & F_HELD).toBe(F_HELD);
  expect(ents.hold[rex.e]).toBe(HOLD_WIELD);
  h.host.survival.hurt(rex.rec, 1e9, 0);
  h.run(100);
  expect(ents.flags[sword]! & F_HELD).toBe(0);
  lying(h);
});

test("a chop lands in front, a spin all round, and neither on the rider", () => {
  const { h, ada } = camp();
  const ents = h.world.ents;
  const { rex } = lifted(h, ada);
  const at = pos(h, rex.e);
  // Four survivors round the Rex: ahead where the chop comes down, and to each side and behind, in the spin's reach.
  const round = { ahead: [0, 8], left: [8.5, 0], right: [-8.5, 0], behind: [0, -8.5] } as const;
  const bodies = new Map([...Object.entries(round).map(([name, [dx, dz]]) => [name, record(h, survivor(h, name, { at: { x: at.x + dx, z: at.z + dz } }))] as const), ["rider", record(h, ada)] as const]);
  h.run(500);
  // Who has been struck since `was` was taken: hurt, or dead.
  const health = (): Map<string, number> => new Map([...bodies].map(([name, rec]) => [name, rec.dead ? 0 : rec.vitals!.value[0]!]));
  const struck = (was: Map<string, number>): string[] => [...health()].filter(([name, hp]) => hp < was.get(name)!).map(([name]) => name).sort();
  let was = health();
  press(h, ada, BTN_PRIMARY);
  expect(ents.act[rex.e]).toBe(ACT_SWING);
  expect(until(h, () => ents.act[rex.e] === ACT_NONE, 5)).toBe(true);
  expect(struck(was)).toEqual(["ahead"]);
  was = health();
  press(h, ada, BTN_SECONDARY);
  expect(ents.act[rex.e]).toBe(ACT_RELOAD);
  expect(until(h, () => ents.act[rex.e] === ACT_NONE, 5)).toBe(true);
  expect(struck(was).filter((name) => name !== "ahead")).toEqual(["behind", "left", "right"]);
  // The spin waits on its cooldown; the chop does not.
  press(h, ada, BTN_SECONDARY);
  expect(ents.act[rex.e]).toBe(ACT_NONE);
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

test("a client names the Rex's sword keys, and draws the sword in its jaws", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await askHeavy();
  const { rex, sword } = lifted(h, ada, () => {
    expect(until(h, () => view.app.scene?.heavyPass != null, 2)).toBe(true);
    h.run(200);
    expect(view.app.hud.prompt).toBe("E  lift the greatsword");
  });
  expect(h.world.ents.hold[rex.e]).toBe(HOLD_WIELD);
  h.run(300);
  expect(view.app.hud.prompt).toBe("LMB chop   RMB spin   E drop the greatsword");
  const pass = view.app.scene!.heavyPass as HeavyPass;
  expect([pass.drawn, pass.lifted]).toEqual([1, 1]);
  press(h, ada, BTN_USE);
  expect(until(h, () => (h.world.ents.flags[sword]! & F_HELD) === 0, 2)).toBe(true);
  h.run(300);
  expect(pass.lifted).toBe(0);
});
