// Pure functions of their inputs and a seeded Rng. Offspring inherit wild and mutated points, never tamed ones.
// Wild plus mutated points in one stat roll over past 255 as one byte, as in ARK.

import type { Rng } from "../rng.ts";

export const STAT_NAMES = ["health", "stamina", "oxygen", "food", "water", "weight", "melee", "speed", "torpidity", "fortitude", "crafting", "temperature"] as const;
export type StatName = (typeof STAT_NAMES)[number];
export const STAT_COUNT = STAT_NAMES.length;
const HEALTH = 0;
export const COLOR_REGIONS = 6;
export const POINT_CAP = 255;

/** Stats that wild levels can land in. Points in speed do nothing for a wild creature, as in the reference. */
export const WILD_STATS = [0, 1, 2, 3, 5, 6, 7];
/** Chance that offspring take the higher of the two parents' points in a stat. */
export const HIGHER_STAT_CHANCE = 0.55;
export const MUTATION_ROLLS = 3;
export const MUTATION_CHANCE = 0.025;
export const MUTATION_POINTS = 2;
export const MUTATION_LIMIT = 20;

/**
 * The gains are what a level is worth at the reference game's defaults. perTamed is the raw gain times TAMED_GAIN.
 * A server's settings scale each gain from there (shared/content/tuning.ts).
 */
export type StatCurve = readonly [base: number, perWild: number, perTamed: number];

/** The reference game's defaults of `PerLevelStatsMultiplier_DinoTamed`. Every other stat's is 1. */
export const TAMED_GAIN: Readonly<Partial<Record<StatName, number>>> = { health: 0.2, melee: 0.17 };
/** The reference game's defaults of `PerLevelStatsMultiplier_DinoTamed_Add` and `_Affinity` (TaM and TmM). Every other stat's is 1. */
export const TAMED_ADD: Readonly<Partial<Record<StatName, number>>> = { health: 0.14, melee: 0.14 };
export const TAMED_AFFINITY: Readonly<Partial<Record<StatName, number>>> = { health: 0.44, melee: 0.44 };
/** What full imprinting adds to a stat, as a share. Stamina, oxygen and the rest take none. */
export const IMPRINT_GAIN: Readonly<Partial<Record<StatName, number>>> = { health: 0.2, food: 0.2, water: 0.2, weight: 0.2, melee: 0.2, speed: 0.2, torpidity: 0.2 };

/**
 * A tamed species' terms of the stat formula, by stat, as the registry compiles them: Ta × TaM, Tm × TmM, the imprint
 * gain, and TBHM, the share of its base health a tame has.
 */
export interface TameTerms {
  readonly add: Float64Array;
  readonly mult: Float64Array;
  readonly imprint: Float64Array;
  readonly health: number;
}

export class Genome {
  readonly wild = new Uint8Array(STAT_COUNT);
  readonly mutated = new Uint8Array(STAT_COUNT);
  readonly tamed = new Uint8Array(STAT_COUNT);
  readonly colors = new Uint8Array(COLOR_REGIONS);
  /** Mutations in the mother's and the father's ancestry. */
  mutMat = 0;
  mutPat = 0;
  /** Persistent ids of the parents, 0 for a wild-born creature. */
  mother = 0;
  father = 0;
  female = false;

  get level(): number {
    let n = 1;
    for (let s = 0; s < STAT_COUNT; s++) n += points(this, s) + this.tamed[s]!;
    return n;
  }
}

/** A stat's wild and mutated points as ARK holds them: one byte, so 256 reads as 0. */
export function points(g: Genome, stat: number): number {
  return (g.wild[stat]! + g.mutated[stat]!) & 255;
}

/**
 * ARK's stat formula, V = (B × (1 + P × Iw) × TBHM × (1 + IB × 0.2) + Ta × TaM) × (1 + TE × Tm × TmM) × (1 + Ld × Id).
 * `tame` is null for a wild body; `te` is its taming effectiveness and `imprint` its imprinting, both 0 to 1.
 */
export function statValue(curve: StatCurve, g: Genome, stat: number, tame: TameTerms | null = null, te = 0, imprint = 0): number {
  let v = curve[0] * (1 + points(g, stat) * curve[1]);
  if (tame) {
    if (stat === HEALTH) v *= tame.health;
    v = (v * (1 + imprint * tame.imprint[stat]!) + tame.add[stat]!) * (1 + te * tame.mult[stat]!);
  }
  return v * (1 + g.tamed[stat]! * curve[2]);
}

