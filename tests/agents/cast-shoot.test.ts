// Cast's people fire the guns in their hands (server/cast/gunfire.ts): through the server's own rounds, in bursts, from
// what they carry, never at a survivor who is spared or past one in the way, and never through a wall.

import { expect, test } from "bun:test";
import type { Scene, Target } from "../../shared/cast/catalogue.ts";
import type { Story } from "../../shared/cast/state.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";

const PISTOL = "core:pistol", ROUND = "core:round_pistol";

/** One officer at a place who draws, shoots at `target` and goes. */
function firing(target: Target): Scene {
  return {
    id: "test:fire", name: "Fire", about: "An officer shoots.", roles: [{ role: "cop", archetypes: ["cast:cop"], count: [1, 1] }], place: { tags: ["plaza"] },
    script: { cop: [{ do: "hold", item: PISTOL }, { do: "shoot", target }, { do: "leave" }] },
    tags: ["tense"], needs: ["walk", "weapon", "shoot"], weight: 0, cooldown: 0, most: 300,
  };
}

function setup(cast: object = {}) {
  const h = new Harness({ entityRadius: 1 }, 9, 30, { cast: { hostility: 2, model: "", activity: 0, maxPerPlayer: 60, ...cast }, wakeRadius: 1, map: writeMap(flatMap(8)) });
  const ana = h.join("Ana");
  h.run(2000);
  const ch = h.host.cast, c = h.client(ana)!;
  // Long since risen, so no grace spares her.
  ch.cast.player("Ana").rose = -Infinity;
  const shots: number[] = [];
  const shoot = ch.shots!;
  ch.shots = (...a) => (shots.push(h.world.tick), shoot(...a));
  /** A scene played for Ana where asked, its people stood there at once unless `now` is false. */
  const play = (scene: string | Scene, dx: number, dz: number, choices: Record<string, string> = {}, count?: number, now = true): Story => {
    const id = typeof scene === "string" ? scene : (ch.cast.scenes.set(scene.id, scene), scene.id);
    const x = c.body.x + dx, z = c.body.z + dz;
    const spot = ch.cast.spots.add({ x, z, tags: ["plaza"], cap: 40 });
    const s: Story = {
      id: `t${ch.cast.stories.size}`, scene: id, spot, x, z, region: ch.cast.spots.regionAt(x, z), phase: "planned", parts: [], choices, slots: {},
      for: ["Ana"], engaged: [], importance: 0, made: h.world.tick, since: h.world.tick, planned: -Infinity, history: [], asked: { now, ...(count ? { count } : {}) },
    };
    ch.cast.stories.set(s.id, s);
    ch.cast.wake(s, h.world.tick, ch.cast.world.players());
    return s;
  };
  const ent = (pid: number | undefined) => (pid === undefined ? -1 : h.host.records.entOf.get(pid) ?? -1);
  const inv = (pid: number) => h.host.items.inv(h.host.records.byPid.get(pid)!);
  return { h, ch, c, ana, shots, play, ent, inv };
}

test("an officer answering trouble opens fire on the culprit, and can hit", () => {
  const t = setup();
  const anaEnt = t.h.ent(t.ana);
  const police = t.ch.cast.respond(t.c.body.x + 12, t.c.body.z + 6, "Ana", t.h.world.tick)!;
  let hitAna = false;
  t.h.run(120_000, () => {
    if (t.h.host.projectiles.lastEnd.on === anaEnt) hitAna = true;
  });
  expect(t.shots.length).toBeGreaterThan(0);
  expect(hitAna || t.h.host.projectiles.struck > 0).toBe(true);
  expect(police.history.some((l) => l.includes("opened fire on Ana"))).toBe(true);
});

test("a gun is drawn loaded; its rounds run out, it reloads from the bag, and when all are gone it stops", () => {
  const t = setup();
  // The mark to her side, so she is clear of the line of fire.
  const s = t.play(firing("place"), 14, 0);
  expect(Math.abs(s.x - t.c.body.x)).toBeGreaterThan(8);
  t.h.run(3000);
  const pid = s.parts[0]!.pid!;
  const inv = t.inv(pid);
  const round = t.h.reg.index.get(ROUND)!;
  // Six in the gun, six in the bag.
  expect(inv.total(round)).toBe(6);
  t.h.run(40_000);
  expect(t.shots.length).toBe(12);
  expect(inv.total(round)).toBe(0);
  // The reload is the one long gap between shots.
  const gaps = t.shots.slice(1).map((n, i) => n - t.shots[i]!);
  expect(Math.max(...gaps)).toBeGreaterThanOrEqual(Math.round(3.3 * 30));
  expect(gaps.filter((g) => g >= 3.3 * 30).length).toBe(1);
  // Done shooting, it is on its way.
  expect(t.ch.stage.doing(pid)?.step ?? "").not.toContain("shooting");
});

