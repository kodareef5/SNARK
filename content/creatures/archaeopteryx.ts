import type { Def } from "../../shared/content/defs.ts";
import { region } from "../creature-traits.ts";

export const ARCHAEOPTERYX_REGIONS = [
  region("Body", 0x40322a, 0x3c4a53, 0x6f533a),
  region("Ruff and shoulders", 0x813619, 0xbe8439, 0x8e2921),
  region("Wing coverts", 0x312926, 0x67412d, 0x474f3c),
  region("Flight feathers", 0x303d45, 0x1a595c, 0x62443a),
  region("Wing bars", 0xd2b592, 0xe5ded2, 0xd79750),
  region("Tail", 0x26272b, 0x244c49, 0x813b23),
];

const dive = { reach: 3.5, ticks: 36, lands: 14, stamina: 0 };
export const ARCHAEOPTERYX: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:archaeopteryx", tag: "archaeopteryx",
    mesh: "core:archaeopteryx", skeleton: "archaeopteryx", color: ARCHAEOPTERYX_REGIONS[0]!.colors[0][0],
    regions: ARCHAEOPTERYX_REGIONS,
    radius: .23, height: .58, eyeHeight: .47, mass: 4, drag: 15, size: "small",
    wildOnly: true, playable: false, knockable: false,
    walkSpeed: 4.8, sprintMul: 1.65, jumpSpeed: 6.75, turn: 310, strafe: false,
    temper: "hunts", sight: 17, leash: 30, fists: 7, bite: dive, takes: { bullet: .7 },
    combat: {
      ai: { primary: { distance: 2.45, arc: 18, bearing: 0 } },
      primary: { ...dive, name: "Diving strike", clip: "attack", socket: "talons", radius: .53,
        damage: 7, type: "melee", through: 19, leap: 4, cooldown: 105 },
    },
    corpse: { health: 36, roll: 10 },
    drops: [{ item: "core:meat", min: 1, max: 2 }, { item: "core:hide", min: 1, max: 2 }],
    stats: { health: [45,.2,.054], stamina: [100,.1,.1], oxygen: [150,.1,.1], food: [450,.1,.1],
      weight: [30,.02,.04], melee: [1,.05,.017], speed: [1,0,.01], torpidity: [40,.06,0] },
  },
  { type: "buff", id: "core:wing_stun", label: "Dazed by talons", color: 6, seconds: 2.5, root: true, only: ["core:survivor"] },
  { type: "buff", id: "core:wing_guard", label: "Dive immunity", color: 7, seconds: 15, only: ["core:survivor"] },
];
