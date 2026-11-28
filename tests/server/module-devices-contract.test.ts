// The devices' contract before it is built: settings are read through, and every part not built throws when called.
import { expect, test } from "bun:test";
import { Harness } from "../fixtures/net.ts";
import { listener } from "../fixtures/module.ts";
import { OWNER_WORLD } from "../../server/api/fields.ts";
import type { ModuleDef } from "../../server/api/module.ts";

test("a module reads the server's settings and every part not built throws", () => {
  const a = listener("probe", []);
  const def: ModuleDef = {
    ...a.def,
    settings: { section: "Probe", rows: [{ name: "ProbeRange", kind: "number", default: 10, doc: "metres" }] },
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
  const calls: [string, () => unknown][] = [
    ["world.survivor", () => m.world.survivor(1)],
    ["world.tribe", () => m.world.tribe(1)],
    ["world.friendly", () => m.world.friendly(1, 2)],
    ["world.foughtAgo", () => m.world.foughtAgo(1)],
    ["world.enemyNear", () => m.world.enemyNear(1, 0, 0, 60)],
    ["act.tribeLog", () => m.act.tribeLog(1, "hello")],
    ["rules.list", () => m.rules.list("ProbeRange")],
    ["device", () => m.device({ kinds: [], on: {} })],
    ["panel", () => m.panel(1, 1, null)],
    ["teleports.begin", () => m.teleports.begin({ from: 1, to: 2, by: 1, chargeTicks: 0, rules: { friendlyOnly: true, wild: false, vehicles: false, combatTicks: 0, deny: [], most: 64 }, look: "plain" })],
    ["fields.raise", () => m.fields.raise({ x: 0, y: 0, z: 0, radius: 6, owner: OWNER_WORLD, rule: "all", flags: 0, pool: Infinity, takes: [0, 0, 0, 0, 0, 0], regen: 0, tag: "probe" })],
    ["field", () => m.field({ tag: "probe", on: {} })],
    ["mounts.get", () => m.mounts.get(1)],
  ];
  for (const [name, call] of calls) expect([name, (() => { try { call(); return "ran"; } catch (err) { return (err as Error).message; } })()]).toEqual([name, `${name}: not built yet`]);
});
