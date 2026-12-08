// ARK's per-level stat multipliers, in ARK's order of stats, and its difficulty.

import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IMPRINT } from "../../server/imprint.ts";
import type { EntityRecord } from "../../server/records.ts";
import { loadConfig } from "../../server/settings/config.ts";
import { ARK_STATS, MAP_DIFFICULTY, difficultyOf, wildLevel } from "../../server/settings/tune.ts";
import { STAT_FOOD, STAT_HEALTH, STAT_MELEE, STAT_OXYGEN, STAT_SPEED, STAT_STAMINA, STAT_WEIGHT, statOf } from "../../server/survival.ts";
import type { SpeciesDef } from "../../shared/content/defs.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { Rng } from "../../shared/rng.ts";
import { Genome, STAT_COUNT, STAT_NAMES, TAMED_ADD, TAMED_AFFINITY, TAMED_GAIN, WILD_STATS, breed, rollWild, type StatName } from "../../shared/sim/genome.ts";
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

test("a tame's stats follow ARK's formula with TE, Ta, Tm and TBHM", () => {
  // V = (B x (1 + Lw x Iw) x TBHM + Ta x TaM) x (1 + TE x Tm x TmM) x (1 + Ld x Id). Ta and Tm count only above 0.
  // A pteranodon's [Ta, Tm, TaM, TmM, TBHM], with ARK's default TaM and TmM: 0.14 and 0.44 for health and melee.
  const ptera = id("pteranodon");
  const curves = (reg.defs[ptera] as SpeciesDef).stats!;
  const terms = { health: [0.5, 0, 0.14, 0.44, 0.9], stamina: [0, 0, 1, 1, 1], food: [0, 0.15, 1, 1, 1], melee: [0.65, 0.4, 0.14, 0.44, 1], speed: [0.35, 0, 1, 1, 1] } as const;
  for (const [lw, ld] of [[0, 0], [10, 5], [40, 30]] as const) {
    const g = new Genome();
    g.wild.fill(lw);
    g.tamed.fill(ld);
    for (const te of [0, 0.5, 1]) {
      for (const [name, [ta, tm, taM, tmM, tbhm]] of Object.entries(terms)) {
        const s = STAT_NAMES.indexOf(name as StatName);
        const [b, iw, d] = curves[name as StatName]!;
        const tamed = (b * (1 + lw * iw) * tbhm + (ta > 0 ? ta * taM : 0)) * (1 + (tm > 0 ? te * tm * tmM : 0)) * (1 + ld * d);
        expect(statOf(reg, { kind: ptera, genome: g, team: 1, te }, s, 0)).toBeCloseTo(tamed, 9);
        // A wild one of the same points has none of it.
        expect(statOf(reg, { kind: ptera, genome: g, team: 0, te }, s, 0)).toBeCloseTo(b * (1 + lw * iw) * (1 + ld * d), 9);
      }
    }
  }
  // At 40 wild and 30 tamed points in each stat, tamed at 100%.
  const g = new Genome();
  g.wild.fill(40);
  g.tamed.fill(30);
  const at = (s: number) => Math.round(statOf(reg, { kind: ptera, genome: g, team: 1, te: 1 }, s, 0) * 1e6) / 1e6;
  expect([at(STAT_HEALTH), at(STAT_MELEE), at(STAT_FOOD)]).toEqual([3232.033, 5.02541, 27600]);
});

/**
 * ARK's [B, Iw, Id, Ta, Tm] for each stat and its TBHM, from ARK Smart Breeding's ASE values as the species audit has
 * them. Ours is [B, Iw, Id x ARK's PerLevelStatsMultiplier_DinoTamed]. A flyer takes no tamed speed levels on ASE. The
 * brachio's curves are our own; only its Ta and Tm are the Brontosaurus's.
 */
