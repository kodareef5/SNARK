// The greatsword, too heavy to carry (server/heavy.ts): it goes into no bag or box, an admin lays one on the ground, a
// survivor or a ridden creature that is not small drags it by the hilt, and let go it settles flat where it is. A
// creature drags it in its jaws with its head turned aside and the blade beside its body. A ridden Rex lifts it by the
// grip instead, and fights with it.

import { expect, test } from "bun:test";
import { DRAG_SPEED, DRAG_SPEED_BY_SIZE } from "../../server/heavy.ts";
import { poseCreatureOn, snoutOf } from "../../shared/anim/creature.ts";
import { AnimState, CUE_ROAR, bodySeed } from "../../shared/anim/pose.ts";
import { Solved, boneToModel } from "../../shared/anim/skeleton.ts";
import { CARRY_DRAG, CMD_CARRY, CMD_TAKE, RESULT_DENIED, RESULT_HEAVY } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY, BTN_SECONDARY, BTN_USE, MF_NO_SPRINT } from "../../shared/sim/character.ts";
import { HOLD_WIELD } from "../../shared/sim/creature-actions.ts";
import { F_HELD } from "../../shared/sim/entities.ts";
import { ACT_DRAW, ACT_NONE, ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { POWER_STEP } from "../../shared/sim/wield.ts";
import { MOUTH_REACH, dragRest, handAt, heavyFrame, heldOf, heldRest, heldWorld, liftPoint, mouthAt, mouthIn, nearestDrag } from "../../shared/sim/heavy.ts";
import { fitsSlot } from "../../shared/sim/items.ts";
import { groundUnder } from "../../shared/world/collide.ts";
import { camp, creature, find, look, pilot, pos, press, record, restart, ride, screen, seen, send, survivor, tame, tap, until, use, yard, type Body } from "../kit/kit.ts";
import { HEAVY_CODE, askHeavy } from "../../client/core/heavy-load.ts";
import type { HeavyPass } from "../../client/core/render/passes/heavy.ts";
import { RemoteSample, type ClientSession } from "../../client/core/session.ts";
import { CreatureSounds } from "../../client/core/sound/creatures.ts";
import { SoundLibrary } from "../../client/core/sound/library.ts";
import { Resolver } from "../../client/core/sound/resolve.ts";
import { SWORD, lifted, median, swordPass, tipSteps, turning, uneven } from "../fixtures/greatsword.ts";
import type { Harness } from "../fixtures/net.ts";
import { coreRegistry } from "../fixtures/world.ts";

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

/** The nearest two lines come, from p to q and from r to s. */
function apart(p: readonly number[], q: readonly number[], r: readonly number[], s: readonly number[]): number {
  const u = [q[0]! - p[0]!, q[1]! - p[1]!, q[2]! - p[2]!], v = [s[0]! - r[0]!, s[1]! - r[1]!, s[2]! - r[2]!];
  const w = [p[0]! - r[0]!, p[1]! - r[1]!, p[2]! - r[2]!];
  const dot = (a: number[], b: number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  const a = dot(u, u), b = dot(u, v), c = dot(v, v), d = dot(u, w), e = dot(v, w);
  const clamp = (t: number) => Math.max(0, Math.min(1, t));
  let t = clamp(a * c - b * b > 1e-12 ? (b * e - c * d) / (a * c - b * b) : 0);
  let k = (b * t + e) / c;
  if (k < 0 || k > 1) {
    k = clamp(k);
    t = clamp((b * k - d) / a);
  }
  return Math.hypot(w[0]! + u[0]! * t - v[0]! * k, w[1]! + u[1]! * t - v[1]! * k, w[2]! + u[2]! * t - v[2]! * k);
}

/**
 * The least room between the sword's blade, crossguard to tip, and the capsules of creature `body` posed as the server
 * poses it dragging on `side`, but those of its neck and head, which hold the sword.
 */
function room(h: Harness, body: number, sword: number, side: number): number {
  const ents = h.world.ents, anim = h.world.anims[ents.kind[body]!]!, rig = anim.rig;
  const st = new AnimState();
  st.unpack(ents.anim[body]!, ents.cue[body]!);
  st.seed = bodySeed(body);
  const solved = new Solved(rig.bones), yaw = (ents.yaw[body]! / 65536) * TAU;
  poseCreatureOn(anim, st, h.world.tick, h.world, ents.x[body]!, ents.y[body]!, ents.z[body]!, yaw, 1, null, solved, null, side);
  const { capsule } = h.reg.heavy[SWORD]!, a = along(h, sword, 0.9), b = along(h, sword, capsule.to);
  const { neck, head, jaw } = rig.sections, skip = new Set([...neck, head, jaw]);
  const s = Math.sin(yaw), c = Math.cos(yaw), p = new Float64Array(3), q = new Float64Array(3);
  const world = (m: Float64Array) => [ents.x[body]! + c * m[0]! + s * m[2]!, ents.y[body]! + m[1]!, ents.z[body]! + c * m[2]! - s * m[0]!];
  let least = Infinity;
  for (let k = 0; k < rig.bones; k++) {
    if (skip.has(k) || !(rig.capR[k]! > 0)) continue;
    boneToModel(solved, k, rig.capA[k * 3]!, rig.capA[k * 3 + 1]!, rig.capA[k * 3 + 2]!, p);
    boneToModel(solved, k, rig.capB[k * 3]!, rig.capB[k * 3 + 1]!, rig.capB[k * 3 + 2]!, q);
    least = Math.min(least, apart([a.x, a.y, a.z], [b.x, b.y, b.z], world(p), world(q)) - rig.capR[k]! - capsule.radius);
  }
  return least;
}

/** How far the sword's point `d` along it is from where creature `body` holds it dragging on `side` (dragRest). */
function offJaws(h: Harness, body: number, sword: number, d: number, side: number): number {
  const ents = h.world.ents, kind = ents.kind[body]!, m = new Float64Array(3), jaw = new Float64Array(3);
  dragRest(h.world.anims[kind], h.reg, kind, SWORD, side, m);
  mouthIn(m, 1, ents.x[body]!, ents.y[body]!, ents.z[body]!, ents.yaw[body]!, jaw);
  const p = along(h, sword, d);
  return Math.hypot(p.x - jaw[0]!, p.y - jaw[1]!, p.z - jaw[2]!);
}

/** How high the sword's tip rides over the ground under it. */
function overGround(h: Harness, sword: number): number {
  const t = tip(h, sword), r = h.reg.heavy[SWORD]!.capsule.radius;
  return t.y - r - groundUnder(h.world.hf, t.x, t.z, r);
}

/**
 * The creature ridden by `s`, `body`, dragged forward for `ms`, turning by `turn` radians over that: every five ticks
 * the worst of how far the handle's end is from its jaws, how little room the blade leaves its body, and how high the tip
 * rides.
 */
function dragWalk(h: Harness, s: ClientSession, body: number, sword: number, side: number, ms: number, turn: number): { off: number; room: number; over: number } {
  const p = pilot(h, s), from = p.yaw, steps = Math.round(ms / 167);
  const worst = { off: 0, room: Infinity, over: 0 };
  p.moveZ = 1;
  for (let k = 1; k <= steps; k++) {
    p.yaw = from + (turn * k) / steps;
    h.run(167);
    worst.off = Math.max(worst.off, offJaws(h, body, sword, -0.6, side));
    worst.room = Math.min(worst.room, room(h, body, sword, side));
    worst.over = Math.max(worst.over, Math.abs(overGround(h, sword)));
  }
  p.moveZ = 0;
  return worst;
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
  // It holds the handle's end at its snout turned to its left, the blade beside it and its tip on the ground.
  const walked = dragWalk(h, ada, trike.e, e, 1, 2000, Math.PI / 3);
  expect(walked.off).toBeLessThan(0.05);
  expect(walked.room).toBeGreaterThan(0.1);
  expect(walked.over).toBeLessThan(0.05);
  // Getting off takes a moment; off, the trike lets go.
  h.host.riding.dismount(h.client(ada)!);
  expect(until(h, () => ada.driving < 0, 3)).toBe(true);
  h.run(100);
  expect(ents.flags[e]! & F_HELD).toBe(0);
  expect(ents.speedQ[trike.e]).toBe(before);
  expect(until(h, () => h.host.heavy.fallingCount === 0, 10)).toBe(true);
});

test("a ridden Rex lifts it crosswise in its jaws with E, cuts with it, and E drops it", () => {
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
  // LMB cuts, and E lets it fall.
  press(h, ada, BTN_PRIMARY);
  expect(ents.act[rex.e]).toBe(ACT_SWING);
  expect(until(h, () => ents.act[rex.e] === ACT_NONE, 5)).toBe(true);
  press(h, ada, BTN_USE);
  expect(ents.flags[sword]! & F_HELD).toBe(0);
  expect(ents.hold[rex.e]).toBe(0);
  expect(ada.driving).toBe(rex.e);
  lying(h);
});

test("a mount that wields it takes it by the grip though the handle's end lies a little nearer", () => {
  const facet = coreRegistry().heavy[SWORD]!, grip = liftPoint(facet), f = new Float64Array(9);
  // The sword lies along +Z with its grip's centre at the origin; its other mouth point is 0.6 m back along it.
  heavyFrame(0, 0, f);
  const pick = (x: number, z: number, prefer: number): number => nearestDrag(facet.mouth, f, 0, 0, 0, x, 0, z, true, prefer, MOUTH_REACH);
  // A mouth beside the handle, its end 0.17 m nearer than the grip: one that wields it lifts it, any other drags it.
  expect([pick(0.4, -0.45, grip), pick(0.4, -0.45, -1) === grip]).toEqual([grip, false]);
  // A mouth past the handle's end takes it there, and a grip out of reach is never taken.
  expect([pick(0, -0.75, grip) === grip, pick(0, -1.9, grip) === grip]).toEqual([false, false]);
});

test("a ridden Rex drags it by the handle's end, head aside, blade beside it", () => {
  const { h, ada } = camp();
  const ents = h.world.ents;
  // The handle's end under the Rex's mouth, the blade out behind to its left.
  const { rex, sword } = lifted(h, ada, undefined, Math.atan2(0.8, -0.6), 0.6);
  expect(ents.flags[sword]! & F_HELD).toBe(F_HELD);
  expect(ents.hold[rex.e]).not.toBe(HOLD_WIELD);
  expect(h.host.heavy.stats.lifted).toBe(0);
  expect(ents.mflags[rex.e]! & MF_NO_SPRINT).toBe(MF_NO_SPRINT);
  // Its snout turns to the left, where the blade is: its grip socket goes from right of its middle to well left of it.
  const anim = h.world.anims[rex.rec.kind]!, rest = new Float64Array(3), turned = new Float64Array(3);
  mouthAt(anim, h.reg, rex.rec.kind, rest);
  dragRest(anim, h.reg, rex.rec.kind, SWORD, 1, turned);
  expect(rest[0]).toBeLessThan(0);
  expect(turned[0]).toBeGreaterThan(1);
  // Closing on the jaws from the ground takes a few ticks, no more than 0.12 m a tick past what the jaws moved.
  h.run(200);
  expect(offJaws(h, rex.e, sword, -0.6, 1)).toBeGreaterThan(1);
  h.run(1300);
  expect(offJaws(h, rex.e, sword, -0.6, 1)).toBeLessThan(0.05);
  // Walking ahead, turning toward the blade and away from it, the handle stays in the jaws, the blade clear of the
  // body and legs, and the tip on the ground.
  for (const turn of [0, Math.PI / 2, -Math.PI]) {
    const walked = dragWalk(h, ada, rex.e, sword, 1, 3000, turn);
    expect(walked.off).toBeLessThan(0.05);
    expect(walked.room).toBeGreaterThan(0.1);
    expect(walked.over).toBeLessThan(0.05);
  }
  // The tip trails behind its hips and out to its left.
  const yaw = (ents.yaw[rex.e]! / 65536) * TAU, t = tip(h, sword), at = pos(h, rex.e);
  expect((t.x - at.x) * Math.cos(yaw) - (t.z - at.z) * Math.sin(yaw)).toBeGreaterThan(2);
  expect((t.x - at.x) * Math.sin(yaw) + (t.z - at.z) * Math.cos(yaw)).toBeLessThan(0);
  press(h, ada, BTN_USE);
  expect(ents.flags[sword]! & F_HELD).toBe(0);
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

test("the string lands in front, a low sweep all round, and neither on the rider", () => {
  const { h, ada } = camp();
  const ents = h.world.ents;
  const { rex } = lifted(h, ada);
  const at = pos(h, rex.e);
  // Four survivors round the Rex: ahead where the cuts cross and the last comes down, and to each side and behind, in the sweep's reach.
  const round = { ahead: [-3.4, 8], left: [8.5, 0], right: [-8.5, 0], behind: [0, -8.5] } as const;
  const bodies = new Map([...Object.entries(round).map(([name, [dx, dz]]) => [name, record(h, survivor(h, name, { at: { x: at.x + dx, z: at.z + dz } }))] as const), ["rider", record(h, ada)] as const]);
  h.run(500);
  // Who has been struck since `was` was taken: hurt, or dead.
  const health = (): Map<string, number> => new Map([...bodies].map(([name, rec]) => [name, rec.dead ? 0 : rec.vitals!.value[0]!]));
  const struck = (was: Map<string, number>): string[] => [...health()].filter(([name, hp]) => hp < was.get(name)!).map(([name]) => name).sort();
  let was = health();
  // The button held runs the string through: each cut starts as the one before it ends.
  const p = pilot(h, ada), cuts = h.reg.wield[rex.rec.kind]!.actions.wield!.string.length;
  p.buttons |= BTN_PRIMARY;
  expect(until(h, () => ents.act[rex.e] === ACT_SWING && (ents.creaturePower[rex.e]! & POWER_STEP) === cuts, 5)).toBe(true);
  p.buttons &= ~BTN_PRIMARY;
  expect(until(h, () => ents.act[rex.e] === ACT_NONE, 5)).toBe(true);
  expect(struck(was)).toEqual(["ahead"]);
  was = health();
  // A tap with the look down winds up the least and sweeps low: a middle sweep passes over a survivor's head.
  p.pitch = -0.4;
  press(h, ada, BTN_SECONDARY);
  expect(ents.act[rex.e]).toBe(ACT_DRAW);
  expect(until(h, () => ents.act[rex.e] === ACT_RELOAD, 2)).toBe(true);
  expect(until(h, () => ents.act[rex.e] === ACT_NONE, 5)).toBe(true);
  expect(struck(was).filter((name) => name !== "ahead")).toEqual(["behind", "left", "right"]);
  // The sweep waits on its cooldown.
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
  expect(view.app.hud.prompt).toBe("LMB slice   hold RMB sweep   R toss   hold C guard\nE drop the greatsword");
  // While a move plays the words go, so they do not stand over the mount and what it fights.
  pilot(h, ada).buttons |= BTN_PRIMARY;
  expect(until(h, () => ada.own.act === ACT_SWING, 2)).toBe(true);
  pilot(h, ada).buttons &= ~BTN_PRIMARY;
  h.run(100);
  expect(view.app.hud.prompt).toBe("");
  expect(until(h, () => ada.own.act === ACT_NONE, 4)).toBe(true);
  h.run(100);
  expect(view.app.hud.prompt).toBe("LMB slice   hold RMB sweep   R toss   hold C guard\nE drop the greatsword");
  const pass = view.app.scene!.heavyPass as HeavyPass;
  expect([pass.drawn, pass.lifted]).toEqual([1, 1]);
  press(h, ada, BTN_USE);
  expect(until(h, () => (h.world.ents.flags[sword]! & F_HELD) === 0, 2)).toBe(true);
  h.run(300);
  expect(pass.lifted).toBe(0);
});

test("a client draws a dragging Rex with its head turned to the blade", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await askHeavy();
  const { rex, sword } = lifted(h, ada, () => {
    expect(until(h, () => view.app.scene?.heavyPass != null, 2)).toBe(true);
    h.run(200);
    expect(view.app.hud.prompt).toBe("E  drag the greatsword");
  }, Math.atan2(0.8, -0.6), 0.6);
  expect(h.world.ents.flags[sword]! & F_HELD).toBe(F_HELD);
  h.run(1500);
  expect(view.app.hud.prompt).toBe("E  let go of the greatsword");
  const scene = view.app.scene!, pass = scene.heavyPass as HeavyPass, characters = scene.characters;
  expect([pass.drawn, pass.lifted, pass.dragged]).toEqual([1, 0, 1]);
  expect(characters.drawnDrag(rex.e)).toBe(1);
  // Its snout is drawn turned to its left.
  const place = new Float64Array(5), solved = characters.drawnPlace(rex.e, rex.rec.kind, place)!;
  const snout = snoutOf(characters.creature(rex.rec.kind)!.rig)!, m = new Float64Array(3);
  boneToModel(solved, snout.bone, snout.x, snout.y, snout.z, m);
  expect(m[0]).toBeGreaterThan(1);
  press(h, ada, BTN_USE);
  expect(until(h, () => (h.world.ents.flags[sword]! & F_HELD) === 0, 2)).toBe(true);
  h.run(300);
  expect([pass.dragged, characters.drawnDrag(rex.e)]).toEqual([0, 0]);
});

/** Whether creature `e`'s cue is its roar. */
function roaring(h: Harness, e: number): boolean {
  const st = new AnimState();
  st.unpackCue(h.world.ents.cue[e]!);
  return st.cue === CUE_ROAR;
}

test("a Rex with its mouth full makes no roar, and roars again once it lets go", () => {
  for (const drags of [false, true]) {
    const { h, ada } = camp();
    const ents = h.world.ents;
    const { rex, sword } = drags ? lifted(h, ada, undefined, Math.atan2(0.8, -0.6), 0.6) : lifted(h, ada);
    expect([drags, ents.flags[sword]! & F_HELD, ents.hold[rex.e] === HOLD_WIELD]).toEqual([drags, F_HELD, !drags]);
    // Its own roar, as the cast calls for it, and its rider's key: with a lifted sword that key is the spin.
    h.host.creatures.cue(rex.e, CUE_ROAR, false);
    if (drags) press(h, ada, BTN_SECONDARY);
    expect([drags, roaring(h, rex.e)]).toEqual([drags, false]);
    press(h, ada, BTN_USE);
    expect(ents.flags[sword]! & F_HELD).toBe(0);
    // The refused key spent no wait: it roars at once, and its bite is its own again.
    press(h, ada, BTN_SECONDARY);
    expect([drags, roaring(h, rex.e)]).toEqual([drags, true]);
    h.run(3000);
    press(h, ada, BTN_PRIMARY);
    expect([drags, ents.act[rex.e], ents.hold[rex.e] === HOLD_WIELD]).toEqual([drags, ACT_SWING, false]);
  }
});

test("a Rex with its mouth full is not heard to call or roar", () => {
  for (const drags of [false, true]) {
    const { h, ada } = camp();
    const sounds = ["roar", "call"].map((name, i) => ({ id: `core:rex/sound/${name}`, file: i + 1, at: 8, rate: 32000, range: 150, vary: 0, takes: [] }));
    const lib = new SoundLibrary({ sounds }, null);
    const voice = new CreatureSounds(h.reg, lib, new Resolver(lib.index), (kind) => h.world.anims[kind] ?? null);
    const view = new RemoteSample(), st = new AnimState();
    let rex = -1;
    // What is heard of the Rex as it stands into each of forty turns of its idle, and then as it is cued to roar.
    const heard = (): number[] => {
      const out: number[] = [];
      const hear = () => voice.update(view, h.world.hf, view.x[0]!, view.y[0]!, view.z[0]!, (sound, _kind, _weight, id) => { if (id === rex) out.push(sound); }, () => {});
      ada.sampleRemote(view);
      const row = view.id.subarray(0, view.count).indexOf(rex), slot = h.world.anims[view.kind[row]!]!.slot;
      const start = Math.ceil((view.tick + bodySeed(rex)) / slot) * slot - bodySeed(rex);
      for (let k = 0; k < 40; k++) for (const ago of [1, 0]) {
        view.tick = start + k * slot - ago;
        hear();
      }
      st.unpack(view.anim[row]!, view.cue[row]!);
      st.cue = CUE_ROAR;
      st.cueStart = view.tick & 255;
      view.cue[row] = st.packCue();
      hear();
      return [...new Set(out)].sort();
    };
    const { rex: body, sword } = drags ? lifted(h, ada, undefined, Math.atan2(0.8, -0.6), 0.6) : lifted(h, ada);
    rex = body.e;
    h.run(1000);
    expect([drags, h.world.ents.flags[sword]! & F_HELD, heard()]).toEqual([drags, F_HELD, []]);
    press(h, ada, BTN_USE);
    h.run(500);
    expect([drags, heard()]).toEqual([drags, [lib.index.get("core:rex/sound/roar")!, lib.index.get("core:rex/sound/call")!].sort()]);
  }
});

test("a sword a ridden Rex holds is sent with the Rex, ahead of what may wait", () => {
  const { h, ada } = camp();
  const { sword } = lifted(h, ada);
  const rep = h.server.replication, viewFor = rep.viewFor!;
  const urgent: number[] = [];
  rep.viewFor = (c, cur) => {
    const row = cur.id.subarray(0, cur.count).indexOf(sword);
    if (row >= 0) urgent.push(cur.urgent[row]!);
    return viewFor(c, cur);
  };
  h.run(300);
  expect([urgent.length > 0, new Set(urgent)]).toEqual([true, new Set([1])]);
  // Lying, it waits its turn as any thing does.
  press(h, ada, BTN_USE);
  expect(until(h, () => h.host.heavy.fallingCount === 0, 10)).toBe(true);
  urgent.length = 0;
  h.run(300);
  expect([urgent.length > 0, new Set(urgent)]).toEqual([true, new Set([0])]);
});

test("a turning Rex's sword moves evenly from frame to frame", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  const pass = await swordPass(h, view);
  const { rex } = lifted(h, ada);
  const turn = turning(h, ada), quarters = () => h.world.ents.yaw[rex.e]! / 16384;
  h.run(1000, turn);
  // Through the end of a quarter turn, where its turn clip comes round.
  const from = quarters(), steps = tipSteps(h, view, rex, 1500, turn).turn;
  expect([from < 1, quarters() > 1, pass.lifted]).toEqual([true, true, 1]);
  expect([steps.length > 80, uneven(steps) < 0.25, Math.min(...steps) > 0.3 * median(steps)]).toEqual([true, true, true]);
  expect(pass.stats).toMatchObject({ stale: 0, fellBack: 0 });
});
