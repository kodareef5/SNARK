// Adversarial review of the teleporter: a public pad in a walled yard whose one door stands open at the begin and is shut
// during the charge. Meant to fail on the code under review.

import { expect, test } from "bun:test";
import type { BitWriter } from "../../shared/net/codec.ts";
import { CMD_STRUCT, RESULT_OK } from "../../shared/net/protocol.ts";
import { NO_PIN, STRUCT_USE } from "../../shared/world/upkeep.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { useDevice } from "../fixtures/device-kinds.ts";
import { flatMap } from "../fixtures/map.ts";
import { ACT_PUBLIC, PIECE, goTo, name, pad, padCamp, stand } from "../fixtures/teleport.ts";
import type { Harness } from "../fixtures/net.ts";
import { look, pos, put, record, send, survivor } from "../kit/kit.ts";

const use = (ref: number) => (w: BitWriter) => (w.u32(ref), w.u8(STRUCT_USE), w.u16(NO_PIN));

/** Sets a piece by hand with its foot on the ground. Its ref. */
function piece(h: Harness, kind: string, x: number, z: number, yaw: number, team: number): number {
  const k = h.reg.index.get(kind)!;
  const y = h.world.hf.heightAt(x, z) - h.world.structs.low[k]!;
  return h.world.structs.add(k, x, y, z, yaw, team, h.reg.maxHp[k]!);
}

test("a public pad whose yard's door is shut during the charge takes nobody into the yard", () => {
  const { h, ada, at } = padCamp({ tribe: "Reds", place: { map: writeMap(flatMap(8)), at: () => ({ x: 128, z: 128 }) } });
  const home = pad(h, ada, at);
  name(h, ada, home, "Home");
  // Bob's public pad 150 m off, in a yard of his walls 16.5 m out, its one door on the side the pad faces.
  const c = { x: at.x + 150, z: at.z };
  const bob = survivor(h, "bob", { at: { x: c.x, z: c.z - 14 }, tribe: "Blues", items: { [PIECE]: 1 } });
  const yard = pad(h, bob, c);
  name(h, bob, yard, "Yard");
  stand(h, bob, yard, 0, 8);
  expect(useDevice(h, bob, yard, ACT_PUBLIC, 1)).toBe(RESULT_OK);
  const team = record(h, bob).team;
  let door = -1;
  for (let i = -5; i <= 5; i++) {
    piece(h, "core:wall_wood", c.x + i * 3, c.z - 16.5, 0, team);
    piece(h, "core:wall_wood", c.x - 16.5, c.z + i * 3, 16384, team);
    piece(h, "core:wall_wood", c.x + 16.5, c.z + i * 3, 16384, team);
    if (i !== 0) piece(h, "core:wall_wood", c.x + i * 3, c.z + 16.5, 0, team);
  }
  piece(h, "core:doorframe_wood", c.x, c.z + 16.5, 0, team);
  door = piece(h, "core:door_wood", c.x, c.z + 16.5, 0, team);
  h.host.fixtures.ensure(door);
  // Shut, the yard is walled in and the begin is refused.
  stand(h, ada, home);
  expect(goTo(h, ada, home, "Yard")).toBe(RESULT_OK);
  h.run(300);
  expect([h.host.teleports.begun, ada.log.at(-1)?.text]).toEqual([0, "The far pad is walled in."]);
  // Bob opens the door from inside the yard.
  put(h, bob, { x: c.x + 2, z: c.z + 14.5 });
  look(h, bob, { x: c.x, y: h.world.hf.heightAt(c.x, c.z) + 1.2, z: c.z + 16.5 });
  expect(send(h, bob, CMD_STRUCT, use(door))).toBe(RESULT_OK);
  h.run(300);
  const kindAt = (ref: number): string => h.reg.ids[h.world.structs.chunks[ref >>> 16]!.kind[ref & 65535]!]!;
  expect(kindAt(door)).toBe("core:door_open_wood");
  // With the door open the yard is not walled in, and Ada sets off for it.
  stand(h, ada, home);
  expect(goTo(h, ada, home, "Yard")).toBe(RESULT_OK);
  expect(h.host.teleports.size).toBe(1);
  h.run(1000);
  expect(send(h, bob, CMD_STRUCT, use(door))).toBe(RESULT_OK);
  h.run(300);
  expect(kindAt(door)).toBe("core:door_wood");
  h.run(4000);
  const me = pos(h, ada);
  const caged = Math.abs(me.x - c.x) < 16.5 && Math.abs(me.z - c.z) < 16.5;
  expect(caged).toBe(false);
});
