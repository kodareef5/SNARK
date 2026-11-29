// Every gun that looses something, drawn and asked where its shot leaves (tests/fixtures/gun-cast.ts). The plasma guns
// and the long rifle are in plasma-pose.test.ts. And the picture of each one's shot (client/core/shots.ts), which leaves
// there: one case of it is in tests/combat/plasma-bore-flight.test.ts.
import { expect, test } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import { Shots } from "../../client/core/shots.ts";
import { HELD_MUZZLE } from "../../shared/content/kinds/weapons.ts";
import { ACT_DRAW, ACT_NONE, HOLD_BOW, HOLD_PISTOL, HOLD_RIFLE, POSE_SIGHTED } from "../../shared/sim/weapon.ts";
import { bore, cast, expectSighted, reg } from "../fixtures/gun-cast.ts";
import { corePack } from "../fixtures/pack.ts";
import { flatWorld } from "../fixtures/world.ts";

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

test("every gun's and bow's own shot is drawn from its muzzle: a flash there if its round has one, and a streak or a flight", () => {
  const world = flatWorld(4), pack = corePack();
  for (const g of loosing) {
    const { ch, scene, cam, rem } = cast(false, 0, 0, g.gun, g.hold, g.hold === HOLD_BOW ? ACT_DRAW : ACT_NONE, 20);
    const shots = new Shots(reg, pack);
    scene.shots = shots;
    // A frame drawn tells the shots who places the guns.
    scene.build(cam, rem);
    const muzzle = [0, 0, 0];
    expect([g.gun, ch.heldPoint(8, HELD_MUZZLE, muzzle)]).toEqual([g.gun, true]);
    for (const a of g.ammo) {
      const ammo = reg.index.get(a)!, seen = [g.gun, a];
      const fired = [{ x: 100, y: 1.62, z: 100, yaw: 0, pitch: 0, cone: 0, seed: 9, draw: 1, ammo, weapon: g.i }];
      const session = { own: { x: 100, y: 0, z: 100, kind: reg.index.get("core:survivor")!, stance: 0, seat: 0 }, ownHandle: 8, driving: -1, events: [], fired, inventory: null, held: -1 } as unknown as ClientSession;
      const flashes = shots.flashes.length, streaks = shots.tracers.length, flying = shots.flying.length;
      shots.absorb(session, world, 50, rem);
      // A round that says how long its flash is, or a bolt of light with a flash of its own, flashes on the muzzle.
      const flash = shots.flashes[flashes];
      expect([...seen, flash !== undefined]).toEqual([...seen, reg.ammoFlash[ammo]! > 0 || reg.ammoBoltSize[ammo]! > 0]);
      if (flash) expect([...seen, flash.x, flash.y, flash.z]).toEqual([...seen, ...muzzle]);
      if (reg.ammoSpeed[ammo]! > 0) {
        // It flies from the eye and is drawn from the muzzle: a bolt of light on its own line, any other eased onto its path.
        const f = shots.flying[flying]!;
        expect([...seen, shots.flying.length, f.x, f.y, f.z]).toEqual([...seen, flying + 1, 100, 1.62, 100]);
        if (f.bore) expect([...seen, f.bore.posed, f.bore.mx, f.bore.my, f.bore.mz]).toEqual([...seen, true, ...muzzle]);
        else expect([...seen, f.x + f.ox, f.y + f.oy, f.z + f.oz]).toEqual([...seen, expect.closeTo(muzzle[0]!, 9), expect.closeTo(muzzle[1]!, 9), expect.closeTo(muzzle[2]!, 9)]);
      } else {
        const t = shots.tracers[streaks]!;
        expect([...seen, shots.tracers.length > streaks, t.x, t.y, t.z]).toEqual([...seen, true, ...muzzle]);
      }
    }
  }
});
