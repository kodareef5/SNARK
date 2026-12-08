// ARK's per-level stat multipliers, in ARK's order of stats, and its difficulty.

import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EntityRecord } from "../../server/records.ts";
import { loadConfig } from "../../server/settings/config.ts";
import { ARK_STATS, MAP_DIFFICULTY, difficultyOf, wildLevel } from "../../server/settings/tune.ts";
import { STAT_HEALTH, STAT_MELEE, STAT_OXYGEN, STAT_SPEED, STAT_STAMINA, STAT_WEIGHT, statOf } from "../../server/survival.ts";
import type { SpeciesDef } from "../../shared/content/defs.ts";
import { Rng } from "../../shared/rng.ts";
import { STAT_COUNT, STAT_NAMES, TAMED_GAIN, WILD_STATS, breed, rollWild } from "../../shared/sim/genome.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { flatGround } from "../fixtures/arena.ts";
import { look } from "../kit/kit.ts";
import { Harness } from "../fixtures/net.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const id = (name: string): number => reg.index.get(`core:${name}`)!;

function rulesOf(server: string[] = [], mode: string[] = []) {
  const made = loadConfig({ gus: ["[ServerSettings]", ...server].join("\n"), game: ["[/script/shootergame.shootergamemode]", ...mode].join("\n") });
  expect([made.report.refused, made.report.unknown, made.report.waiting]).toEqual([[], [], []]);
  return made.rules;
}

/** A wild creature, a tamed one and ada, each with ten levels in health, stamina, oxygen, weight and melee. */
function served(mode: string[] = [], species = "parasaur", te = 1) {
  const h = new Harness({}, 1, 60, { dev: true, config: rulesOf([], mode) });
  const ada = h.join("ada");
  h.run(500);
  const me = h.host.records.byPid.get(h.client(ada)!.pid)!;
  const of = (e: number): EntityRecord => h.host.records.byPid.get(h.world.ents.pid[e]!)!;
  const g = flatGround(h, 30, 30);
  const wild = of(h.host.spawnCreature(`core:${species}`, g.x + 8, g.z + 15, 1));
  const tame = of(h.host.spawnCreature(`core:${species}`, g.x + 22, g.z + 15, 1));
  h.host.taming.give(tame, me, te);
  for (const s of [STAT_HEALTH, STAT_STAMINA, STAT_OXYGEN, STAT_WEIGHT, STAT_MELEE]) {
    wild.genome!.wild[s] = 10;
    tame.genome!.tamed[s] = 10;
    me.genome!.tamed[s] = 10;
  }
  for (const r of [wild, tame, me]) h.host.refreshBody(r);
  /** Uses the server's tuned registry. */
  const stat = (r: EntityRecord, s: number): number => statOf(h.world.reg, r, s, 0);
  return { h, ada, me, wild, tame, stat };
}

test("ARK's order of stats is not this engine's: its indexed settings are matched to ours by name", () => {
  // ARK's order: 0 health, 1 stamina, 2 torpidity, 3 oxygen, 4 food, 5 water, 6 temperature, 7 weight, 8 melee, 9 speed, 10 fortitude, 11 crafting.
  expect(ARK_STATS.map((name) => STAT_NAMES.indexOf(name))).toEqual([0, 1, 8, 2, 3, 4, 11, 5, 6, 7, 9, 10]);
  expect([...ARK_STATS].sort()).toEqual([...STAT_NAMES].sort());
  expect(TAMED_GAIN).toEqual({ health: 0.2, melee: 0.17 });
});

