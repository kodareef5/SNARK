import type { CreatureAsset, ZoneSpec } from "../../../../../tools/art/spec.ts";

const limbs = [
  ["fore", "l", "armL", "handL"], ["fore", "r", "armR", "handR"],
  ["hind", "l", "legL", "footL"], ["hind", "r", "legR", "footR"],
] as const;
const feet = limbs.map(([limb, side]) => `${limb}_toes_${side}`);

const zones: ZoneSpec[] = [
  // The armoured belly meets the floor 0.535 m below the shell pivot.
  { zone: "torso", on: "shell", covers: ["shell"], a: [0, .29, -1.04], b: [0, .29, .49], radius: .825 },
  ...["neck_1", "neck_2", "skull", "jaw"].map(on => ({ zone: "head" as const, on, covers: [on] })),
  { zone: "tail", on: "tail_1", covers: ["tail_1"], from: "tail_1", to: "tail_2" },
  { zone: "tail", on: "tail_2", covers: ["tail_2"], from: "tail_2", to: "tail_3" },
  { zone: "tail", on: "tail_3", covers: ["tail_3"], from: "tail_2", to: "tail_3" },
];
for (const [limb, side, shaft, pad] of limbs) {
  for (const part of ["upper", "lower", "foot"]) {
    const on = `${limb}_${part}_${side}`;
    zones.push({ zone: part === "foot" ? pad : shaft, on,
      covers: part === "foot" ? [on, `${limb}_toes_${side}`] : [on] });
  }
}

const loops = new Set(["idle", "walk", "run", "backup", "swim", "swim_idle", "fall", "torpor_idle"]);

export const rigSpec = {
  skeleton: { id: "carbonemys", root: "shell", bones: 29 },
  jointMotion: true,
  zones, feet,
  clips: ["idle", "idle_look", "walk", "run", "backup", "turn", "attack", "retract",
    "swim", "swim_idle", "call", "startled", "flinch", "fall", "land", "torpor_in",
    "torpor_idle", "torpor_eat", "torpor_out", "death"].map(name => ({ name, source: name, loop: loops.has(name) })),
  gaits: {
    walk: { stride: .085 * 2.4 * 4.04, speed: 1.05 },
    run: { stride: .292 * 4.04, speed: 2.10 },
    backup: { stride: .060 * 2.8 * 4.04, stated: "The reverse steps move the body backward." },
    swim: { stride: 3.84, stated: "The four feet paddle freely in water." },
  },
  ragdoll: { limp: 80, bodies: [
    { bone: "shell", mass: .86, massCentre: [0, -.04, -.275] },
    { bone: "skull", mass: .1, swing: 105, twist: 69 },
    { bone: "tail_1", mass: .04, swing: 65, twist: 40 },
  ] },
} satisfies Pick<CreatureAsset, "skeleton" | "jointMotion" | "zones" | "feet" | "clips" | "gaits" | "ragdoll">;
