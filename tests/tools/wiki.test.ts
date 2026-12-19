// The wiki (tools/wiki.ts) from the content and fixtures: no build of the game is read here.

import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { CONTROL_GROUPS } from "../../client/core/ui/controls-guide.ts";
import { findRows, mapTransform, type SearchRow } from "../../client/core/wiki/filter.ts";
import { RATE_DEFAULTS, changed, rated, tamingLevels, tamingRows } from "../../client/core/wiki/rates.ts";
import { liveMaps, worldPath, type LiveWorld, type ServerSaid } from "../../client/core/wiki/world.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { WYVERNS } from "../../content/creatures/wyvern.ts";
import { LANDMARKS } from "../../content/landmarks/index.ts";
import type { Host } from "../../server/host.ts";
import { worldSettings } from "../../server/main.ts";
import { CATALOG } from "../../server/settings/catalog.ts";
import { Rules, publicValues } from "../../server/settings/rules.ts";
import type { Def } from "../../shared/content/defs.ts";
import { compileContent } from "../../shared/content/registry.ts";
import type { Landmark } from "../../shared/world/landmark.ts";
import { buildCatalogue, namesOf, time } from "../../tools/wiki/catalogue.ts";
import { controlGroups } from "../../tools/wiki/controls.ts";
import { coverage, leftOut, unruled } from "../../tools/wiki/coverage.ts";
import { checkLinks } from "../../tools/wiki/links.ts";
import { indexedPng } from "../../tools/wiki/quantize.ts";
import { commands, consoleLine, publicSettings } from "../../tools/wiki/reference.ts";
import { renderWiki, type Site } from "../../tools/wiki/render.ts";

const entries = buildCatalogue({ console: consoleLine(commands()) });
const byId = (id: string) => entries.find((e) => e.id === id)!;

test("the wiki is of what a player meets: no scenery, no target, no creature without art, and a made thing is one entry", () => {
  const ids = new Set(entries.map((e) => e.id));
  for (const d of CORE_CONTENT) {
    if (d.type === "item" || d.type === "node" || d.type === "buff") expect(ids.has(d.id)).toBe(true);
    if (d.type === "structure" || d.type === "engram") expect(ids.has(d.id)).toBe(false);
  }
  expect(entries.filter((e) => ["creatures", "vehicles", "characters"].includes(e.kind)).map((e) => e.id).sort()).toEqual([
    "core:air_carrier", "core:air_trailer", "core:allosaur", "core:ammonite", "core:anglerfish", "core:ankylo",
    "core:archaeopteryx", "core:argentavis", "core:arthropluera", "core:baryonyx", "core:basilisk", "core:basilosaurus",
    "core:belvedere", "core:berlinetta", "core:boat", "core:boat_police", "core:boat_rescue", "core:brachio", "core:bronto",
    "core:bus", "core:caravan", "core:carbonemys", "core:carno", "core:castoroides", "core:civilian", "core:cnidaria",
    "core:coelacanth", "core:compact", "core:concept003", "core:daeodon", "core:deinonychus", "core:dilophosaur",
    "core:dimetrodon", "core:dimorph", "core:direbear", "core:direwolf", "core:dodo", "core:electrophorus", "core:equus",
    "core:fastback", "core:gallimimus", "core:giga", "core:grayzer", "core:great_white_shark", "core:griffin",
    "core:helicopter", "core:helicopter_police", "core:helicopter_rescue", "core:hyaenodon", "core:ichthyornis",
    "core:iguanodon", "core:jon_boat", "core:kairuku", "core:kaprosuchus", "core:karkinos", "core:kentrosaurus",
    "core:lagoon", "core:manta", "core:meridian", "core:monster_truck", "core:muscle_car", "core:needle", "core:panel_van",
    "core:parasaur", "core:patrol_jeep", "core:patrol_sedan", "core:pitbull", "core:pteranodon", "core:raptor", "core:rex",
    "core:riptide", "core:semi", "core:solstice", "core:sovereign", "core:spino", "core:stego", "core:survey_drone",
    "core:survivor", "core:tanker", "core:taxi", "core:tek_anky", "core:tek_parasaur", "core:tek_stego", "core:tek_trike",
    "core:thunderbolt", "core:trike", "core:veloce", "core:yutyrannus", "core:zephyr", "core:zzzzzskateboard",
    ...WYVERNS.map((d) => d.id),
  ].sort());
  expect(entries.filter((e) => e.kind === "landmarks").map((e) => e.id).sort()).toEqual(LANDMARKS.map((l) => l.name).sort());
  const foundation = byId("core:piece_foundation_wood");
  expect([foundation.label, foundation.group, foundation.console]).toEqual(["Wooden foundation", "Building", "give core:piece_foundation_wood 1"]);
  expect(foundation.facts.map((f) => [f.label, f.value.join("")])).toContainEqual(["Engram", "Level 11, 6 points"]);
  expect(foundation.facts.map((f) => [f.label, f.value.join("")])).toContainEqual(["Health", "15,000"]);
  expect(foundation.tables[0]!.rows).toEqual([[{ id: "core:wood" }, "80"], [{ id: "core:thatch" }, "20"], [{ id: "core:fiber" }, "15"]]);
});

