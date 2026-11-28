// Cast's mixes: which scenes each kind of place plays at each hour, by weight. The first mix that is for one of a spot's
// tags at the hour is its mix, so the more particular come first (shared/cast/mixes.ts).

import type { Mix } from "../../shared/cast/mixes.ts";

const NIGHT: [number, number][] = [[19, 24], [0, 5]];

export const MIXES: Mix[] = [
  {
    id: "cast:marina", name: "Marina", about: "A quay by deep water: a fisherman selling his catch off the boat, a jet ski pulled over, people strolling the waterfront.", for: ["marina"], hours: [[5, 21]],
    scenes: [
      { scene: "vessels:fisherman_catch", w: 3, library: true }, { scene: "vessels:jet_ski_check", w: 1, library: true },
      { scene: "cast:couple_stroll", w: 2 }, { scene: "cast:errand_walk", w: 1 }, { scene: "cast:meet_friend", w: 1 }, { scene: "cast:loiter", w: 1 },
    ],
  },
  {
    id: "cast:beach_party", name: "Beach party", about: "The beach after dark: a dancing crowd, friends grooving, now and then a flash mob.", for: ["beach"], hours: [[19, 24], [0, 3]],
    scenes: [
      { scene: "cast:beach_crowd", w: 5, choices: { vibe: "party" } }, { scene: "cast:group_hangout", w: 3, choices: { vibe: "dancing" } },
      { scene: "cast:flash_mob", w: 1 }, { scene: "cast:couple_stroll", w: 2 },
    ],
  },
  {
    id: "cast:beach_day", name: "Beach day", about: "A day at the beach: a lazy crowd sunning, couples strolling, joggers, friends, a food cart.", for: ["beach"], hours: [[7, 19]],
    scenes: [
      { scene: "cast:beach_crowd", w: 6, choices: { vibe: "lazy" } }, { scene: "cast:couple_stroll", w: 2 }, { scene: "cast:jog_by", w: 2 },
      { scene: "cast:group_hangout", w: 1 }, { scene: "cast:search_spot", w: 1 }, { scene: "cast:cart_queue", w: 1 },
      { scene: "vessels:sightseeing_flight", w: 0.4, library: true }, { scene: "vessels:jet_ski_check", w: 0.3, library: true },
    ],
  },
  {
    id: "cast:waterfront", name: "Waterfront", about: "Along the water by day: strollers and joggers, a jet ski pulled over, a fisherman in, now and then a sightseeing helicopter.", for: ["shore"], hours: [[6, 20]],
    scenes: [
      { scene: "cast:couple_stroll", w: 3 }, { scene: "cast:jog_by", w: 2 }, { scene: "cast:street_crowd", w: 1, choices: { vibe: "day" } },
      { scene: "vessels:jet_ski_check", w: 1, library: true }, { scene: "vessels:fisherman_catch", w: 0.7, library: true }, { scene: "vessels:sightseeing_flight", w: 0.4, library: true },
    ],
  },
  {
    id: "cast:market", name: "Market", about: "A cart's square in the day: lines at the carts, people browsing, errands, friends meeting, a courier riding in.", for: ["cart"], hours: [[8, 20]],
    scenes: [
      { scene: "cast:cart_queue", w: 5 }, { scene: "cast:street_crowd", w: 3, choices: { vibe: "shopping" } }, { scene: "cast:errand_walk", w: 2 },
      { scene: "cast:meet_friend", w: 1 }, { scene: "cast:search_spot", w: 1 }, { scene: "cast:guard_dodo", w: 0.6 },
      { scene: "riders:raptor_courier", w: 0.5, library: true },
    ],
  },
  {
    id: "cast:night_street", name: "Night street", about: "Streets after dark: people out for the night, dancing friends, a patrol, now and then trouble.", for: ["storefront", "corner", "sidewalk", "plaza", "landmark"], hours: NIGHT,
    scenes: [
      { scene: "cast:street_crowd", w: 4, choices: { vibe: "night" } }, { scene: "cast:group_hangout", w: 2, choices: { vibe: "dancing" } }, { scene: "cast:meet_friend", w: 2 },
      { scene: "cast:errand_walk", w: 1 }, { scene: "cast:cop_beat", w: 1 }, { scene: "cast:gang_standoff", w: 0.5 }, { scene: "cast:gang_chase", w: 0.2 },
      { scene: "cast:crew_raptors", w: 0.4 }, { scene: "cast:raptor_walk", w: 0.5 },
    ],
  },
  {
    id: "cast:street", name: "Street", about: "Streets by day: people about, errands, friends meeting, a stroll, a jogger, a patrol on foot or on a trike, a courier on a raptor.", for: ["storefront", "corner", "sidewalk", "plaza", "landmark"], hours: [[5, 19]],
    scenes: [
      { scene: "cast:street_crowd", w: 3, choices: { vibe: "day" } }, { scene: "cast:errand_walk", w: 4 }, { scene: "cast:meet_friend", w: 2 },
      { scene: "cast:couple_stroll", w: 1 }, { scene: "cast:jog_by", w: 1 }, { scene: "cast:cop_beat", w: 1 }, { scene: "cast:cart_queue", w: 1 },
      { scene: "cast:gang_standoff", w: 0.3 }, { scene: "cast:raptor_walk", w: 0.6 }, { scene: "cast:guard_dodo", w: 0.3 },
      { scene: "riders:mounted_patrol", w: 0.5, library: true }, { scene: "riders:raptor_courier", w: 0.4, library: true },
    ],
  },
  {
    id: "cast:edge", name: "Edge of town", about: "Open ground by day: a lumberjack felling, a miner at the rocks, a hunter on his round, a rancher after a stray, a jockey warming up, and the park's own strollers and joggers.", for: ["park"], hours: [[6, 19]],
    scenes: [
      { scene: "cast:felling", w: 2 }, { scene: "cast:wood_order", w: 0.7 }, { scene: "cast:quarry", w: 1.5 }, { scene: "cast:hunting", w: 1.5 },
      { scene: "cast:couple_stroll", w: 2 }, { scene: "cast:jog_by", w: 2 }, { scene: "cast:group_hangout", w: 1 }, { scene: "cast:search_spot", w: 0.5 },
      { scene: "riders:rancher_roundup", w: 0.8, library: true }, { scene: "riders:race_jockey", w: 0.4, library: true },
    ],
  },
  {
    id: "cast:park", name: "Park", about: "A park: couples, joggers, friends on the grass, someone looking for what they lost.", for: ["park"],
    scenes: [
      { scene: "cast:couple_stroll", w: 3 }, { scene: "cast:jog_by", w: 3 }, { scene: "cast:group_hangout", w: 2 }, { scene: "cast:search_spot", w: 1 }, { scene: "cast:meet_friend", w: 1 },
      { scene: "cast:raptor_walk", w: 1 },
    ],
  },
  {
    id: "cast:road", name: "Road", about: "Roads and lots: a pick-up, a fender bender, and rarely a drive-by.", for: ["road", "parking"],
    scenes: [{ scene: "cast:drive_to_meet", w: 2 }, { scene: "cast:fender_bender", w: 1 }, { scene: "cast:drive_by", w: 0.3 }],
  },
];
