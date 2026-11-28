// A device and the Tek Generator together: powered within reach of its tribe's lit generator, unpowered when the Element
// runs out, and powered again after a restart, since power is not saved.

import { expect, test } from "bun:test";
import { TICK_RATE } from "../../shared/coords.ts";
import { CMD_STRUCT, RESULT_OK } from "../../shared/net/protocol.ts";
import { STRUCT_LIGHT } from "../../shared/world/upkeep.ts";
import { deviceCamp, setDown } from "../fixtures/device-kinds.ts";
import { put, restart, send, survivor } from "../kit/kit.ts";

const HOURS = 0.01;
const BURN = Math.round(HOURS * 3600 * TICK_RATE);

test("a device in reach of a lit generator is powered, goes out with the element, and is powered after a restart", () => {
  const { h, ada, at, heard } = deviceCamp({ save: true, rules: { TekGeneratorElementHours: HOURS }, items: { piece_tek_generator: 1, "test:piece_beacon": 2 } });
  const gen = setDown(h, ada, "core:piece_tek_generator", 0, 4);
  const near = setDown(h, ada, "test:piece_beacon", 3, 0);
  put(h, ada, { x: at.x, z: at.z - 70 });
  const far = setDown(h, ada, "test:piece_beacon", 3, 0);
  put(h, ada, at);
  const light = (): number => send(h, ada, CMD_STRUCT, (w) => (w.u32(gen), w.u8(STRUCT_LIGHT)));
  const state = (hh: typeof h, ref: number): [string, boolean] => {
    const d = hh.host.devices.at(ref)!;
    return [d.kind, d.powered];
  };
  expect([state(h, near), state(h, far)]).toEqual([["test:beacon", false], ["test:beacon", false]]);

  h.host.items.mint(h.host.fixtures.ensure(gen), h.reg.index.get("core:element")!, 1);
  expect(light()).toBe(RESULT_OK);
  h.run(100);
  expect([state(h, near), state(h, far)]).toEqual([["test:beacon_on", true], ["test:beacon", false]]);
  expect(heard.lines).toContain("power on at test:beacon_on");

  // The element burns out, and the generator with it.
  for (let i = 0; i < BURN + 2 * TICK_RATE; i++) h.server.tick();
  h.run(100);
  expect(state(h, near)).toEqual(["test:beacon", false]);
  expect(heard.lines).toContain("power off at test:beacon");

  h.host.items.mint(h.host.fixtures.ensure(gen), h.reg.index.get("core:element")!, 5);
  expect(light()).toBe(RESULT_OK);
  h.run(100);
  expect(state(h, near)).toEqual(["test:beacon_on", true]);
  const next = restart(h);
  survivor(next, "ada");
  next.run(100);
  expect([state(next, near), state(next, far), next.host.tekPower.count]).toEqual([["test:beacon_on", true], ["test:beacon", false], 1]);
  next.host.shutdown();
});