test("a creature's page has its stats by level, the wiki's taming table, its drops and the line that spawns one", () => {
  const dodo = byId("core:dodo");
  // tests/creatures/dodo.test.ts holds the same numbers to ARK's wiki.
  expect(dodo.tables.find((t) => t.title === "Taming")!.rows).toEqual([
    ["1", "30", "1 min 40 s", "6 in 48 s", "0", "0"],
    ["30", "82", "2 min 45 s", "15 in 2 min", "0", "0"],
    ["60", "136", "3 min 29 s", "23 in 3 min 4 s", "0", "0"],
    ["90", "190", "4 min 2 s", "31 in 4 min 8 s", "1", "1"],
    ["120", "244", "4 min 27 s", "40 in 5 min 20 s", "5", "2"],
    ["150", "298", "4 min 48 s", "48 in 6 min 24 s", "10", "3"],
  ]);
  const tek = byId("core:tek_parasaur");
  expect(tek.facts.find(f => f.label === "Rideable")!.value).toContainEqual({ id: "core:saddle_parasaur" });
  expect(tek.tables.find(t => t.title === "Taming")!.rows.at(-1)![0]).toBe("180");
  const raptor = byId("core:raptor");
  expect(raptor.tables.find((t) => t.title === "Stats")!.rows[0]).toEqual(["Health", "200", "+40 (20%)", "+5.4%"]);
  expect(raptor.tables.find((t) => t.title === "Harvesting")!.rows).toEqual([
    // The saw favours hide alongside both hatchets.
    [{ id: "core:hide" }, { rate: "body", v: "1 1", text: "1" }, "55.6%", [{ id: "core:hatchet" }, { id: "core:hatchet_metal" }, { id: "core:tek_chainsaw" }]],
    [{ id: "core:meat" }, { rate: "body", v: "1 1", text: "1" }, "44.4%", [{ id: "core:pick" }, { id: "core:pick_metal" }]],
  ]);
  expect(raptor.facts.find((f) => f.label === "Maturation")!.value).toEqual([{ rate: "mature", v: "133333", text: "1 d 13 h" }]);
  expect(raptor.console).toBe("spawn core:raptor");
  expect([time(7199), time(59), time(3600)]).toEqual(["1 h 59 min", "59 s", "1 h"]);
});

test("the Castoroides page explains its load, wood gathering and dam defense", () => {
  const { facts } = byId("core:castoroides");
  const value = (name: string) => facts.find(f => f.label === name)!.value;
  expect(value("Carried weight")).toContainEqual({ id: "core:wood" });
  expect(value("Carried weight").join("")).toContain("20%");
  expect(value("Gathering").join("")).toContain("bite");
  expect(value("Dams").join("")).toContain("alerts");
  expect(value("Rideable")).toContainEqual({ id: "core:saddle_castoroides" });
});

test("Grayzer has a summon command and a guide to its collector and deck", () => {
  const page = byId("core:grayzer");
  expect(page.console).toBe("gmsummon core:grayzer");
  expect(page.facts.find(f => f.label === "Availability")?.value).toEqual(["Admin summon or shop where offered. No wild spawns."]);
  expect(CORE_CONTENT.some(d => d.type === "spawns" && d.entries.some(e => e.group.includes(page.id)))).toBe(false);
  expect(page.facts.find(f => f.label === "Rideable")?.value).toEqual(["Without a saddle (1 seat)"]);
  expect(page.facts.find(f => f.label === "Collector")?.value).toContainEqual({ id: "core:element_shard" });
  const rows = page.tables.find(t => t.title === "Riding Grayzer")!.rows;
  expect(rows.find(r => r[0] === "C")?.[1]).toContainEqual({ id: "core:piece_foundation_metal" });
  expect(rows.find(r => r[0] === "X")?.[1]).toContain("driveway");
  expect(rows.find(r => r[0] === "N")?.[1]).toContainEqual({ id: "core:piece_pillar_metal" });
});

test("flyer pages distinguish bareback seats and wild-only wyverns", () => {
  const fact = (id: string, label: string) => byId(id).facts.find(f => f.label === label)?.value;
  expect(fact("core:griffin", "Rideable")).toEqual(["Without a saddle (2 seats)"]);
  expect(fact("core:wyvern_fire", "Rideable")).toEqual(["Without a saddle (1 seat)"]);
  expect(fact("core:wyvern_fire", "Breath")).toEqual(["Fireball (32.2 m), Flame jet (14 m)"]);
  expect(fact("core:crystal_wyvern_ice", "Breath immunity")).toEqual(["Ice breath"]);
  const queen = "core:queen_wyvern_lightning";
  expect(fact(queen, "Rideable")).toEqual(["No"]);
  expect(fact(queen, "Tameable")).toEqual(["No"]);
  expect(byId(queen).tables.some(t => t.title === "Taming")).toBe(false);
  expect(byId(queen).tables.find(t => t.title === "Stats")?.head).toEqual(["Stat", "Base", "Wild level"]);
});

