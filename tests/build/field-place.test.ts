// Building in a field: a piece is refused in or across a shell that bars its builder, on the server and in the ghost by
// the same test (shared/world/lattice/place.ts Site.shell); a tribe builds in its own.

import { expect, test } from "bun:test";
import { STRUCT_UNITS as U } from "../../shared/coords.ts";
import { CMD_PLACE, RESULT_ENEMY_NEAR, RESULT_OK } from "../../shared/net/protocol.ts";
import { writeNew } from "../../shared/net/place.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { camp, id, put, record, send } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";

function site(own: boolean) {
  const mod = fieldsModule();
  const c = camp({ items: { piece_foundation_wood: 3 }, host: { modules: [mod.def] } });
  const centre = { x: c.at.x + 10, y: c.at.y, z: c.at.z };
  mod.heard.m!.fields.raise(strangerShell(centre.x, centre.y, centre.z, 8, own ? { owner: record(c.h, c.ada).team } : {}));
  c.h.run(1000);
  takeInHand(c.h, c.ada, id("piece_foundation_wood"));
  const place = (x: number, z: number): number => send(c.h, c.ada, CMD_PLACE, (w) => writeNew(w, 0, Math.round(x * U), Math.round(z * U), 0));
  return { ...c, centre, place };
}

test("a foundation inside or across a stranger's shell is refused, and the ghost says so", () => {
  const t = site(false);
  expect(t.place(t.centre.x - 4, t.centre.z)).toBe(RESULT_ENEMY_NEAR);
  // Across the shell: its middle just outside, its edge in.
  expect(t.place(t.centre.x - 9, t.centre.z + 3)).toBe(RESULT_ENEMY_NEAR);
  expect(t.ada.fields!.holds(t.centre.x - 4, t.centre.y + 0.5, t.centre.z, 2)).toBe(true);
  expect(t.ada.fields!.holds(t.centre.x - 14, t.centre.y + 0.5, t.centre.z, 2)).toBe(false);
  expect(t.place(t.centre.x - 13, t.centre.z + 3)).toBe(RESULT_OK);
});

test("a tribe builds inside its own shell", () => {
  const t = site(true);
  put(t.h, t.ada, { x: t.centre.x - 6, z: t.centre.z });
  expect(t.ada.fields!.holds(t.centre.x - 3, t.centre.y + 0.5, t.centre.z, 2)).toBe(false);
  expect(t.place(t.centre.x - 3, t.centre.z)).toBe(RESULT_OK);
});