/**
 * A species' colour set, as the registry compiles it. Region r's entries are start[r] up to start[r + 1]: the palette
 * colours it may take, and the sum of their weights so far. A region with no entries takes no colour.
 */
export interface ColorSet {
  readonly start: Uint32Array;
  readonly palette: Uint8Array;
  readonly upTo: Float64Array;
}

/** The colour region `r` takes at `draw`, which is uniform in [0, 1). 0, undyed, for a region that takes none. */
function colorAt(set: ColorSet, r: number, draw: number): number {
  let i = set.start[r]!;
  const last = set.start[r + 1]! - 1;
  if (last < i) return 0;
  const at = draw * set.upTo[last]!;
  while (i < last && set.upTo[i]! <= at) i++;
  return set.palette[i]!;
}

/**
 * Spreads level - 1 points at random over `stats`, a species' share of WILD_STATS. `colors` is a species' colour set, or
 * one list that every region draws from evenly. Either way each region takes one draw.
 */
export function rollWild(rng: Rng, level: number, colors: readonly number[] | ColorSet, stats: readonly number[] = WILD_STATS): Genome {
  const g = new Genome();
  for (let n = level - 1; n > 0; n--) {
    g.wild[stats[rng.int(stats.length)]!]!++;
  }
  for (let r = 0; r < COLOR_REGIONS; r++) g.colors[r] = "upTo" in colors ? colorAt(colors, r, rng.float()) : colors[rng.int(colors.length)]!;
  g.female = rng.int(2) === 0;
  return g;
}

/** Returns false at the cap: points an owner spends do not roll over. */
export function spendPoint(g: Genome, stat: number): boolean {
  if (g.tamed[stat]! >= POINT_CAP) return false;
  g.tamed[stat]!++;
  return true;
}

/** `mutationColors` is the set of palette indices a mutation may pick, and `stats` the stats it may land in. */
export function breed(mother: Genome, father: Genome, motherPid: number, fatherPid: number, rng: Rng, mutationColors: readonly number[], stats: readonly number[] = WILD_STATS): Genome {
  const child = new Genome();
  child.mother = motherPid;
  child.father = fatherPid;
  child.female = rng.int(2) === 0;

  // Each stat comes whole from one parent, wild points and mutated points together.
  for (let s = 0; s < STAT_COUNT; s++) {
    const m = points(mother, s);
    const f = points(father, s);
    const takeHigher = rng.float() < HIGHER_STAT_CHANCE;
    const fromMother = m === f ? rng.int(2) === 0 : m > f === takeHigher;
    const src = fromMother ? mother : father;
    child.wild[s] = src.wild[s]!;
    child.mutated[s] = src.mutated[s]!;
  }
  for (let r = 0; r < COLOR_REGIONS; r++) child.colors[r] = (rng.int(2) === 0 ? mother : father).colors[r]!;

  child.mutMat = mother.mutMat + mother.mutPat;
  child.mutPat = father.mutMat + father.mutPat;
  for (let roll = 0; roll < MUTATION_ROLLS; roll++) {
    // Draw everything first so the random stream does not depend on outcomes.
    const strongerDraw = rng.float();
    const tieDraw = rng.int(2);
    const stat = stats[rng.int(stats.length)]!;
    const region = rng.int(COLOR_REGIONS);
    const color = mutationColors[rng.int(mutationColors.length)]!;
    const hit = rng.float() < MUTATION_CHANCE;
    // The source is the parent stronger in that stat with probability HIGHER_STAT_CHANCE.
    const m = points(mother, stat);
    const f = points(father, stat);
    const fromMother = m === f ? tieDraw === 0 : m > f === strongerDraw < HIGHER_STAT_CHANCE;
    const source = fromMother ? mother : father;
    if (!hit || source.mutMat + source.mutPat >= MUTATION_LIMIT) continue;
    // Past 255 the stat rolls over.
    child.mutated[stat]! += MUTATION_POINTS;
    child.colors[region] = color;
    if (fromMother) child.mutMat++;
    else child.mutPat++;
  }
  return child;
}
