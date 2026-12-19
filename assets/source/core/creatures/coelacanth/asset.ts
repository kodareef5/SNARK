import { COELACANTH_REGIONS } from "../../../../../content/creatures/coelacanth.ts";
import type { CreatureAsset } from "../../../../../tools/art/spec.ts";

const loops = ["idle", "swim_idle", "swim", "swim_sprint", "swim_turn", "swim_ascend", "swim_descend", "fall"];
const once = ["attack", "flinch", "startled_swim", "death", "land_swim"];

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the game mesh, maps, rig and motion.",
  source: { scripts: ["model.py", "clips.py"] },
  scale: 1, jointMotion: true, skeleton: { id: "coelacanth", root: "trunk", bones: 18 },
  clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet: [],
  gaits: {
    swim: { stride: 1.2, speed: 1.2, stated: "One tail cycle per second." },
    swim_sprint: { stride: 1.44, speed: 2.4, stated: "A faster tail beat drives the escape." },
  },
  zones: [
    { zone: "head", on: "head", covers: ["head", "jaw", "gill_l", "gill_r"] },
    { zone: "torso", on: "trunk", covers: ["trunk", "spine"] },
    { zone: "torso", on: "dorsal", covers: ["dorsal"] },
    { zone: "armL", on: "pectoral_l", covers: ["pectoral_l", "wrist_l"] },
    { zone: "armR", on: "pectoral_r", covers: ["pectoral_r", "wrist_r"] },
    { zone: "tail", on: "tail", covers: ["tail"] },
    { zone: "tail", on: "fan", covers: ["fan", "tip"] },
  ],
  hitSurfaces: [
    { zone: "torso", root: "trunk", cells: {
      trunk: [1, 1, 1], spine: [1, 1, 1], dorsal: [1, 1, 1], pelvic_l: [1, 1, 1], pelvic_r: [1, 1, 1],
    } },
    { zone: "head", root: "head", cells: { head: [1, 1, .167], jaw: [1, 1, 1] } },
    { zone: "armL", root: "pectoral_l", cells: { pectoral_l: [1, 1, 1], wrist_l: [1, 1, 1] } },
    { zone: "armR", root: "pectoral_r", cells: { pectoral_r: [1, 1, 1], wrist_r: [1, 1, 1] } },
    { zone: "tail", root: "tail", cells: {
      tail: [1, 1, 1], fan: [1, .155, 1], tip: [1, .155, .116], dorsal_rear: [1, 1, 1], anal: [1, 1, 1],
    } },
  ],
  sockets: [
    { name: "mouth", bone: "jaw", offset: [0, -.009, .116] },
    { name: "head", bone: "head", offset: [0, .034, .14] },
    { name: "overhead", bone: "trunk", offset: [0, .27, 0] },
  ],
  regions: COELACANTH_REGIONS.map(r => ({ name: r.name, sample: r.colors[0][0] })),
  materials: { coelacanth: {
    regions: { mask: "tex/coelacanth_dyes1.png", mask2: "tex/coelacanth_dyes2.png" },
    tops: { normal: 512, mask: 256, mro: 256 },
    base: "tex/coelacanth_base.png", normal: "tex/coelacanth_normal.png", packed: "tex/coelacanth_packed.png",
    hurt: "tex/coelacanth_hurt.png", decay: "tex/coelacanth_decay.png",
  } },
  flat: 3,
  preserveBones: ["wrist_l", "wrist_r", "tip"],
  budgets: { triangles: [3700, 1420, 540, 210, 90, 44], texture: { top: 1024, megabytes: 8, layer: 256 } },
} satisfies CreatureAsset;
