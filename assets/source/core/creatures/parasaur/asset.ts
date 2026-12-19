import { trail } from "../trail_tack.ts";
import { PARASAUR_DYES } from "../../../../../content/creatures/parasaur.ts";
import type { CreatureAsset, MaterialSpec, Vec3, ZoneSpec } from "../../../../../tools/art/spec.ts";
import { distanceLods } from "./distance.ts";
import { saddleDistance } from "./saddle-distance.ts";
import rider from "./ref/rider.json";
import zones from "./ref/zones.json";

function material(name: string, alive = true): MaterialSpec {
  const image = (role: string) => `tex/${name}_${role}.png`;
  return {
    base: image("base"), normal: image("normal"), packed: image("packed"), height: image("height"),
    ...(alive ? { tops: { mro: 256 }, regions: { mask: image("mask"), mask2: image("mask2") }, hurt: image("hurt"), decay: image("decay") } : {}),
  };
}

const loops = ["idle", "walk", "run", "walk_turn", "run_turn", "swim", "swim_idle", "fall", "torpor_idle"];
const actions = ["idle_look", "idle_graze", "idle_browse", "idle_listen", "idle_chew", "idle_tail_flick",
  "land_swim", "startled_swim", "turn", "turn_heavy", "attack", "attack_tail", "call", "startled", "flinch", "jump", "land", "torpor_in", "torpor_eat", "torpor_out", "death"];

const walk = { stride: 2.6, footfalls: [
  { foot: "toes_l", plant: 0, lift: .57 }, { foot: "toes_r", plant: .5, lift: .07 },
] };
const run = { stride: 4.16, footfalls: [
  { foot: "toes_l", plant: 0, lift: .36 }, { foot: "toes_r", plant: .5, lift: .86 },
] };
const corner = "The body travels this arc length with its stance feet fixed through a 110°/s turn.";

export default {
  kind: "creature",
  modelCredit: "Parasaurolophus by kenchoo (https://sketchfab.com/3d-models/76e4a8b9f9b84ea4b4aaaee7cc5b7fed), based on Parasaurolophus Jwd by HasanBODOAMAT (https://skfb.ly/oypXq). CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Adapted for SNARK",
  source: { scripts: ["rig.py", "model.py", "saddle.py", "clips.py"] },
  scale: 1,
  skeleton: { id: "parasaur", root: "pelvis", bones: 27 },
  zones: zones as ZoneSpec[],
  hitSurfaces: [
    { zone: "head", root: "skull", cells: {
      skull: [1, .26, .26], jaw: [1, .24, .30], crest_root: [1, .24, .38], crest_tip: [1, .24, .38],
    } },
    { zone: "torso", root: "neck_2", cells: { neck_2: [1, .32, .40] } },
  ],
  sockets: [
    ...Object.entries(rider).map(([name, offset]) => ({ name, bone: "pelvis", offset: offset as [number, number, number] })),
    { name: "mouth", bone: "jaw", offset: [0,-.136,.811] },
    { name: "tail_strike", bone: "tail_4", offset: [0,.06,-.80] },
    { name: "bite", bone: "skull", offset: [0,.05,.913] },
    { name: "head", bone: "skull", offset: [0,.21,.24] },
    { name: "overhead", bone: "chest", offset: [0,1.66,.15] },
    { name: "vent", bone: "pelvis", offset: [0,-.59,-.62] },
    ...(["l","r"] as const).flatMap(side => [
      { name: `hand_${side}`, bone: `manus_${side}`, offset: [0,-.184,.102] as Vec3 },
      { name: `foot_${side}`, bone: `toes_${side}`, offset: [0,-.118,.193] as Vec3 },
    ]),
  ],
  regions: ["back","sides","belly","crest"].map((name,i) => ({ name, sample: PARASAUR_DYES[i]! })),
  materials: { parasaur_hide: material("parasaur_hide") },
  clips: [...loops,...actions].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet: ["toes_l","toes_r"],
  gaits: {
    walk, run,
    walk_turn: { ...walk, stated: corner },
    run_turn: { ...run, stated: corner },
    swim: { stride: 3, stated: "Alternating limb sweeps drive a 3 m water stroke." },
  },
  ragdoll: {
    limp: 48,
    bodies: [
      { bone: "pelvis", mass: .663 },
      { bone: "skull", mass: .032, swing: 32, twist: 16 },
      { bone: "tail_3", mass: .075, swing: 27, twist: 14 },
      ...(["l", "r"] as const).flatMap(side => [
        { bone: `shank_${side}`, mass: .08, swing: 57, twist: 25 },
        { bone: `forearm_${side}`, mass: .035, swing: 48, twist: 20 },
      ]),
    ],
    contacts: [
      "chest", "neck_1", "neck_2", "crest_tip", "jaw", "tail_1", "tail_2", "tail_5",
      "thigh_l", "thigh_r", "hock_l", "hock_r", "toes_l", "toes_r", "manus_l", "manus_r",
    ],
  },
  distanceLods,
  flat: 4,
  budgets: { triangles: [17100,9200,4400,1850,750,324,164], texture: { top: 1024, megabytes: 18, layer: 256 } },
  worn: [{ item: "core:saddle_parasaur", object: "saddle", materials: { parasaur_tack: trail },
    budgets: { triangles: [4000,1600,850,275,175,110,80] }, flat: 2, distanceLods: saddleDistance }],
} satisfies CreatureAsset;
