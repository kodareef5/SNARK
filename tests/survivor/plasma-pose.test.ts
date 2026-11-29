import { expect, test } from "bun:test";
import { HELD_MUZZLE } from "../../shared/content/kinds/weapons.ts";
import { ACT_EQUIP, ACT_RELOAD, HOLD_PISTOL, HOLD_RIFLE } from "../../shared/sim/weapon.ts";
import { bore, cast, expectSighted, item } from "../fixtures/gun-cast.ts";

const guns = [["rifle_plasma", "plasma_cell", HOLD_RIFLE], ["pistol_plasma", "plasma_charge", HOLD_PISTOL], ["rifle", "round_rifle", HOLD_RIFLE]] as const;

for (const [gun, ammo, hold] of guns) {
  test(gun + " sights its drawn barrel in first and third person", () => {
    expectSighted(gun, ammo, hold);
  });

  test(gun + " follows the hands when lowered to equip or reload", () => {
    for (const [act, elapsed] of [[ACT_EQUIP, 0], [ACT_RELOAD, 18]] as const) {
      const { ch } = cast(false, 0, 0, gun, hold, act, elapsed);
      const axis = [0, 0, 0];
      expect(bore(ch, 100, 100, item(ammo), true, [0, 0, 0], axis)).toBe(true);
      expect(Math.abs(axis[1]!)).toBeGreaterThan(.1);
    }
  });
}

test("a passing player's plasma round selects the correct nearby gun and body", () => {
  const { ch } = cast(false, 0, 0, guns[0][0], HOLD_RIFLE);
  const tip = [0, 0, 0], dir = [0, 0, 0], other = [0, 0, 0];
  expect(bore(ch, 100, 100, item("plasma_cell"), false, tip, dir)).toBe(true);
  expect(ch.heldPoint(9, HELD_MUZZLE, other)).toBe(true);
  expect(tip).toEqual(other);
  expect(bore(ch, 100, 100, item("plasma_cell"), false, tip, dir, 0)).toBe(true);
  expect(ch.heldPoint(0, HELD_MUZZLE, other)).toBe(true);
  expect(tip).toEqual(other);
  expect(bore(ch, 100, 100, item("plasma_cell"), false, tip, dir, 37)).toBe(false);
  expect(bore(ch, 100, 100, item("plasma_charge"), false, tip, dir)).toBe(false);
  expect(bore(ch, 100, 100, item("rocket"), false, tip, dir)).toBe(false);
  expect(bore(ch, 114, 100, item("plasma_cell"), false, tip, dir)).toBe(false);
});

test("a delayed shot follows its named moving shooter past another rifle", () => {
  const { ch, scene, cam, rem } = cast(false, 0, 0, guns[0][0], HOLD_RIFLE);
  const oldX = rem.x[1]!, oldZ = rem.z[1]!, ammo = item("plasma_cell");
  rem.x[1]! += 3;
  rem.tick += 6;
  scene.build(cam, rem);
  const tip = [0, 0, 0], dir = [0, 0, 0], held = [0, 0, 0];
  expect(bore(ch, oldX, oldZ, ammo, false, tip, dir, rem.id[1])).toBe(true);
  expect(ch.heldPoint(rem.id[1]!, HELD_MUZZLE, held)).toBe(true);
  expect(tip).toEqual(held);
  expect(bore(ch, oldX, oldZ, ammo, false, tip, dir)).toBe(true);
  expect(ch.heldPoint(rem.id[0]!, HELD_MUZZLE, held)).toBe(true);
  expect(tip).toEqual(held);
});

test("a dart finds the long rifle that fired it, though the rifle's first round is a bullet", () => {
  const { ch } = cast(false, 0, 0, "rifle", HOLD_RIFLE);
  const tip = [0, 0, 0], dir = [0, 0, 0], held = [0, 0, 0];
  expect(bore(ch, 100, 100, item("dart_tranq"), false, tip, dir)).toBe(true);
  expect(ch.heldPoint(9, HELD_MUZZLE, held)).toBe(true);
  expect(tip).toEqual(held);
  expect(bore(ch, 100, 100, item("plasma_cell"), false, tip, dir)).toBe(false);
});

test("a named shooter is answered by its own gun, or by none when it is not drawn", () => {
  const { ch } = cast(false, 0, 0, "rifle", HOLD_RIFLE);
  const tip = [0, 0, 0], dir = [0, 0, 0], held = [0, 0, 0];
  // Out of view: the rifles beside where its line starts are not its.
  expect(bore(ch, 100, 100, item("round_rifle"), false, tip, dir, 37)).toBe(false);
  // Holding a rifle, a named body's plasma bolt still leaves that rifle.
  expect(bore(ch, 100, 100, item("plasma_cell"), false, tip, dir, 0)).toBe(true);
  expect(ch.heldPoint(0, HELD_MUZZLE, held)).toBe(true);
  expect(tip).toEqual(held);
  // So does the viewer's own.
  expect(bore(ch, 100, 100, item("plasma_cell"), true, tip, dir)).toBe(true);
  expect(ch.heldPoint(8, HELD_MUZZLE, held)).toBe(true);
  expect(tip).toEqual(held);
});

test("a gun held more than 150 m from the camera is not noted, and the viewer's always is", () => {
  const { ch, scene, cam, rem } = cast(false, 0, 0, "rifle", HOLD_RIFLE);
  // A note lasts a frame past its last, so each move is drawn twice.
  rem.z[1]! += 160;
  scene.build(cam, rem);
  scene.build(cam, rem);
  expect(ch.heldPoint(rem.id[0]!, HELD_MUZZLE, [0, 0, 0])).toBe(true);
  expect(ch.heldPoint(rem.id[1]!, HELD_MUZZLE, [0, 0, 0])).toBe(false);
  cam.z -= 200;
  scene.build(cam, rem);
  scene.build(cam, rem);
  expect(ch.heldPoint(8, HELD_MUZZLE, [0, 0, 0])).toBe(true);
  expect(ch.heldPoint(rem.id[0]!, HELD_MUZZLE, [0, 0, 0])).toBe(false);
});
