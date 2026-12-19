import type { Def } from "../../shared/content/defs.ts";
import { region } from "../creature-traits.ts";

export const COELACANTH_REGIONS = [
  region("Scales", 0x24365b, 0x245549, 0x634541),
  region("Belly", 0xbfc6d2, 0x9cb691, 0xbca581),
  region("Fins", 0x334367, 0x377672, 0x8f412a),
  region("Tail", 0x253557, 0x395455, 0x552831),
  region("Fin rays", 0xcca485, 0x9ec8c3, 0xe6d486),
  region("Spots and tail tips", 0xede5d7, 0xc2e3eb, 0xe9b052),
];

export const COELACANTH: readonly Def[] = [{
  type: "species", class: "creature", id: "core:coelacanth", tag: "coelacanth",
  mesh: "core:coelacanth", skeleton: "coelacanth", color: COELACANTH_REGIONS[0]!.colors[0][0],
  regions: COELACANTH_REGIONS, blood: "cold",
  radius: .125, height: .375, eyeHeight: .245, mass: 7, drag: 12, size: "small",
  footprint: {
    back: -.147, front: .289, radius: .098, head: { ahead: .338, up: .209, radius: .072 },
    parts: [{ from: -.114, to: -.325, up: .206, radius: .046 }],
  },
  wildOnly: true, playable: false, knockable: false, temper: "flees",
  aquatic: true, swimDepth: .31, swimSpeed: 1.2, sprintMul: 2,
  walkSpeed: 0, jumpSpeed: 0, strafe: false, turn: 157,
  killXp: 2, takes: { bullet: .7 }, corpse: { health: 30, roll: 10 },
  drops: [{ item: "core:meat_fish", min: 1, max: 2 }],
  stats: { health: [30,.2,.054], stamina: [100,.1,.1], oxygen: [150,.1,.1], food: [450,.1,.1],
    weight: [20,.02,.04], melee: [1,.05,.017], speed: [1,0,.01], torpidity: [10,.06,0] },
}];