test("the Rex lists both saddles and its powered saddle tells how to fire", () => {
  expect(byId("core:rex").facts.find(f => f.label === "Rideable")?.value).toEqual([
    "With a ", { id: "core:saddle_rex" }, " or a ", { id: "core:saddle_rex_tek" },
  ]);
  expect(byId("core:saddle_rex_tek").facts.find(f => f.label === "Mounted pulse")?.value).toEqual([
    "Press G to fire. Each shot uses one ", { id: "core:element_shard" }, " from the mount’s inventory.",
  ]);
});

test("a vehicle's facts are its vehicle's, and a renamed command fails the wiki rather than printing a dead line", () => {
  const car = byId("core:compact");
  expect(car.facts.map((f) => f.label)).toEqual(["Top speed", "Seats", "Doors", "Fuel tank", "Health", "Inventory", "Carries", "Mass"]);
  // Its top speed is the one it reaches, measured (wiki-handling.slow.test.ts), not the limit its specification states.
  expect(car.facts[0]!.value).toEqual([`${Math.round(car.handling!.top * 3.6)} km/h`]);
  expect(car.tables.map((t) => t.title)).toEqual(["How it drives"]);
  expect(() => buildCatalogue({ console: consoleLine(commands().filter((c) => c.name !== "spawn")) })).toThrow('the wiki gives "spawn" lines');
});

test("an item and its engram added to the content get their entry, and the links run both ways", () => {
  const added: Def[] = [
    { type: "item", class: "resource", id: "wiki:alloy", label: "test alloy", stack: 25, weight: 2, craft: { needs: [{ item: "core:wood", count: 3 }], seconds: 4, xp: 1 } },
    { type: "engram", id: "wiki:learn_alloy", label: "Test alloy", item: "wiki:alloy", cost: 3, level: 2 },
  ];
  const list = buildCatalogue({ defs: [...CORE_CONTENT, ...added] });
  const alloy = list.find((e) => e.id === "wiki:alloy")!;
  expect(alloy.facts.map((f) => [f.label, f.value.join("")])).toContainEqual(["Engram", "Level 2, 3 points"]);
  expect(list.find((e) => e.id === "core:wood")!.related.find((r) => r.relation === "Used to craft")!.refs).toContainEqual({ id: "wiki:alloy" });
});

test("a node, a status and a landmark added get their entries, and the links run both ways", () => {
  const added: Def[] = [
    { type: "node", id: "wiki:cactus", mesh: "box", color: 3, half: [0.5, 1, 0.5], hits: 6, respawnHours: 2, material: "wood", yields: [{ item: "core:fiber", min: 1, max: 2 }, { item: "core:wood", min: 1, max: 1, tool: true }], xp: 2 },
    { type: "buff", id: "wiki:prickled", label: "Prickled", color: 3, seconds: 4, health: -2 },
    { type: "item", class: "consumable", id: "wiki:needle", stack: 10, eat: { food: 1 }, use: { buffs: ["wiki:prickled"] } },
  ];
  const piece = LANDMARKS[0]!.defs.find((d) => d.type === "structure" && d.mesh !== "none")!;
  const hut: Landmark = { name: "hut", defs: LANDMARKS[0]!.defs, pieces: [{ kind: piece.id, at: [0, 0, 0], yaw: 0 }], vehicles: [{ kind: "core:compact", id: "hut/car", at: [4, 0, 0], yaw: 0 }], ground: [] };
  const list = buildCatalogue({ defs: [...CORE_CONTENT, ...added], landmarks: [...LANDMARKS, hut] });
  const of = (id: string) => list.find((e) => e.id === id)!;
  const harvest = of("wiki:cactus").tables[0]!;
  expect(harvest.head).toEqual(["Gives", "By hand", { id: "core:hatchet" }, { id: "core:hatchet_metal" }, { id: "core:tek_chainsaw" }]);
  expect(harvest.rows.map((r) => r.map((c) => (typeof c === "string" ? c : Array.isArray(c) ? "" : "rate" in c ? c.text : c.id)))).toEqual([
    ["core:fiber", "1 to 2", "3 to 6", "5 to 10", "10 to 20"],
    ["core:wood", "", "3", "5", "10"],
  ]);
  expect(of("core:hatchet").related.find((r) => r.relation === "Works")!.refs).toContainEqual({ id: "wiki:cactus" });
  expect(of("core:fiber").related.find((r) => r.relation === "Gathered from")!.refs).toContainEqual({ id: "wiki:cactus" });
  expect(of("wiki:prickled").related).toContainEqual({ relation: "Given by", refs: [{ id: "wiki:needle" }] });
  expect(of("wiki:needle").facts.find((f) => f.label === "Gives")!.value).toEqual([{ id: "wiki:prickled" }]);
  expect([of("hut").kind, of("hut").picture!.places]).toEqual(["landmarks", [[0, 0, 0, 0, 0]]]);
  expect(of("core:compact").related.find((r) => r.relation === "Moored at")!.refs).toEqual([{ id: "hut" }]);
});

