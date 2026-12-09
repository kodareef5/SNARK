// The griffin's rig as the game reads it: bones, hit capsules, feet, clips, gaits and ragdoll. ref/DESIGN.md has the measures.
import type { CreatureAsset, ZoneSpec } from "../../../../../tools/art/spec.ts";
import fitted from "./ref/zones.json";

// Hit capsules fitted to the built skin by ref/zones.ts. The fore legs are the hand zones and the wings the arm zones.
const zones = fitted as ZoneSpec[];

// The first line of each is the names the engine looks up; the second is kept for the later stages.
const loops = ["idle", "walk", "run", "swim", "swim_idle", "fall", "torpor_idle", "hover", "fly", "fly_fast", "glide", "dive", "carry",
  "amble", "stalk", "strut", "bank_l", "bank_r", "strafe_l", "strafe_r"];
const once = ["idle_tilt", "idle_scent", "idle_sentry", "idle_mantle", "idle_preen_l", "idle_preen_r", "idle_sway",
  "attack", "call", "startled", "flinch", "land", "turn", "torpor_in", "torpor_eat", "torpor_out", "death", "take_off", "attack_air", "grab", "release",
  "alight", "beak_high", "beak_mid", "beak_low", "talon_l", "talon_r", "pounce"];

export const rigSpec = {
  // The kit's root holds no skin and only carried the body's travel, which import.py takes off.
  skeleton: { id: "griffin", root: "pelvis", drop: /^root$/, bones: 118 },
  // The wings fold by sliding their feather bones along the spars, so the clips keep joint travel.
  jointMotion: true,
  zones,
  feet: ["fore_palm_l", "fore_palm_r", "hind_paw_l", "hind_paw_r"],
  clips: [...loops, ...once].map((name) => ({ name, source: name, loop: loops.includes(name) })),
  // Metres a turn of each clip. The walk is the kit's trot and the run its gallop, each with its steps lengthened
  // (gaits.py); the other three are the kit's own strides at this size. The rest have no ground under them and are stated.
  gaits: {
    walk: { stride: 2.54 }, run: { stride: 4.74 }, amble: { stride: 1.56 }, stalk: { stride: 1.31 }, strut: { stride: 1.64 },
    swim: { stride: 4, stated: "It paddles in water, with no ground to hold a foot to; played at its swimming speed, 3 m/s." },
    fly: { stride: 10, stated: "It flies, with no ground under it; played alone at ARK's flying speed, 7.5 m/s." },
    fly_fast: { stride: 13, stated: "It flies, with no ground under it; played alone at ARK's flying sprint, 15 m/s." },
  },
  // Limp once it lies, so the fall is the clip's and the ragdoll only settles it. The wings are bodies, so they splay
  // where the ground lets them; the tail's middle carries its end. Each limit is a little past what the clips bend that
  // joint, but the skull's twist: preening turns the head 155 degrees.
  ragdoll: { limp: 44, bodies: [
    { bone: "pelvis", mass: 0.34 }, { bone: "chest", mass: 0.26, swing: 30, twist: 20 },
    { bone: "skull", mass: 0.06, swing: 95, twist: 60 }, { bone: "tail_3", mass: 0.02, swing: 60, twist: 25 },
    ...(["l", "r"] as const).flatMap((side) => [
      { bone: `wing_2_spar_${side}`, mass: 0.05, swing: 115, twist: 75 },
      { bone: `fore_radius_${side}`, mass: 0.04, swing: 105, twist: 50 },
      { bone: `hind_tibia_${side}`, mass: 0.05, swing: 80, twist: 35 },
    ]),
  ],
  contacts: ["loin", "withers", "neck_1", "neck_3", "jaw", "tail_1", "tail_5", "tail_7", "tail_9",
    "fore_scapula_l", "fore_scapula_r", "hind_thigh_l", "hind_thigh_r", "hind_hock_l", "hind_hock_r"] },
} satisfies Pick<CreatureAsset, "skeleton" | "jointMotion" | "zones" | "feet" | "clips" | "gaits" | "ragdoll">;