test("what a level is worth is the server's: a wild creature's, a tamed one's and a survivor's, each stat by its own number; and where a survivor's stats begin", () => {
  const plain = served();
  // At ARK's defaults content is as written. A parasaur's health starts at 200. Ten wild levels add 20% each and ten
  // tamed levels 5.4% each (27% times ARK's 0.2). Its melee gains 5% and 1.7% (10% times ARK's 0.17). Taming adds
  // 0.5 x 0.14 health, and melee's 0.5 x 0.14 and 0.4 x 0.44 at full effectiveness. A survivor's health starts at 100
  // and gains 10% a level, and her weight likewise.
  expect(plain.h.world.reg === plain.h.reg).toBe(true);
  const near = (v: number): number => Math.round(v * 1000) / 1000;
  const fresh = 200 + 0.5 * 0.14, bonus = (1 + 0.5 * 0.14) * (1 + 0.4 * 0.44);
  expect([plain.stat(plain.wild, STAT_HEALTH), plain.stat(plain.tame, STAT_HEALTH), plain.stat(plain.wild, STAT_MELEE), plain.stat(plain.tame, STAT_MELEE), plain.stat(plain.me, STAT_HEALTH), plain.stat(plain.me, STAT_WEIGHT)].map(near)).toEqual([600, near(fresh * 1.54), 1.5, near(bonus * 1.17), 200, 200]);

  const tuned = served([
    // Tamed levels: twice ARK's 0.2 in health (index 0) and three times its 0.17 in melee (index 8).
    "PerLevelStatsMultiplier_DinoTamed[0]=0.4",
    "PerLevelStatsMultiplier_DinoTamed[8]=0.51",
    // Wild levels: half in health, twice in oxygen (index 3).
    "PerLevelStatsMultiplier_DinoWild[0]=0.5",
    "PerLevelStatsMultiplier_DinoWild[3]=2",
    // Survivor levels: three times in health, twice in weight (index 7). ARK reads the 0 for stamina (index 1) as 1.
    "PerLevelStatsMultiplier_Player[0]=3",
    "PerLevelStatsMultiplier_Player[7]=2",
    "PerLevelStatsMultiplier_Player[1]=0",
    // Survivor base stats: twice the health, half the weight. Melee (index 8) starts at 100% regardless of the
    // setting, because ARK's own default for it is 0.
    "PlayerBaseStatMultipliers[0]=2",
    "PlayerBaseStatMultipliers[7]=0.5",
    "PlayerBaseStatMultipliers[8]=5",
  ]);
  const { stat } = tuned;
  // 0.4 is twice ARK's 0.2, so a tame's health gains 10.8% a level.
  expect(near(stat(tuned.tame, STAT_HEALTH))).toBe(near(fresh * (1 + 10 * 0.108)));
  expect(near((stat(tuned.tame, STAT_HEALTH) / fresh - 1) / (plain.stat(plain.tame, STAT_HEALTH) / fresh - 1))).toBe(2);
  expect(near(stat(tuned.tame, STAT_MELEE))).toBe(near(bonus * 1.51));
  // No setting names stamina, so it is unchanged.
  expect(stat(tuned.tame, STAT_STAMINA)).toBe(plain.stat(plain.tame, STAT_STAMINA));
  expect([stat(tuned.wild, STAT_HEALTH), stat(tuned.wild, STAT_OXYGEN) / plain.stat(plain.wild, STAT_OXYGEN), stat(tuned.wild, STAT_MELEE)].map(near)).toEqual([400, near((1 + 10 * 0.2) / (1 + 10 * 0.1)), 1.5]);
  // Her health is 200 * (1 + 10 * 0.3) and her weight 50 * (1 + 10 * 0.2). No creature setting reaches her.
  expect([stat(tuned.me, STAT_HEALTH), stat(tuned.me, STAT_WEIGHT), stat(tuned.me, STAT_STAMINA), stat(tuned.me, STAT_MELEE)].map(near)).toEqual([800, 150, plain.stat(plain.me, STAT_STAMINA), near(plain.stat(plain.me, STAT_MELEE))]);
  expect(near(tuned.me.vitals!.max[V_HEALTH]! / 1e6)).toBe(800);
  // Her client has the same tuned curves for its character sheet.
  const hers = (tuned.ada.registry.defs[id("survivor")] as SpeciesDef).stats!;
  const theirs = (tuned.h.world.reg.defs[id("survivor")] as SpeciesDef).stats!;
  expect([hers.health, hers.weight, tuned.ada.registry.hash]).toEqual([theirs.health, theirs.weight, tuned.h.world.reg.hash]);
  expect(hers.health!.map(near)).toEqual([200, 0, 0.3]);

  // ARK reads a per-level multiplier of 0 as 1. For a tame's health that is five times ARK's 0.2, so 27% a level.
  const zero = served(["PerLevelStatsMultiplier_DinoTamed[0]=0"]);
  expect(near(zero.stat(zero.tame, STAT_HEALTH))).toBe(near(fresh * (1 + 10 * 0.27)));
  expect(zero.stat(zero.me, STAT_HEALTH)).toBe(plain.stat(plain.me, STAT_HEALTH));
});