test("every class of definition is ruled on: each has its entry, is shown within a page, or is left out for a reason given once", () => {
  expect(unruled()).toEqual([]);
  const ids = new Set(entries.map((e) => e.id));
  const pages = new Set(["items/", "levels/", "maps/", "maps/miami/", "maps/las-vegas/"]);
  const rulings = coverage({ defs: CORE_CONTENT, landmarks: LANDMARKS, has: (m) => m !== "box" && m !== "shape" && m !== "none", maps: new Set(["core:miami", "core:las-vegas"]) });
  expect(rulings.find(r => r.def.id === "core:grayzer_driveway")?.ruling).toEqual({ within: "core:grayzer" });
  for (const { def, ruling } of rulings) {
    if ("entry" in ruling) expect([def.id, ids.has(ruling.entry)]).toEqual([def.id, true]);
    else if ("within" in ruling) expect([def.id, ids.has(ruling.within) || pages.has(ruling.within)]).toEqual([def.id, true]);
  }
  for (const l of LANDMARKS) expect(ids.has(l.name)).toBe(true);
  expect(leftOut(rulings).map((l) => l.why)).toEqual(["scenery", "form", "standIn", "target", "unmade", "remains", "flight", "capsule", "rename", "population", "noFile", "hidden"]);
  expect(leftOut(rulings).find((l) => l.why === "noFile")!.names).toEqual(["Tampa", "San Francisco", "Los Angeles"]);
  expect(() => coverage({ defs: [{ type: "prop", class: "seat", id: "wiki:chair" } as unknown as Def], landmarks: [], has: () => true, maps: new Set() })).toThrow("no ruling on prop/seat");
});

test("a world's settings change the figures they rule, worked out on the page as the build works them at the defaults", () => {
  const fifty: ServerSaid = { name: "A 50x server", map: "core:miami", settings: { TamingSpeedMultiplier: 50, HarvestAmountMultiplier: 50, ResourcesRespawnPeriodMultiplier: 0.2, XPMultiplier: 50, ItemStackSizeMultiplier: 10, OverrideOfficialDifficulty: 5 } };
  const taming = byId("core:pteranodon").tables.find((t) => t.title === "Taming")!;
  expect(tamingRows(taming.taming!)).toEqual(taming.rows as string[][]);
  expect(tamingRows(taming.taming!, fifty).at(-1)!.slice(0, 4)).toEqual(["150", "1,193", "19 min 12 s", "1 in 2 min 30 s"]);
  expect(tamingLevels({ ...fifty, settings: { OverrideOfficialDifficulty: 1 } })).toEqual([1, 6, 12, 18, 24, 30]);
  const banyan = byId("core:banyan");
  const cells = banyan.tables[0]!.rows.flat().filter((c): c is { rate: string; v: string; text: string } => typeof c === "object" && "rate" in c);
  for (const c of cells) expect(rated(c.rate, c.v)).toBe(c.text);
  // Tool power scales wood yield while thatch stays flat.
  expect(cells.map((c) => rated(c.rate, c.v, fifty))).toEqual([
    "100 to 200", "100 to 200", "100 to 200", "100 to 200",
    "0 to 50", "150 to 450", "250 to 750", "500 to 1,500",
  ]);
  const fact = (e: string, label: string) => byId(e).facts.find((f) => f.label === label)!.value.find((c) => typeof c === "object" && "rate" in c) as { rate: string; v: string };
  expect(rated(fact("core:banyan", "Grows back").rate, fact("core:banyan", "Grows back").v, fifty)).toBe("12 min");
  expect(rated(fact("core:wood", "Stack").rate, fact("core:wood", "Stack").v, fifty)).toBe("1,000");
  expect(changed(["node", "taming", "spoil"], fifty)).toEqual([["HarvestAmountMultiplier", 50, 1], ["TamingSpeedMultiplier", 50, 1], ["OverrideOfficialDifficulty", 5, 0]]);
  // Each setting a figure reads is a public row that takes effect, at the default the page assumes of it.
  for (const [name, def] of Object.entries(RATE_DEFAULTS)) expect([name, publicSettings().find((s) => s.name === name)?.def]).toEqual([name, String(def)]);
});

test("a world tells the wiki its public settings and nothing else, and the page asks the world it was opened from", () => {
  const rules = new Rules();
  for (const [name, value] of [["ServerAdminPassword", "hunter2"], ["ServerPassword", "letmein"], ["PlayerDamageMultiplier", "3"], ["TamingSpeedMultiplier", "50"], ["SessionName", "Isle"], ["serverPVE", "True"]]) expect(rules.assign(name!, value!, "file")).toBe("");
  expect(publicValues(rules)).toEqual({ TamingSpeedMultiplier: 50, serverPVE: true });
  const host = { rules, world: { mapId: "core:miami", reg: compileContent(CORE_CONTENT).registry! } } as unknown as Host;
  const said: ServerSaid = worldSettings(host);
  expect(said).toEqual({ name: "Isle", map: "core:miami", settings: { TamingSpeedMultiplier: 50, serverPVE: true } });
  expect(JSON.stringify(said)).not.toMatch(/hunter2|letmein/);
  // A row that holds a password or a key is never one a player may know.
  // By its words, so UplinkEyeWakes is no key.
  for (const r of CATALOG) if (/(^|[a-z])(Password|Key|Token|Secret)|^(password|key|token|secret)/.test(r.name)) expect([r.name, r.public]).toEqual([r.name, false]);
  expect(worldPath("?world=/miami", "", "https://play.example", null)).toBe("/miami");
  expect(worldPath("", "https://play.example/miami/", "https://play.example", null)).toBe("/miami");
  expect(worldPath("", "https://play.example/wiki/items/", "https://play.example", "/miami")).toBe("/miami");
  expect(worldPath("", "https://elsewhere.example/vegas/", "https://play.example", null)).toBe("");
  expect(worldPath("?world=../x", "", "https://play.example", null)).toBe("");
});

