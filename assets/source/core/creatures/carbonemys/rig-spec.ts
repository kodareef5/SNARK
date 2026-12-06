import type { CreatureAsset, HitSurfaceSpec, ZoneSpec } from "../../../../../tools/art/spec.ts";

const limbs = [
  ["fore", "l", "armL", "handL"], ["fore", "r", "armR", "handR"],
  ["hind", "l", "legL", "footL"], ["hind", "r", "legR", "footR"],
] as const;
const feet = limbs.map(([limb, side]) => `${limb}_toes_${side}`);

const zones: ZoneSpec[] = [
  // The armoured belly meets the floor 0.535 m below the shell pivot.
  { zone: "torso", on: "shell", covers: ["shell"], a: [0, .29, -1.04], b: [0, .29, .49], radius: .825 },
  ...["neck_1", "neck_2"].map(on => ({ zone: "torso" as const, on, covers: [on] })),
  ...["skull", "jaw"].map(on => ({ zone: "head" as const, on, covers: [on] })),
  { zone: "tail", on: "tail_1", covers: ["tail_1"], from: "tail_1", to: "tail_2" },
  { zone: "tail", on: "tail_2", covers: ["tail_2"], from: "tail_2", to: "tail_3" },
  { zone: "tail", on: "tail_3", covers: ["tail_3"], from: "tail_2", to: "tail_3" },
];
const hitSurfaces: HitSurfaceSpec[] = [
  { zone: "torso", root: "shell", cells: {
    shell: [.42, .50, .42], neck_1: [.35, .40, .30], neck_2: [.35, .40, .30], socket_liners: [.58, .65, .55],
  } },
  { zone: "head", root: "skull", cells: { skull: [.33, .31, .28], jaw: [.4, .4, .33] } },
  { zone: "tail", root: "tail_1", cells: { tail_1: [.5, .5, .33], tail_2: [.5, .5, .33], tail_3: [.5, .5, .33] } },
];
for (const [limb, side, shaft, pad] of limbs) {
  const upper = `${limb}_upper_${side}`, lower = `${limb}_lower_${side}`;
  const foot = `${limb}_foot_${side}`, toes = `${limb}_toes_${side}`;
  hitSurfaces.push(
    { zone: shaft, root: upper, cells: { [upper]: [.45, .42, .40], [lower]: [.45, .42, .40] } },
    { zone: pad, root: foot, cells: { [foot]: [.4, .4, .32], [toes]: [.4, .4, .32] } },
  );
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
  zones, hitSurfaces, feet,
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
} satisfies Pick<CreatureAsset, "skeleton" | "jointMotion" | "zones" | "hitSurfaces" | "feet" | "clips" | "gaits" | "ragdoll">;
