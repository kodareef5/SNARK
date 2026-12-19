import { contacts, flight } from "../trail_tack.ts";
// The Argentavis: a covert shell and a card for every flight feather, each card on its own bone, so the wings fold as
// a bird's do (poses.py). unwrap.py and tex/bake.py made body.glb and its maps from the HY 3D sculpt (ref/SOURCES.md);
// model.py binds it and clips.py keys every clip. The plan is planning/workstreams/argentavis.md.
import { ARGENTAVIS_FLY, ARGENTAVIS_REGIONS, ARGENTAVIS_WALK } from "../../../../../content/creatures/argentavis.ts";
import type { CreatureAsset, SocketSpec, Vec3, ZoneName, ZoneSpec } from "../../../../../tools/art/spec.ts";

/** Each socket's bone joint at rest, in the scripts' frame: +x its left, -y forward, +z up (anatomy.py). */
const JOINTS = {
  head: [0, -1.07, 1.27], jaw: [0, -1.18, 1.28], chest: [0, -.3, 1], pelvis: [0, .1, .95],
  toes_l: [.31, .08, .19], toes_r: [-.31, .08, .19],
} as const;

/** A socket at a point given in the scripts' frame, as an offset from its bone's joint in the game's (y up, z forward). */
function at(name: string, bone: keyof typeof JOINTS, [x, y, z]: Vec3): SocketSpec {
  const [jx, jy, jz] = JOINTS[bone];
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return { name, bone, offset: [r(x - jx), r(z - jz), r(jy - y)] };
}

function fit(zone: ZoneName, on: string, more: string[] = []): ZoneSpec {
  return { zone, on, covers: [on, ...more] };
}

const feathers = (kind: "sec" | "pri", side: "l" | "r", count: number) =>
  Array.from({ length: count }, (_, i) => `${kind}_${String(i + 1).padStart(2, "0")}_${side}`);

const loops = ["idle", "walk", "run", "swim", "swim_idle", "fall", "torpor_idle", "carried", "hover", "fly", "fly_fast", "glide",
  "carry", "torpor_fall", "death_air", "bank_l", "bank_r", "strafe_l", "strafe_r"];
const once = ["idle_look", "idle_stretch", "idle_rouse", "turn", "attack", "call", "startled", "flinch", "land",
  "torpor_in", "torpor_eat", "torpor_out", "death", "dive", "take_off", "alight", "attack_air", "grab", "release"];

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the Argentavis sculpt. SNARK supplied the game mesh, feathers, skin, skeleton and motion.",
  source: { scripts: ["model.py", "saddle.py", "clips.py"] },
  scale: 1,
  // 25 bones for the body and one for each of its 54 flight feathers.
  skeleton: { id: "argentavis", root: "pelvis", bones: 79 },
  // The folded wing lays its feathers in place by moving their roots, so the clips keep joint travel.
  jointMotion: true,
  feet: ["toes_l", "toes_r"],
  clips: [...loops, ...once].map((name) => ({ name, source: name, loop: loops.includes(name) })),
  // Metres a turn of each clip. The walk is 1.3 m a turn and the run 2.4. The rest have no ground under them.
  gaits: {
    walk: { stride: 1.3, speed: ARGENTAVIS_WALK },
    run: { stride: 2.4, speed: ARGENTAVIS_WALK * 1.8 },
    swim: { stride: 2.4, stated: "It rows on the water with its wings; played at its swimming speed, 2 m/s." },
    fly: { stride: (ARGENTAVIS_FLY * 36) / 30, stated: "It flies, with no ground under it; played alone at ARK's flying speed, 6 m/s." },
    fly_fast: { stride: (13.5 * 24) / 30, stated: "It flies, with no ground under it; played alone at ARK's tamed flying sprint, 13.5 m/s." },
  },
  zones: [
    fit("head", "head", ["jaw"]),
    fit("torso", "chest", ["spine", "neck_1", "neck_2", "neck_3"]),
    fit("torso", "pelvis"),
    fit("tail", "tail", Array.from({ length: 10 }, (_, i) => `tail_${String(i + 1).padStart(2, "0")}`)),
    ...(["l", "r"] as const).flatMap((s) => {
      const side = s === "l" ? "L" : "R";
      return [
        fit(`arm${side}`, `humerus_${s}`, feathers("sec", s, 4)),
        fit(`arm${side}`, `forearm_${s}`, feathers("sec", s, 12).slice(4)),
        fit(`hand${side}`, `hand_${s}`, feathers("pri", s, 10)),
        fit(`leg${side}`, `shin_${s}`, [`thigh_${s}`, `tarsus_${s}`]),
        fit(`foot${side}`, `toes_${s}`, [`hallux_${s}`]),
      ];
    }),
  ],
  sockets: [
    at("beak_tip", "head", [0, -1.62, 1.06]),
    at("mouth", "jaw", [0, -1.42, 1.17]),
    at("head", "head", [0, -1.12, 1.36]),
    at("overhead", "chest", [0, -.5, 2.3]),
    at("seat", "chest", [0, -.25, 1.50]),
    ...contacts("chest", [.16, .739, .25], [.546, .101, .506], [.487, .382, .364]),
    // A grabbed body hangs between its feet as they close under it.
    at("grab", "pelvis", [0, -.25, .2]),
    at("carry_point", "pelvis", [0, -.1, .6]),
    at("vent", "pelvis", [0, .55, .85]),
    at("foot_l", "toes_l", [.31, -.12, .02]),
    at("foot_r", "toes_r", [-.31, -.12, .02]),
    // Where each foot meets the ground: its toes bone starts at the ankle, 19 cm up.
    at("toes_l", "toes_l", [.31, -.12, 0]),
    at("toes_r", "toes_r", [-.31, -.12, 0]),
    at("talon_l", "toes_l", [.31, -.2, .02]),
    at("talon_r", "toes_r", [-.31, -.2, .02]),
  ],
  // Limp once it lies on its side. The wings are bodies so they splay where the ground lets them.
  ragdoll: { limp: 44, bodies: [
    { bone: "pelvis", mass: .5 }, { bone: "chest", mass: .3, swing: 40, twist: 30 },
    { bone: "head", mass: .06, swing: 100, twist: 90 },
    { bone: "humerus_l", mass: .06, swing: 120, twist: 80 }, { bone: "humerus_r", mass: .06, swing: 120, twist: 80 },
  ] },
  regions: ARGENTAVIS_REGIONS.map((r) => ({ name: r.name, sample: r.colors[0]![0] })),
  worn: [{
    item: "core:saddle_argentavis", object: "saddle", materials: { argentavis_tack: flight },
    budgets: { triangles: [2400, 870, 255, 86] }, flat: 2,
  }],
  materials: { argentavis: {
    base: "tex/argentavis_base.png", normal: "tex/argentavis_normal.png", packed: "tex/argentavis_packed.png",
    regions: "tex/argentavis_mask.png", hurt: "tex/argentavis_hurt.png", decay: "tex/argentavis_decay.png",
  } },
  flat: 4,
  budgets: { triangles: [10000, 4200, 1800, 700, 240, 80], texture: { top: 2048, megabytes: 28, layer: 256 } },
} satisfies CreatureAsset;
