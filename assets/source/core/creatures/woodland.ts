import type { CreatureAsset, SocketSpec, ZoneName, ZoneSpec } from "../../../../tools/art/spec.ts";

type Steps = Record<string, { stride: number, speed: number, plant: number[], duty: number }>;
type Rider = Record<"seat" | "grip" | "knee" | "rest" | "sole", number[]>;

export function woodland(id: string, steps: Steps, regions: CreatureAsset["regions"],
  [chest, centre, overhead, fore, hind, depth, swim]: [number, number, number, number, number, number, number],
  mouth: [number, number, number], bite: [number, number, number],
  triangles: number[], rider?: Rider): CreatureAsset {
  const saddle = id === "direbear";
  const low = id === "dimetrodon";
  const legs = (["fore", "hind"] as const).flatMap(pair => (["l", "r"] as const).map(side => ({
    upper: `${pair}_upper_${side}`, lower: `${pair}_lower_${side}`, end: `${pair}_paw_${side}`,
    socket: `${pair}_foot_${side}`, height: pair === "fore" ? fore : hind,
    limb: pair === "fore" ? side === "l" ? "armL" : "armR" : side === "l" ? "legL" : "legR",
    paw: pair === "fore" ? side === "l" ? "handL" : "handR" : side === "l" ? "footL" : "footR",
  } as const)));

  function fit(zone: ZoneName, on: string): ZoneSpec {
    return { zone, on, covers: [on] };
  }

  function tack(name: string, at: number[], sign = 1): SocketSpec {
    return { name, bone: "chest", offset: [sign * at[0]!, at[1]! - chest, at[2]! - centre] };
  }

  const loops = ["idle", "walk", "trot", "run", "swim", "swim_idle", "fall", "carried", "torpor_idle"];
  const once = ["idle_look", "idle_groom", "attack", "land", "turn", "call", "startled", "flinch",
    "torpor_in", "torpor_out", "torpor_eat", "death"];

  if (saddle) once.push("swipe");
  return {
    kind: "creature",
    modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the game mesh, maps, rig, and motion.",
    source: { scripts: ["model.py", ...(saddle ? ["saddle.py"] : []), "motions.py"] },
    scale: 1, skeleton: { id, root: "pelvis", bones: saddle ? 19 : 21 },
    clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
    feet: legs.map(l => l.end),
    ground: { maxStep: low ? .085 : .21, maxTilt: 26, probe: .78, legs },
    gaits: {
      ...Object.fromEntries(Object.entries(steps).map(([name, g]) => [name, {
        stride: g.stride, speed: g.speed,
        footfalls: g.plant.map((plant, i) => ({ foot: legs[i]!.end, plant, lift: (plant + g.duty) % 1 })),
      }])),
      swim: { stride: 26 * swim / 30, stated: "The feet paddle without ground contact." },
    },
    zones: [
      fit("torso", "pelvis"), fit("torso", "chest"), fit("torso", "neck"),
      fit("head", "head"), fit("head", "jaw"),
      ...(saddle ? [1, 2] : [1, 2, 3, 4]).map(i => fit("tail", "tail_" + i)),
      ...legs.flatMap(l => [fit(l.limb, l.upper), fit(l.limb, l.lower), fit(l.paw, l.end)]),
    ],
    hitSurfaces: [
      { zone: "torso", root: "pelvis", cells: {
        pelvis: [2, low ? .39 : 3, 2], chest: [2, low ? .39 : 3, 2], neck: [2, 3, 2],
      } },
      { zone: "head", root: "head", cells: { head: [1, 3, low ? .17 : saddle ? .35 : .275], jaw: [1, 3, 2] } },
      { zone: "tail", root: "tail_1", cells: Object.fromEntries(
        (saddle ? [1, 2] : [1, 2, 3, 4]).map(i => ["tail_" + i, [1, 2, 3] as const])) },
      ...legs.flatMap(l => [
        { zone: l.limb, root: l.upper, cells: { [l.upper]: [2, 3, 2] as const, [l.lower]: [2, 3, 2] as const } },
        { zone: l.paw, root: l.end, cells: { [l.end]: [2, 3, 2] as const } },
      ]),
    ],
    sockets: [
      { name: "mouth", bone: "jaw", offset: mouth },
      { name: "bite", bone: "head", offset: bite },
      { name: "head", bone: "head", offset: [0, .06, bite[2] / 2] },
      { name: "vent", bone: "tail_1", offset: [0, -fore, -.055] },
      tack("overhead", [0, overhead, centre]),
      ...(rider ? [tack("seat", rider.seat),
      ...["l", "r"].flatMap(side => (["grip", "knee", "rest", "sole"] as const)
        .map(part => tack(part + "_" + side, rider[part], side === "l" ? 1 : -1)))] : []),
      ...(saddle ? [{ name: "claw", bone: "fore_paw_l", offset: [0, -.11, .22] as const }] : []),
      ...legs.map(l => ({ name: l.socket, bone: l.end, offset: [0, -l.height, depth] as const })),
    ],
    ragdoll: { limp: 33, contacts: saddle ? ["tail_2"] : ["tail_2", "tail_4"], bodies: [
      { bone: "pelvis", mass: 320 }, { bone: "chest", mass: 340, swing: 34, twist: 23 },
      { bone: "head", mass: 154, swing: 65, twist: 36 },
      // Each tail body carries two bones, with its mass between the two contacts.
      { bone: "tail_1", mass: 6, massCentre: [0, 0, saddle ? -.045 : -.145], swing: 55, twist: 36 },
      ...(saddle ? [] : [{ bone: "tail_3", mass: 2, massCentre: [0, 0, -.14] as const, swing: 38, twist: 36 }]),
      ...legs.map(l => ({ bone: l.upper, mass: 32, swing: 105, twist: 54 })),
    ] },
    regions,
    materials: { [id]: {
      tops: { mask: 512, mask2: 512, mro: 512 },
      base: `tex/${id}_base.png`, normal: `tex/${id}_normal.png`, packed: `tex/${id}_packed.png`,
      regions: { mask: `tex/${id}_mask.png`, mask2: `tex/${id}_mask2.png` }, hurt: `tex/${id}_hurt.png`, decay: `tex/${id}_decay.png`,
    } },
    flat: 4,
    budgets: { triangles, texture: { top: low ? 1024 : 2048, megabytes: low ? 13 : 28, layer: 256 } },
    worn: saddle ? [{
      item: "core:saddle_direbear", object: "saddle",
      materials: { tack: {
        base: "tex/tack_base.png", normal: "tex/tack_normal.png", packed: "tex/tack_packed.png",
      } },
      flat: 2, budgets: { triangles: [5400, 1200, 320, 86] },
    }] : [],
  };
}