test("a survivor just risen is never shot, by a scene or by an officer it hit", () => {
  const t = setup();
  t.ch.cast.rose("Ana", t.h.world.tick);
  const s = t.play(firing("player"), 12, 0);
  t.h.run(3000);
  expect(t.shots.length).toBe(0);
  // She strikes the officer: it fights back with its fists, not its gun.
  t.ch.stage.attacked(s.parts[0]!.pid!, "Ana", [{ name: "Ana", x: t.c.body.x, z: t.c.body.z }]);
  t.h.run(10_000);
  expect(t.shots.length).toBe(0);
});

test("an officer holds fire while another survivor stands in the line of fire", () => {
  const t = setup();
  const bo = t.h.join("Bo");
  t.h.run(1000);
  const b = t.h.client(bo)!;
  t.ch.cast.player("Bo").rose = -Infinity;
  // Bo stands between the officer and Ana, who is its mark: the officer stands 3.6 m +z of its place.
  const dx = b.body.x - t.c.body.x, dz = b.body.z - t.c.body.z, d = Math.hypot(dx, dz);
  expect(d).toBeGreaterThan(0.3);
  t.play(firing("player"), (dx / d) * 14, (dz / d) * 14 - 3.6);
  t.h.run(8000);
  expect(t.shots.length).toBe(0);
  // Bo walks out of the way, across the line.
  const p = t.h.pilots[t.h.sessions.indexOf(bo)]!;
  const across = Math.abs(dx) > Math.abs(dz) ? "moveZ" : "moveX";
  p[across] = 127;
  t.h.run(2500);
  p[across] = 0;
  t.h.run(6000);
  expect(t.shots.length).toBeGreaterThan(0);
});

test("a wall between an officer and its mark holds its fire", () => {
  const t = setup();
  const wall = t.h.reg.index.get("core:zruin_wall8_limestone")!;
  const s = t.play(firing("place"), 30, 0);
  // The officer stands 3.6 m on the place's +z side: a long wall across that side, 1.8 m out, too long to go round soon.
  const y = t.h.world.hf.heightAt(s.x, s.z) + 1.4;
  const refs = [-24, -16, -8, 0, 8, 16, 24].map((dx) => t.h.world.structs.add(wall, s.x + dx, y, s.z + 1.8, 0, 0, 100_000));
  expect(refs.every((r) => r >= 0)).toBe(true);
  t.h.run(4000);
  expect(t.shots.length).toBe(0);
  for (const r of refs) t.h.world.structs.remove(r);
  t.h.run(5000);
  expect(t.shots.length).toBeGreaterThan(0);
});

test("a standoff that ends in a shoot-out fires shots, and a crowd near it panics", () => {
  const t = setup();
  const crowd = t.play("cast:beach_crowd", 25, -20, { vibe: "lazy" }, 12);
  const standoff = t.play("cast:gang_standoff", 25, 5, { ending: "shoot_out" });
  t.h.run(3000);
  expect(crowd.parts.filter((p) => p.pid !== undefined).length).toBeGreaterThanOrEqual(8);
  const before = { ...t.ch.stage.counts };
  t.h.run(60_000);
  expect(t.shots.length).toBeGreaterThan(0);
  expect(standoff.history.some((l) => l.includes("opened fire on a rival"))).toBe(true);
  const after = t.ch.stage.counts;
  expect(after.fled + after.cowered + after.calls - before.fled - before.cowered - before.calls).toBeGreaterThan(0);
});

test("a drive-by: the shooter gets in out of sight, fires from the car's window at a rival corner, and both go unseen", () => {
  const t = setup();
  t.ch.stage.logging = true;
  const s = t.play("cast:drive_by", 20, 25, { target: "rival" }, undefined, false);
  let fromSeat = 0;
  const shoot = t.ch.shots!;
  t.ch.shots = (e, ...a) => {
    if (t.h.host.urban.seatedNpc(e)) fromSeat++;
    shoot(e, ...a);
  };
  t.h.run(120_000);
  expect(fromSeat).toBeGreaterThan(0);
  expect(t.ch.cast.stories.has(s.id) ? s.phase : "done").toBe("done");
  expect(t.ch.stage.log.filter((l) => l.seen)).toEqual([]);
});

test("a gang chase: the chasers stop to fire wide at the runner, then give up and go", () => {
  const t = setup();
  const s = t.play("cast:gang_chase", 20, 25, {}, undefined, false);
  t.h.run(90_000);
  expect(t.shots.length).toBeGreaterThan(0);
  expect(t.ch.cast.stories.has(s.id) ? s.phase : "done").toBe("done");
});
