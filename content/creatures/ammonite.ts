import type { Def } from "../../shared/content/defs.ts";
import { region } from "../creature-traits.ts";
import { making } from "../craft.ts";

export const AMMONITE_REGIONS = [
  region("Shell", 0x253aa8, 0x12655a, 0x6b3545),
  region("Ribs", 0xe4a12a, 0xe7cea8, 0xdb622e),
  region("Shell streaks", 0x337dd7, 0x39ada9, 0x9163d8),
  region("Mantle", 0x21359c, 0x1b5b52, 0x603347),
  region("Arms", 0x1c53a6, 0x1c9394, 0x903241),
  region("Arm markings", 0x25caca, 0x94e4ab, 0xe49d48),
];

export const AMMONITE: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:ammonite", tag: "ammonite",
    mesh: "core:ammonite", skeleton: "ammonite", color: AMMONITE_REGIONS[0]!.colors[0][0],
    regions: AMMONITE_REGIONS, blood: "cold",
    radius: .45, height: 1.22, eyeHeight: .41, mass: 95, drag: 60, size: "small",
    wildOnly: true, playable: false, knockable: false, temper: "flees",
    aquatic: true, swimDepth: 1.2, swimSpeed: .66, sprintMul: 1.8,
    walkSpeed: 0, jumpSpeed: 0, strafe: false, turn: 39,
    takes: { bullet: .7 }, killXp: 15,
    corpse: { health: 120, roll: 6 },
    drops: [
      { item: "core:ammonite_bile", min: 1, max: 2, weight: 5, favoured: "stone" },
      { item: "core:chitin", min: 1, max: 2, weight: 3, favoured: "wood" },
      { item: "core:oil", min: 1, max: 1, weight: 1, favoured: "stone" },
      { item: "core:meat_fish", min: 1, max: 2, weight: 2 },
    ],
    stats: { health: [100,.2,.054], stamina: [100,.1,.1], oxygen: [150,.1,.1], food: [450,.1,.1],
      weight: [80,.02,.04], melee: [1,.05,.017], speed: [1,0,.01], torpidity: [40,.06,0] },
  },
  { type: "buff", id: "core:pheromones", label: "Pheromone scent", color: 17, seconds: 60 },
  { type: "item", class: "resource", id: "core:ammonite_bile", label: "ammonite bile", stack: 50, weight: .5, color: 17 },
  { type: "item", class: "ammo", id: "core:dart_pheromone", label: "pheromone dart", stack: 100, weight: .2, color: 17,
    ammo: { damage: 26, type: "pierce", speed: 120, gravity: 9.81, buff: "core:pheromones", mesh: "core:dart", bare: true, flash: .14 } },
  ...making("dart_pheromone", "Pheromone dart", 95, 24, 1, 2, [["ammonite_bile", 3], ["dart_tranq", 1]], 1, "fabricator"),
];
