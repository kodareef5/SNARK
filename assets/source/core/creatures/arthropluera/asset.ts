import { ARTHROPLUERA_REGIONS } from "../../../../../content/creatures/arthropluera-fit.ts";
import type { CreatureAsset, SocketSpec, ZoneSpec } from "../../../../../tools/art/spec.ts";
import steps from "./gaits.json";
import rider from "./rider.json";
import { distanceLods, plates } from "./distance.ts";

const legs = plates.flatMap((_, i) => ["l", "r"].map((side, j) => ({
  name: "foot_" + i + "_" + side, i, phase: (2*i + 5*j) % 10 / 10,
})));
const grounded = legs.filter(l => l.i === 5 || l.i === 12);

function tack(name: string, at: number[], sign = 1): SocketSpec {
  return { name, bone: "chest", offset: [sign * at[0]!, at[1]! - .36, at[2]! - .601] };
}

const loops = ["idle", "walk", "trot", "run", "swim", "swim_idle", "fall", "carried", "torpor_idle"];
const once = ["idle_look", "idle_groom", "attack", "spit", "land", "turn", "call", "startled", "flinch",
  "torpor_in", "torpor_out", "torpor_eat", "death"];

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the game mesh, maps, rig, motion and saddle.",
  source: { scripts: ["model.py", "saddle.py", "clips.py"] },
  scale: 1, jointMotion: true, skeleton: { id: "arthropluera", root: "chest", bones: 61 },
  clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet: grounded.map(l => l.name),
  gaits: {
    ...Object.fromEntries(Object.entries(steps).map(([name, g]) => [name, {
      stride: g.stride * g.steps, speed: g.speed,
      footfalls: grounded.map(l => {
        const plant = Math.round(g.frames * l.phase) / (g.frames * g.steps);
        return { foot: l.name, plant, lift: (plant + g.duty / g.steps) % 1 };
      }),
    }])),
    swim: { stride: 2.8, stated: "The claws sweep freely underwater." },
  },
  zones: plates.map((on, i): ZoneSpec => ({
    zone: i === 0 ? "head" : i < 12 ? "torso" : "tail", on,
    a: [-.18, -.01, 0], b: [.18, -.01, 0], radius: i === 0 || i === 16 ? .292 : .254,
    covers: [on, "foot_" + i + "_l", "foot_" + i + "_r"],
  })),
  sockets: [
    { name: "mouth", bone: "head", offset: [0, -.191, .243] },
    { name: "bite", bone: "head", offset: [0, -.32, .266] },
    { name: "head", bone: "head", offset: [0, .009, .205] },
    { name: "vent", bone: "tail", offset: [0, -.197, -.209] },
    tack("overhead", [0, 1.32, 0]), tack("seat", rider.seat),
    ...["l", "r"].flatMap(side => (["grip", "knee", "rest", "sole"] as const)
      .map(part => tack(part + "_" + side, rider[part], side === "l" ? 1 : -1))),
    ...grounded.map(l => ({ name: "toe_" + l.name, bone: l.name, offset: [0, -.031, 0] as const })),
  ],
  ragdoll: { limp: 36, contacts: plates.filter((_, i) => i % 2 === 1), bodies: [
    { bone: "chest", mass: 26 },
    ...plates.filter((_, i) => i % 2 === 0 && i !== 6).map(bone => ({ bone, mass: 22, swing: bone === "neck" ? 49 : 43, twist: 41 })),
  ] },
  regions: ARTHROPLUERA_REGIONS.map(r => ({ name: r.name, sample: r.colors[0]![0] })),
  materials: { arthropluera: {
    tops: { mask: 512, mask2: 512, mro: 512 },
    base: "tex/arthropluera_base.png", normal: "tex/arthropluera_normal.png", packed: "tex/arthropluera_packed.png",
    regions: "tex/arthropluera_mask.png", hurt: "tex/arthropluera_hurt.png", decay: "tex/arthropluera_decay.png",
  } },
  flat: 3, distanceLods,
  budgets: { triangles: [15600, 4900, 2120, 580, 232, 94], texture: { top: 1024, megabytes: 16, layer: 256 } },
  worn: [{
    item: "core:saddle_arthropluera", object: "saddle",
    materials: { tack: {
      tops: { base: 512, normal: 512, mro: 256 },
      base: "tex/tack_base.png", normal: "tex/tack_normal.png", packed: "tex/tack_packed.png",
    } },
    flat: 2, budgets: { triangles: [4800, 1200, 320, 86] },
  }],
} satisfies CreatureAsset;
