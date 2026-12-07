import type { CreatureAsset } from "../../../../../tools/art/spec.ts";
import { retarget } from "../scan_refit/motion.ts";
import native from "../stego/asset.ts";
import bind from "./bind.json";
import layout from "./layout.json";
import seat from "./seat.json";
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

const tek = TEK_STEGO.find(d => d.type === "species")!;
const plates = layout.plates.map(p => p.bone);
const rigid = /^(edge_)?plate_/;

function under(bone: string, root: string): boolean {
  for (let at = bind.names.indexOf(bone); at >= 0; at = bind.parent[at]!) if (bind.names[at] === root) return true;
  return false;
}

// The rider's sockets on the seat bone, where seat.py builds the seat, grips and stirrups.
const seatHead = bind.heads[bind.names.indexOf(seat.bone)]!;
function onSeat(point: readonly number[]): [number, number, number] {
  return [point[0]! - seatHead[0]!, point[1]! - seatHead[1]!, point[2]! - seatHead[2]!];
}
const [hipX, hipY, hipZ] = seat.hip;
const riderSockets = [
  { name: "seat", bone: seat.bone, offset: onSeat(seat.hip) },
  ...(["l", "r"] as const).flatMap((side, i) => {
    const sign = i === 0 ? 1 : -1, { grips, stirrups, knees } = seat;
    const sole = [hipX! + sign * stirrups.across, hipY! - stirrups.below, hipZ! + stirrups.ahead];
    return [
      { name: `knee_${side}`, bone: seat.bone, offset: onSeat([hipX! + sign * knees.across, hipY! + knees.above, hipZ! + knees.ahead]) },
      { name: `grip_${side}`, bone: seat.bone, offset: onSeat([hipX! + sign * grips.across, hipY! + grips.above, hipZ! + grips.ahead]) },
      { name: `sole_${side}`, bone: seat.bone, offset: onSeat(sole) },
      { name: `rest_${side}`, bone: seat.bone, offset: onSeat(sole.map((v, k) => v + stirrups.rest[k]! * (k === 0 ? sign : 1))) },
    ];
  }),
];
const riderNames = new Set(riderSockets.map(s => s.name));
// One narrow piece for each blade, as the Stego has.
const dorsalBlade = [2, .42, .32] as const;
const tailHit = native.hitSurfaces!.find(h => h.root === "tail_1")!;

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D generated this model from the owner's concept picture. SNARK adapted it.",
  makeClips: (id, bones) => retarget(id, bones, tek.combat),
  source: { scripts: ["model.py"] },
  scale: 1,
  skeleton: native.skeleton,
  // The plates moved, so each plate's zone is fitted to its own vertices; edge joints carry no skin.
  zones: [
    ...native.zones.filter(z => !rigid.test(z.on)).map(z => "radius" in z ? {
      ...z, a: offset(z.a!, scale(z.on)), b: offset(z.b!, scale(z.on)), radius: z.radius! * scale(z.on),
    } : z),
    ...plates.map(on => ({ zone: "torso" as const, on, covers: [on] })),
  ],
  // A plate on the tail is a cell of the tail's surface; any other plate is a surface of its own.
  hitSurfaces: [
    { zone: "torso", root: "tail_1", padding: tailHit.padding && Object.fromEntries(Object.entries(tailHit.padding).filter(([b]) => !rigid.test(b))),
      cells: { ...Object.fromEntries(Object.entries(tailHit.cells).filter(([b]) => !rigid.test(b))),
        ...Object.fromEntries(plates.filter(p => under(p, "tail_1")).map(p => [p, dorsalBlade])) } },
    ...plates.filter(p => !under(p, "tail_1")).map(root => ({ zone: "torso" as const, root, cells: { [root]: dorsalBlade } })),
  ],
  fitSaddle: {
    mesh: fitSaddle,
    materials: { stego_saddle: { ...native.worn[0]!.materials.stego_saddle,
      id: "core:stego/stego_saddle", dir: import.meta.dir + "/../stego", span: 0.8362 } },
  },
  sockets: [...riderSockets, ...native.sockets.filter(s => !riderNames.has(s.name)).map(s => {
    if (s.name in bind.footSockets) {
      const sole = bind.footSockets[s.name as keyof typeof bind.footSockets];
      return { ...s, offset: [sole[0]!, sole[1]!, sole[2]!] as const };
    }
    // The tip vertex of the left rear spike.
    if (s.name === "impale") return { ...s, bone: "spike_rear_l", offset: [.279234, .64636, -.433383] as const };
    return { ...s, offset: offset(s.offset, scale(s.bone)) };
  })],
  clips: native.clips,
  feet: native.feet,
  breath: native.breath,
  gaits: native.gaits,
  ground: { ...native.ground, maxStep: native.ground.maxStep * bind.legScale, probe: native.ground.probe * bind.legScale },
  // The plates over the barrel and the first of the tail strike the ground when it falls.
  ragdoll: { ...native.ragdoll!, contacts: [...native.ragdoll!.contacts!.filter(b => !rigid.test(b)),
    ...plates.filter(p => ["chest", "pelvis", "tail_1", "tail_2", "tail_3"].includes(layout.plates.find(q => q.bone === p)!.parent))] },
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
  preserveBones: [...native.preserveBones!.filter(b => !rigid.test(b)), ...plates],
  holdParts: true,
  flat: 1,
  // Twenty-eight whole plate castings bring the closest level to 36,412 triangles; the farther levels keep their budgets.
  budgets: { triangles: [36500, 7200, 3000, 1250, 640, 360], texture: { top: 2048, megabytes: 24, layer: 256 } },
} satisfies CreatureAsset;
