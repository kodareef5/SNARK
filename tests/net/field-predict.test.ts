// The own body against shells, predicted: no correction while pressing one on a good line or a poor one, nor as a shell
// rises in front of it, breaks under its press, or bars it when it leaves the tribe that owns it. A dry shell under the
// sea: no correction as the body walks out of it, swims in, or the shell grows past it and goes down; none for one
// that joins inside it on a poor line, and only the jump's own for one teleported into it from beyond the told range.

import { expect, test } from "bun:test";
import { BTN_JUMP, MODE_SWIM, MODE_WALK } from "../../shared/sim/character.ts";
import { FIELD_DRY } from "../../shared/sim/field-flags.ts";
import { mapHeightfield, parseMap, writeMap } from "../../shared/world/mapfile.ts";
import { BAD_LINK, camp, pilot, pos, record, until, type CampOptions } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";
import { flatMap } from "../fixtures/map.ts";

function pressing(o: CampOptions = {}) {
  const mod = fieldsModule();
  const c = camp({ ...o, host: { modules: [mod.def] } });
  const m = mod.heard.m!;
  const centre = { x: c.at.x + 16, y: c.at.y, z: c.at.z };
  /**
   * Holds forward at the middle, aslant now and then, for `ms`. The look is turned only every 0.7 s: a poor line drops
   * inputs, and a server that holds an old look for a tick is no misprediction of the field's.
   */
  const press = (ms: number): void => {
    const p = pilot(c.h, c.ada);
    p.moveZ = 1;
    for (let t = 0; t < ms; t += 700) {
      const at = pos(c.h, c.ada);
      p.yaw = Math.atan2(centre.x - at.x, centre.z - at.z) + ((Math.floor(t / 700) % 3) - 1) * 0.6;
      c.h.run(700);
    }
    p.moveZ = 0;
  };
  const gap = (): number => Math.hypot(pos(c.h, c.ada).x - centre.x, pos(c.h, c.ada).z - centre.z);
  return { ...c, m, centre, press, gap };
}

for (const [line, link] of [["60 ms", { latencyMs: 60, jitterMs: 0, loss: 0 }], ["a poor line", BAD_LINK]] as const) {
  test(`pressing a stranger's shell on ${line} is never corrected`, () => {
    const t = pressing({ link });
    t.m.fields.raise(strangerShell(t.centre.x, t.centre.y, t.centre.z, 10));
    t.h.run(1500);
    const before = t.ada.stats.corrections;
    t.press(8000);
    expect(t.gap()).toBeGreaterThan(10);
    expect(t.ada.stats.corrections - before).toBe(0);
  });
}

test("a shell rising in front of a running body stops it, predicted", () => {
  const t = pressing({ link: BAD_LINK });
  t.h.run(1000);
  const before = t.ada.stats.corrections;
  const p = pilot(t.h, t.ada);
  p.yaw = Math.atan2(t.centre.x - pos(t.h, t.ada).x, t.centre.z - pos(t.h, t.ada).z);
  p.moveZ = 1;
  until(t.h, () => t.gap() < 13, 5);
  t.m.fields.raise(strangerShell(t.centre.x, t.centre.y, t.centre.z, 10));
  t.press(4000);
  expect(t.gap()).toBeGreaterThan(10);
  expect(t.ada.stats.corrections - before).toBe(0);
});

test("a shell broken under a body's press lets it in, predicted", () => {
  const t = pressing({ link: BAD_LINK });
  const id = t.m.fields.raise(strangerShell(t.centre.x, t.centre.y, t.centre.z, 10)) as number;
  t.h.run(1500);
  const before = t.ada.stats.corrections;
  t.press(3000);
  t.m.fields.break(id, 0);
  t.press(4000);
  expect(t.gap()).toBeLessThan(9);
  expect(t.ada.stats.corrections - before).toBe(0);
});

test("leaving the tribe that owns a shell bars the body, predicted", () => {
  const t = pressing({ link: BAD_LINK, tribe: "Reds" });
  const team = record(t.h, t.ada).team;
  t.m.fields.raise(strangerShell(t.centre.x, t.centre.y, t.centre.z, 10, { owner: team }));
  t.h.run(1500);
  const before = t.ada.stats.corrections;
  // Her own shell: she walks in, out again, and leaves the tribe on the way back.
  t.press(3000);
  expect(t.gap()).toBeLessThan(9);
  const p = pilot(t.h, t.ada);
  p.yaw += Math.PI;
  p.moveZ = 1;
  until(t.h, () => t.gap() > 14, 6);
  p.moveZ = 0;
  t.h.say(t.ada, "tribe leave");
  t.h.run(500);
  expect(record(t.h, t.ada).team).not.toBe(team);
  t.press(5000);
  expect(t.gap()).toBeGreaterThan(10);
  expect(t.ada.stats.corrections - before).toBe(0);
});

