import { expect, test } from "bun:test";
import { recordTracking } from "../../tools/snap/turret-tracking.ts";
import { turret, turretCamp } from "../fixtures/turrets.ts";
import { id, survivor, until } from "../kit/kit.ts";
import { EVENT_BLAST, EVENT_ROCKET } from "../../shared/net/protocol.ts";
import { TURRET_MODELS } from "../../shared/content/turret-models.ts";
import { MOUNT_FIRING, MOUNT_IDLE } from "../../shared/sim/mount.ts";

for (const { id, tier, label } of TURRET_MODELS) {
  test(label + " tracks a survivor behind it and directly above and below", () => {
    const r = recordTracking(id);
    const frames = r.frames, fired = tier === "tek" ? r.bolts : r.shots;
    expect(frames.map(f => f.tick)).toEqual(Array.from({ length: frames.length }, (_, i) => i));
    const rear = frames[110]!, up = frames[185]!, down = frames[280]!;
    expect(Math.cos(rear.yaw)).toBeLessThan(-0.95);
    expect(up.pitch).toBeCloseTo(Math.PI / 2, 5);
    expect(down.pitch).toBeCloseTo(-Math.PI / 2, 5);
    for (const f of [rear, up, down]) expect(f.state).toBe(MOUNT_FIRING);
    for (const [first, last, sign] of [[178,201,1],[268,291,-1]] as const) {
      const shot = fired.find(s => s.tick >= first && s.tick <= last)!;
      expect(shot).toBeDefined();
      expect(shot.from[0]).toBeCloseTo(r.mount.at[0], 3);
      expect(shot.from[2]).toBeCloseTo(r.mount.at[2], 3);
      if ("direction" in shot) {
        expect(shot.direction[1]).toBeCloseTo(sign, 4);
        const launch = r.events.find(q => q.tick === shot.tick && q.event.kind === EVENT_ROCKET)?.event;
        expect(launch?.mount).toBe(r.mount.ref);
        expect(r.events.some(q => q.event.kind === EVENT_BLAST && q.event.id === launch!.id && q.tick <= shot.tick + 4)).toBe(true);
        expect(r.impacts.some(p => p.tick >= shot.tick && p.tick <= shot.tick + 4 && p.hit)).toBe(true);
      } else {
        expect(shot.hit).toBe(true);
        expect((shot.to[1] - shot.from[1]) * sign).toBeGreaterThan(2);
      }
    }
    expect(frames[378]!.state).toBe(MOUNT_IDLE);
    expect(frames[378]!.pitch).toBe(0);
    expect(fired.filter(s => s.tick >= 355 && s.tick <= 398)).toHaveLength(0);
    expect(fired.some(s => s.tick > 408 && s.tick < 436)).toBe(true);
    expect(frames[453]!.online).toBe(false);
    expect(frames[453]!.yaw).toBe(0);
    expect(fired.some(s => s.tick > 436 && s.tick < 473)).toBe(false);
    expect(fired.some(s => s.tick >= 473)).toBe(true);
    for (let i = 1; i < fired.length; i++) expect(fired[i]!.tick - fired[i - 1]!.tick).toBeGreaterThanOrEqual(tier === "tek" ? 30 : 10);
  });
}

test("cover inside the barrel stops the next shot until that cover is removed", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds", rules: { TurretDamageMultiplier: 0.001 } });
  survivor(h, "bob", { at: { x: at.x + 12, z: at.z + 3 }, tribe: "Blues", god: true });
  const m = turret(h, ada, 0, 3), server = h.host.mounts;
  expect(until(h, () => server.hits > 1, 3)).toBe(true);
  const before = server.shots, { x, y, z } = server.view(m.id)!;
  const wall = h.world.structs.add(id("wall"), x + 0.33, y, z, 16384, 0, 10000);
  h.run(600);
  expect(server.shots).toBe(before);
  expect(server.view(m.id)!.target).toBe(-1);
  h.world.structs.remove(wall);
  expect(until(h, () => server.shots > before, 1)).toBe(true);
});
