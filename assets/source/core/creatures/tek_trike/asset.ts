import type { CreatureAsset } from "../../../../../tools/art/spec.ts";
import { retarget } from "../scan_refit/motion.ts";
import native from "../trike/asset.ts";
import bind from "./bind.json";
import { REGIONS, TEK_TRIKE } from "../../../../../content/creatures/tek_trike.ts";

const tops = { normal: 1024, mask: 512, mask2: 512, mro: 256 };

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

// The retargeted hind legs twist up to 53 degrees at the hip, 42 at the knee and 71 at the hock.
const hindTwist: Record<string, number> = {
  back_upper_l: 55, back_upper_r: 55, back_lower_l: 45, back_lower_r: 45, back_foot_l: 75, back_foot_r: 75,
};
const tek = TEK_TRIKE.find(d => d.type === "species")!;

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D generated this model from the owner's concept picture. SNARK adapted it.",
  makeClips: (id, bones) => retarget(id, bones, tek.combat),
  source: { scripts: ["model.py"] },
  scale: 1,
  skeleton: native.skeleton,
  zones: native.zones.map(z => "radius" in z ? {
    ...z, a: offset(z.a, scale(z.on)), b: offset(z.b, scale(z.on)), radius: z.radius * scale(z.on),
  } : z),
  hitSurfaces: native.hitSurfaces.map(s => ({
    ...s, cells: Object.fromEntries(Object.entries(s.cells).flatMap(([bone, cell]) => cell ? [[bone, cell] as const] : [])),
  })),
  sockets: native.sockets.map(s => ({ ...s, offset: offset(s.offset, s.bone === "chest" ? 1 : scale(s.bone)) })),
  clips: native.clips,
  feet: native.feet,
  breath: native.breath,
  gaits: native.gaits,
  ground: { ...native.ground, maxStep: native.ground.maxStep * bind.legScale, probe: native.ground.probe * bind.legScale },
  ragdoll: { ...native.ragdoll, bodies: native.ragdoll.bodies.map(body => ({
    ...body, twist: hindTwist[body.bone] ?? body.twist,
    ...(body.massCentre && { massCentre: offset(body.massCentre, scale(body.bone)) }),
  })) },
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
  preserveBones: ["frill_l", "frill_r", "horn_l", "horn_r", "horn_nose", "tail_tip"],
  holdParts: true,
  flat: 1,
  budgets: { triangles: [32000, 11000, 5200, 2300, 960, 576], texture: { top: 2048, megabytes: 20, layer: 256 } },
} satisfies CreatureAsset;
