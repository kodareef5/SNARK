// Every gun that looses something, drawn and asked where its shot leaves (tests/fixtures/gun-cast.ts). The plasma guns
// and the long rifle are in plasma-pose.test.ts.
import { expect, test } from "bun:test";
import { HELD_MUZZLE } from "../../shared/content/kinds/weapons.ts";
import { ACT_DRAW, ACT_NONE, HOLD_BOW, HOLD_PISTOL, HOLD_RIFLE, POSE_SIGHTED } from "../../shared/sim/weapon.ts";
import { bore, cast, expectSighted, reg } from "../fixtures/gun-cast.ts";

const HOLDS: Record<string, number> = { rifle: HOLD_RIFLE, pistol: HOLD_PISTOL, bow: HOLD_BOW };
const loosing = reg.defs.flatMap((d, i) => (d?.type === "item" && d.weapon?.muzzle && d.weapon.pose !== "launcher" ? [{ i, gun: d.id.slice(5), hold: HOLDS[d.weapon.hold!]!, ammo: d.weapon.ammo ?? [], sighted: reg.holdPose[i] === POSE_SIGHTED }] : []));

test("every rifle and pistol is sighted along its shot in both views", () => {
  const sighted = loosing.filter((g) => g.sighted);
  expect(sighted.map((g) => g.gun).sort()).toEqual(["crossbow", "pistol", "pistol_fabricated", "pistol_plasma", "rifle", "rifle_assault", "rifle_plasma", "rifle_sniper", "shotgun", "shotgun_pump"]);
  for (const g of sighted) expectSighted(g.gun, g.ammo[0]!.slice(5), g.hold);
});

test("every gun and bow is found by each round it fires, from a body beside where the line starts", () => {
  for (const g of loosing) {
    const { ch } = cast(false, 0.3, 0, g.gun, g.hold, g.hold === HOLD_BOW ? ACT_DRAW : ACT_NONE, 20);
    const tip = [0, 0, 0], axis = [0, 0, 0], held = [0, 0, 0];
    expect([g.gun, ch.heldPoint(9, HELD_MUZZLE, held)]).toEqual([g.gun, true]);
    for (const a of g.ammo) {
      expect([g.gun, a, bore(ch, 100, 100, reg.index.get(a)!, false, tip, axis)]).toEqual([g.gun, a, true]);
      expect(tip).toEqual(held);
    }
    // A bow's barrel is its +X, the way it looses: within a sixth of a turn of the aim.
    expect([g.gun, Math.sin(0.3) * axis[0]! + Math.cos(0.3) * axis[2]! > 0.85]).toEqual([g.gun, true]);
  }
});
