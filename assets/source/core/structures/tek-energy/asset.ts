import type { MaterialSpec, PiecesAsset } from "../../../../../tools/art/spec.ts";

const swatch = (id: string, tiles: number, flat: [number, number, number]): MaterialSpec => ({
  base: `tex/${id}_base.png`, height: `tex/${id}_height.png`, normal: `tex/${id}_normal.png`,
  packed: `tex/${id}_orm.png`, tiles, flat,
});
const atlas = (id: string, span: number, flat: [number, number, number]): MaterialSpec => ({
  base: `tex/${id}_base.png`, height: `tex/${id}_height.png`, normal: `tex/${id}_normal.png`,
  packed: `tex/${id}_orm.png`, span, flat,
});
const arch = { around: 0.48, above: 0.25 };
const projector = { around: 0.51, above: 0.50 };
// The rotor clears the magnet shoes by 10 mm.
const joint = (x: number, y: number, z: number) => Math.abs(z) < .18 && Math.hypot(x, y-.063) < .462 ? 1 : 0;
const device = (object: string, icon: typeof arch) => ({
  ...(icon === arch ? { joint } : {}),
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
    machined: { ...atlas("machined", 2.5, [66, 72, 76]), tops: { normal: 512 } },
    graphite: swatch("graphite", 0.48, [40, 51, 65]),
    alloy: swatch("alloy", 0.42, [158, 166, 174]),
    cold: { ...swatch("cold", 0.26, [17, 70, 84]), tops: { base: 128, normal: 64 } },
    current: { ...swatch("current", 0.26, [109, 229, 233]), emissive: 1.55, tops: { base: 128, normal: 64 } },
  },
  budgets: { triangles: [8500, 3950, 1800, 800], texture: { top: 1024, megabytes: 10 } },
} satisfies PiecesAsset;
