// People who work the water and the air: a fisherman who brings his catch to a quay, a pilot who flies sightseers round
// the beach, and a rescue pilot who answers a beast on the sand. Their scenes are situations of the library
// (content/cast/situations/vessels); what they sell is in their bags. Prices are guesses (planning/workstreams/cast-v2.md).

import type { Archetype, Look } from "../../shared/cast/catalogue.ts";
import { FOLK_LINES } from "./people.ts";

export const VESSEL_LOOKS: Look[] = [
  { id: "cast:deckhand", mesh: "core:human", wear: [], population: "core:people_workers", placeholder: true, note: "oilskin jacket, rubber boots, a cap, gutting knife on the belt" },
  { id: "cast:flight_suit", mesh: "core:human", wear: [], population: "core:people_workers", placeholder: true, note: "flight suit, headset round the neck, aviator glasses" },
  { id: "cast:rescue_suit", mesh: "core:human", wear: [], population: "core:people_workers", placeholder: true, note: "orange rescue suit, helmet under the arm, a first-aid bag" },
];

export const VESSEL_ARCHETYPES: Archetype[] = [
  {
    id: "cast:fisherman", name: "Fisherman", tier: "featured", species: "core:civilian", looks: ["cast:deckhand"], traits: { calm: [0.5, 1], social: [0.3, 0.8] },
    names: "miami", reactions: "cast:folk",
    bag: [{ item: "core:meat", n: [8, 14] }, { item: "core:silica_pearls", n: [1, 3], chance: 0.6 }, { item: "core:berry", n: [2, 6] }],
    lines: {
      ...FOLK_LINES,
      talk: ["Fresh off the boat.", "Mind the ropes.", "Tide's turning."],
      catch: ["Fresh catch! Straight from the reef!", "Who wants fish? Caught this morning!", "Good haul today, come and look."],
      offer: ["Five for six berries. Can't say fairer.", "Fish, pearls, or a tip on where they're biting.", "What'll it be?"],
      sold: ["Enjoy it. Cook it today.", "Pleasure doing business."],
      scared: ["I'm not losing my catch to you.", "That's it, I'm casting off!", "Back to the boat, back to the boat!"],
      bye: ["That's me done. Tide waits for nobody.", "Sold out, near enough. See you tomorrow."],
      tip: ["Saw something big moving out by the point.", "Keep your eyes on the shallows, that's all I'll say."],
    },
    wants: ["a bigger boat", "a cold store"], struggles: ["the sharks", "the price of fuel"], hopes: ["a stall of his own on the quay"],
  },
  {
    id: "cast:pilot", name: "Pilot", tier: "featured", species: "core:civilian", looks: ["cast:flight_suit"], traits: { calm: [0.6, 1], bold: [0.4, 0.9], social: [0.5, 1] },
    names: "miami", reactions: "cast:folk", bag: [{ item: "core:ingot", n: [1, 3] }, { item: "core:jerky", n: [1, 2], chance: 0.5 }],
    lines: {
      ...FOLK_LINES,
      talk: ["Best view in Miami, friend.", "Ten minutes over the beach.", "Mind the rotor."],
      pitch: ["Sightseeing! See the whole beach from the air! Two ingots a seat!", "Who wants to fly? Best view in town!", "One seat left! Up and round the bay!"],
      fare: ["Two ingots and you're up. What do you say?", "Ten minutes over the beach. Two ingots."],
      hop_in: ["Climb in beside me. Belt on.", "In you get. Front seat, by the door."],
      takeoff: ["Hold on to something.", "Up we go!"],
      view: ["See that? You'd never spot it from the ground.", "There's the whole bay. Look down there!"],
      thanks: ["Down safe. Hope you enjoyed it.", "That's the ride. Thanks for flying."],
      no_show: ["Changed your mind? Here's your money back.", "Not coming? Here, take your ingots."],
      scram: ["Not my aircraft, you don't!", "I'm out of here!"],
      bye: ["That's the last flight today.", "Fuel's low. I'm heading back."],
    },
    wants: ["a second helicopter", "a landing pad of my own"], struggles: ["fuel prices", "the pterosaurs"], hopes: ["to fly tourists over the whole coast"],
  },
  {
    id: "cast:rescuer", name: "Rescue pilot", tier: "featured", species: "core:civilian", looks: ["cast:rescue_suit"], traits: { calm: [0.7, 1], bold: [0.6, 1], social: [0.4, 0.8] },
    names: "officers", reactions: "cast:folk", bag: [{ item: "core:jerky_prime", n: [2, 4] }, { item: "core:waterskin", n: [1, 2] }],
    lines: {
      ...FOLK_LINES,
      talk: ["Anyone hurt?", "Stay back from the water.", "We're here to help."],
      loudhailer: ["Clear the beach! Get away from the water!", "This is Beach Rescue. Move away from the animal!", "Everybody off the sand, now!"],
      anyone_hurt: ["Anyone hurt? Come here, I've got supplies.", "Who's injured? Over here!"],
      patched: ["There. Eat that, drink that, sit down a while.", "You'll live. Keep off the sand."],
      warned: ["Thanks. We'll keep an eye on it from up top.", "Right. Stay well clear."],
      bye: ["All clear. We're heading back.", "Call us if it comes back."],
    },
    wants: ["more crew", "a faster aircraft"], struggles: ["too many calls", "the beasts on the sand"], hopes: ["a summer with no callouts"],
  },
];
