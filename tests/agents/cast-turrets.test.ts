import { expect, test } from "bun:test";
import type { Scene } from "../../shared/cast/catalogue.ts";
import { plant, turretCamp, turret } from "../fixtures/turrets.ts";

const MARKET: Scene = {
  id: "test:guarded_market", name: "Market", about: "", roles: [{ role: "locals", archetypes: ["cast:pedestrian"], count: [3, 3] }],
  place: { tags: ["parking"] }, script: { locals: [{ do: "wait", s: [300, 300] }, { do: "leave" }] },
  tags: ["calm"], needs: ["walk"], weight: 0, cooldown: 0, most: 600,
};

test("a market clears when a tribe switches its turret to survivors", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds", host: { cast: { enabled: true, activity: 0, model: "" } } });
  const gun = turret(h, ada, -4, 0, 0), mounts = h.host.mounts.api();
  const { cast, stage } = h.host.cast, market = { x: at.x + 14, z: at.z + 4 };
  cast.spots.add({ ...market, tags: ["parking"], cap: 3 });
  cast.scenes.set(MARKET.id, MARKET);
  mounts.set(gun.id, { mode: "wild", range: 0 });
  const scene = cast.play(MARKET.id, market, { now: true })!;
  h.run(600);
  expect(stage.count).toBe(3);
  expect(cast.world.exposure!(market)).toBe(0);
  mounts.set(gun.id, { mode: "survivors" });
  expect(cast.play(MARKET.id, market)).toBeNull();
  h.run(6_000);
  expect(scene.phase).toBe("done");
  for (const part of scene.parts) {
    const p = stage.bodyAt(part.pid!);
    expect(p).not.toBeNull();
    expect(cast.world.exposure!(p!)).toBe(0);
  }
  expect(h.host.mounts.shots).toBe(0);
  mounts.enable(gun.id, false);
  expect(cast.play(MARKET.id, market)).not.toBeNull();
  h.host.shutdown();
});

test("a scene passes when only its hidden entrance is defended", () => {
  const { h, ada, me, at } = turretCamp({ tribe: "Reds", host: { cast: { enabled: true, activity: 0, model: "" } } });
  const { cast, stage } = h.host.cast;
  const where = { x: at.x + 12, z: at.z }, entry = { x: where.x + 40, z: where.z };
  const t = plant(h, "core:turret_auto", entry.x + 3, entry.z, me.team, 0);
  h.run(100);
  h.host.mounts.set(t.id, { range: 0 });
  cast.world.seen = (x, z) => Math.hypot(x - entry.x, z - entry.z) > 4;
  const sc: Scene = { ...MARKET, cooldown: 180, start: "pay", beats: { pay: { script: MARKET.script!, then: [{ do: "set", name: "paid", to: 1 }] } } };
  const region = cast.spots.regionAt(where.x, where.z);
  cast.spots.add({ ...where, tags: ["parking"], cap: 3 });
  cast.scenes.set(sc.id, sc);
  const people = cast.people.byId.size, woken = cast.counts.woken;
  const memory = cast.survivors.memory(ada.name)!;
  expect(cast.world.exposure!(where)).toBe(0);
  expect(cast.world.exposure!(entry)).toBeGreaterThan(0);
  expect(cast.play(sc.id, where)).toBeNull();
  expect(cast.people.byId.size).toBe(people);
  expect(cast.counts.woken).toBe(woken);
  expect(cast.regions.get(region, h.world.tick).cooldowns[sc.id]).toBeUndefined();
  expect(memory.seen[sc.id]).toBeUndefined();
  expect(memory.vars.paid).toBeUndefined();
  expect(stage.count).toBe(0);
  h.host.mounts.enable(t.id, false);
  const admitted = cast.play(sc.id, where);
  expect(admitted?.phase).toBe("entering");
  expect(memory.vars.paid).toBe(1);
  h.run(150);
  expect(stage.count).toBe(3);
  h.host.shutdown();
});