test("taming bonuses follow the _Add and _Affinity settings over ARK's defaults", () => {
  // A pteranodon tamed at 50%: melee Ta 0.65 and Tm 0.4, speed Ta 0.35, health Ta 0.5 and a tame's base health of 0.9.
  const plain = served([], "pteranodon", 0.5);
  const near = (v: number): number => Math.round(v * 1e6) / 1e6;
  const { stat, tame, wild, h } = plain;
  expect(near(stat(tame, STAT_MELEE))).toBe(near((1 + 0.65 * 0.14) * (1 + 0.5 * 0.4 * 0.44) * (1 + 10 * 0.01275)));
  expect(near(stat(tame, STAT_HEALTH))).toBe(near((210 * 0.9 + 0.5 * 0.14) * (1 + 10 * 0.03)));
  expect([stat(tame, STAT_SPEED), stat(wild, STAT_SPEED), near(stat(wild, STAT_HEALTH))]).toEqual([1.35, 1, 630]);
  expect(h.world.ents.speedQ[h.host.records.entOf.get(tame.pid)!]).toBe(1350);
  // Twice ARK's 0.14 and 0.44 in melee (index 8), and 2 in speed (index 9) where ARK's is 1.
  const tuned = served(["PerLevelStatsMultiplier_DinoTamed_Add[8]=0.28", "PerLevelStatsMultiplier_DinoTamed_Affinity[8]=0.88", "PerLevelStatsMultiplier_DinoTamed_Add[9]=2"], "pteranodon", 0.5);
  expect(near(tuned.stat(tuned.tame, STAT_MELEE))).toBe(near((1 + 0.65 * 0.28) * (1 + 0.5 * 0.4 * 0.88) * (1 + 10 * 0.01275)));
  expect([tuned.stat(tuned.tame, STAT_SPEED), near(tuned.stat(tuned.tame, STAT_HEALTH))]).toEqual([1.7, near(stat(tame, STAT_HEALTH))]);
  expect(tuned.h.world.ents.speedQ[tuned.h.host.records.entOf.get(tuned.tame.pid)!]).toBe(1700);
  // Her client compiles the same terms from the tuning it was sent.
  const ptera = id("pteranodon");
  expect([...tuned.ada.registry.tameTerms[ptera]!.add]).toEqual([...tuned.h.world.reg.tameTerms[ptera]!.add]);
  expect([...tuned.ada.registry.tameTerms[ptera]!.mult]).toEqual([...tuned.h.world.reg.tameTerms[ptera]!.mult]);
  plain.h.host.shutdown();
  tuned.h.host.shutdown();
});

test("setwild sets wild points on your own tame and refreshes its body", () => {
  const { h, ada, tame, wild, stat } = served();
  h.say(ada, "enablecheats");
  look(h, ada, h.host.records.entOf.get(tame.pid)!);
  // (200 x (1 + 40 x 0.2) + 0.5 x 0.14) x (1 + 10 x 0.054), at level 1 + 40 wild + 50 tamed points.
  expect(h.say(ada, "setwild health 40")).toEqual(["health: 40 wild points, value 2772.108, level 91"]);
  expect(tame.vitals!.max[V_HEALTH]! / 1e6).toBeCloseTo(stat(tame, STAT_HEALTH), 3);
  expect([h.say(ada, "setwild water 5"), h.say(ada, "setwild health 256"), h.say(ada, "setwild luck 5")].map((r) => r[0])).toEqual([
    "core:parasaur takes no wild points in water",
    "points must be a whole number from 0 to 255",
    `unknown stat; one of ${STAT_NAMES.join(", ")}`,
  ]);
  look(h, ada, h.host.records.entOf.get(wild.pid)!);
  expect(h.say(ada, "setwild health 40")).toEqual(["it is not yours"]);
  h.host.shutdown();
});