test("the controls page is the controls screen's own tables, and says how to get out of a seat", () => {
  const world = controlGroups().find((g) => g.name === "World")!;
  expect(world.keys.find((c) => c.keys.includes("E"))!.detail).toContain("get in or out of a seat");
  expect(world.pad.find((c) => c.title === "Use / ride")!.keys).toEqual(["Y / △"]);
  expect(controlGroups().map((g) => g.name)).toEqual([...CONTROL_GROUPS]);
});

test("the settings the wiki lists are the rows marked public, and every command family is registered", () => {
  expect(publicSettings().map((s) => s.name)).toContain("TamingSpeedMultiplier");
  // Whether supply drops come, and how fine what they hold is.
  expect(publicSettings().filter((s) => /LootCrates|SupplyCrateLoot/.test(s.name)).map((s) => [s.name, s.def])).toEqual([["SupplyCrateLootQualityMultiplier", "1"], ["bDisableLootCrates", "False"]]);
  // And how long a thruster car's boost and flip wait (the Zephyr, D1112).
  expect(publicSettings().filter((s) => s.name.startsWith("Thruster")).map((s) => [s.name, s.def])).toEqual([["ThrusterBoostCooldown", "4"], ["ThrusterFlipCooldown", "3"]]);
  // And whether survivors of different tribes walk through one another (server/blocking.ts).
  expect(publicSettings().find((s) => s.name === "SurvivorsBlock")?.def).toBe("True");
  expect(commands().filter((c) => c.examples.length > 0).length).toBeGreaterThan(10);
});

