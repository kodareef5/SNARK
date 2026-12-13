import type { MaterialSpec, PiecesAsset } from "../../../../../tools/art/spec.ts";

const swatch = (id: string, tiles: number, flat: [number, number, number]): MaterialSpec => ({
  base: `tex/${id}_base.png`, height: `tex/${id}_height.png`, normal: `tex/${id}_normal.png`,
  packed: `tex/${id}_orm.png`, tiles, flat,
});
const arch = { around: 0.48, above: 0.25 };
const projector = { around: 0.51, above: 0.50 };
const device = (object: string, icon: typeof arch) => ({
  object, id: "core:" + object, icon, errors: [.0035, .009, .020],
});
const mineral = (object: string, around: number) => ({
  object, id: "core:" + object + "/dropped", icon: { around, above: 0.98 }, errors: [.0009, .0022, .0047], triangles: [920, 460, 218, 92],
});

export default {
  kind: "pieces",
  source: { scripts: ["model.py"] },
  pieces: [
    device("tek_generator", arch), device("tek_generator_lit", arch),
    device("tek_shield", projector), device("tek_shield_on", projector),
    mineral("element", 0.43), mineral("element_shard", 0.86),
  ],
  materials: {
    graphite: swatch("graphite", 0.48, [35, 45, 60]),
    alloy: swatch("alloy", 0.42, [170, 190, 203]),
    cold: { ...swatch("cold", 0.26, [17, 95, 95]), tops: { normal: 128 } },
    current: { ...swatch("current", 0.26, [43, 218, 218]), emissive: 2.6, tops: { normal: 128 } },
  },
  budgets: { triangles: [4800, 2100, 860, 340], texture: { top: 256, megabytes: 3 } },
} satisfies PiecesAsset;
