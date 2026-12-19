import { ELEMENTS } from "../shared/sim/wyvern.ts";
import type { Def } from "../shared/content/defs.ts";

// Spawn tables. ARK's are its, at 1x, as the wiki's Spawn entries page and the data it is made from (arkutils Obelisk,
// spawn_groups.json for ARK: Survival Evolved 358.3) gave them on 2026-11-14. ARK writes offsets in centimetres along its
// x and y; here they are metres along x and z. A table keeps only the entries of creatures this build has.

const dodo = "core:dodo";
const para = "core:parasaur";
const raptor = "core:raptor";
const bary = "core:baryonyx";
const eel = "core:electrophorus";
const penguin = "core:kairuku";
const jelly = "core:cnidaria";
const wolf = "core:direwolf";
const deinon = "core:deinonychus";
const allo = "core:allosaur";
const yuty = "core:yutyrannus";
const daeodon = "core:daeodon";
const beaver = "core:castoroides";
const carbonemys = "core:carbonemys";
const rex = "core:rex";
const ptera = "core:pteranodon";
const trike = "core:trike";
const anky = "core:ankylo";
const stego = "core:stego";
const trilobite = "core:trilobite";

export const SPAWNS: readonly Def[] = [
  // The Island's beach groups for the available native species.
  {
    type: "spawns",
    id: "core:spawns_beach",
    entries: [
      { name: "Dodo Spawn (1-5)", weight: 0.425, group: [dodo, dodo, dodo, dodo, dodo], chances: [1, 0.7, 0.6, 0.25, 0.2], offsets: [[0, 6.8], [0, 0], [0, -6.8], [0, -3.4], [0, 3.4]] },
      { name: "Para (1-2)", weight: 0.125, group: [para, para], chances: [1, 0.5], offsets: [[0, 6.8], [0, -6.8]] },
      { name: "Ptero (1-2)", weight: 0.15, group: [ptera, ptera], chances: [1, 0.5], offsets: [[0, 2.5], [0, -2.5]] },
      { name: "Trike (1-2)", weight: 0.1, group: [trike, trike], chances: [1, 0.5], offsets: [[0, 6.8], [0, -6.8]] },
      { name: "Shore turtles", weight: 0.14, group: [carbonemys, carbonemys], chances: [1, 0.45], offsets: [[0, 0], [5, -3]] },
      { name: "Kairuku colony", weight: .043, group: [penguin, penguin, penguin, penguin],
        chances: [1, 1, .75, .4], offsets: [[0, 0], [1.7, .6], [-1.3, .8], [.45, -1.6]] },
      { name: "Giant beavers", weight: .06, group: [beaver, beaver], chances: [1, .5], offsets: [[0, 0], [4, 2]] },
      { name: "Dilophosaur", weight: .055, group: ["core:dilophosaur"] },
      { name: "Dimetrodon", weight: .028, group: ["core:dimetrodon"] },
      { name: "Shoreline hunter", weight: .014, group: [bary] },
      { name: "Ichthyornis", weight: .035, group: ["core:ichthyornis"] },
      { name: "Kaprosuchus", weight: .009, group: ["core:kaprosuchus"] },
      { name: "Karkinos", weight: .003, group: ["core:karkinos"] },
      // ARK keeps trilobites in the sea, five to a group at a weight of 0.38 among what swims (Spawn entries, 2026-11-21).
      // SNARK keeps trilobites on the sand.
      { name: "Trilobite (5)", weight: 0.12, group: [trilobite, trilobite, trilobite, trilobite, trilobite], chances: [1, 1, 1, 1, 1], offsets: [[0, 0], [2, 1.5], [-2, 1.5], [1.5, -2], [-1.5, -2]] },
    ],
    limits: [{ species: dodo, share: 0.6 }, { species: para, share: 0.2 }, { species: ptera, share: 0.25 }, { species: trike, share: 0.2 }, { species: carbonemys, share: 0.20 }, { species: beaver, share: .12 }, { species: penguin, share: .09 }, { species: bary, share: .04 }, { species: trilobite, share: 0.15 }],
  },
  // The jungle species inhabit Miami's hammocks, gardens and ruins.
  {
    type: "spawns",
    id: "core:spawns_jungle",
    entries: [
      { name: "Para (1-3)", weight: 0.2, group: [para, para, para], chances: [1, 0.6, 0.3], offsets: [[0, 0], [0, 6.8], [0, -6.8]] },
      { name: "Raptor (1-2)", weight: 0.13, group: [raptor, raptor], chances: [1, 0.5], offsets: [[0, -2.5], [0, 2.5]] },
      // The original group label says 1–3, while its data defines two members.
      { name: "Trike (1-3)", weight: 0.075, group: [trike, trike], chances: [1, 0.6], offsets: [[0, 0], [0, 6.8]] },
      { name: "Stego (1-2)", weight: 0.025, group: [stego, stego], chances: [1, 0.5], offsets: [[0, 6.8], [0, -6.8]] },
      { name: "Tek Anky", weight: .002, group: ["core:tek_anky"] },
      { name: "Ankylosaurus", weight: .04, group: [anky, anky], chances: [1, .35], offsets: [[0, 0], [5, -4]] },
      { name: "Street pit bull", weight: 0.055, group: ["core:pitbull"] },
      // Each solitary arrival may be replaced by a crystal, Alpha or Queen of the same element.
      ...ELEMENTS.map(e => ({ name: e + " wyvern", weight: .0012, group: ["core:wyvern_" + e] })),
      { name: "Iguanodons", weight: .055, group: ["core:iguanodon", "core:iguanodon"], chances: [1, .6], offsets: [[0, 0], [5, -5]] },
      { name: "Hyaenodon pack", weight: .019, group: ["core:hyaenodon", "core:hyaenodon", "core:hyaenodon"],
        together: true, offsets: [[0, 0], [-2.5, -2], [2.5, -2]] },
      { name: "Kentrosaurus pair", weight: .026, group: ["core:kentrosaurus", "core:kentrosaurus"], chances: [1, .75], offsets: [[0, 0], [-5, 5]] },
      { name: "Giganotosaurus", weight: .001, group: ["core:giga"] },
      { name: "Equus pair", weight: .045, group: ["core:equus", "core:equus"], chances: [1, .65], offsets: [[0, 0], [5, -4]] },
      { name: "Gallimimus herd", weight: .05, group: ["core:gallimimus", "core:gallimimus", "core:gallimimus"],
        chances: [1, 1, .55], offsets: [[0, 0], [-5, -4], [5, -4]] },
      { name: "Brontosaurus", weight: .014, group: ["core:bronto"] },
      { name: "Dimorphodons", weight: .046, group: ["core:dimorph", "core:dimorph"], chances: [1, .7], offsets: [[0, 0], [2, -3]] },
      { name: "Archaeopteryx", weight: .012, group: ["core:archaeopteryx"] },
      { name: "Carnotaurus", weight: .023, group: ["core:carno"] },
      { name: "Dire bear", weight: .032, group: ["core:direbear"] },
      { name: "Dire wolves", weight: .018, group: [wolf, wolf, wolf], together: true, offsets: [[0, 0], [-3, -2], [3, -2]] },
      { name: "Deinonychus", weight: .014, group: [deinon, deinon, deinon], together: true, offsets: [[0, 0], [-3, -2], [3, -2]] },
      { name: "Allosaurus pack", weight: .009, group: [allo, allo, allo], together: true, offsets: [[0, 0], [-4, -3], [4, -3]] },
      { name: "Basilisk", weight: .008, group: ["core:basilisk"] },
      { name: "Yutyrannus", weight: .012, group: [yuty] },
      { name: "Solitary Rex", weight: 0.018, group: [rex] },
      // Chosen: a rare lone Argentavis. ARK puts it on mountains and inland cliffs; the map has no such table yet.
      { name: "Argentavis", weight: 0.02, group: ["core:argentavis"] },
      { name: "Arthropluera", weight: .018, group: ["core:arthropluera"] },
      { name: "Daeodon pair", weight: .035, group: [daeodon, daeodon], chances: [1, .6], offsets: [[0, 0], [4, -3]] },
    ],
    limits: [{ species: "core:basilisk", share: .035 }, { species: trike, share: 0.15 }, { species: stego, share: 0.1 }, { species: anky, share: .1 }, { species: yuty, share: .04 }, { species: rex, share: 0.06 }, { species: daeodon, share: .1 }, { species: "core:arthropluera", share: .06 }, ...ELEMENTS.map(e => ({ species: "core:wyvern_" + e, share: .025 }))],
  },
  { type: "spawns", id: "core:spawns_ocean", entries: [
    { name: "Coelacanth shoal", weight: 2, group: ["core:coelacanth", "core:coelacanth", "core:coelacanth"],
      chances: [1, .8, .6], offsets: [[0, 0], [1.6, 1.5], [-1.6, 1.5]] },
    { name: "Electrophorus school", weight: .26, group: [eel, eel, eel], together: true,
      offsets: [[0, 0], [-2.6, 2], [2.6, -2]] },
    { name: "Jellyfish trio", weight: .38, group: [jelly, jelly, jelly], together: true,
      offsets: [[0, 0], [-1.8, 1], [1.8, -.9]] },
    { name: "Jellyfish bloom", weight: .22, group: [jelly, jelly, jelly, jelly, jelly], together: true,
      offsets: [[0, 0], [-1.8, 1], [1.8, -.9], [-1, -1.9], [1, 1.9]] },
    { name: "Great white", weight: 1, group: ["core:great_white_shark"] },
    { name: "Ammonite", weight: .7, group: ["core:ammonite"] },
    { name: "Basilosaurus", weight: .6, group: ["core:basilosaurus"] },
    { name: "Anglerfish", weight: 1, group: ["core:anglerfish"] },
  ] },
  // The proving ground's herd and hunters, each one species, in the groups ARK's jungle gives them.
  { type: "spawns", id: "core:spawns_proving_herd", entries: [{ name: "Para (1-3)", weight: 0.2, group: [para, para, para], chances: [1, 0.6, 0.3], offsets: [[0, 0], [0, 6.8], [0, -6.8]] }] },
  { type: "spawns", id: "core:spawns_proving_hunters", entries: [{ name: "Raptor (1-2)", weight: 0.13, group: [raptor, raptor], chances: [1, 0.5], offsets: [[0, -2.5], [0, 2.5]] }] },
];
