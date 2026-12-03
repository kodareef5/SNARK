// The median metres across one UV tile on each rock's finest mesh, before instance scaling.
const METRES: Readonly<Record<string, number>> = {
  "metal_rock_1": 5.888,
  "metal_rock_1_depleted": 4.790,
  "metal_rock_2": 5.327,
  "metal_rock_2_depleted": 4.403,
  "metal_rock_3": 4.905,
  "metal_rock_3_depleted": 4.485,
  "rock_1": 5.238,
  "rock_1_depleted": 4.336,
  "rock_2": 5.446,
  "rock_2_depleted": 4.157,
  "rock_3": 5.370,
  "rock_3_depleted": 4.575,
  "rock_4": 5.530,
  "rock_4_depleted": 4.885,
  "rock_5": 4.218,
  "rock_5_depleted": 4.133,
  "rock_6": 5.774,
  "rock_6_depleted": 4.077,
  "rubble_1": 7.130,
  "rubble_1_depleted": 4.881,
  "rubble_2": 4.537,
  "rubble_2_depleted": 3.534,
  "rubble_3": 6.395,
  "rubble_3_depleted": 4.717,
  "rubble_4": 5.098,
  "rubble_4_depleted": 4.250,
  "rubble_5": 6.183,
  "rubble_5_depleted": 3.912,
  "rubble_6": 5.459,
  "rubble_6_depleted": 4.270,
  "rubble_7": 9.713,
  "rubble_7_depleted": 4.063,
  "rubble_8": 3.459,
  "rubble_8_depleted": 2.951,
};

/** The metre scale of the detail on an authored rock material. */
export function rockGrainMetres(id: string): number {
  return METRES[id.slice("core:rocks/".length)] ?? 1;
}
