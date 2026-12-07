import type { CreatureAsset, Vec3 } from "../../../../../tools/art/spec.ts";
import { retarget } from "../scan_refit/motion.ts";
import native from "../parasaur/asset.ts";
import bind from "./bind.json";
import { REGIONS, TEK_PARASAUR } from "../../../../../content/creatures/tek_parasaur.ts";
import { SEAT_LIFT, fitSaddle, nativeHead, spread } from "./saddle.ts";

const tops = { normal: 1024, mask: 512, mask2: 512, mro: 256 };

function steps(role: string, top: number) {
  return Object.fromEntries(Array.from({ length: Math.log2(top) + 1 }, (_, level) => {
    const side = 2 ** level;
    return [side, `tex/${role}/${side}.png`];
  }));
}

function measured(table: readonly number[], bone: string): number {
  const factor = table[bind.names.indexOf(bone)];
  if (factor === undefined) throw new Error(`Unmeasured joint ${bone}`);
  return factor;
}

const scale = (bone: string) => measured(bind.ratios, bone);
const girth = (bone: string) => measured(bind.girths, bone);

function offset(xyz: readonly [number, number, number], factor: number): Vec3 {
  return [xyz[0] * factor, xyz[1] * factor, xyz[2] * factor];
}

// The seat and the nameplate keep their place above the trunk, which stands where the Parasaur's does.
const trunk = new Set(["pelvis", "chest"]);
function shift(bone: string, xyz: readonly [number, number, number], riding: boolean): Vec3 {
  const head = bind.heads[bind.names.indexOf(bone)]!, rest = nativeHead(bone);
  const out = riding ? spread(xyz[0]) : 0, lift = riding ? SEAT_LIFT : 0;
  return [xyz[0] + out + rest[0] - head[0], xyz[1] + rest[1] - head[1] + lift, xyz[2] + rest[2] - head[2]];
}
const riding = new Set(["seat", "grip_l", "grip_r", "rest_l", "rest_r", "sole_l", "sole_r", "knee_l", "knee_r"]);
const tek = TEK_PARASAUR.find(d => d.type === "species")!;

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D generated this model from the owner's concept picture. SNARK adapted it.",
  makeClips: (id, bones) => retarget(id, bones, tek.combat),
  source: { scripts: ["model.py"] },
  scale: 1,
  // The fin under the saddle rides a joint after the Parasaur's, which a saddle hides.
  skeleton: { ...native.skeleton, bones: bind.names.length, order: bind.names },
  saddleHides: ["fin_seat"],
  zones: native.zones.map(z => "radius" in z ? {
    ...z, a: offset(z.a, scale(z.on)), b: offset(z.b, scale(z.on)), radius: z.radius * girth(z.on),
  } : z),
  hitSurfaces: native.hitSurfaces.map(s => ({
    ...s, cells: Object.fromEntries(Object.entries(s.cells).flatMap(([bone, cell]) => cell ? [[bone, cell] as const] : [])),
  })),
  sockets: native.sockets.map(s => ({
    ...s, offset: trunk.has(s.bone) ? shift(s.bone, s.offset, riding.has(s.name)) : offset(s.offset, scale(s.bone)),
  })),
  clips: native.clips,
  feet: native.feet,
  gaits: native.gaits,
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
  preserveBones: ["crest_root", "crest_tip"],
  holdParts: true,
  flat: 2,
  budgets: { triangles: [22000, 9200, 4400, 1850, 750, 324, 164], texture: { top: 2048, megabytes: 20, layer: 256 } },
  fitSaddle: { mesh: fitSaddle, materials: { parasaur_tack: { ...native.worn[0]!.materials.parasaur_tack!,
    id: "core:parasaur/parasaur_tack", dir: import.meta.dir + "/../parasaur", span: 17.4682 } } },
} satisfies CreatureAsset;
