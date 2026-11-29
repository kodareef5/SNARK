// A module's default permissions: given to the Default group once in the store, the first time the module loads there,
// and remembered there, so an admin who takes one away keeps it away through restarts and on every map of a cluster.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OPERATOR } from "../../server/acts.ts";
import type { ModuleDef, PermissionDecl } from "../../server/api/module.ts";
import { WorldStore } from "../../server/persist/store.ts";
import { MODULE_DEFAULTS } from "../../server/permissions/permissions.ts";
import { RANK_CLUSTER, RANK_MAP } from "../../shared/ranks.ts";
import { adminLines } from "../fixtures/acts.ts";
import { TestCluster, crash, type Server } from "../fixtures/cluster.ts";
import { listener } from "../fixtures/module.ts";
import { Harness } from "../fixtures/net.ts";

const dir = mkdtempSync(join(tmpdir(), "snark-module-perms-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const USE: PermissionDecl = { name: "Gadget.use", default: true, about: "Use a gadget." };
const ADMIN: PermissionDecl = { name: "Gadget.admin.seeall", default: false, about: "See every gadget." };
const RIDE: PermissionDecl = { name: "Gadget.ride", default: true, about: "Ride a gadget." };

const gadget = (permissions: readonly PermissionDecl[]): ModuleDef => ({ ...listener("gadget", []).def, permissions });
const defaults = (h: Harness): string[] => h.host.permissions.group("Default")!.permissions.filter((p) => p.startsWith("Gadget."));
const seeded = (h: Harness): { name: string; via: string; rank: number; what: string }[] =>
  h.host.permissions.history().filter((r) => r.name === "(gadget)").map((r) => ({ name: r.name, via: r.via, rank: r.rank, what: r.what }));

test("a default permission is given once, and an admin's removal stays after a restart", () => {
  const dbPath = join(dir, "one.db");
  let h = new Harness({}, 1, 60, { dbPath, modules: [gadget([USE, ADMIN])], log: () => {} });
  expect(defaults(h)).toEqual(["Gadget.use"]);
  expect(seeded(h).reverse()).toEqual([
    { name: "(gadget)", via: "module", rank: RANK_MAP, what: "Permissions.Grant Default Gadget.use" },
    { name: "(gadget)", via: "module", rank: RANK_MAP, what: `set the document ${MODULE_DEFAULTS}` },
  ]);
  expect(h.host.permissions.document(MODULE_DEFAULTS)).toBe("gadget Gadget.use");
  expect(h.host.changePermissions(OPERATOR, { op: "revoke", group: "Default", permission: "Gadget.use" })).toBe("");
  h.run(10);
  h.host.shutdown();
  const store = new WorldStore(dbPath, h.reg);
  expect(adminLines(store, true).filter((l) => l.startsWith("(gadget)"))).toEqual(["(gadget)\tPermissions.Grant Default Gadget.use", `(gadget)\tset the document ${MODULE_DEFAULTS}`]);
  store.close();

  // Started again, and again with a later version of the module that names one more: only that one is given.
  h = new Harness({}, 1, 60, { dbPath, modules: [gadget([USE, ADMIN])], log: () => {} });
  expect([defaults(h), seeded(h).length]).toEqual([[], 2]);
  h.host.shutdown();
  h = new Harness({}, 1, 60, { dbPath, modules: [gadget([USE, ADMIN, RIDE])], log: () => {} });
  expect(defaults(h)).toEqual(["Gadget.ride"]);
  expect(h.host.permissions.document(MODULE_DEFAULTS)).toBe("gadget Gadget.use\ngadget Gadget.ride");
  h.host.shutdown();
});

test("two maps of one cluster give it once, and a removal on one holds on both and after a restart", () => {
  const cluster = new TestCluster();
  const clock = { ms: 1_000_000_000 };
  const opts = { host: { modules: [gadget([USE])] } };
  try {
    const a = cluster.server("a", "f", clock, opts);
    const b = cluster.server("b", "f", clock, opts);
    for (const s of [a, b]) s.h.host.permissions.lookNow();
    expect([defaults(a.h), defaults(b.h)]).toEqual([["Gadget.use"], ["Gadget.use"]]);
    expect(seeded(b.h).map((r) => [r.what, r.rank])).toEqual([[`set the document ${MODULE_DEFAULTS}`, RANK_CLUSTER], ["Permissions.Grant Default Gadget.use", RANK_CLUSTER]]);
    expect(b.h.host.changePermissions(OPERATOR, { op: "revoke", group: "Default", permission: "Gadget.use" })).toBe("");
    a.h.host.permissions.lookNow();
    expect(defaults(a.h)).toEqual([]);
    crash(a);
    const again: Server = cluster.server("a", "f", clock, opts);
    const third: Server = cluster.server("c", "f", clock, opts);
    expect([defaults(again.h), defaults(third.h), seeded(third.h).length]).toEqual([[], [], 2]);
    for (const s of [b, again, third]) s.h.host.shutdown();
  } finally {
    cluster.cleanup();
  }
});

test("a module may not name a cheat or a wildcard, nor one permission twice", () => {
  for (const [name, why] of [
    ["Cheat.fly", '"Cheat.fly" is not a permission a module may name'],
    ["*", '"*" is not a permission a module may name'],
    ["Gadget.*", '"Gadget.*" is not a permission a module may name'],
    ["no spaces", '"no spaces" is not a permission a module may name'],
  ] as const) expect(() => new Harness({}, 1, 60, { modules: [gadget([{ name, default: true, about: "No." }])], log: () => {} })).toThrow(why);
  expect(() => new Harness({}, 1, 60, { modules: [gadget([USE, { ...USE, name: "gadget.USE" }])], log: () => {} })).toThrow("module gadget names gadget.USE twice");
});
