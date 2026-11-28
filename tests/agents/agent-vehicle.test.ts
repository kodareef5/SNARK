// The agent sees the fuel of the car it drives, and inspects and refuels one standing by it.

import { expect, test } from "bun:test";
import { play } from "../fixtures/agent.ts";
import { flatGround } from "../fixtures/arena.ts";

test("status shows a driven car's fuel, and vehicle inspects it and fills it with gasoline carried", async () => {
  const p = play();
  const g = flatGround(p.h, 40, 70);
  await p.typed("enablecheats");
  await p.typed(`tp ${g.x + 20} ${g.z + 4}`);
  const car = p.h.host.spawnVehicle("core:compact", g.x + 20, g.z + 10, 0, 0);
  const ents = p.h.world.ents;
  const cap = p.h.reg.vehicle[ents.kind[car]!]!.spec.fuelCapacity;
  ents.fuel[ents.vrow[car]!] = 2;
  p.run(500);
  const id = `e${car}`;

  expect(await p.call("mount", { id })).toMatchObject({ state: "done" });
  p.run(500);
  expect(((await p.call("status")).self as { fuel: string }).fuel).toBe(`2.0 of ${cap}`);
  expect(await p.call("vehicle", { id, do: "refuel" })).toMatchObject({ state: "refused", reason: "get out first (mount with off): it is serviced standing by it, stopped" });
  expect(await p.call("mount", { off: true })).toMatchObject({ state: "done" });
  p.run(500);

  const looked = await p.call("vehicle", { id });
  expect(looked).toMatchObject({ state: "done", did: "inspect" });
  expect((looked.said as string[]).join(" ")).toContain(`fuel 2.0/${cap}`);
  expect(await p.call("vehicle", { id, do: "refuel" })).toEqual({ state: "refused", reason: "you carry no gasoline: a forge makes it from oil and hide" });
  await p.typed("give gasoline 5");
  const filled = await p.call("vehicle", { id, do: "refuel", count: 2 });
  expect(filled).toMatchObject({ state: "done", did: "refuel" });
  expect(ents.fuel[ents.vrow[car]!]!).toBeGreaterThan(2);
  expect(p.h.host.items.inv(p.rec).total(p.id("gasoline"))).toBe(3);
  expect(await p.call("vehicle", { id: "e99999", do: "refuel" })).toMatchObject({ state: "refused" });
});
