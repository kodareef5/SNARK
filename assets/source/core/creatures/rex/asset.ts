import { trail } from "../trail_tack.ts";
// The Tyrannosaurus, built from Patch's animated T-rex (ref/SOURCES.md, ref/DESIGN.md). The plan that made it is
// planning/workstreams/rex2.md.
import { defaultPalette, nearestColour } from "../../../../../shared/pack/palette.ts";
import type { CreatureAsset, ZoneSpec } from "../../../../../tools/art/spec.ts";
import { rexArmorDistance } from "./tek_distance.ts";
import rider from "./ref/rider.json";
import fitted from "./ref/zones.json";

const palette = defaultPalette();
// The six dye regions, named as the earlier Rex's were so a saved animal keeps its colours. Each sample is the
// region's first wild colour (content/creatures/rex.ts), for the review sheet.
const regions = [
  ["Flanks", 0x54412e], ["Throat and belly", 0x9a7f5b], ["Dorsal bars", 0x3a261c],
  ["Face and nasal ridges", 0x655038], ["Limbs and tail bands", 0x54412e], ["Claws and brow scutes", 0x3a261c],
] as const;

// Hit capsules fitted to the built skin by ref/zones.ts, along each bone.
const zones = fitted as ZoneSpec[];

// The sword play is keyed for both sides: "_l" starts with the blade out the Rex's left, "_r" is its mirror (clips.py).
const sided = (names: readonly string[]): string[] => names.flatMap((name) => [`${name}_l`, `${name}_r`]);
const loop = ["idle", "walk", "run", "swim", "swim_idle", "fall", "torpor_idle", ...sided(["sword_idle", "sword_wound", "sword_guard"])];
const single = ["idle_look", "idle_scent", "attack", "call", "startled", "flinch", "land", "turn", "torpor_in", "torpor_eat", "torpor_out", "death",
  "sword_hold", "sword_chop", "sword_spin", ...sided(["sword_slice_1", "sword_slice_2", "sword_finish", "sword_wind", "sword_sweep", "sword_toss", "sword_parry", "sword_recoil", "sword_stagger"])];

