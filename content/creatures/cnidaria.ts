import type { Def } from "../../shared/content/defs.ts";
import { region } from "../creature-traits.ts";

export const CNIDARIA_REGIONS = [
  region("Bell", 0x22529d, 0x156c7e, 0x704899),
  region("Rim", 0x203d98, 0x224858, 0x833044),
  region("Rosette", 0xe4a365, 0xe1d8a3, 0xbd5579),
  region("Oral arms", 0x978eda, 0x60b4ce, 0xcd919e),
  region("Tentacles", 0x427cca, 0x29a68e, 0x9451b3),
  region("Light spots", 0x52f7ff, 0x91ffad, 0xff86b4),
];

const sting = { reach: 1.35, ticks: 33, lands: 12, stamina: 0 };

export const CNIDARIA: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:cnidaria", tag: "cnidaria",
    mesh: "core:cnidaria", skeleton: "cnidaria", color: CNIDARIA_REGIONS[0]!.colors[0][0],
    regions: CNIDARIA_REGIONS, blood: "cold",
    radius: .36, height: 1.27, eyeHeight: .97, mass: 28, drag: 30, size: "small",
    footprint: { back: -.019, front: .019, radius: .347, head: { ahead: 0, up: .993, radius: .346 } },
    wildOnly: true, playable: false, knockable: false, temper: "hunts", sight: 14, leash: 28,
    aquatic: true, swimDepth: 1.14, swimSpeed: .62, sprintMul: 1.7,
    walkSpeed: 0, jumpSpeed: 0, strafe: false, turn: 72,
    fists: 8, bite: sting, killXp: 12, takes: { bullet: .7 },
    combat: { primary: { ...sting, name: "Sting", clip: "attack", socket: "sting",
      through: 16, radius: .59, damage: 8, type: "melee" } },
    corpse: { health: 80, roll: 10 },
    drops: [{ item: "core:bio_toxin", min: 1, max: 3 }],
    stats: { health: [180,.2,.054], stamina: [100,.1,.1], oxygen: [150,.1,.1], food: [450,.1,.1],
      weight: [30,.02,.04], melee: [1,.05,.017], speed: [1,0,.01], torpidity: [40,.06,0] },
  },
  { type: "buff", id: "core:jelly_stun", label: "Jellyfish sting", color: 6, seconds: 2.5, root: true },
  { type: "buff", id: "core:jelly_guard", label: "Sting immunity", color: 7, seconds: 8, good: true },
  { type: "item", class: "resource", id: "core:bio_toxin", label: "bio toxin", stack: 100, weight: .1, color: 6 },
];
