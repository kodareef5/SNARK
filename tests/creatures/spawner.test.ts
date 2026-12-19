// Wild levels by ARK's weights, and spawn tables as the server's settings change them.
import { expect, test } from "bun:test";
import { createHost } from "../../server/host.ts";
import { loadConfig } from "../../server/settings/config.ts";
import { Lists } from "../../server/settings/lists.ts";
import { spawnTables } from "../../server/settings/spawns.ts";
import { LEVEL_WEIGHTS, wildStep } from "../../server/spawner.ts";
import { Rng } from "../../shared/rng.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const k = (id: string): number => reg.index.get(id)!;

test("a wild level's step is drawn by ARK's weights: 1 to 5 about 54% of the time, 6 to 12 27%, 13 to 20 13.5%, 21 to 30 5.4%", () => {
  expect(LEVEL_WEIGHTS).toEqual([[1, 5, 1], [6, 12, 0.5], [13, 20, 0.25], [21, 30, 0.1]]);
  const rng = new Rng(9);
  const seen = new Array<number>(31).fill(0);
  const n = 200000;
  for (let i = 0; i < n; i++) seen[wildStep(rng)]!++;
  const share = (lo: number, hi: number): number => seen.slice(lo, hi + 1).reduce((a, b) => a + b, 0) / n;
  expect([seen[0], share(1, 30)]).toEqual([0, 1]);
  expect(share(1, 5)).toBeCloseTo(1 / 1.85, 2);
  expect(share(6, 12)).toBeCloseTo(0.5 / 1.85, 2);
  expect(share(13, 20)).toBeCloseTo(0.25 / 1.85, 2);
  expect(share(21, 30)).toBeCloseTo(0.1 / 1.85, 2);
  // Evenly within a range.
  for (let s = 21; s <= 30; s++) expect(seen[s]! / n).toBeCloseTo(0.1 / 1.85 / 10, 3);
});

function tables(mode: string[]) {
  const { rules, report } = loadConfig({ game: ["[/script/shootergame.shootergamemode]", ...mode].join("\n") });
  expect([report.refused, report.unknown]).toEqual([[], []]);
  const lists = new Lists(rules, reg);
  const made = spawnTables(reg, rules, lists);
  const beach = made.tables.get(k("core:spawns_beach"))!;
  return { beach, made, lists, plain: (t = beach) => t.entries.map((e) => [e.kinds.map((kind) => reg.ids[kind]), e.chances, e.weight]) };
}

test("the beach keeps native groups and adds solitary shoreline hunters", () => {
  const { beach, plain, made } = tables([]);
  expect(plain()).toEqual([
    [Array(5).fill("core:dodo"), [1, 0.7, 0.6, 0.25, 0.2], 0.425],
    [["core:parasaur", "core:parasaur"], [1, 0.5], 0.125],
    [["core:pteranodon", "core:pteranodon"], [1, 0.5], 0.15],
    [["core:trike", "core:trike"], [1, 0.5], 0.1],
    [["core:carbonemys", "core:carbonemys"], [1, 0.45], 0.14],
    [Array(4).fill("core:kairuku"), [1, 1, .75, .4], .043],
    [["core:castoroides", "core:castoroides"], [1, .5], .06],
    [["core:dilophosaur"], [1], .055],
    [["core:dimetrodon"], [1], .028],
    [["core:baryonyx"], [1], .014],
    [["core:ichthyornis"], [1], .035],
    [["core:kaprosuchus"], [1], .009],
    [["core:karkinos"], [1], .003],
    // Blocked out and ours on the sand (content/creatures/trilobite.ts): ARK's groups of five, from its ocean's tables.
    [Array(5).fill("core:trilobite"), [1, 1, 1, 1, 1], 0.12],
  ]);
  const trike = k("core:trike"), jungle = made.tables.get(k("core:spawns_jungle"))!;
  expect(beach.entries.find(e => e.kinds[0] === trike)!.offsets).toEqual([[0, 6.8], [0, -6.8]]);
  expect(jungle.entries.find(e => e.kinds[0] === trike)).toEqual({ kinds: [trike, trike], chances: [1, 0.6], offsets: [[0, 0], [0, 6.8]], weight: 0.075 });
  expect(jungle.limits.get(trike)).toBe(0.15);
  const yuty = k("core:yutyrannus");
  expect(jungle.entries.find(e => e.kinds[0] === yuty)?.weight).toBe(.012);
  expect(jungle.limits.get(yuty)).toBe(.04);
  const boar = k("core:daeodon");
  expect(jungle.entries.find(e => e.kinds[0] === boar)).toEqual({
    kinds: [boar, boar], chances: [1, .6], offsets: [[0, 0], [4, -3]], weight: .035,
  });
  expect(jungle.limits.get(boar)).toBe(.1);
  expect(beach.entries[0]!.offsets).toEqual([[0, 6.8], [0, 0], [0, -6.8], [0, -3.4], [0, 3.4]]);
  expect([...beach.limits].map(([kind, share]) => [reg.ids[kind], share])).toEqual([["core:dodo", 0.6], ["core:parasaur", 0.2], ["core:pteranodon", 0.25], ["core:trike", 0.2], ["core:carbonemys", 0.2], ["core:castoroides", .12], ["core:kairuku", .09], ["core:baryonyx", .04], ["core:trilobite", 0.15]]);
});

