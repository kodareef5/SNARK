// A module's settings: rows of its own under its own section of GameUserSettings.ini, read at the start with the rest,
// and set like any other from the console, the admin page and the live file. Many hosts run in one process here.

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { settingsPage } from "../../server/admin/settings.ts";
import type { ModuleContext, ModuleDef, SettingDecl } from "../../server/api/module.ts";
import { startupConfig } from "../../server/events/load.ts";
import { CATALOG, catalogFaults, extendCatalog, extendModules, ownerOf } from "../../server/settings/catalog.ts";
import { loadConfig } from "../../server/settings/config.ts";
import { Rules, publicValues } from "../../server/settings/rules.ts";
import { settingsPage as referencePage } from "../../tools/settings.ts";
import { publicSettings } from "../../tools/wiki/reference.ts";
import { camp } from "../kit/kit.ts";
import { listener } from "../fixtures/module.ts";
import { Harness } from "../fixtures/net.ts";

const dir = mkdtempSync(join(tmpdir(), "snark-module-settings-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const ROWS: readonly SettingDecl[] = [
  { name: "GadgetRange", kind: "number", default: 10, min: 1, max: 500, doc: "Metres a gadget reaches.", public: true, live: true },
  { name: "GadgetKinds", kind: "list", default: ["core:dodo", "core:raptor"], doc: "Kinds a gadget takes.", live: true },
  { name: "GadgetsPerTribe", kind: "whole", default: 3, doc: "Gadgets a tribe may build." },
  { name: "GadgetsOn", kind: "bool", default: true, doc: "Gadgets work.", live: true },
];

/** A module with the gadget rows, and what its setup was given. */
function gadget(): { def: ModuleDef; m: () => ModuleContext } {
  const a = listener("gadget", []);
  return { def: { ...a.def, settings: { section: "Gadgets", rows: ROWS } }, m: () => a.heard.context! };
}

test("a module's rows are read from its own section, a list as words", () => {
  extendModules([gadget().def]);
  const { rules, report } = loadConfig({ gus: "[Gadgets]\nGadgetRange=25\ngadgetkinds= core:rex , core:dodo,\n[gadgets]\nGadgetsOn=False\n" });
  expect([rules.num("GadgetRange"), rules.words("GadgetKinds"), rules.on("GadgetsOn"), rules.num("GadgetsPerTribe")]).toEqual([25, ["core:rex", "core:dodo"], false, 3]);
  expect(report.applied.map((a) => a.row.name)).toEqual(["GadgetRange", "GadgetKinds", "GadgetsOn"]);
  expect([report.refused, report.unknown]).toEqual([[], []]);
});

test("a key under the wrong heading is refused, naming the right one", () => {
  extendModules([gadget().def]);
  extendCatalog("widget", "Widgets", [{ name: "WidgetRange", kind: "number", default: 4, doc: "Metres a widget reaches." }]);
  const gus = "[ServerSettings]\nGadgetRange=5\n[Gadgets]\nMaxPlayers=12\nWidgetRange=9\n[Widgets]\nGadgetRange=6\n";
  const { rules, report } = loadConfig({ gus, game: "[Gadgets]\nGadgetRange=7\n" });
  expect(report.refused.map((r) => `${r.key}: ${r.why}`)).toEqual([
    "GadgetRange: belongs in GameUserSettings.ini [Gadgets]",
    "MaxPlayers: belongs in GameUserSettings.ini [/Script/Engine.GameSession]",
    "WidgetRange: belongs in GameUserSettings.ini [Widgets]",
    "GadgetRange: belongs in GameUserSettings.ini [Gadgets]",
    "GadgetRange: [Gadgets] belongs in GameUserSettings.ini",
  ]);
  expect([rules.num("GadgetRange"), rules.num("MaxPlayers"), rules.num("WidgetRange")]).toEqual([10, new Rules().num("MaxPlayers"), 4]);
});

test("extending is the same again for one module and refuses what another holds", () => {
  const { def } = gadget();
  extendModules([def]);
  const mine = (): string[] => CATALOG.filter((r) => ownerOf(r) === "gadget").map((r) => r.name);
  extendModules([def, def]);
  expect(mine()).toEqual(ROWS.map((r) => r.name));
  const one = (name: string, more: Partial<SettingDecl> = {}): SettingDecl[] => [{ name, kind: "number", default: 1, doc: "A number.", ...more }];
  expect(() => extendCatalog("other", "Others", one("GadgetRange"))).toThrow("GadgetRange is module gadget's setting");
  expect(() => extendCatalog("other", "Others", one("maxplayers"))).toThrow("maxplayers is the engine's setting");
  expect(() => extendCatalog("other", "ServerSettings", one("OtherRange"))).toThrow("[ServerSettings] is ARK's section");
  expect(() => extendCatalog("other", "gadgets", one("OtherRange"))).toThrow("[gadgets] is module gadget's section");
  expect(() => extendCatalog("other", "Others", one("OtherRange", { doc: "no stop" }))).toThrow("needs a meaning, as a sentence");
  expect(() => extendCatalog("other", "Others", one("OtherRange", { default: 9, max: 5 }))).toThrow("outside 0 to 5");
  expect(() => extendCatalog("other", "Others", one("OtherRange", { kind: "bool" }))).toThrow("a switch defaults to on or off");
  expect(CATALOG.some((r) => ownerOf(r) === "other")).toBe(false);
  expect(catalogFaults()).toEqual([]);
});

test("rules made before a module's rows give their defaults, and files read before them do not know the section", () => {
  const early = new Rules();
  const before = loadConfig({ gus: "[Laters]\nLaterRange=3\n" });
  extendCatalog("later", "Laters", [{ name: "LaterRange", kind: "number", default: 7, doc: "Metres later." }]);
  expect([early.num("LaterRange"), before.rules.num("LaterRange")]).toEqual([7, 7]);
  expect(before.report.unknown.map((u) => u.key)).toEqual(["[Laters]"]);
  expect(loadConfig({ gus: "[Laters]\nLaterRange=3\n" }).rules.num("LaterRange")).toBe(3);
});

test("a server's start reads ModulesOff, loads the modules, then reads their sections", async () => {
  const folder = (name: string, gus: string): string => {
    const at = join(dir, name);
    mkdirSync(join(at, "modules"), { recursive: true });
    writeFileSync(join(at, "GameUserSettings.ini"), gus);
    const rows = JSON.stringify([{ name: `${name}Range`, kind: "whole", default: 2, doc: "Metres it reaches.", live: true }]);
    writeFileSync(join(at, "modules", `${name}.ts`), `export default { name: "${name}", api: 1, settings: { section: "${name}s", rows: ${rows} }, setup() {} };\n`);
    return at;
  };
  const on = await startupConfig(folder("starter", "[starters]\nstarterRange=9\n"), []);
  expect(on.modules.map((m) => m.name)).toContain("starter");
  expect([on.rules.num("starterRange"), on.report.applied.map((a) => a.row.name), on.report.unknown]).toEqual([9, ["starterRange"], []]);
  const off = await startupConfig(folder("idler", "[SnarkSettings]\nModulesOff=idler\n[idlers]\nidlerRange=9\n"), []);
  expect(off.modules.map((m) => m.name)).not.toContain("idler");
  expect(off.report.unknown.map((u) => u.key)).toEqual(["[idlers]"]);
});

test("a module reads its rows where used, a list as its words", () => {
  const g = gadget();
  const h = new Harness({}, 1, 60, { modules: [g.def], log: () => {} });
  const m = g.m();
  expect([m.rules.num("GadgetRange"), m.rules.list("GadgetKinds"), m.rules.on("GadgetsOn")]).toEqual([10, ["core:dodo", "core:raptor"], true]);
  expect(m.rules.list("GadgetKinds")).toBe(m.rules.list("GadgetKinds"));
  expect(h.host.setSetting("GadgetKinds", "core:trike,, core:rex")).toBe("");
  expect(m.rules.list("GadgetKinds")).toEqual(["core:trike", "core:rex"]);
  expect(() => m.rules.list("GadgetRange")).toThrow("GadgetRange is not a list of words");
  h.host.shutdown();
});

test("the console sets a live module row, refuses one read at start, and lists it", () => {
  const g = gadget();
  const { h, ada } = camp({ host: { modules: [g.def] }, rules: { GadgetRange: 20 } });
  expect(g.m().rules.num("GadgetRange")).toBe(20);
  expect(h.say(ada, "setting gadgetrange 30")).toEqual(["GadgetRange=30  (until the server is started again)"]);
  expect(g.m().rules.num("GadgetRange")).toBe(30);
  expect(h.say(ada, "setting GadgetsPerTribe 5")[0]).toBe("GadgetsPerTribe is read when the server starts: set it in its file and start again");
  expect(h.say(ada, "setting GadgetRange 900")[0]).toBe("GadgetRange wants a number from 1 to 500, got 900");
  expect(h.say(ada, "setting GadgetKinds core:rex,core:trike")).toEqual(["GadgetKinds=core:rex,core:trike  (until the server is started again)"]);
  expect(h.say(ada, "settings").flatMap((l) => l.split("\n")).filter((l) => l.startsWith("Gadget"))).toEqual(["GadgetRange=30  (console)", "GadgetKinds=core:rex,core:trike  (console)"]);
  expect(h.say(ada, "setting GadgetRange").join("\n")).toBe("GadgetRange=30  (console; may be changed while the server runs)\nMetres a gadget reaches.");
  h.host.shutdown();
});

test("the admin page lists module rows under their section and keeps a change over a restart", () => {
  const dbPath = join(dir, "page.db");
  const files = { gus: "[Gadgets]\nGadgetRange=25\n" };
  extendModules([gadget().def]);
  let g = gadget();
  let h = new Harness({}, 1, 60, { dev: true, dbPath, config: loadConfig(files).rules, modules: [g.def], log: () => {} });
  const rows = settingsPage(h.host).rows.filter((r) => r.group === "Gadgets");
  expect(rows.map((r) => [r.name, r.kind, r.value, r.source, r.fixed === ""])).toEqual([
    ["GadgetRange", "float", "25", "file", true],
    ["GadgetKinds", "words", "core:dodo,core:raptor", "default", true],
    ["GadgetsPerTribe", "int", "3", "default", false],
    ["GadgetsOn", "bool", "True", "default", true],
  ]);
  expect(h.host.pageSetting("GadgetRange", "40")).toEqual({ why: "" });
  expect(h.host.pageSetting("GadgetKinds", " core:rex ,core:trike")).toEqual({ why: "" });
  expect(h.host.pageSetting("GadgetsPerTribe", "4").why).toBe("GadgetsPerTribe is read when the server starts: set it in its file and start again");
  expect([g.m().rules.num("GadgetRange"), g.m().rules.list("GadgetKinds")]).toEqual([40, ["core:rex", "core:trike"]]);
  expect(JSON.parse(readFileSync(`${dbPath}.settings.json`, "utf8"))).toEqual({ settings: { GadgetRange: "40", GadgetKinds: " core:rex ,core:trike" } });
  expect(publicValues(h.host.rules)).toMatchObject({ GadgetRange: 40 });
  expect(publicValues(h.host.rules).GadgetKinds).toBeUndefined();
  h.run(10);
  h.host.shutdown();

  g = gadget();
  h = new Harness({}, 1, 60, { dev: true, dbPath, config: loadConfig(files).rules, modules: [g.def], log: () => {} });
  expect([g.m().rules.num("GadgetRange"), h.host.rules.sourceOf(CATALOG.find((r) => r.name === "GadgetRange")!), g.m().rules.list("GadgetKinds")]).toEqual([40, "admin page", ["core:rex", "core:trike"]]);
  expect(h.host.pageSetting("GadgetRange", null)).toEqual({ why: "" });
  expect(g.m().rules.num("GadgetRange")).toBe(25);
  h.host.shutdown();
});

test("the live file sets a live module row and refuses one read at start", () => {
  extendModules([gadget().def]);
  const g = gadget();
  let live = "GadgetRange=7\nGadgetsPerTribe=9\n";
  const config = loadConfig({}, ["-UseDynamicConfig"]).rules;
  const h = new Harness({}, 1, 60, { config, live: () => live, modules: [g.def], log: () => {} });
  const said = h.host.readLive();
  expect(said.filter((l) => l.includes("Gadget"))).toEqual(["  applied   GadgetRange=7  (DynamicConfig.ini:1)", "  refused   GadgetsPerTribe  (DynamicConfig.ini:2): is read at start only"]);
  expect([g.m().rules.num("GadgetRange"), g.m().rules.num("GadgetsPerTribe")]).toEqual([7, 3]);
  live = "GadgetsOn=False\n";
  h.host.readLive();
  expect(g.m().rules.on("GadgetsOn")).toBe(false);
  h.host.shutdown();
});

test("two hosts in one process share the rows and keep their own values", () => {
  const one = gadget();
  const two = gadget();
  const a = new Harness({}, 1, 60, { modules: [one.def], log: () => {} });
  const b = new Harness({}, 2, 60, { modules: [two.def], log: () => {} });
  expect(a.host.setSetting("GadgetRange", "50")).toBe("");
  expect([one.m().rules.num("GadgetRange"), two.m().rules.num("GadgetRange")]).toEqual([50, 10]);
  expect(CATALOG.filter((r) => ownerOf(r) === "gadget").length).toBe(ROWS.length);
  a.host.shutdown();
  b.host.shutdown();
});

test("the reference pages list the game's own modules' rows and no test's", () => {
  extendModules([gadget().def]);
  expect(referencePage()).not.toContain("GadgetRange");
  expect(publicSettings().map((s) => s.name)).not.toContain("GadgetRange");
});
