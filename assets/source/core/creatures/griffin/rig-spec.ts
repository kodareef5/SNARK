// The griffin's rig as the game reads it: bones, hit capsules, feet, clips, gaits and ragdoll. ref/DESIGN.md has the measures.
import type { CreatureAsset, ZoneSpec } from "../../../../../tools/art/spec.ts";

const SIDES = ["l", "r"] as const;
const side = (s: "l" | "r"): "L" | "R" => (s === "l" ? "L" : "R");

// Fore legs are the hand zones and wings the arm zones, so content can give the wings a multiplier of their own.
const zones: ZoneSpec[] = [
  { zone: "torso", on: "pelvis", covers: ["pelvis", "haunch_l", "haunch_r"] },
  { zone: "torso", on: "loin", covers: ["loin"] },
  { zone: "torso", on: "chest", covers: ["chest", "ribs_l", "ribs_r"] },
  { zone: "torso", on: "withers", covers: ["withers"] },
  ...["neck_1", "neck_2", "neck_3"].map((on): ZoneSpec => ({ zone: "torso", on, covers: [on] })),
  { zone: "head", on: "skull", covers: ["skull", "jaw"] },
  ...[1, 3, 5, 7, 9].map((i): ZoneSpec => ({ zone: "tail", on: `tail_${i}`, covers: [`tail_${i}`, `tail_${i + 1}`] })),
  ...SIDES.flatMap((s): ZoneSpec[] => [
    { zone: `hand${side(s)}`, on: `fore_scapula_${s}`, covers: [`fore_scapula_${s}`], from: `fore_scapula_${s}`, to: `fore_radius_${s}` },
    { zone: `hand${side(s)}`, on: `fore_radius_${s}`, covers: [`fore_radius_${s}`], from: `fore_radius_${s}`, to: `fore_pastern_${s}` },
    { zone: `hand${side(s)}`, on: `fore_pastern_${s}`, covers: [`fore_pastern_${s}`, `fore_palm_${s}`] },
    { zone: `leg${side(s)}`, on: `hind_thigh_${s}`, covers: [`hind_thigh_${s}`], from: `hind_thigh_${s}`, to: `hind_tibia_${s}` },
    { zone: `leg${side(s)}`, on: `hind_tibia_${s}`, covers: [`hind_tibia_${s}`], from: `hind_tibia_${s}`, to: `hind_hock_${s}` },
    { zone: `foot${side(s)}`, on: `hind_hock_${s}`, covers: [`hind_hock_${s}`, `hind_paw_${s}`] },
    ...[2, 3, 4, 5, 6].map((i): ZoneSpec => ({ zone: `arm${side(s)}`, on: `wing_${i}_spar_${s}`, covers: [`wing_${i}_spar_${s}`], from: `wing_${i}_spar_${s}`, to: `wing_${i + 1}_spar_${s}` })),
  ]),
];

const loops = ["idle", "walk", "run", "amble", "stalk", "strut", "hover", "fly", "glide", "dive", "carry", "bank_l", "bank_r", "strafe_l", "strafe_r"];
const once = ["idle_tilt", "idle_scent", "idle_sentry", "idle_mantle", "idle_preen_l", "idle_preen_r", "idle_sway",
  "take_off", "alight", "attack_air", "grab", "release", "beak_high", "beak_mid", "beak_low", "talon_l", "talon_r", "pounce"];

export const rigSpec = {
  // The kit's root holds no skin and only carried the body's travel, which import.py takes off.
  skeleton: { id: "griffin", root: "pelvis", drop: /^root$/, bones: 118 },
  // The wings fold by sliding their feather bones along the spars, so the clips keep joint travel.
  jointMotion: true,
  zones,
  feet: ["fore_palm_l", "fore_palm_r", "hind_paw_l", "hind_paw_r"],
  clips: [...loops, ...once].map((name) => ({ name, source: name, loop: loops.includes(name) })),
  gaits: {
    walk: { stride: 2.54 }, run: { stride: 4.74 }, amble: { stride: 1.56 }, stalk: { stride: 1.31 }, strut: { stride: 1.64 },
  },
} satisfies Pick<CreatureAsset, "skeleton" | "jointMotion" | "zones" | "feet" | "clips" | "gaits">;