/** A seabed at 0 under a sea at 8, the survivor at its middle, and a dry shell to raise there that it passes. */
function seabed() {
  const mod = fieldsModule();
  const c = camp({ place: { map: writeMap(flatMap(4, { id: "test:seabed", seaLevel: 8 })), at: () => ({ x: 128, z: 128 }) }, link: BAD_LINK, god: true, host: { modules: [mod.def] } });
  const m = mod.heard.m!, centre = { x: 128, y: 0, z: 128 };
  const dry = (radius: number) => m.fields.raise(strangerShell(centre.x, centre.y, centre.z, radius, { flags: FIELD_DRY })) as number;
  const mode = (): number => c.h.world.ents.mode[c.h.ent(c.ada)]!;
  const gap = (): number => Math.hypot(pos(c.h, c.ada).x - centre.x, pos(c.h, c.ada).z - centre.z);
  return { ...c, m, dry, mode, gap };
}

test("walking out of a dry shell and swimming back in is never corrected", () => {
  const t = seabed();
  t.dry(14);
  t.h.run(2500);
  expect([t.mode(), pos(t.h, t.ada).y]).toEqual([MODE_WALK, 0]);
  const before = t.ada.stats.corrections;
  const p = pilot(t.h, t.ada);
  p.yaw = 0;
  p.moveZ = 1;
  expect(until(t.h, () => t.mode() === MODE_SWIM, 8)).toBe(true);
  expect(t.gap()).toBeGreaterThan(13);
  t.h.run(1500);
  p.yaw = Math.PI;
  expect(until(t.h, () => t.mode() === MODE_WALK, 8)).toBe(true);
  expect(t.gap()).toBeLessThan(14);
  p.moveZ = 0;
  t.h.run(2000);
  expect([t.mode(), pos(t.h, t.ada).y]).toEqual([MODE_WALK, 0]);
  expect(t.ada.stats.corrections - before).toBe(0);
});

test("a dry shell growing past a swimmer and going down is never corrected", () => {
  const t = seabed();
  // Up to the float line, over the shell's first top.
  pilot(t.h, t.ada).buttons = BTN_JUMP;
  t.h.run(3000);
  pilot(t.h, t.ada).buttons = 0;
  expect(t.mode()).toBe(MODE_SWIM);
  expect(pos(t.h, t.ada).y).toBeGreaterThan(6);
  const id = t.dry(4);
  t.h.run(1500);
  const before = t.ada.stats.corrections;
  expect(t.mode()).toBe(MODE_SWIM);
  t.m.fields.resize(id, 14, 4);
  expect(until(t.h, () => t.mode() === MODE_WALK, 6)).toBe(true);
  t.h.run(2500);
  expect(pos(t.h, t.ada).y).toBe(0);
  t.m.fields.lower(id, 0);
  expect(until(t.h, () => t.mode() === MODE_SWIM, 3)).toBe(true);
  t.h.run(1500);
  expect(t.ada.stats.corrections - before).toBe(0);
});

test("a survivor teleported into a dry shell from far predicts no swim", () => {
  const c = camp({ god: true, link: { latencyMs: 60 }, place: { map: writeMap(flatMap(48, { id: "test:seabed", seaLevel: 8 })), at: () => ({ x: 200, z: 200 }) } });
  expect(c.h.say(c.ada, "field add 2900 0 2900 20 shots dry")[0]).toMatch(/raised/);
  c.h.run(2000);
  const before = c.ada.stats.corrections;
  c.h.say(c.ada, "tp 2900 2900", 0);
  let swam = 0;
  for (let k = 0; k < 180; k++) {
    c.h.run(1000 / 60);
    if (c.ada.own.mode === MODE_SWIM && Math.hypot(c.ada.own.x - 2900, c.ada.own.z - 2900) < 5) swam++;
  }
  expect(swam).toBe(0);
  // The jump itself is the one correction.
  expect(c.ada.stats.corrections - before).toBeLessThanOrEqual(1);
});

test("a survivor joining inside a dry shell on a poor line waits for the feed", () => {
  const mod = fieldsModule();
  const c = camp({ place: { map: writeMap(flatMap(4, { id: "test:seabed", seaLevel: 8 })), at: () => ({ x: 128, z: 128 }) }, god: true, host: { modules: [mod.def] } });
  mod.heard.m!.fields.raise(strangerShell(128, 0, 128, 20, { flags: FIELD_DRY }));
  c.h.run(2000);
  // Its own ground, so nothing another session set on a shared one helps it.
  const ground = mapHeightfield(parseMap(c.h.host.mapFile!));
  const bob = c.h.join("bob", BAD_LINK, { ground });
  let swam = 0, dryAtFirst: boolean | null = null;
  for (let k = 0; k < 600; k++) {
    c.h.run(1000 / 60);
    if (bob.state !== "active" || c.h.ent(bob) < 0) continue;
    if ((bob as unknown as { predicting: boolean }).predicting && dryAtFirst === null) dryAtFirst = (ground.dry?.dry ?? 0) > 0;
    if (bob.own.mode === MODE_SWIM) swam++;
  }
  expect(c.h.world.ents.mode[c.h.ent(bob)]).toBe(MODE_WALK);
  expect([dryAtFirst, swam, bob.stats.corrections]).toEqual([true, 0, 0]);
});
