// The griffin's rig as the game reads it: bones, hit capsules, feet, clips, gaits and ragdoll. ref/DESIGN.md has the measures.
import { GRIFFIN_FLY, GRIFFIN_FLY_SPRINT, GRIFFIN_RUN, GRIFFIN_SIZE, GRIFFIN_WALK, kit } from "../../../../../content/creatures/griffin.ts";
import type { CreatureAsset, ZoneSpec } from "../../../../../tools/art/spec.ts";
import stretched from "./ref/gaits.json";
import fitted from "./ref/zones.json";

// Hit capsules fitted to the built skin by ref/zones.ts. The fore legs are the hand zones and the wings the arm zones.
const zones = fitted as ZoneSpec[];
// Ticks of a wingbeat and of a fast one, as clips.py makes them: the kit's 40 and 26 on a griffin 0.8 of the kit, and
// quicker on a smaller one by the square root of how much smaller.
const beat = Math.round(40 * Math.sqrt(GRIFFIN_SIZE / 0.8)), fastBeat = Math.round(26 * Math.sqrt(GRIFFIN_SIZE / 0.8));

// The names the engine looks up come first, with every `idle_` clip. The last line of each list is kept for the later stages.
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
  // On a slope the body tilts and each leg reaches for the ground under its sole, by its two bones above the foot.
  ground: { maxTilt: 35, maxStep: kit(0.625), probe: kit(2.5), legs: (["l", "r"] as const).flatMap((side) => [
    { upper: `fore_radius_${side}`, lower: `fore_pastern_${side}`, end: `fore_palm_${side}`, socket: `fore_sole_${side}` },
    { upper: `hind_tibia_${side}`, lower: `hind_hock_${side}`, end: `hind_paw_${side}`, socket: `hind_sole_${side}` },
  ]) },
  clips: [...loops, ...once].map((name) => ({ name, source: name, loop: loops.includes(name) })),
  // Metres a turn of each clip, as the kit's. The walk is the kit's trot and the run its gallop, each times what
  // gaits.py lengthens its steps by (ref/gaits.json); the other three are the kit's own strides. The rest have no
  // ground under them and are stated. The trot is whole at its walking speed and the gallop at its run: the clips' own
  // speeds are 1.8 and 4.1 m/s, where a walk at 3 would be half of each.
  gaits: {
    walk: { stride: kit(stretched.walk.kit * stretched.walk.gain), speed: GRIFFIN_WALK },
    run: { stride: kit(stretched.run.kit * stretched.run.gain), speed: GRIFFIN_RUN },
    amble: { stride: kit(1.95) }, stalk: { stride: kit(1.6375) }, strut: { stride: kit(2.05) },
    swim: { stride: 4, stated: "It paddles in water, with no ground to hold a foot to; played at its swimming speed, 3 m/s." },
    fly: { stride: (GRIFFIN_FLY * beat) / 30, stated: "It flies, with no ground under it; played alone at ARK's flying speed, 7.5 m/s." },
    fly_fast: { stride: (GRIFFIN_FLY_SPRINT * fastBeat) / 30, stated: "It flies, with no ground under it; played alone at ARK's flying sprint, 15 m/s." },
  },
  // Limp once it lies, so the fall is the clip's and the ragdoll only settles it. The wings are bodies, so they splay
  // where the ground lets them; the tail's middle carries its end. Each limit is well past what the death clip bends
  // that joint as it lies: a joint that goes limp at its limit is pushed back from it, and the body jumps.
  ragdoll: { limp: 44, bodies: [
    { bone: "pelvis", mass: 0.34 }, { bone: "chest", mass: 0.26, swing: 40, twist: 30 },
    { bone: "skull", mass: 0.06, swing: 110, twist: 120 }, { bone: "tail_3", mass: 0.02, swing: 75, twist: 40 },
    ...(["l", "r"] as const).flatMap((side) => [
      { bone: `wing_2_spar_${side}`, mass: 0.05, swing: 150, twist: 100 },
      { bone: `fore_radius_${side}`, mass: 0.04, swing: 130, twist: 70 },
      { bone: `hind_tibia_${side}`, mass: 0.05, swing: 100, twist: 50 },
    ]),
  ],
  contacts: ["loin", "withers", "neck_1", "neck_3", "jaw", "tail_1", "tail_5", "tail_7", "tail_9",
    "fore_scapula_l", "fore_scapula_r", "hind_thigh_l", "hind_thigh_r", "hind_hock_l", "hind_hock_r"] },
} satisfies Pick<CreatureAsset, "skeleton" | "jointMotion" | "zones" | "feet" | "ground" | "clips" | "gaits" | "ragdoll">;
