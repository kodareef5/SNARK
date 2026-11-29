import { expect, test } from "bun:test";
import { MountView } from "../fixtures/mount-view.ts";
import { load, turretCamp } from "../fixtures/turrets.ts";
import { id, survivor } from "../kit/kit.ts";

test("a powered mount follows a target around the full horizon at both elevations", () => {
  const { h, ada, me, at } = turretCamp({ tribe: "Reds", rules: { TurretDamageMultiplier: 0.001 } });
  const target = survivor(h, "bob", { tribe: "Blues", god: true });
  expect(h.say(target, "fly")[0]).toBe("flying");
  const x = at.x + 2, z = at.z + 4, y = h.world.hf.heightAt(x, z) + 6;
  const ref = h.world.structs.add(id("core:turret_auto"), x, y, z, 0, me.team, 3000);
  const record = h.host.fixtures.ensure(ref);
  h.host.devices.placed(0, ref);
  load(h, record, 1000);
  const observer = new MountView(ada);
  for (const elevation of [4, -4]) {
    for (let step = 0; step <= 16; step++) {
      const yaw = step * Math.PI / 8;
      const hits = h.host.mounts.hits;
      h.world.ents.setPosition(h.ent(target), x + 12 * Math.sin(yaw), y + elevation, z + 12 * Math.cos(yaw));
      h.run(720, now => observer.step(now));
      const head = observer.late.mounts.get(ref)!;
      expect(Math.cos(head.yaw - yaw)).toBeGreaterThan(0.999);
      expect(Math.sign(head.pitch)).toBe(Math.sign(elevation));
      expect(h.host.mounts.hits).toBeGreaterThan(hits);
    }
  }
  h.host.shutdown();
});
