import { CNIDARIA_REGIONS } from "../../../../../content/creatures/cnidaria.ts";
import type { CreatureAsset, ZoneSpec } from "../../../../../tools/art/spec.ts";
import { distanceLods } from "./distance.ts";

const loops = ["idle", "swim_idle", "swim", "swim_sprint", "swim_turn", "swim_ascend", "swim_descend", "fall"];
const once = ["attack", "flinch", "startled_swim", "death", "land_swim"];
const ribs = Array.from({ length: 8 }, (_, i) => "rib_" + i);
const threads = ["fore_l", "fore_r", "aft_l", "aft_r", "edge_l", "edge_r"];

function arms(name: string): ZoneSpec {
  return { zone: name.endsWith("_l") ? "armL" : "armR", on: name + "_0",
    covers: [name + "_0", name + "_1", name + "_2"] };
}

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the game mesh, maps, rig and motion.",
  source: { scripts: ["model.py", "clips.py"] },
  scale: 1, jointMotion: true, skeleton: { id: "cnidaria", root: "bell", bones: 35 },
  clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet: [],
  gaits: {
    swim: { stride: .62 * 52 / 30, speed: .62, stated: "The bell closes once per stroke." },
    swim_sprint: { stride: 1.054 * 36 / 30, speed: 1.054, stated: "A hunting pulse refills faster." },
  },
  zones: [
    { zone: "torso", on: "bell", covers: ["bell", ...ribs] },
    { zone: "head", on: "inner_l_0", a: [0, -.054, 0], b: [0, -.222, 0], radius: .07 },
    ...threads.map(arms),
  ],
  hitSurfaces: [
    { zone: "torso", root: "bell", cells: {
      bell: [1, 2, 1], ...Object.fromEntries(ribs.map(rib => [rib, [1, 2, 1] as const])),
      inner_r_0: [1, 2, 1], outer_l_0: [1, 2, 1], outer_r_0: [1, 2, 1],
    } },
    { zone: "head", root: "inner_l_0", cells: { inner_l_0: [1, 2, 1] } },
    ...threads.map(key => ({
      zone: key.endsWith("_l") ? "armL" as const : "armR" as const, root: key + "_0",
      cells: Object.fromEntries([0, 1, 2].map(i => [key + "_" + i, [.12, .18, .14] as const])),
    })),
  ],
  sockets: [
    { name: "mouth", bone: "bell", offset: [0, -.14, 0] },
    { name: "head", bone: "bell", offset: [0, 0, .13] },
    { name: "sting", bone: "fore_l_1", offset: [-.185, -.304, 0] },
    { name: "overhead", bone: "bell", offset: [0, .39, 0] },
  ],
  regions: CNIDARIA_REGIONS.map(r => ({ name: r.name, sample: r.colors[0][0] })),
  materials: { cnidaria: {
    regions: { mask: "tex/cnidaria_dyes1.png", mask2: "tex/cnidaria_dyes2.png" }, emissive: 1.5, glowRegion: 5, blend: true, shadowless: true,
    tops: { normal: 512, mask: 256, mro: 256 },
    base: "tex/cnidaria_base.png", normal: "tex/cnidaria_normal.png", packed: "tex/cnidaria_packed.png",
    hurt: "tex/cnidaria_hurt.png", decay: "tex/cnidaria_decay.png",
  } },
  flat: 3, authoredSurface: true,
  distanceLods,
  budgets: { triangles: [5500, 2900, 1380, 560, 246, 96], texture: { top: 1024, megabytes: 8, layer: 256 } },
} satisfies CreatureAsset;
