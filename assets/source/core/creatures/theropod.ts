import type { CreatureAsset, HitSurfaceSpec, RegionSpec, SocketSpec, ZoneName, ZoneSpec } from "../../../../tools/art/spec.ts";

type Rider = Record<"seat" | "grip" | "knee" | "rest" | "sole", number[]>;
type Step = { stride: number; speed: number; plant: number[]; duty: number };

function fit(zone: ZoneName, on: string): ZoneSpec {
  return { zone, on, covers: [on] };
}

const anatomy = {
  allosaur: {
    chest: [2.08, .68], mouth: [-.4, .77], bite: [-.13, 1.2], head: [.17, .566], vent: [-.51, -.12], foot: [-.12, .21],
  },
  baryonyx: {
    chest: [1.98, .61], mouth: [-.43, .74], bite: [-.19, 1.31], head: [.19, .44], vent: [-.34, -.17], foot: [-.12, .16],
  },
  yutyrannus: {
    chest: [2.54, 1.21], mouth: [-.51, .67], bite: [-.15, 1.35], head: [.25, .54], vent: [-.66, -.21], foot: [-.15, .21],
  },
  carno: {
    chest: [1.73, .65], mouth: [-.425, .556], bite: [-.075, .795], head: [.12, .46], vent: [-.48, -.15], foot: [-.12, .19],
  },
  deinonychus: {
    chest: [.84, .18], mouth: [-.221, .294], bite: [-.054, .47], head: [.04, .21], vent: [-.23, -.06], foot: [-.055, .113],
  },
} as const;

