// What the first frame knows of damage numbers (damage-numbers.ts, which comes with the effects): their kinds and life.

export const DAMAGE_BODY = 0;
export const DAMAGE_HEAD = 1;
export const DAMAGE_KILL = 2;
/** Soaked by a shield or armour. */
export const DAMAGE_BLOCKED = 3;
/** A number's life in milliseconds. */
export const LIFE_MS = 1300;

/** Where a hit's number goes: the damage numbers, or what keeps hits for them until their code comes. */
export interface DamageSink {
  hit(x: number, y: number, z: number, damage: number, kind: number, now: number): void;
}