export default {
  modelCredit: "Animated T-rex by Patch, made with anymove (https://patch.gg/create/toolbox/assets/anymove:trex), CC0 1.0. Adapted for SNARK",
  kind: "creature",
  source: { scripts: ["import.py", "gaits.py", "clips.py", "saddle.py", "tek_saddle.py"] },
  scale: 1,
  skeleton: { id: "rex", root: "pelvis", bones: 25 },
  zones,
  // Offsets are from each bone's joint at rest, in metres (ref/caps.ts prints where they land). The seat and the
  // rider's grips, footrests, soles and knees follow ref/rider.json. The vent is under the
  // root of the tail.
  sockets: [
    ...Object.entries(rider).map(([name, offset]) => ({ name, bone: "spine", offset: offset as [number, number, number] })),
    ...(["l", "r"] as const).flatMap((side, i) => [
      { name: `trail_sole_${side}`, bone: "spine", offset: [i ? -.711 : .711, .973, .57] as const },
      { name: `trail_rest_${side}`, bone: "spine", offset: [i ? -.711 : .711, 1.038, .45] as const },
      { name: `trail_knee_${side}`, bone: "spine", offset: [i ? -.43 : .43, 1.185, .625] as const },
    ]),
    { name: "tek_muzzle_l", bone: "chest", offset: [1.23, .67, 1.82] },
    { name: "tek_muzzle_r", bone: "chest", offset: [-1.23, .67, 1.82] },
    { name: "overhead", bone: "spine", offset: [0, 2.4, 0.3] },
    { name: "head", bone: "skull", of: ["skull"], at: "top" },
    { name: "mouth", bone: "jaw", of: ["jaw"], at: "front" },
    { name: "bite", bone: "skull", of: ["skull"], at: "front" },
    { name: "vent", bone: "pelvis", offset: [0, -0.85, -1.0] },
    // Where the greatsword's grip lies across the jaws, resting on the lower teeth, 1.35 m along the jaw.
    { name: "grip", bone: "jaw", offset: [0, -0.094, 1.35] },
  ],
  regions: regions.map(([name, rgb]) => ({ name, sample: nearestColour(palette, rgb >>> 16, (rgb >>> 8) & 255, rgb & 255) })),
  clips: [...loop, ...single].map((name) => ({ name, source: name, loop: loop.includes(name) })),
  // tex/rex_normal.png and rex_packed.png are the source's own (ref/prepare.py); the rest are made by ref/paint.py.
  materials: {
    rex: {
      base: "tex/rex_base.png", normal: "tex/rex_normal.png", packed: "tex/rex_packed.png",
      regions: { mask: "tex/rex_mask.png", mask2: "tex/rex_mask2.png" },
      hurt: "tex/rex_hurt.png", decay: "tex/rex_decay.png",
    },
  },
  feet: ["toes_l", "toes_r"],
  // How far the source's Walk_Root and Run_Root travel in one cycle (ref/gait.py).
  gaits: {
    walk: { stride: 4.23 }, run: { stride: 6.29 },
    swim: { stride: 3.8, stated: "Alternating hindlimb strokes at three metres per second." },
  },
  budgets: { triangles: [58000, 30000, 14500, 6200, 2600, 1000, 300, 112], texture: { top: 4096, megabytes: 64, layer: 256 } },
  flat: 5,
  // Limp as the death clip's roll ends, at tick 46, so it settles quickly from lying. Each limit is a little past what
  // the clips bend that joint. The sword clips are left out: they turn the head up to 100 degrees on the hips.
  ragdoll: { limp: 46, bodies: [
    { bone: "pelvis", mass: 0.4 }, { bone: "skull", mass: 0.08, swing: 62, twist: 18 },
    { bone: "tail_3", mass: 0.082, swing: 33, twist: 13 },
    ...(["l", "r"] as const).flatMap((side) => [
      { bone: `forearm_${side}`, mass: 0.012, swing: 51, twist: 58 },
      { bone: `shank_${side}`, mass: 0.12, swing: 76, twist: 28 },
      { bone: `toes_${side}`, mass: 0.1, swing: 75, twist: 45 },
    ]),
  ],
  // The thighs are wider than the hips, and the trunk and tail root carry the body on the ground. Their capsules ride
  // on the pelvis body, so a fallen Rex rests on them and its thigh doesn't sink. The tail's end rides on the middle of
  // the tail: as a body of its own, light and long, it kept swinging after the rest had settled.
  contacts: ["thigh_l", "thigh_r", "metatarsus_l", "metatarsus_r", "humerus_l", "humerus_r", "spine", "chest", "neck_1", "neck_2", "jaw", "tail_1", "tail_2", "tail_4", "tail_5"] },
  // Its saddle, fitted by saddle.py.
  worn: [{
    item: "core:saddle_rex", object: "saddle",
    materials: { rex_saddle: trail },
    budgets: { triangles: [4800, 1600, 550, 360] }, flat: 2,
  }, {
    item: "core:saddle_rex_tek", object: "saddle_tek",
    materials: {
      rex_tek_shell: { base: "tex/tek_base.png", normal: "tex/tek_normal.png", packed: "tex/tek_mro.png", height: "tex/tek_height.png" },
      rex_tek_glass: { base: "tex/tek_glass_base.png", packed: "tex/tek_glass_mro.png", flat: [32, 62, 64] },
      rex_tek_lens: { tint: [.044, .610, .799], emissive: 1.38, indicator: true, flat: [59, 205, 231] },
    },
    authoredSurface: true, distanceLods: rexArmorDistance, budgets: { triangles: [20000, 11000, 6200, 1800, 850, 410, 220, 112] }, flat: 3,
  }],
} satisfies CreatureAsset;