test("wild levels and mutations go only into stats the species has a curve for", () => {
  const civilian = reg.wildStats[id("civilian")]!;
  expect(civilian.map((s) => STAT_NAMES[s])).toEqual(["health", "stamina", "weight"]);
  expect(reg.wildStats[id("rex")]).toBe(WILD_STATS);
  const rng = new Rng(3);
  const [mother, father] = [rollWild(rng, 150, [0], civilian), rollWild(rng, 150, [0], civilian)];
  expect(mother.level).toBe(150);
  let mutated = 0;
  for (let i = 0; i < 2000; i++) {
    const child = breed(mother, father, 1, 2, rng, [0], civilian);
    for (let s = 0; s < STAT_COUNT; s++) {
      if (!civilian.includes(s)) expect([child.wild[s], child.mutated[s]]).toEqual([0, 0]);
      mutated += child.mutated[s]!;
    }
  }
  expect(mutated).toBeGreaterThan(0);
});

test("difficulty: what the server says outright, or its offset on the map's own; and the wild are found at one of thirty levels that size", () => {
  // ARK's formula, on a map with the difficulty of its later maps (5).
  expect(MAP_DIFFICULTY).toBe(5);
  expect([difficultyOf(rulesOf()), difficultyOf(rulesOf(["DifficultyOffset=0.2"])), difficultyOf(rulesOf(["DifficultyOffset=0"])), difficultyOf(rulesOf(["OverrideOfficialDifficulty=3", "DifficultyOffset=0.2"])), difficultyOf(rulesOf(["OverrideOfficialDifficulty=1"]))].map((d) => Math.round(d * 100) / 100)).toEqual([5, 1.4, 0.5, 3, 1]);
  expect([wildLevel(1, 5), wildLevel(30, 5), wildLevel(7, 1.4), wildLevel(1, 0.5), wildLevel(30, 1)]).toEqual([5, 150, 9, 1, 30]);
  const herd = (server: string[]): number[] => {
    const h = new Harness({}, 1, 60, { config: rulesOf(server), startingCreatures: 60 });
    const out: number[] = [];
    for (const r of h.host.records.byPid.values()) if (r.genome) out.push(r.genome.level);
    return out.sort((a, b) => a - b);
  };
  // At the default difficulty of 5, levels are multiples of 5 from 5 to 150, most of them low (tests/creatures/spawner.test.ts).
  const wild = herd([]);
  expect([wild.length, wild.every((l) => l % 5 === 0 && l >= 5 && l <= 150), wild[0]! <= 25, wild[59]! > 60, new Set(wild).size > 12]).toEqual([60, true, true, true, true]);
  const easy = herd(["OverrideOfficialDifficulty=1"]);
  expect([easy.every((l) => l >= 1 && l <= 30), easy[0]! <= 5, new Set(easy).size > 12]).toEqual([true, true, true]);
  // The same draws, five times the size.
  expect(wild).toEqual(easy.map((l) => l * 5));

  // Creatures already in the world keep their levels when the server restarts at a higher difficulty.
  const dir = mkdtempSync(join(tmpdir(), "snark-difficulty-"));
  const dbPath = join(dir, "world.db");
  let h = new Harness({}, 1, 60, { dbPath, config: rulesOf(["OverrideOfficialDifficulty=1"]), startingCreatures: 20 });
  const levels = (): number[] => [...h.host.records.byPid.values()].filter((r) => r.genome).map((r) => r.genome!.level).sort((a, b) => a - b);
  const was = levels();
  h.run(500);
  h.host.shutdown();
  h = new Harness({}, 1, 60, { dbPath, config: rulesOf(["OverrideOfficialDifficulty=5"]), startingCreatures: 20 });
  expect([levels(), was.length]).toEqual([was, 20]);
  h.host.shutdown();
  rmSync(dir, { recursive: true, force: true });
});
