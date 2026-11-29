// Adversarial review of fields, round two: the server refuses a plain player's piece in a safe field (server/build.ts
// Site.shell asks safeHolds), but the ghost's site (client/core/build.ts) asks only the shells that bar the body.

import { expect, test } from "bun:test";
import "../../client/core/fields-late.ts";
import { STRUCT_UNITS as U } from "../../shared/coords.ts";
import { CMD_DROP, CMD_PLACE, CMD_TAKE, RESULT_ENEMY_NEAR, RESULT_OK } from "../../shared/net/protocol.ts";
import { writeNew } from "../../shared/net/place.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { camp, id, pos, put, send, survivor, walk } from "../kit/kit.ts";

test("a plain player's ghost in a safe zone says what the server says", () => {
  const c = camp({ items: { piece_foundation_wood: 1 } });
  c.h.say(c.ada, "field here 40 safe");
  c.h.run(1000);
  const bob = survivor(c.h, "bob", { cheats: false });
  const near = pos(c.h, bob);
  put(c.h, c.ada, { x: near.x + 2, z: near.z });
  const slot = c.ada.inventory!.item.indexOf(id("piece_foundation_wood"));
  expect(send(c.h, c.ada, CMD_DROP, (w) => (w.varint(slot), w.u16(1), w.u16(id("piece_foundation_wood"))))).toBe(RESULT_OK);
  c.h.run(500);
  const bag = [...c.h.host.records.byPid.values()].find((r) => r.kind === c.h.reg.index.get("core:bag"))!;
  const e = c.h.host.records.entOf.get(bag.pid)!;
  const b = pos(c.h, e);
  walk(c.h, bob, { x: b.x + 0.4, z: b.z }, 5);
  expect(send(c.h, bob, CMD_TAKE, (w) => w.u32(e))).toBe(RESULT_OK);
  takeInHand(c.h, bob, id("piece_foundation_wood"));
  const at = pos(c.h, bob);
  const server = send(c.h, bob, CMD_PLACE, (w) => writeNew(w, 0, Math.round((at.x + 4) * U), Math.round(at.z * U), 0));
  expect(server).toBe(RESULT_ENEMY_NEAR);
  // The ghost asks the session's fields whether the piece's place is held, as the server's site does.
  expect(bob.fields!.holds(at.x + 4, at.y + 0.5, at.z, 2)).toBe(true);
});