export function theropod(id: keyof typeof anatomy, regions: RegionSpec[], rider: Rider, steps: Record<string, Step>): CreatureAsset {
  const allo = id === "allosaur", bary = id === "baryonyx", sides = ["l", "r"] as const;
  const carno = id === "carno", light = id === "deinonychus";
  const legs = sides.map(side => ({
    end: "toes_" + side, socket: "foot_" + side,
  }));
  const { chest: [chestY, chestZ], mouth, bite, head, vent, foot } = anatomy[id];
  function tack(name: string, at: number[], sign = 1): SocketSpec {
    return { name, bone: "chest", offset: [sign * at[0]!, at[1]! - chestY, at[2]! - chestZ] };
  }
  const loops = ["idle", "walk", "trot", "run", "swim", "swim_idle", "fall", "carried", "torpor_idle"];
  const once = ["idle_look", "idle_scent", "attack", "land", "turn", "call", "startled", "flinch",
    "torpor_in", "torpor_out", "torpor_eat", "death"];
  if (allo) once.push("gash");
  if (light) once.push("bite");
  if (carno) {
    loops.push("charge");
    once.push("charge_windup", "charge_stop");
  }
  if (bary) {
    loops.push("swim_sprint", "swim_turn", "swim_ascend", "swim_descend");
    once.push("tailspin");
  }
  const stated = "The feet kick clear of the bottom.";
  return {
    kind: "creature",
    modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the game mesh, maps, rig, motion and saddle.",
    source: { scripts: ["model.py"] },
    scale: 1, skeleton: { id, root: "pelvis", bones: 26 },
    clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
    feet: legs.map(l => l.end),
    ...(allo || carno || light ? { ground: { maxStep: light ? .19 : .34, maxTilt: 22, probe: light ? .45 : .95, legs: sides.map(side => ({
      upper: "thigh_" + side, lower: "shank_" + side, end: "hock_" + side, socket: "foot_" + side,
    })) } } : {}),
    gaits: {
      ...Object.fromEntries(Object.entries(steps).map(([name, g]) => [name, {
        stride: g.stride, speed: g.speed,
        footfalls: g.plant.map((plant, i) => ({ foot: legs[i]!.end, plant, lift: (plant + g.duty) % 1 })),
      }])),
      swim: { stride: bary ? 26 * 8.5 / 30 : 3.8, stated },
      ...(bary ? { swim_sprint: { stride: 21 * 12.75 / 30, speed: 12.75, stated } } : {}),
    },
    zones: [
      ...["pelvis", "chest", "neck_1", "neck_2"].map(name => fit("torso", name)),
      fit("head", "head"), fit("head", "jaw"),
      ...[1, 2, 3, 4, 5, 6].map(i => fit("tail", "tail_" + i)),
      ...sides.flatMap(side => [
        ...["thigh", "shank", "hock"].map(name => fit(side === "l" ? "legL" : "legR", name + "_" + side)),
        fit(side === "l" ? "footL" : "footR", "toes_" + side),
        ...["arm", "forearm"].map(name => fit(side === "l" ? "armL" : "armR", name + "_" + side)),
        fit(side === "l" ? "handL" : "handR", "hand_" + side),
      ]),
    ],
    // Fit the skull and jaw separately so a shot can pass between the open teeth.
    ...(carno || light ? { hitSurfaces: [{ zone: "head", root: "head", cells: carno
      ? { head: [.55, .495, .58], jaw: [1, 1, .59] }
      : { head: [.29, .318, .42], jaw: [1, 1, .42] },
    }] satisfies HitSurfaceSpec[] } : {}),
    sockets: [
      { name: "mouth", bone: "jaw", offset: [0, ...mouth] },
      { name: "bite", bone: "head", offset: [0, ...bite] },
      { name: "head", bone: "head", offset: [0, ...head] },
      { name: "vent", bone: "tail_1", offset: [0, ...vent] },
      ...(carno ? [{ name: "horns", bone: "head", offset: [0, .35, .46] } as const] : []),
      ...(light ? [{ name: "talon", bone: "toes_l", offset: [-.07, .115, .15] } as const] : []),
      ...(bary ? [{ name: "tail_sweep", bone: "tail_3", offset: [0, 0, -.48] } as const] : []),
      tack("overhead", [0, rider.seat[1]! + .64, rider.seat[2]!]), tack("seat", rider.seat),
      ...sides.flatMap(side => (["grip", "knee", "rest", "sole"] as const)
        .map(part => tack(part + "_" + side, rider[part], side === "l" ? 1 : -1))),
      ...legs.map(l => ({ name: l.socket, bone: l.end, offset: [0, ...foot] as const })),
    ],
    ragdoll: { limp: 39, bodies: [
      { bone: "pelvis", mass: 490 }, { bone: "chest", mass: 320, swing: 26, twist: 20 },
      { bone: "head", mass: 128, swing: 69, twist: 39 },
      { bone: "tail_1", mass: 85, swing: 38, twist: 22 }, { bone: "tail_3", mass: 45, swing: 42, twist: 26 },
      { bone: "tail_5", mass: 24, swing: 54, twist: 34 },
      ...sides.flatMap(side => [
        { bone: "thigh_" + side, mass: 105, swing: 99, twist: 54 },
        { bone: "shank_" + side, mass: 51, swing: carno ? 106 : 100, twist: 42 },
      ]),
    ] },
    regions,
    materials: { [id]: {
      tops: { mask: 512, mask2: 512, mro: light ? 256 : 512 },
      base: `tex/${id}_base.png`, normal: `tex/${id}_normal.png`, packed: `tex/${id}_packed.png`,
      regions: carno || light ? { mask: `tex/${id}_mask.png`, mask2: `tex/${id}_mask2.png` } : `tex/${id}_mask.png`,
      hurt: `tex/${id}_hurt.png`, decay: `tex/${id}_decay.png`,
    } },
    flat: 4,
    budgets: {
      triangles: light ? [5200, 2400, 960, 390, 160, 72] : [carno ? 10300 : bary || allo ? 11700 : 13000, 5200, 2100, 790, 280, 94],
      texture: { top: light ? 1024 : 2048, megabytes: light ? 15 : 28, layer: 256 },
    },
    worn: [{
      item: "core:saddle_" + id, object: "saddle",
      materials: { tack: { ...(light ? { tops: { base: 512, normal: 512, mro: 256 } } : {}),
        base: "tex/tack_base.png", normal: "tex/tack_normal.png", packed: "tex/tack_packed.png" } },
      flat: 2, budgets: { triangles: light ? [2500, 740, 220, 72] : [allo || carno ? 3900 : 5400, 1200, 320, 86] },
    }],
  };
}
