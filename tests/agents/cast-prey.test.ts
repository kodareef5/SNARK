// Wild hunters take Cast's awake people as prey, as they take survivors (CastPrey); those near take fright before the
// first bite; a body nobody is near is never hunted.

import { expect, test } from "bun:test";
import type { Scene } from "../../shared/cast/catalogue.ts";
import type { Story } from "../../shared/cast/state.ts";
import { CHUNK_SIZE } from "../../shared/coords.ts";
import { F_AWAKE } from "../../shared/sim/entities.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";

/** A few people standing about a place for a long while. */
const LOITER: Scene = {
  id: "test:loiter", name: "Loiter", about: "People stand about.", roles: [{ role: "folk", archetypes: ["cast:pedestrian"], count: [3, 3] }],
  place: { tags: ["plaza"] }, script: { folk: [{ do: "wait", s: [300, 300] }, { do: "leave" }] },
  tags: ["calm"], needs: ["walk"], weight: 0, cooldown: 0, most: 600,
};

function setup(cast: object = {}) {
  const h = new Harness({ entityRadius: 1 }, 4, 30, { cast: { hostility: 1, model: "", activity: 0, ...cast }, wakeRadius: 1, map: writeMap(flatMap(8)) });
  const ana = h.join("Ana");
  h.run(2000);
  const ch = h.host.cast, c = h.client(ana)!, mind = h.host.creatures.mind;
  ch.cast.scenes.set(LOITER.id, LOITER);
  const loiter = (x: number, z: number): Story => ch.cast.play(LOITER.id, { x, z }, { now: true })!;
  const ents = (s: Story) => s.parts.map((p) => (p.pid === undefined ? -1 : h.host.records.entOf.get(p.pid) ?? -1)).filter((e) => e >= 0);
  const incidents: { kind: string; t: number }[] = [];
  const incident = ch.stage.incident.bind(ch.stage);
  ch.stage.incident = (...a) => (incidents.push({ kind: a[2], t: h.world.tick }), incident(...a));
  return { h, ch, c, mind, loiter, ents, incidents };
}

test("a wild raptor near Cast's people hunts one, and the people take fright before its first bite", () => {
  const t = setup();
  const s = t.loiter(t.c.body.x + 30, t.c.body.z);
  t.h.run(2000);
  const folk = t.ents(s);
  expect(folk.length).toBe(3);
  const raptor = t.h.host.spawnCreature("core:raptor", s.x + 10, s.z, 1);
  expect(raptor).toBeGreaterThanOrEqual(0);
  let bitAt = -1;
  const land = t.h.host.combat.land.bind(t.h.host.combat);
  t.h.host.combat.land = (src, target, ...rest) => {
    if (bitAt < 0 && folk.includes(target) && src.by?.pid === t.h.world.ents.pid[raptor]) bitAt = t.h.world.tick;
    return land(src, target, ...rest);
  };
  let hunted = -1;
  t.h.run(20_000, () => {
    const prey = t.mind.targetOf(raptor);
    if (hunted < 0 && folk.includes(prey)) hunted = prey;
  });
  expect(hunted).toBeGreaterThanOrEqual(0);
  const beast = t.incidents.find((i) => i.kind === "beast");
  expect(beast).toBeDefined();
  expect(bitAt).toBeGreaterThan(0);
  expect(beast!.t).toBeLessThan(bitAt);
  expect(t.ch.stage.counts.fled + t.ch.stage.counts.cowered).toBeGreaterThan(0);
});

test("with CastPrey off, the raptor leaves Cast's people be", () => {
  const t = setup({ prey: false });
  const s = t.loiter(t.c.body.x + 30, t.c.body.z);
  t.h.run(2000);
  const folk = t.ents(s);
  expect(folk.length).toBe(3);
  expect(t.mind.quarry.size).toBe(0);
  const raptor = t.h.host.spawnCreature("core:raptor", s.x + 10, s.z, 1);
  t.h.run(20_000, () => expect(folk.includes(t.mind.targetOf(raptor))).toBe(false));
  expect(t.incidents.some((i) => i.kind === "beast")).toBe(false);
});

test("a body asleep, where no survivor is near, is never prey, though an awake raptor stands beside it", () => {
  const t = setup();
  // Ana's chunk and the next are awake; the one after sleeps. The raptor at the far edge of the awake one, the people
  // just over the line, and Ana well out of the raptor's sight.
  const cx = Math.floor(t.c.body.x / CHUNK_SIZE);
  const edge = (cx + 2) * CHUNK_SIZE;
  const s = t.loiter(edge + 9, t.c.body.z);
  t.h.run(2000);
  const folk = t.ents(s);
  expect(folk.length).toBe(3);
  for (const e of folk) expect([t.mind.quarry.has(e), (t.h.world.ents.flags[e]! & F_AWAKE) !== 0]).toEqual([false, false]);
  const raptor = t.h.host.spawnCreature("core:raptor", edge - 3, t.c.body.z, 1);
  t.h.run(15_000, () => expect(folk.includes(t.mind.targetOf(raptor))).toBe(false));
  for (const e of folk) expect(t.h.host.records.byPid.get(t.h.world.ents.pid[e]!)?.dead ?? false).toBe(false);
});
