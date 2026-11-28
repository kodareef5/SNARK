// Review 2: the shots a watcher draws from a turret's rows.
import { expect, test } from "bun:test";
import { BTN_PRONE, STANCE_PRONE, stanceEye } from "../../shared/sim/character.ts";
import { pilot, pos, survivor } from "../kit/kit.ts";
import { MountView } from "../fixtures/mount-view.ts";
import { linesOf } from "../../client/core/mounts-late.ts";
import { turret, turretCamp } from "../fixtures/turrets.ts";

test("a watcher draws the shots of a turret that begins firing while it watches", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds", rules: { TurretDamageMultiplier: 0.001 } });
  turret(h, ada, 0, 3);
  const view = new MountView(ada);
  view.late.log = [];
  h.run(1000, (now) => view.step(now));
  const bob = survivor(h, "bob", { at: { x: at.x + 60, z: at.z + 3 }, tribe: "Blues", god: true });
  h.run(500, (now) => view.step(now));
  const shots = h.host.mounts.shots;
  // Bob walks into reach while the watcher draws every frame.
  const p = pilot(h, bob);
  p.yaw = -Math.PI / 2;
  p.moveZ = 1;
  h.run(6000, (now) => view.step(now));
  console.log(`server shots ${h.host.mounts.shots - shots}, drawn ${view.late.log.length / 2}`);
  expect(h.host.mounts.shots - shots).toBeGreaterThan(5);
  expect(view.late.log.length / 2).toBeGreaterThan(5);
});

test("a watcher's turret tracers run to the height the server aims at a prone survivor", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds", rules: { TurretDamageMultiplier: 0.001 } });
  const bob = survivor(h, "bob", { at: { x: at.x + 10, z: at.z + 3 }, tribe: "Blues", god: true });
  pilot(h, bob).buttons = BTN_PRONE;
  h.run(1500);
  const ents = h.world.ents, e = h.ent(bob);
  expect(ents.stance[e]).toBe(STANCE_PRONE);
  turret(h, ada, 0, 3);
  h.run(1000);
  // Cara comes while the turret fires, as a late joiner whose rows are drawn.
  const cara = survivor(h, "cara", { at: { x: at.x - 2, z: at.z }, tribe: "Reds" });
  const view = new MountView(cara);
  view.late.log = [];
  const ends: number[] = [];
  h.run(3000, (now) => {
    view.step(now);
    const lines = linesOf(view.shots), ring = lines.ring;
    for (let i = 0; i < lines.count; i++) {
      const t = ring[i]!;
      if (t.born !== now || !(t.length > 0)) continue;
      const b = pos(h, bob), flat = t.dx * t.dx + t.dz * t.dz;
      const k = ((b.x - t.x) * t.dx + (b.z - t.z) * t.dz) / flat;
      ends.push(t.y + t.dy * k);
    }
  });
  const aimed = pos(h, bob).y + stanceEye(h.reg.move[ents.kind[e]!]!, STANCE_PRONE) * 0.6;
  console.log(`drawn ${view.late.log.length / 2}; server aims at ${aimed.toFixed(2)}, tracers at ${ends.slice(0, 3).map((y) => y.toFixed(2)).join(" ")}`);
  expect(ends.length).toBeGreaterThan(3);
  for (const y of ends) expect(Math.abs(y - aimed)).toBeLessThan(0.3);
});
