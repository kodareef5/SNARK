import { AMMONITE_REGIONS } from "../../../../../content/creatures/ammonite.ts";
import type { CreatureAsset, ZoneSpec } from "../../../../../tools/art/spec.ts";

const loops = ["idle", "swim_idle", "swim", "swim_sprint", "swim_turn", "swim_ascend", "swim_descend", "fall"];
const once = ["attack", "flinch", "startled_swim", "death", "land_swim"];
const paired = ["sail", "reach", "feel", "fan", "rake", "probe"];

function arms(side: "l" | "r"): ZoneSpec[] {
  const names = side === "l" ? [...paired, "crest", "scoop"] : paired;
  return names.map(name => ({
    zone: side === "l" ? "armL" : "armR",
    on: name + "_2_" + side, covers: [1, 2, 3].map(i => name + "_" + i + "_" + side),
  }));
}

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the game mesh, maps, rig and motion.",
  source: { scripts: ["model.py", "clips.py"] },
  scale: 1, jointMotion: true, skeleton: { id: "ammonite", root: "shell", bones: 44 },
  clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet: [],
  gaits: {
    swim: { stride: .66 * 63 / 30, speed: .66, stated: "The mantle pulses once per stroke." },
    swim_sprint: { stride: 1.188 * 39 / 30, speed: 1.188, stated: "Faster pulses propel a fleeing swimmer." },
  },
  zones: [
    { zone: "torso", on: "shell", a: [0, -.21, 0], b: [0, .21, 0], radius: .34 },
    { zone: "head", on: "head", covers: ["head"] },
    ...arms("l"), ...arms("r"),
  ],
  hitSurfaces: [{ zone: "torso", root: "shell", cells: { shell: [1, 2, 2] } }],
  sockets: [
    { name: "mouth", bone: "head", offset: [0, -.05, .347] },
    { name: "head", bone: "head", offset: [0, .022, .076] },
    { name: "vent", bone: "head", offset: [0, -.142, .048] },
    { name: "overhead", bone: "shell", offset: [0, .76, 0] },
  ],
  regions: AMMONITE_REGIONS.map(r => ({ name: r.name, sample: r.colors[0][0] })),
  materials: { ammonite: {
    regions: "tex/ammonite_mask.png",
    tops: { mro: 512 },
    base: "tex/ammonite_base.png", normal: "tex/ammonite_normal.png", packed: "tex/ammonite_packed.png",
    hurt: "tex/ammonite_hurt.png", decay: "tex/ammonite_decay.png",
  } },
  flat: 4,
  budgets: { triangles: [9000, 4160, 1730, 920, 410, 84], texture: { top: 2048, megabytes: 28, layer: 256 } },
} satisfies CreatureAsset;
