/** Each pair stands at ±halfSpan in chassis space. Width is the visible part of one lens. */
export type RoadLampPair = readonly [halfSpan: number, y: number, z: number, width: number];

export interface RoadLampLayout {
  head: RoadLampPair;
  tail: RoadLampPair;
  reverse: RoadLampPair;
}

// The points lie on the fitted glass, or on the rear crossmember for a truck with bare rails.
export const ROAD_LAMPS: Readonly<Record<string, RoadLampLayout | undefined>> = {
  "core:compact": { head: [.57, .62, 1.971, .27], tail: [.60, .77, -1.996, .35], reverse: [.34, .77, -1.996, .09] },
  "core:fastback": { head: [.65, .73, 1.768, .19], tail: [.61, .64, -1.924, .23], reverse: [.31, .629, -1.977, .09] },
  "core:veloce": { head: [.68, .523, 2.03, .24], tail: [.63, .62, -2.173, .30], reverse: [.49, .60, -2.193, .075] },
  "core:berlinetta": { head: [.72, .501, 2.01, .24], tail: [.64, .62, -2.154, .25], reverse: [.52, .622, -2.179, .075] },
  "core:zephyr": { head: [.68, .423, 2.04, .23], tail: [.63, .77, -2.106, .30], reverse: [.42, .77, -2.158, .075] },
  "core:concept003": { head: [.82, .704, 2.338, .26], tail: [.83, 1.062, -1.968, .30], reverse: [.56, 1.058, -1.993, .09] },
  "core:panel_van": { head: [.60, .88, 2.772, .29], tail: [.80, 1.25, -2.739, .12], reverse: [.80, .981, -2.742, .085] },
  "core:caravan": { head: [.60, .72, 2.395, .29], tail: [.71, 1.10, -2.441, .22], reverse: [.64, 1.063, -2.473, .08] },
  "core:patrol_sedan": { head: [.79, .748, 2.371, .14], tail: [.70, .775, -2.526, .36], reverse: [.45, .76, -2.568, .075] },
  "core:patrol_jeep": { head: [.566, 1.018, 2.202, .19], tail: [.713, 1.08, -2.167, .13], reverse: [.713, .972, -2.164, .11] },
  "core:taxi": { head: [.53, .61, 2.342, .21], tail: [.61, .716, -2.311, .17], reverse: [.48, .716, -2.308, .065] },
  "core:muscle_car": { head: [.57, .61, 2.329, .14], tail: [.57, .75, -2.313, .26], reverse: [.30, .75, -2.313, .10] },
  "core:monster_truck": { head: [.57, 1.626, 2.131, .27], tail: [.67, 1.63, -2.151, .13], reverse: [.59, 1.63, -2.149, .07] },
  "core:bus": { head: [.93, 1.067, 5.289, .29], tail: [.84, 1.19, -5.501, .18], reverse: [.66, 1.19, -5.501, .10] },
  "core:semi": { head: [1.024, 1.107, 3.888, .15], tail: [.36, .94, -3.905, .085], reverse: [.29, .94, -3.905, .065] },
  "core:tanker": { head: [.82, 1.22, 4.416, .26], tail: [.90, .61, -4.582, .17], reverse: [.70, .60, -4.571, .10] },
};