test("jungle packs spawn together while the second dimorph is optional", () => {
  const { made } = tables([]);
  const jungle = made.tables.get(k("core:spawns_jungle"))!;
  const group = (id: string) => jungle.entries.find(e => e.kinds[0] === k(id));
  for (const id of ["core:direwolf", "core:deinonychus"]) {
    expect(group(id)).toMatchObject({
      kinds: [k(id), k(id), k(id)], together: true, offsets: [[0, 0], [-3, -2], [3, -2]],
    });
  }
  expect(group("core:iguanodon")?.chances).toEqual([1, .6]);
  expect(group("core:hyaenodon")?.kinds.length).toBe(3);
  expect(group("core:kentrosaurus")?.chances).toEqual([1, .75]);
  expect(group("core:giga")?.weight).toBe(.001);
  expect(group("core:equus")?.chances).toEqual([1, .65]);
  expect(group("core:gallimimus")?.chances).toEqual([1, 1, .55]);
  const dimorph = k("core:dimorph");
  expect(group("core:dimorph")).toEqual({
    kinds: [dimorph, dimorph], chances: [1, .7], offsets: [[0, 0], [2, -3]], weight: .046,
  });
  for (const id of ["core:bronto", "core:carno", "core:direbear"]) expect(group(id)?.kinds).toEqual([k(id)]);
});

test("ocean shoals and jellyfish schools have room to swim apart", () => {
  const ocean = tables([]).made.tables.get(k("core:spawns_ocean"))!;
  const fish = k("core:coelacanth"), jelly = k("core:cnidaria");
  expect(ocean.entries.find(e => e.kinds[0] === fish)).toEqual({
    kinds: [fish, fish, fish], chances: [1, .8, .6], offsets: [[0, 0], [1.6, 1.5], [-1.6, 1.5]], weight: 2,
  });
  const eel = k("core:electrophorus");
  expect(ocean.entries.find(e => e.kinds[0] === eel)).toMatchObject({
    kinds: [eel, eel, eel], chances: [1, 1, 1], together: true, offsets: [[0, 0], [-2.6, 2], [2.6, -2]],
  });
  const schools = ocean.entries.filter(e => e.kinds[0] === jelly);
  expect(schools.map(e => e.kinds.length)).toEqual([3, 5]);
  for (const school of schools) {
    expect(school.together).toBe(true);
    expect(school.kinds.every(k => k === jelly)).toBe(true);
    expect(school.chances.every(c => c === 1)).toBe(true);
    expect(new Set(school.offsets.map(o => o.join())).size).toBe(school.kinds.length);
  }
});

