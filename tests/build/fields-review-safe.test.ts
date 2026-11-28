// Adversarial review of fields: a safe field (an admin's safe zone, the orb's safe mode) harms nothing inside it, and a
// player may build in it, so a base there can never be raided.

import { expect, test } from "bun:test";
import { STRUCT_UNITS as U } from "../../shared/coords.ts";
import { CMD_PLACE, RESULT_OK } from "../../shared/net/protocol.ts";
import { writeNew } from "../../shared/net/place.ts";
import { Found } from "../../shared/world/structures.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { camp, id, look, put, send, survivor } from "../kit/kit.ts";

/** Bob builds a foundation 10 m from ada, where a safe zone may stand, and ada fires two rockets at it: whether it was placed, and harmed. */
function raid(safe: boolean): { placed: boolean; harmed: boolean } {
  const { h, ada, at } = camp({ items: { rocket_launcher: 1, rocket: 4 } });
  if (safe) expect(h.say(ada, "field here 40 safe").join("\n")).toContain("raised");
  h.run(1000);
  // Bob, a plain player of his own tribe, builds a foundation 10 m from the zone's middle.
  const bob = survivor(h, "bob", { items: { piece_foundation_wood: 1 }, at: { x: at.x + 6, z: at.z } });
  takeInHand(h, bob, id("piece_foundation_wood"));
  const fx = at.x + 10, fz = at.z;
  const placed = send(h, bob, CMD_PLACE, (w) => writeNew(w, 0, Math.round(fx * U), Math.round(fz * U), 0));
  if (placed !== RESULT_OK) return { placed: false, harmed: false };
  h.run(500);
  const found = new Found(8);
  const n = h.world.structs.query(fx - 1, fz - 1, fx + 1, fz + 1, found, -10, 10);
  expect(n).toBeGreaterThan(0);
  const ref = found.refs[0]!;
  const t = h.world.structs.chunks[Math.floor(ref / 65536)]!, slot = ref & 0xffff;
  const full = t.hp[slot]!;
  // Ada, of another tribe, fires two rockets at it from 8 m off.
  put(h, ada, { x: fx - 8, z: fz });
  look(h, ada, { x: fx, y: t.y[slot]!, z: fz });
  h.run(400);
  const c = h.client(ada)!;
  for (let k = 0; k < 2; k++) {
    h.host.projectiles.launch(c, h.host.records.byPid.get(c.pid)!, h.reg.index.get("core:rocket_launcher")!, 0, h.reg.index.get("core:rocket")!, 1);
    for (let i = 0; i < 300 && h.host.projectiles.flyingCount > 0; i++) h.run(1000 / 30);
    h.run(500);
  }
  return { placed: true, harmed: t.kind[slot]! === 0 || t.hp[slot]! < full };
}

test("two rockets harm a foundation out in the open", () => {
  expect(raid(false)).toEqual({ placed: true, harmed: true });
});

test("a base built inside a safe zone can still be raided, or is refused", () => {
  const r = raid(true);
  expect(!r.placed || r.harmed).toBe(true);
});
