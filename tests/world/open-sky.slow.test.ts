// Many lit dishes under one roof that comes down at once: the sky queue keeps to its budget a tick, and every dish links.

import { expect, test } from "bun:test";
import uplink from "../../modules/uplink.ts";
import { SKY_MS } from "../../server/open-sky.ts";
import { CMD_STRUCT, RESULT_OK } from "../../shared/net/protocol.ts";
import { GONE_FELL } from "../../shared/world/structures.ts";
import { STRUCT_LIGHT } from "../../shared/world/upkeep.ts";
import { setDown } from "../fixtures/device-kinds.ts";
import { camp, put, send } from "../kit/kit.ts";

const SIDE = 8;

test("64 lit dishes under a roof that falls at once link within the sky budget", () => {
  const { h, ada, at } = camp({ tribe: "Reds", rules: { UplinkMaxPerTribe: 100 }, host: { modules: [uplink] } });
  const element = h.reg.index.get("core:element")!;
  const refs: number[] = [];
  for (let i = 0; i < SIDE; i++) {
    for (let j = 0; j < SIDE; j++) {
      h.say(ada, "give core:piece_uplink 1");
      // Standing 2 m beside where it goes, clear of the dishes before it.
      put(h, ada, { x: at.x + i * 4 - 16, z: at.z + j * 4 - 14 });
      const ref = setDown(h, ada, "core:piece_uplink", 2, 0);
      h.host.items.mint(h.host.fixtures.ensure(ref), element, 2);
      expect(send(h, ada, CMD_STRUCT, (w) => (w.u32(ref), w.u8(STRUCT_LIGHT)))).toBe(RESULT_OK);
      refs.push(ref);
    }
  }
  h.run(1000);
  const ids = refs.map((r) => h.host.devices.at(r)!.id);
  expect(ids.every((id) => h.host.coverage.linked(id))).toBe(true);
  const ceiling = h.reg.index.get("core:ceiling")!;
  const roof: number[] = [];
  for (let x = -21; x <= 21; x += 3) for (let z = -21; z <= 21; z += 3) roof.push(h.world.structs.add(ceiling, at.x + x, 5, at.z + z, 0, 0, 10000));
  const sky = h.host.openSky;
  const storm = (): { ticks: number; most: number; checks: number } => {
    let ticks = 0, most = 0, checks = 0;
    for (; ticks < 200; ticks++) {
      h.server.tick();
      most = Math.max(most, sky.stats.checks);
      checks += sky.stats.checks;
      if (ticks > 2 && sky.stats.checks === 0) break;
    }
    return { ticks, most, checks };
  };
  const shut = storm();
  expect(ids.some((id) => h.host.coverage.linked(id))).toBe(false);
  expect(shut.checks).toBe(64);
  expect(shut.most).toBeLessThan(64);
  const recomputes = h.host.coverage.recomputes;
  expect(h.world.structs.removeMany(Uint32Array.from(roof), roof.length, GONE_FELL, at.x, 5, at.z, h.world.tick)).toBe(roof.length);
  const open = storm();
  expect(ids.every((id) => h.host.coverage.linked(id))).toBe(true);
  expect(open.checks).toBe(64);
  // A tick stops after its budget once one dish is checked: never all 64 in one.
  expect([open.most < 64, open.ticks > 1]).toEqual([true, true]);
  // Each dish's change of sky makes the lists twice, once for its state and once for its link.
  expect(h.host.coverage.recomputes - recomputes).toBeLessThanOrEqual(2 * 64);
  expect(SKY_MS).toBeLessThan(1);
}, 120_000);