test("spawn overrides, additions and removals precede replacements and tag weights", () => {
  const { beach, plain, made, lists } = tables([
    'ConfigOverrideNPCSpawnEntriesContainer=(NPCSpawnEntriesContainerClassString="core:spawns_proving_hunters",NPCSpawnEntries=((AnEntryName="Dodos",EntryWeight=1,NPCsToSpawnStrings=("dodo","dodo"),NPCsToSpawnPercentageChance=(1,0.25),NPCsSpawnOffsets=((X=0,Y=0,Z=0),(X=300,Y=-150,Z=0)))),NPCSpawnLimits=((NPCClassString="dodo",MaxPercentageOfDesiredNumToAllow=0.5)))',
    'ConfigAddNPCSpawnEntriesContainer=(NPCSpawnEntriesContainerClassString="spawns_beach",NPCSpawnEntries=((AnEntryName="Raptors",EntryWeight=0.1,NPCsToSpawnStrings=("core:raptor","core:raptor","Missing_Character_BP_C"))),NPCSpawnLimits=((NPCClassString="core:raptor",MaxPercentageOfDesiredNumToAllow=0.1)))',
    'ConfigSubtractNPCSpawnEntriesContainer=(NPCSpawnEntriesContainerClassString="core:spawns_beach",NPCSpawnEntries=((NPCsToSpawnStrings=("core:parasaur"))),NPCSpawnLimits=((NPCClassString="core:parasaur")))',
    'NPCReplacements=(FromClassName="core:raptor",ToClassName="core:grazer")',
    'NPCReplacements=(FromClassName="core:parasaur",ToClassName="")',
    "DinoSpawnWeightMultipliers=(DinoNameTag=Dodo,SpawnWeightMultiplier=2,OverrideSpawnLimitPercentage=True,SpawnLimitPercentage=0.3)",
    "DinoSpawnWeightMultipliers=(DinoNameTag=Missing,SpawnWeightMultiplier=9)",
  ]);
  // The parasaur's entry and limit went from the beach; the raptors came, as grazers, without the unknown species.
  expect(plain()).toEqual([
    [Array(5).fill("core:dodo"), [1, 0.7, 0.6, 0.25, 0.2], 0.85],
    [["core:pteranodon", "core:pteranodon"], [1, 0.5], 0.15],
    [["core:trike", "core:trike"], [1, 0.5], 0.1],
    [["core:carbonemys", "core:carbonemys"], [1, 0.45], 0.14],
    [Array(4).fill("core:kairuku"), [1, 1, .75, .4], .043],
    [["core:castoroides", "core:castoroides"], [1, .5], .06],
    [["core:dilophosaur"], [1], .055],
    [["core:dimetrodon"], [1], .028],
    [["core:baryonyx"], [1], .014],
    [["core:ichthyornis"], [1], .035],
    [["core:kaprosuchus"], [1], .009],
    [["core:karkinos"], [1], .003],
    [Array(5).fill("core:trilobite"), [1, 1, 1, 1, 1], 0.12],
    [["core:grazer", "core:grazer"], [1, 1], 0.1],
  ]);
  expect([...beach.limits].map(([kind, share]) => [reg.ids[kind], share])).toEqual([["core:dodo", 0.3], ["core:pteranodon", 0.25], ["core:trike", 0.2], ["core:carbonemys", 0.2], ["core:castoroides", .12], ["core:kairuku", .09], ["core:baryonyx", .04], ["core:trilobite", 0.15], ["core:grazer", 0.1]]);
  // The hunters' table is wholly the override's, offsets in metres.
  const hunters = made.tables.get(k("core:spawns_proving_hunters"))!;
  expect(plain(hunters)).toEqual([[["core:dodo", "core:dodo"], [1, 0.25], 2]]);
  expect(hunters.entries[0]!.offsets).toEqual([[0, 0], [3, -1.5]]);
  // The herd was all parasaurs, and none are spawned now.
  expect(made.tables.get(k("core:spawns_proving_herd"))!.entries).toEqual([]);
  expect(lists.missing.map((m) => m.name)).toEqual(["Missing_Character_BP_C"]);
  expect(made.passed).toEqual(['DinoSpawnWeightMultipliers: no creature here has the tag "missing"']);
});

test("a Tek replacement follows the Parasaur group and can be disabled alone", () => {
  const base = k("core:parasaur"), tek = k("core:tek_parasaur");
  const { beach } = tables([]);
  expect(beach.variants!.get(base)).toEqual([{ kind: tek, chance: .05 }]);
  const disabled = tables(['NPCReplacements=(FromClassName="core:tek_parasaur",ToClassName="")']).beach;
  expect(disabled.variants!.has(base)).toBe(false);
  expect(disabled.entries).toEqual(beach.entries);
  expect(reg.family[tek]).toBe(base);
  expect(reg.breedEgg[tek]).toBe(k("core:egg_tek_parasaur"));
  expect(reg.breedEgg[tek]).not.toBe(reg.breedEgg[base]);
});

test("wild Allosaurus trios wait for room to place both flanks", () => {
  const map = writeMap(flatMap(4, { regions: [
    { kind: "spawn", spawns: "core:spawns_jungle", count: 2, at: [2, 128], radius: .5 },
    { kind: "spawn", spawns: "core:spawns_jungle", count: 2, at: [128, 128], radius: .5 },
  ] }));
  const allo = k("core:allosaur"), jungle = k("core:spawns_jungle");
  const { made } = tables(["DinoSpawnWeightMultipliers=(DinoNameTag=Allo,SpawnWeightMultiplier=2)"]);
  const entry = made.tables.get(jungle)!.entries.find(e => e.kinds[0] === allo)!;
  expect(entry.kinds).toEqual([allo, allo, allo]);
  expect(entry.weight).toBeCloseTo(.018);
  const host = createHost(reg, { wild: true, map });
  try {
    const spawner = host.spawner!;
    spawner.retable(new Map([[jungle, { entries: [entry], limits: new Map() }]]));
    for (let i = 0; i < 6; i++) host.game.tick();
    expect(spawner.regions.map(r => r.count)).toEqual([0, 3]);
  } finally { host.shutdown(); }
});
