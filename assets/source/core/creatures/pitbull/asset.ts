import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { CreatureAsset, GaitSpec, RagdollBody, ZoneSpec } from "../../../../../tools/art/spec.ts";
import { PITBULL_REGIONS } from "../../../../../content/creatures/pitbull.ts";
import motion from "./gaits.json";

const legs = (["fore", "hind"] as const).flatMap(pair => ["l", "r"].map(side => {
  const bone = (name: string) => `b_${name}_${side}`;
  const front = pair === "fore";
  return {
    front, upper: bone(front ? "UpperArm" : "Thigh"), lower: bone(front ? "Forearm" : "Shin"),
    end: bone(front ? "Wrist" : "Hock"), paw: bone(front ? "ForePaw" : "HindPaw"),
    sole: bone(front ? "ForeToes" : "HindToes"), socket: (front ? "foot_" : "rear_foot_") + side,
    zone: side === "l" ? "legL" as const : "legR" as const,
  };
}));
const feet = legs.map(l => l.sole);
const zones: ZoneSpec[] = [
  { zone: "torso", on: "b_Pelvis", from: "b_Pelvis", to: "b_Lumbar2", covers: ["b_Pelvis", "b_Lumbar1", "b_Lumbar2", "b_Belly"] },
  { zone: "torso", on: "b_Thoracic", from: "b_Thoracic", to: "b_Withers", covers: ["b_Thoracic", "b_Withers", "b_Chest", "b_Scapula_l", "b_Scapula_r"] },
  { zone: "torso", on: "b_Neck1", from: "b_Neck1", to: "b_Head", covers: ["b_Neck1", "b_Neck2"] },
  { zone: "head", on: "b_Head", covers: ["b_Head", "b_Jaw", "b_Eye_l", "b_Eye_r", "b_Lip_l", "b_Lip_r"] },
  { zone: "tail", on: "b_Tail1", from: "b_Tail1", to: "b_Tail4", covers: ["b_Tail1", "b_Tail2", "b_Tail3"] },
  { zone: "tail", on: "b_Tail4", from: "b_Tail4", to: "b_Tail6", covers: ["b_Tail4", "b_Tail5", "b_Tail6"] },
  ...legs.flatMap(l => [
    { zone: l.zone, on: l.upper, from: l.upper, to: l.lower, covers: [l.upper] },
    { zone: l.zone, on: l.lower, from: l.lower, to: l.end, covers: [l.lower] },
    { zone: l.zone, on: l.end, from: l.end, to: l.sole, covers: [l.end, l.paw, l.sole] },
  ]),
];
const bodies: RagdollBody[] = [
  { bone: "b_Pelvis", mass: 8 },
  { bone: "b_Thoracic", mass: 10, swing: 50, twist: 48 },
  { bone: "b_Neck1", mass: 1.5, swing: 73, twist: 40 },
  { bone: "b_Head", mass: 4.5, swing: 94, twist: 83 },
  ...legs.flatMap(l => [
    { bone: l.upper, mass: 1.65, swing: l.front ? 118 : 96, twist: l.front ? 52 : 97 },
    { bone: l.lower, mass: .85, swing: l.front ? 142 : 134, twist: 19 },
  ]),
];
const loops = ["idle", "walk", "walk_fast", "trot", "canter", "run", "backup", "swim", "swim_idle", "sit", "sniff", "carry", "recover", "fall", "torpor_idle"];
const once = ["turn", "idle_shake", "idle_scratch", "idle_stretch", "idle_yawn", "idle_look", "idle_lie",
  "pet", "alert", "fetch", "call", "startled", "jump_back", "attack", "jump", "land", "flinch", "torpor_eat", "torpor_in", "torpor_out", "death",
  "trick_paw", "trick_stand", "trick_play_dead", "trick_roll_over"];

export function canine(puppy: boolean): CreatureAsset {
  const gaits: Record<string, GaitSpec> = {};
  for (const [name, gait] of Object.entries(motion.clips)) {
    const footfalls = gait.plants.map((plant, i) => ({ foot: feet[i]!, plant,
      lift: (plant + (i < 2 && "foreDuty" in gait ? gait.foreDuty : gait.duty)) % 1 }));
    gaits[name] = {
      stride: gait.stride * (puppy ? motion.pupScale : 1), speed: gait.speed,
      ...(footfalls.length ? { footfalls } : {}),
      ...(name === "swim" ? { stated: "The feet paddle below the surface." } : {}),
      ...(name === "backup" ? { stated: "The feet push forward while the body travels backward." } : {}),
    };
  }
  const material = {
    dir: import.meta.dir, base: "tex/pitbull_base.png", normal: "tex/pitbull_normal.png",
    packed: "tex/pitbull_packed.png", regions: "tex/pitbull_mask.png",
    ...(existsSync(resolve(import.meta.dir, "tex/pitbull_hurt.png")) ? { hurt: "tex/pitbull_hurt.png" } : {}),
    ...(existsSync(resolve(import.meta.dir, "tex/pitbull_decay.png")) ? { decay: "tex/pitbull_decay.png" } : {}),
  };
  return {
    kind: "creature", modelCredit: "Miami pit bull sculpt, rig and motion for SNARK.",
    source: { scripts: ["model.py", puppy ? "../pitbull/clips.py" : "clips.py"] },
    scale: 1, skeleton: { id: "canine", root: "b_Root", bones: 52 }, jointMotion: true,
    authoredTurn: true, zones, feet, gaits,
    regions: PITBULL_REGIONS.map(r => ({ name: r.name, sample: r.colors[0]![0] })),
    materials: { pitbull: { ...material, id: "core:pitbull/pitbull", span: .88, tops: { layer: 256 } } },
    sockets: [
      { name: "mouth", bone: "b_Jaw", of: ["b_Jaw"], at: "front" },
      { name: "head", bone: "b_Head", offset: [0, .04, .065] },
      { name: "overhead", bone: "b_Head", offset: [0, .18, 0] },
      { name: "collar", bone: "b_Neck1", of: ["b_Neck1"], at: "top" },
      { name: "pack", bone: "b_Withers", of: ["b_Withers"], at: "top" },
      ...legs.map(l => ({ name: l.socket, bone: l.sole, offset: [0, -.014, 0] as const })),
    ],
    ground: { maxStep: .15, maxTilt: 30, probe: .48, legs: legs.map(({ upper, lower, end, socket }) => ({ upper, lower, end, socket })) },
    clips: [...loops, ...once].map(name => ({ name, source: name === "startled" ? "pet" : name, loop: loops.includes(name) })),
    ragdoll: { limp: 22, bodies, contacts: legs.map(l => l.end) },
    flat: 4,
    budgets: { triangles: [12832, 5000, 2000, 700, 220, 70], texture: { top: 2048, megabytes: 28 } },
  };
}

export default canine(false);
