// The own body against shells, predicted: no correction while pressing one on a good line or a poor one, nor as a shell
// rises in front of it, breaks under its press, or bars it when it leaves the tribe that owns it.

import { expect, test } from "bun:test";
import { BAD_LINK, camp, pilot, pos, record, until, type CampOptions } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";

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