const ARK_SPECIES: Record<string, { tbhm: number; own?: true; stats: Partial<Record<StatName, readonly [number, number, number, number, number]>> }> = {
  dodo: { tbhm: 1, stats: { health: [40, 0.2, 0.27, 0.5, 0], stamina: [100, 0.1, 0.1, 0, 0], oxygen: [150, 0.1, 0.1, 0, 0], food: [450, 0.1, 0.1, 0, 0.15], weight: [50, 0.02, 0.04, 0, 0], melee: [1, 0.05, 0.1, 1, 0.4], speed: [1, 0, 0.01, 2, 0], torpidity: [30, 0.06, 0, 0.5, 0] } },
  raptor: { tbhm: 1, stats: { health: [200, 0.2, 0.27, 0.5, 0], stamina: [150, 0.1, 0.1, 0, 0], oxygen: [150, 0.1, 0.1, 0, 0], food: [1200, 0.1, 0.1, 0, 0], weight: [140, 0.02, 0.04, 0, 0], melee: [1, 0.05, 0.1, 0.5, 0.4], speed: [1, 0, 0.015, 0.2, 0], torpidity: [180, 0.06, 0, 0.5, 0] } },
  rex: { tbhm: 1, stats: { health: [1100, 0.2, 0.27, 0.5, 0], stamina: [420, 0.1, 0.1, 0, 0], oxygen: [150, 0.1, 0.1, 0, 0], food: [3000, 0.1, 0.1, 0, 0], weight: [500, 0.02, 0.04, 0, 0], melee: [1, 0.05, 0.1, 0.5, 0.4], speed: [1, 0, 0.01, 0, 0], torpidity: [1550, 0.06, 0, 0.5, 0] } },
  trike: { tbhm: 1, stats: { health: [375, 0.2, 0.27, 0.5, 0], stamina: [150, 0.1, 0.1, 0, 0], oxygen: [150, 0.1, 0.1, 0, 0], food: [3000, 0.1, 0.1, 0, 0], weight: [365, 0.02, 0.04, 0, 0], melee: [1, 0.05, 0.1, 0.5, 0.4], speed: [1, 0, 0.015, 1.2, 0], torpidity: [250, 0.06, 0, 0.5, 0] } },
  stego: { tbhm: 1, stats: { health: [650, 0.2, 0.27, 0.5, 0], stamina: [300, 0.1, 0.1, 0, 0], oxygen: [150, 0.1, 0.1, 0, 0], food: [6000, 0.1, 0.1, 0, 0], weight: [500, 0.02, 0.04, 0, 0], melee: [1, 0.05, 0.1, 0.5, 0.4], speed: [1, 0, 0.02, 0.964, 0], torpidity: [500, 0.06, 0, 0.5, 0] } },
  parasaur: { tbhm: 1, stats: { health: [200, 0.2, 0.27, 0.5, 0], stamina: [450, 0.1, 0.1, 0, 0], oxygen: [150, 0.1, 0.1, 0, 0], food: [1500, 0.1, 0.1, 0, 0], weight: [480, 0.02, 0.04, 0, 0], melee: [1, 0.05, 0.1, 0.5, 0.4], speed: [1, 0, 0.01, 0.67, 0], torpidity: [150, 0.06, 0, 0.5, 0] } },
  brachio: { tbhm: 0.9, own: true, stats: { health: [2070, 0.2, 0.1254, 0.5, 0], stamina: [240, 0.1, 0.1, 0, 0], oxygen: [150, 0.1, 0.1, 0, 0], food: [10000, 0.1, 0.1, 0, 0], weight: [1600, 0.02, 0.04, 0, 0], melee: [1, 0.05, 0.1, 0.5, 0.4], speed: [1, 0, 0.02, 0, 0], torpidity: [2000, 0.06, 0, 0.5, 0] } },
  pteranodon: { tbhm: 0.9, stats: { health: [210, 0.2, 0.15, 0.5, 0], stamina: [150, 0.05, 0.04, 0, 0], oxygen: [150, 0.1, 0.1, 0, 0], food: [1200, 0.1, 0.1, 0, 0.15], weight: [120, 0.02, 0.03, 0, 0], melee: [1, 0.05, 0.075, 0.65, 0.4], speed: [1, 0, 0.02, 0.35, 0], torpidity: [120, 0.06, 0, 0.5, 0] } },
  carbonemys: { tbhm: 0.9, stats: { health: [700, 0.2, 0.27, 0.5, 0], stamina: [200, 0.1, 0.1, 0, 0], oxygen: [150, 0.1, 0.1, 0, 0], food: [3000, 0.1, 0.1, 0, 0], weight: [270, 0.02, 0.04, 0, 0], melee: [1, 0.05, 0.1, 0.5, 0.4], speed: [1, 0, 0.01, 0.7, 0], torpidity: [275, 0.06, 0, 0.5, 0] } },
  spino: { tbhm: 1, stats: { health: [700, 0.2, 0.27, 0.5, 0], stamina: [350, 0.1, 0.1, 0, 0], oxygen: [650, 0.1, 0.1, 0, 0], food: [2600, 0.1, 0.1, 0, 0], weight: [350, 0.02, 0.04, 0, 0], melee: [1, 0.05, 0.1, 0.5, 0.4], speed: [1, 0, 0.01, 0, 0], torpidity: [850, 0.06, 0, 0.5, 0] } },
  trilobite: { tbhm: 1, stats: { health: [160, 0.2, 0.27, 0.5, 0], stamina: [100, 0.1, 0.1, 0, 0], oxygen: [150, 0.1, 0.1, 0, 0], food: [450, 0.1, 0.1, 0, 0], weight: [150, 0.02, 0.04, 0, 0], melee: [1, 0.05, 0.1, 0.5, 0.4], speed: [1, 0, 0.01, 0, 0], torpidity: [50, 0.06, 0, 0.5, 0] } },
  tek_parasaur: { tbhm: 1, stats: { health: [200, 0.2, 0.27, 0.5, 0], stamina: [450, 0.1, 0.1, 0, 0], oxygen: [150, 0.1, 0.1, 0, 0], food: [1500, 0.1, 0.1, 0, 0], weight: [480, 0.02, 0.04, 0, 0], melee: [1, 0.05, 0.1, 0.5, 0.4], speed: [1, 0, 0.01, 0.67, 0], torpidity: [150, 0.06, 0, 0.5, 0] } },
  tek_stego: { tbhm: 1, stats: { health: [650, 0.2, 0.27, 0.5, 0], stamina: [300, 0.1, 0.1, 0, 0], oxygen: [150, 0.1, 0.1, 0, 0], food: [6000, 0.1, 0.1, 0, 0], weight: [500, 0.02, 0.04, 0, 0], melee: [1, 0.05, 0.1, 0.5, 0.4], speed: [1, 0, 0.02, 0.964, 0], torpidity: [500, 0.06, 0, 0.5, 0] } },
  tek_trike: { tbhm: 1, stats: { health: [375, 0.2, 0.27, 0.5, 0], stamina: [150, 0.1, 0.1, 0, 0], oxygen: [150, 0.1, 0.1, 0, 0], food: [3000, 0.1, 0.1, 0, 0], weight: [365, 0.02, 0.04, 0, 0], melee: [1, 0.05, 0.1, 0.5, 0.4], speed: [1, 0, 0.015, 1.2, 0], torpidity: [250, 0.06, 0, 0.5, 0] } },
  // ARK's Ankylosaurus: ASB has no Tek Ankylosaurus.
  tek_anky: { tbhm: 1, stats: { health: [700, 0.2, 0.27, 0.5, 0], stamina: [175, 0.1, 0.1, 0, 0], oxygen: [150, 0.1, 0.1, 0, 0], food: [3000, 0.1, 0.1, 0, 0.15], weight: [250, 0.02, 0.04, 0, 0], melee: [1, 0.05, 0.1, 1, 0.4], speed: [1, 0, 0.02, 0.35, 0], torpidity: [420, 0.06, 0, 0.5, 0] } },
};

