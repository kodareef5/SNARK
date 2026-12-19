import { ELECTROPHORUS_REGIONS } from "../../../../../content/creatures/electrophorus.ts";
import type { CreatureAsset } from "../../../../../tools/art/spec.ts";

const loops = ["idle", "swim_idle", "swim", "swim_sprint", "swim_turn", "swim_ascend", "swim_descend", "fall"];
const once = ["attack", "flinch", "startled_swim", "death", "land_swim"];
const spine = Array.from({ length: 17 }, (_, i) => "spine_" + i);
const tail = 8;

function cells(bones: string[]) {
  return Object.fromEntries(bones.map(name => [name, [1, 1, 2] as const]));
}

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the game mesh, maps, rig and motion.",
  source: { scripts: ["model.py", "clips.py"] },
  scale: 1, jointMotion: true, skeleton: { id: "electrophorus", root: "trunk", bones: 24 },
  clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet: [],
  gaits: {
    swim: { stride: 2.2, speed: 2.2, stated: "One wave per second travels from shoulder to tail." },
    swim_sprint: { stride: 2.64, speed: 4.4, stated: "A stronger stroke in three fifths of a second." },
  },
  zones: [
    { zone: "head", on: "head", covers: ["head", "jaw", "gill_l", "gill_r"] },
    { zone: "torso", on: "trunk", covers: ["trunk", "pectoral_l", "pectoral_r"] },
    ...spine.map((on, i) => ({ zone: i < tail ? "torso" as const : "tail" as const, on, covers: [on] })),
  ],
  hitSurfaces: [
    { zone: "head", root: "head", cells: { head: [1, 1, .2], jaw: [1, 1, .19], gill_l: [1, 1, 1], gill_r: [1, 1, 1] } },
    { zone: "torso", root: "trunk", cells: cells(["trunk", "pectoral_l", "pectoral_r", ...spine.slice(0, tail)]) },
    { zone: "tail", root: spine[tail]!, cells: cells(spine.slice(tail)) },
  ],
  sockets: [
    { name: "mouth", bone: "jaw", offset: [0, -.05, .262] },
    { name: "head", bone: "head", offset: [0, .058, .246] },
    { name: "pulse", bone: "head", offset: [0, 0, .303] },
    { name: "overhead", bone: "trunk", offset: [0, .29, -1.14] },
  ],
  regions: ELECTROPHORUS_REGIONS.map(r => ({ name: r.name, sample: r.colors[0][0] })),
  materials: { electrophorus: {
    regions: { mask: "tex/electrophorus_dyes1.png", mask2: "tex/electrophorus_dyes2.png" }, emissive: 1.05, glowRegion: 5,
    tops: { normal: 512, mask: 256, mro: 256 },
    base: "tex/electrophorus_base.png", normal: "tex/electrophorus_normal.png", packed: "tex/electrophorus_packed.png",
    hurt: "tex/electrophorus_hurt.png", decay: "tex/electrophorus_decay.png",
  } },
  flat: 3,
  preserveBones: ["pectoral_l", "pectoral_r", "spine_16"],
  budgets: { triangles: [3500, 1380, 560, 240, 112, 56], texture: { top: 1024, megabytes: 8, layer: 256 } },
} satisfies CreatureAsset;
