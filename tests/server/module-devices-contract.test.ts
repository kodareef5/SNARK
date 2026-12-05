// The devices' contract: settings are read through, and every part answers.
import { expect, test } from "bun:test";
import { Harness } from "../fixtures/net.ts";
import { listener } from "../fixtures/module.ts";
import type { ModuleDef } from "../../server/api/module.ts";

test("a module reads the server's settings and reaches every part of the contract", () => {
  const a = listener("probe", []);
  const def: ModuleDef = {
    ...a.def,
    settings: { section: "Probe", rows: [{ name: "ProbeRange", kind: "number", default: 10, doc: "Metres." }] },
    permissions: [{ name: "Probe.use", default: true, about: "use a probe" }],
  };
  const h = new Harness({}, 1, 60, { modules: [def], log: () => {} });
  const m = a.heard.context!;
  expect(m.rules.num("MaxPlayers")).toBe(h.host.rules.num("MaxPlayers"));
  expect(typeof m.rules.on("bDisableFriendlyFire")).toBe("boolean");
  expect(() => m.rules.num("NoSuchSetting")).toThrow();
  expect(m.world.tick).toBe(h.host.world.tick);
  h.run(3);
  expect(m.world.tick).toBe(h.host.world.tick);
  // Teleports are built: a begin between devices that are no pads is refused with a reason.
  expect(m.teleports.begin({ from: 1, to: 2, by: 1, chargeTicks: 0, rules: { friendlyOnly: true, wild: false, vehicles: false, combatTicks: 0, deny: [], most: 64 }, look: "plain" })).toBe("that pad is not standing");
  // Fields are built: an id that is none has no view.
  expect(m.fields.view(1)).toBeNull();
  // Mounts are built: a device that is none is no mount.
  expect(m.mounts.get(1)).toBeNull();
  expect(m.screens.channels("tv")).toEqual([]);
  expect(m.screens.standing("tv")).toBe("");
  expect(() => m.screens.show(1, null)).toThrow("is not its screen");
});
