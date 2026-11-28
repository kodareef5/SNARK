// Animals as roles: the archetype every animal of a creature role is made from (its species set by the role), the names
// pets go by, how a tame one and a wild one answer what players do, and small scenes with an animal in them for the
// density mixes: a raptor on its walk, a vendor's guard dodo, a crew's two raptors.

import { BEAST_TEMPLATE, PET_REACTIONS, WILD_REACTIONS, type Archetype, type Look, type ReactionTable, type Scene } from "../../shared/cast/catalogue.ts";

const FOLK = ["cast:pedestrian", "cast:worker", "cast:tourist"];

export const BEAST_LOOKS: Look[] = [
  { id: "cast:beast", mesh: "core:creature", wear: [], placeholder: true, note: "an animal of its species, in its own colours; a collar or a tag once creatures can wear one" },
];

export const BEAST_ARCHETYPES: Archetype[] = [
  {
    id: BEAST_TEMPLATE, name: "Animal", tier: "extra", species: "core:dodo", temper: "flees", looks: ["cast:beast"], names: "pets", lines: {}, reactions: PET_REACTIONS,
    wants: ["a full bowl", "a warm spot"], struggles: ["strangers", "loud bangs"], hopes: ["a long walk"],
  },
];

export const BEAST_NAMES: Record<string, string[]> = {
  pets: ["Biscuit", "Pickles", "Noodle", "Mango", "Bean", "Ziggy", "Pepper", "Taco", "Waffles", "Kiwi", "Bruno", "Lola", "Chico", "Peaches", "Tank", "Princess"],
};

export const BEAST_REACTIONS: ReactionTable[] = [
  {
    // A tame animal: it calls at a pest, runs to its owner at trouble, and goes for whoever strikes it where its scene
    // lets it (else it runs to its owner too).
    id: PET_REACTIONS,
    rows: [
      { on: "attacked", do: "fight" },
      { on: "harassed", do: "sound" },
      { on: "bumped", do: "sound", chance: 0.5 },
      { on: "gunshot", do: "heel" },
      { on: "fight", do: "heel" },
      { on: "danger", do: "heel" },
      { on: "stare", do: "sound", chance: 0.3 },
      { on: "stare", do: "glance" },
      { on: "near", do: "glance", chance: 0.5 },
      { on: "wave", do: "glance" },
      { on: "talk", do: "glance" },
    ],
  },
  {
    // A wild one in manner: it keeps away from people and runs from trouble.
    id: WILD_REACTIONS,
    rows: [
      { on: "attacked", do: "flee" },
      { on: "harassed", do: "flee" },
      { on: "gunshot", do: "flee" },
      { on: "fight", do: "flee" },
      { on: "danger", do: "flee" },
      { on: "bumped", do: "step_aside" },
      { on: "near", do: "step_aside" },
      { on: "stare", do: "glance" },
    ],
  },
];

export const BEAST_SCENES: Scene[] = [
  {
    id: "cast:raptor_walk", name: "Walking the raptor", about: "Someone walks a young raptor on its evening round: it keeps at their heel, stops when they stop, and calls at anyone who stares.",
    roles: [
      { role: "walker", archetypes: FOLK, count: [1, 1] },
      { role: "pet", archetypes: [], creature: { species: ["core:raptor"], level: [2, 6], owner: "walker" }, count: [1, 1] },
    ],
    place: { tags: ["sidewalk", "park", "plaza"] },
    script: {
      walker: [{ do: "goto", to: "place", pace: "stroll" }, { do: "emote", emote: "phone", s: [8, 14] }, { do: "wait", s: [4, 8] }, { do: "leave", pace: "stroll" }],
      pet: [{ do: "follow", whom: { role: "walker" }, keep: 1.5, until: [40, 70] }, { do: "leave", pace: "walk" }],
    },
    tags: ["calm"], needs: ["walk", "emote", "follow", "creature"], weight: 1, cooldown: 300, most: 300,
  },
  {
    id: "cast:guard_dodo", name: "The guard dodo", about: "A vendor sets up with a dodo that guards the stall: it squawks and charges at anyone who comes close, and the vendor apologises for it.",
    roles: [
      { role: "vendor", archetypes: ["cast:vendor"], count: [1, 1] },
      { role: "dodo", archetypes: [], creature: { species: ["core:dodo"], level: [3, 10], owner: "vendor", name: "Sergeant" }, count: [1, 1] },
    ],
    place: { tags: ["cart", "storefront"] },
    lines: { sorry: ["Sorry! He's protective.", "Sergeant, no! Sorry, sorry.", "He doesn't bite. Much."] },
    script: {
      vendor: [{ do: "goto", to: "place" }, { do: "say", line: "sell" }, { do: "wait", s: [20, 30] }, { do: "say", line: "sorry" }, { do: "wait", s: [30, 60] }, { do: "say", line: "sell" }, { do: "wait", s: [20, 40] }, { do: "leave", pace: "walk" }],
      dodo: [{ do: "follow", whom: { role: "vendor" }, keep: 1.5, until: [8, 12] }, { do: "guard", at: { role: "vendor" }, r: 4, s: [80, 130] }, { do: "sound" }, { do: "leave", pace: "walk" }],
    },
    tags: ["comic", "busy"], tone: ["comic"], needs: ["walk", "speech", "follow", "creature"], weight: 1, cooldown: 600, most: 360,
  },
  {
    id: "cast:crew_raptors", name: "The crew's raptors", about: "Two of a crew stand their corner with a pair of raptors at their heels; the raptors call at whoever stares, and come back to the crew at any trouble.",
    roles: [
      { role: "crew", archetypes: ["cast:gang_red"], count: [2, 2] },
      { role: "raptors", archetypes: [], creature: { species: ["core:raptor"], level: [8, 16], owner: "crew" }, count: [2, 2] },
    ],
    place: { tags: ["corner", "sidewalk"] },
    script: {
      crew: [{ do: "goto", to: "slot", pace: "walk" }, { do: "emote", emote: "cross_arms", s: [30, 50] }, { do: "say", line: "warn" }, { do: "emote", emote: "watching_you", s: [20, 40] }, { do: "leave", pace: "walk" }],
      raptors: [{ do: "follow", whom: { role: "crew" }, keep: 2, until: [70, 110] }, { do: "sound" }, { do: "leave", pace: "walk" }],
    },
    tags: ["tense"], needs: ["walk", "emote", "speech", "follow", "creature"], weight: 0.5, cooldown: 900, most: 300, hours: [17, 4],
  },
];