test("every page is whole HTML, names only what it has, and writes what the content says as text", () => {
  const dist = mkdtempSync(join(tmpdir(), "snark-wiki-"));
  const resource = entries.find((e) => e.kind === "resources")!;
  try {
    const card = { file: "/wiki/media/raptor.card.png", width: 240, height: 180 };
    const portrait = { file: "/wiki/media/shore-portrait.webp", width: 720, height: 1280 };
    const wide = { file: "/wiki/media/shore.webp", width: 1600, height: 900, small: card };
    const site: Site = {
      assets: { css: "/wiki/a.css", js: "/wiki/a.js", search: "/wiki/s.json", font: "/assets/f.ttf", revision: "abc", logo: { ...card, file: "/title/snark-emblem.webp" } },
      scenes: new Map([
        ["", { picture: wide, portrait, caption: "The shore", alt: "A mounted survivor on the shore" }],
        ["guides/getting-started/", { picture: card, caption: "First tools", alt: "A survivor with a pick" }],
        ["footer", { picture: card, caption: "", alt: "Rex faces the Red Obelisk" }],
      ]),
      itemGroups: new Map([["Building", { picture: card, members: [byId("core:piece_foundation_wood")] }]]),
      places: new Map([["miami", [
        { ...card, kind: "city", alt: "Miami skyline", caption: "Miami from the harbour" },
        { ...card, kind: "obelisk", name: "sextant", alt: "Red Obelisk", caption: "Red Obelisk at sunset" },
      ]]]),
      entries: entries.map((e) => (e.id === "core:raptor" ? { ...e, label: '<img src=x onerror="bad()">' } : e)),
      pictures: new Map([["core:raptor", { views: [card], card }], [resource.id, { views: [card], card }]]),
      models: new Map([["core:raptor", { url: "/studio.html?id=core%3Araptor", descriptor: "/wiki/m.json" }]]),
      credits: new Map([["core:raptor", "Model and motion: from a CC0 1.0 pack."]]),
      atlases: [
        { id: "core:miami", slug: "miami", label: "Miami", metres: [8128, 8128], ground: card, card, resources: [], creatures: [], vehicles: [], regions: [], spawns: [], obelisks: [], landmarks: [{ of: "koru", name: "koru", x: 400, y: 500 }], districts: [], sources: [] },
        { id: "core:reno", slug: "reno", label: "Reno", metres: [12032, 8000], ground: card, card, resources: [], creatures: [], vehicles: [], regions: [], spawns: [], obelisks: [], landmarks: [], districts: [], sources: [] },
      ],
      sounds: [{ id: "core:raptor/sound/call", owner: "core:raptor", name: "Call", file: "core.snsd", at: 8, rate: 32000, takes: [[16000, 20], [24000, 30]], game: true }],
      heard: new Map([["core:raptor", ["core:raptor/sound/call"]]]),
      music: [],
      commands: commands(),
      settings: publicSettings(),
      engrams: [],
      levels: { xp: [0, 5, 20], points: [0, 8, 8] },
      controls: controlGroups(),
      left: [{ why: "noFile", count: 1, names: ["Tampa"] }],
      names: namesOf(entries),
    };
    const pages = renderWiki(site);
    for (const f of [portrait.file, wide.file, "title/snark-emblem.webp", "studio.html", "wiki/m.json", "wiki/a.css", "wiki/a.js", "wiki/s.json", "assets/f.ttf", "wiki/media/raptor.card.png", "assets/core.snsd", "assets/hud-font-license.txt"]) {
      const file = join(dist, f);
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, "");
    }
    expect(() => checkLinks(pages, dist)).not.toThrow();
    expect(pages.get("")).toContain('src="/title/snark-emblem.webp"');
    expect(pages.get("")).toContain(`<source media="(max-width: 35rem)" srcset="${portrait.file}"`);
    expect(pages.get("")).toContain(`class="hero-art" src="${wide.file}" srcset="${card.file} 240w, ${wide.file} 1600w"`);
    expect(pages.get("")).toContain('class="find nav-find"');
    expect(pages.get("guides/getting-started/")).toContain('<header class="section-banner photo-cover">');
    expect(pages.get("items/group/building/")).toContain('<figure class="group-plate">');
    expect(pages.get("")).toContain('class="footer-art"');
    expect(pages.get("creatures/raptor/")).toContain('<a href="/wiki/creatures/" class="current">');
    expect(pages.get("guides/getting-started/")).toContain('alt="A survivor with a pick"');
    expect(pages.get("items/group/building/")).toContain('<figcaption>Wooden foundation</figcaption>');
    expect(pages.get("maps/miami/")).toContain('<h2>Obelisks</h2>');
    expect(pages.get("maps/")).toContain('href="/wiki/maps/miami/#photo-sextant"');
    expect(pages.get("maps/miami/")).toContain('<figure id="photo-sextant">');
    expect(pages.get("maps/miami/")).toContain('class="ground"');
    expect(() => checkLinks(new Map([["", '<source srcset="/wiki/media/raptor.card.png 240w, /wiki/missing.webp 1600w">']]), dist)).toThrow("/wiki/missing.webp");
    // The viewer uses the generated model descriptor.
    const raptor3d = [...pages.entries()].find(([path]) => path.startsWith("creatures/raptor"))![1];
    expect(raptor3d.match(/data-view="[^"]*"/g)).toEqual(['data-view="/studio.html?id=core%3Araptor"']);
    const grown = [...pages.entries()].find(([path]) => path.startsWith(`resources/${resource.id.split(":")[1]}`))![1];
    expect(grown).toContain('class="views"');
    expect(grown).not.toContain("data-view");
    // A landmark's home is its map: its dot, its row of the layers and its card under the map lead to its page, which leads back.
    const miami = pages.get("maps/miami/")!;
    expect(miami).toContain('<a href="/wiki/landmarks/koru/"><g class="landmark" transform="translate(400 500)"><circle r="5"/><text y="-9">Koru</text></g></a>');
    expect(miami).toContain('<a href="/wiki/landmarks/koru/">Koru</a>');
    expect(miami).toContain('<section><h2>Landmarks</h2><div class="cards"><a class="card" href="/wiki/landmarks/koru/">');
    expect(miami).toContain("<small>Sail control · 3 doors · a boat</small>");
    expect(pages.get("maps/")).toContain("<small>8.1 km across · Koru</small>");
    // A map that is not square is drawn in its own proportions: its box as deep as its width makes it, and its marks in that box.
    expect(miami).toContain('style="aspect-ratio:8128 / 8128"');
    expect(miami).toContain('<svg class="marks" viewBox="0 0 1000 1000"');
    expect(pages.get("maps/reno/")).toContain('style="aspect-ratio:12032 / 8000"');
    expect(pages.get("maps/reno/")).toContain('<svg class="marks" viewBox="0 0 1000 664.9"');
    expect(pages.get("maps/")).toContain("<small>12 by 8 km</small>");
    expect(pages.get("landmarks/koru/")).toContain('<h2>Where to find it</h2><ul class="places"><li><a href="/wiki/maps/miami/?show=landmarks">Miami</a>');
    const raptor = pages.get("creatures/raptor/")!;
    expect(raptor).toContain("&lt;img src=x onerror=&quot;bad()&quot;&gt;");
    expect(raptor).not.toContain("<img src=x");
    expect(raptor).toContain('data-file="/assets/core.snsd" data-at="8" data-rate="32000" data-takes="16000:20 24000:30"');
    // A sound's takes are play buttons of one group, each saying what it plays and how long, filling over that time.
    expect(raptor).toContain('<span class="takes" role="group" aria-label="Raptor call, 2 takes">');
    expect(raptor).toContain('<button type="button" class="take" data-k="1" aria-pressed="false" aria-label="Play raptor call, take 2 of 2, 0.75 s" style="--d:0.750s"><b>2</b><small>0.75 s</small></button>');
    for (const html of pages.values()) expect(html).toStartWith("<!doctype html>");
    expect(pages.get("creatures/pteranodon/")).toContain('<span data-figure="hatch" data-v="');
    expect(pages.get("creatures/pteranodon/")).toContain("<table data-taming=");
    expect(pages.get("settings/")).toContain('<td data-setting="TamingSpeedMultiplier">1</td>');
    expect(pages.get("about/")).toContain("maps still being made · Tampa");
    expect(pages.get("items/piece_foundation_wood/")).toContain("Place on the ground or snap to a foundation.");
    expect(pages.get("controls/")).toContain("get in or out of a seat");
    // The vehicles' page sets them side by side under their cards, each name of a row a link to its page.
    const fleet = pages.get("vehicles/")!;
    expect([...fleet.matchAll(/<h2>([^<]+)<\/h2>/g)].map((m) => m[1])).toEqual(["Compare vehicles", "On the road", "On the water", "In the air"]);
    expect(fleet.indexOf('<table class="directory">')).toBeLessThan(fleet.indexOf("<h2>On the road</h2>"));
    expect(fleet).toContain('<th scope="row"><a href="/wiki/vehicles/helicopter/">Helicopter</a>, <a href="/wiki/vehicles/helicopter_police/">Helicopter police</a>, <a href="/wiki/vehicles/helicopter_rescue/">Helicopter rescue</a></th>');
    expect(pages.get("vehicles/needle/")).toContain("<h2>How it handles</h2>");
    expect(() => checkLinks(new Map([["a/", '<a href="/wiki/b/">b</a>']]), dist)).toThrow("names /wiki/b/");
    // The source link leaves the site; any page of the site outside the wiki is not there.
    expect(pages.get("")).toContain('<a href="https://github.com/kodareef5/SNARK">');
    expect(() => checkLinks(new Map([["a/", '<a href="/sauce/">b</a>']]), dist)).toThrow("names /sauce/");
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});

test("the front page and the maps page list every map, and read from a server say which its cluster runs, those first", () => {
  const card = { file: "/wiki/media/m.card.png", width: 240, height: 240 };
  const atlases = [["miami", "Miami"], ["tampa", "Tampa"], ["san-francisco", "San Francisco"], ["los-angeles", "Los Angeles"], ["las-vegas", "Las Vegas"], ["reno", "Reno"]].map(([slug, label]) => ({
    id: `core:${slug}`, slug: slug!, label: label!, metres: [8128, 8128] as [number, number], ground: card, card, resources: [], creatures: [], vehicles: [], regions: [], spawns: [], obelisks: [], landmarks: [], districts: [], sources: [],
  }));
  const pages = renderWiki({
    assets: { css: "/wiki/a.css", js: "/wiki/a.js", search: "/wiki/s.json", font: "/assets/f.ttf", revision: "abc" },
    entries: [], pictures: new Map(), credits: new Map(), atlases, sounds: [], heard: new Map(), music: [], commands: [], settings: [], engrams: [], levels: null, controls: [], left: [], names: new Map(),
  });
  const cardsOf = (html: string) => [...html.matchAll(/<div class="card map" data-map="([^"]+)">.*?<\/a><\/div>/g)].map((m) => [m[1]!, m[0]] as const);
  for (const path of ["", "maps/"]) expect([path, cardsOf(pages.get(path)!).map(([id]) => id)]).toEqual([path, atlases.map((a) => a.id)]);
  expect(pages.get("")).toContain('<a href="/wiki/creatures/">Browse creatures</a>');
  // A cluster of two worlds on Las Vegas, and one on a map this build has no page for.
  const worlds: LiveWorld[] = [
    { name: "Vegas <Night>", map: "Las Vegas", mapId: "core:las-vegas", address: "/vegas/", players: 3, max: 70 },
    { name: "Atlantis", map: "Atlantis", mapId: "core:atlantis", address: "//play.example:8799/", players: 70, max: 70 },
    { name: "Vegas Day", map: "Las Vegas", mapId: "core:las-vegas", address: "javascript:alert(1)", players: 0, max: 10 },
  ];
  const live = liveMaps(cardsOf(pages.get("")!), worlds, true);
  expect([...live.matchAll(/ data-map="([^"]+)"/g)].map((m) => m[1])).toEqual(["core:las-vegas", "core:atlantis", "core:miami", "core:tampa", "core:san-francisco", "core:los-angeles", "core:reno"]);
  expect(live).toContain('<b>Las Vegas</b><small>8.1 km across</small></a><span class="live">Running: <a href="/vegas/">Vegas &#60;Night&#62;</a>, 3 of 70 online</span><span class="live">Running: Vegas Day, 0 of 10 online</span></div>');
  expect(live).toContain('<div class="card map" data-map="core:atlantis"><span class="blank">A</span><b>Atlantis</b><small>Its page is not built here</small><span class="live">Running: <a href="//play.example:8799/">Atlantis</a>, full, 70 of 70</span></div>');
  expect(live.match(/<span class="live">Not running here<\/span><\/div>/g)!.length).toBe(5);
  // A map's own page says it of itself alone.
  const own = (slug: string) => [...pages.get(`maps/${slug}/`)!.matchAll(/<div class="note" data-map="([^"]+)"><\/div>/g)].map((m) => [m[1]!, m[0]] as const);
  expect(liveMaps(own("las-vegas"), worlds.slice(0, 2), false)).toBe('<div class="note" data-map="core:las-vegas"><span class="live">Running: <a href="/vegas/">Vegas &#60;Night&#62;</a>, 3 of 70 online</span></div>');
  expect(liveMaps(own("tampa"), worlds, false)).toBe('<div class="note" data-map="core:tampa"><span class="live">Not running here</span></div>');
});

test("search ranks a label that begins with the query first; the map stays over its view", () => {
  const rows: SearchRow[] = [["Raptor saddle", "/a/", "Saddle", ""], ["Raptor", "/b/", "Creature", "", "core:raptor"], ["Pistol", "/c/", "Weapon", ""]];
  expect(findRows(rows, "rap").map((r) => r[0])).toEqual(["Raptor", "Raptor saddle"]);
  expect(findRows(rows, "core:raptor").map((r) => r[0])).toEqual(["Raptor"]);
  expect(findRows(rows, "saddle rap").map((r) => r[0])).toEqual(["Raptor saddle"]);
  expect(findRows(rows, " ")).toEqual([]);
  // Every match is listed, however many.
  expect(findRows(Array.from({ length: 500 }, (_, k): SearchRow => [`Rock ${k}`, `/r/${k}/`, "Resource", ""]), "rock").length).toBe(500);
  expect(mapTransform(2, 900, -900, 400, 400)).toEqual({ zoom: 2, x: 200, y: -200 });
  expect(mapTransform(20, 0, 0, 400, 400).zoom).toBe(8);
});

test("a picture in 256 colours keeps its clear pixels clear and its colours near", () => {
  const [w, h] = [16, 8];
  const rgba = new Uint8Array(w * h * 4);
  for (let p = 0; p < w * h; p++) if (p % w < 12) rgba.set([p * 2, 255 - p, 40, p % w === 11 ? 128 : 255], p * 4);
  const png = indexedPng(w, h, rgba);
  const chunk = (tag: string): Uint8Array => {
    for (let at = 8; at < png.length; ) {
      const n = new DataView(png.buffer, png.byteOffset + at).getUint32(0);
      if (String.fromCharCode(...png.subarray(at + 4, at + 8)) === tag) return png.subarray(at + 8, at + 8 + n);
      at += 12 + n;
    }
    throw new Error(tag);
  };
  const [palette, alpha, rows] = [chunk("PLTE"), chunk("tRNS"), new Uint8Array(inflateSync(chunk("IDAT")))];
  for (let p = 0; p < w * h; p++) {
    const k = rows[Math.floor(p / w) * (w + 1) + 1 + (p % w)]!;
    if (rgba[p * 4 + 3] === 0) expect(alpha[k]).toBe(0);
    else for (let c = 0; c < 3; c++) expect(Math.abs(palette[k * 3 + c]! - rgba[p * 4 + c]!)).toBeLessThanOrEqual(8);
  }
});

test("the Daeodon page separates healing fuel from manure production", () => {
  const { facts } = byId("core:daeodon");
  const value = (name: string) => facts.find(f => f.label === name)!.value;
  expect(value("Healing").join("")).toContain("secondary attack");
  expect(value("Fuel")).toContainEqual({ id: "core:meat_cooked" });
  expect(value("Manure")).toContainEqual({ id: "core:stimberry" });
  expect(value("Manure")).toContainEqual({ id: "core:feces_medium" });
  expect(value("Rideable")).toContainEqual({ id: "core:saddle_daeodon" });
});

test("the river hunter and the war mount explain their abilities", () => {
  const bary = byId("core:baryonyx").facts, yuty = byId("core:yutyrannus").facts;
  expect(bary.find(f => f.label === "Fishing")!.value).toContainEqual({ id: "core:meat_fish" });
  expect(bary.find(f => f.label === "Tailspin")!.value.join("")).toContain("while swimming");
  expect(yuty.find(f => f.label === "Courage")!.value.join("")).toContain("crouch");
  expect(yuty.find(f => f.label === "Fear")!.value.join("")).toContain("secondary attack");
});

test("the wiki explains the leader’s bite and unattended mining", () => {
  const allo = byId("core:allosaur").facts, anky = byId("core:ankylo").facts;
  expect(allo.find(f => f.label === "Pack leader")!.value.join("")).toContain("20 m");
  expect(allo.find(f => f.label === "Gash")!.value.join("")).toContain("10 seconds");
  expect(anky.find(f => f.label === "Mining")!.value).toContainEqual({ id: "core:ore" });
  expect(anky.find(f => f.label === "Unattended mining")!.value.join("")).toContain("half");
});
