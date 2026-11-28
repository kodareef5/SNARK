// Walking into a shell that bars the body: it stops at the shell, slides round it, and the client predicts it all.

import { expect, test } from "bun:test";
import { camp, pos, walk } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";

test("a survivor walking at a stranger's shell stops outside it, predicted", () => {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ host: { modules: [mod.def] } });
  const m = mod.heard.m!;
  const c = { x: at.x + 20, y: at.y, z: at.z };
  const id = m.fields.raise(strangerShell(c.x, c.y, c.z, 10));
  expect(typeof id).toBe("number");
  h.run(1000);
  const before = ada.stats.corrections;
  walk(h, ada, { x: c.x, z: c.z }, 8);
  const p = pos(h, ada);
  const d = Math.hypot(p.x - c.x, p.z - c.z);
  expect(d).toBeGreaterThan(10);
  expect(d).toBeLessThan(11);
  expect(ada.stats.corrections - before).toBe(0);
});