test("every ARK-modelled species has ARK's curves and taming bonuses", () => {
  const near = (v: number): number => Math.round(v * 1e9) / 1e9;
  for (const [name, ark] of Object.entries(ARK_SPECIES)) {
    const kind = id(name);
    const def = reg.defs[kind] as SpeciesDef;
    const flyer = def.fly !== undefined;
    const stats = Object.entries(ark.stats) as [StatName, readonly [number, number, number, number, number]][];
    const curves = Object.fromEntries(stats.map(([s, [b, iw, d]]) => [s, [b, iw, s === "speed" && flyer ? 0 : near(d * (TAMED_GAIN[s as keyof typeof TAMED_GAIN] ?? 1))]]));
    const bonus = Object.fromEntries(stats.filter(([, [, , , ta, tm]]) => ta > 0 || tm > 0).map(([s, [, , , ta, tm]]) => [s, [ta, tm]]));
    if (!ark.own) {
      const ours = Object.fromEntries(Object.entries(def.stats!).map(([s, c]) => [s, c!.map(near)]));
      expect([name, ours]).toEqual([name, curves]);
      expect([name, def.tamedHealth ?? 1]).toEqual([name, ark.tbhm]);
    }
    expect([name, def.tameBonus ?? {}]).toEqual([name, bonus]);
    // The registry compiles them with ARK's default TaM and TmM.
    const terms = reg.tameTerms[kind]!;
    for (const [s, [, , , ta, tm]] of stats) {
      const i = STAT_NAMES.indexOf(s);
      expect([name, s, near(terms.add[i]!), near(terms.mult[i]!)]).toEqual([name, s, near(ta * (TAMED_ADD[s as keyof typeof TAMED_ADD] ?? 1)), near(tm * (TAMED_AFFINITY[s as keyof typeof TAMED_AFFINITY] ?? 1))]);
    }
    expect([name, terms.health]).toEqual([name, ark.own ? 1 : ark.tbhm]);
  }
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

test("imprinting adds a fifth of a tame's base in the stats ARK lets it, but no speed to a flyer; its setting scales that", () => {
  // V = (B x (1 + Lw x Iw) x TBHM x (1 + IB x 0.2 x IBM) + Ta x TaM) x (1 + TE x Tm x TmM) x (1 + Ld x Id).
  const near = (v: number): number => Math.round(v * 1000) / 1000;
  const imprint = (h: Harness, r: EntityRecord, q: number): void => {
    r.own(IMPRINT).quality = q;
    h.host.refreshBody(r);
  };
  const para = served();
  const others = (): number[] => [STAT_STAMINA, STAT_OXYGEN, STAT_SPEED].map((s) => para.stat(para.tame, s));
  const was = others();
  imprint(para.h, para.tame, 1);
  expect(near(para.stat(para.tame, STAT_HEALTH))).toBe(near((200 * 1.2 + 0.5 * 0.14) * 1.54));
  expect(para.tame.vitals!.max[V_HEALTH]! / 1e6).toBeCloseTo(para.stat(para.tame, STAT_HEALTH), 3);
  const now = others();
  expect(now.slice(0, 2)).toEqual(was.slice(0, 2));
  expect(now[2]).toBeGreaterThan(was[2]!);
  // A pteranodon tamed at 50% gains health but keeps its speed of 1.35.
  const ptera = served([], "pteranodon", 0.5);
  imprint(ptera.h, ptera.tame, 1);
  expect([ptera.stat(ptera.tame, STAT_SPEED), near(ptera.stat(ptera.tame, STAT_HEALTH))]).toEqual([1.35, near((210 * 0.9 * 1.2 + 0.5 * 0.14) * (1 + 10 * 0.03))]);
  expect(ptera.h.world.ents.speedQ[ptera.h.host.records.entOf.get(ptera.tame.pid)!]).toBe(1350);
  // Twice the scale, half the imprinting: the same health as full imprinting at 1.
  const doubled = served(["BabyImprintingStatScaleMultiplier=2"]);
  imprint(doubled.h, doubled.tame, 0.5);
  expect(near(doubled.stat(doubled.tame, STAT_HEALTH))).toBe(near((200 * 1.2 + 0.5 * 0.14) * 1.54));
  for (const s of [para, ptera, doubled]) s.h.host.shutdown();
});

test("a tame its imprinter rides deals 30% more damage and takes 30% less at full imprinting, unless the server turns it off", () => {
  const { h, ada, me, tame } = served();
  const c = h.client(ada)!;
  const e = h.host.records.entOf.get(tame.pid)!;
  h.host.creatures.mind.stay(e, 0xffffffff);
  tame.saddle = id("saddle_parasaur");
  Object.assign(tame.own(IMPRINT), { quality: 1, by: me.pid });
  h.host.refreshBody(tame);
  h.say(ada, "enablecheats");
  h.say(ada, `tp ${h.world.ents.x[e]!.toFixed(3)} ${(h.world.ents.z[e]! - 3).toFixed(3)}`);
  h.run(300);
  const combat = h.host.combat;
  const mods = (): number[] => [combat.damageModifier!(tame), combat.resistanceModifier!(tame)];
  const plain = mods();
  expect(h.host.riding.mount(c, e)).toBe(RESULT_OK);
  h.run(500);
  expect(h.host.riding.riderOf(e)).toBe(me);
  expect(mods()).toEqual([plain[0]! * 1.3, plain[1]! * 0.7]);
  // Half imprinted, half the bonus; imprinted by someone else, none.
  tame.own(IMPRINT).quality = 0.5;
  expect(mods()).toEqual([plain[0]! * 1.15, plain[1]! * 0.85]);
  tame.own(IMPRINT).by = me.pid + 1;
  expect(mods()).toEqual(plain);
  tame.own(IMPRINT).by = me.pid;
  expect(h.host.setSetting("DisableImprintDinoBuff", "true")).toBe("");
  expect(mods()).toEqual(plain);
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
