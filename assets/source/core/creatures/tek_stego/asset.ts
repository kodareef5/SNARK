import type { CreatureAsset } from "../../../../../tools/art/spec.ts";
import { retarget } from "../scan_refit/motion.ts";
import native from "../stego/asset.ts";
import bind from "./bind.json";
import mount from "./saddle.json";
import { fitSaddle } from "./saddle.ts";
import { REGIONS, TEK_STEGO } from "../../../../../content/creatures/tek_stego.ts";

const tops = { normal: 1024, mask: 512, mask2: 512, mro: 128 };

function steps(role: string, top: number) {
  return Object.fromEntries(Array.from({ length: Math.log2(top) + 1 }, (_, level) => {
    const side = 2 ** level;
    return [side, `tex/${role}/${side}.png`];
  }));
}

function scale(bone: string): number {
  const factor = bind.ratios[bind.names.indexOf(bone)];
  if (factor === undefined) throw new Error(`Unmeasured joint ${bone}`);
  return factor;
}

function offset(xyz: readonly [number, number, number], factor: number): [number, number, number] {
  return [xyz[0] * factor, xyz[1] * factor, xyz[2] * factor];
}

const chest = bind.heads[bind.names.indexOf("chest")]!;
const donorChest = [0, 1.70, .42];
const tek = TEK_STEGO.find(d => d.type === "species")!;

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D generated this model from the owner's concept picture. SNARK adapted it.",
  makeClips: (id, bones) => retarget(id, bones, tek.combat),
  source: { scripts: ["model.py"] },
  scale: 1,
  skeleton: native.skeleton,
  zones: native.zones.map(z => "radius" in z ? {
    ...z, a: offset(z.a!, scale(z.on)), b: offset(z.b!, scale(z.on)), radius: z.radius! * scale(z.on),
  } : z),
  hitSurfaces: native.hitSurfaces,
  fitSaddle: {
    mesh: fitSaddle,
    materials: { stego_saddle: { ...native.worn[0]!.materials.stego_saddle,
      id: "core:stego/stego_saddle", dir: import.meta.dir + "/../stego", tiles: 0.84 } },
  },
  sockets: native.sockets.map(s => {
    if (s.bone === "chest") {
      const at = s.offset.map((v, axis) => v + donorChest[axis]! + mount.shift[axis]! - chest[axis]!);
      return { ...s, offset: [at[0]!, at[1]!, at[2]!] as const };
    }
    if (s.name in bind.footSockets) {
      const sole = bind.footSockets[s.name as keyof typeof bind.footSockets];
      return { ...s, offset: [sole[0]!, sole[1]!, sole[2]!] as const };
    }
    if (s.name === "impale") return { ...s, bone: "spike_rear_l", offset: [.27290918, .64329632, -.44758457] as const };
    return { ...s, offset: offset(s.offset, scale(s.bone)) };
  }),
  clips: native.clips,
  feet: native.feet,
  breath: native.breath,
  gaits: native.gaits,
  ground: { ...native.ground, maxStep: native.ground.maxStep * bind.legScale, probe: native.ground.probe * bind.legScale },
  ragdoll: native.ragdoll,
  regions: REGIONS.map(region => ({ name: region.name, sample: region.colors[0]![0] })),
  materials: { body: {
    base: "tex/body_base.png", normal: "tex/body_normal.png", packed: "tex/body_packed.png",
    normalSteps: steps("normal", tops.normal),
    mask2Steps: steps("mask2", tops.mask2),
    regions: { mask: "tex/body_mask.png", mask2: "tex/body_mask2.png" },
    emissive: 1.3, glowRegion: 4, glassRegion: 3,
    hurt: "tex/body_hurt.png", decay: "tex/body_decay.png",
    tops,
  } },
  preserveBones: native.preserveBones,
  holdParts: true,
  flat: 1,
  budgets: { triangles: [32000, 7200, 3000, 1250, 640, 360], texture: { top: 2048, megabytes: 24, layer: 256 } },
} satisfies CreatureAsset;
