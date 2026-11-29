import type { CreatureAsset, ZoneSpec } from "../../../../../tools/art/spec.ts";

const coat = { dir: import.meta.dir, base: "coat.png", flat: [170, 112, 75] as const };
const feet = ["LeftHand02", "RightHand02", "LeftFoot02", "RightFoot02"].map(name => "b_" + name);
const legs = ["Left", "Right"].flatMap(side => {
  const bone = (part: string) => "b_" + side + part;
  const suffix = side === "Left" ? "l" : "r";
  return [
    { upper: bone("UpperArm"), lower: bone("ForeArm"), end: bone("Hand01"), sole: bone("Hand02"), socket: "foot_" + suffix },
    { upper: bone("Leg01"), lower: bone("Leg02"), end: bone("Foot01"), sole: bone("Foot02"), socket: "rear_foot_" + suffix },
  ];
});
const zones: ZoneSpec[] = [
  { zone: "torso", on: "b_Hip", from: "b_Hip", to: "b_Neck", covers: ["b_Hip", "b_Spine01", "b_Spine02", "b_Spine03", "b_Neck"] },
  { zone: "head", on: "b_Head", covers: ["b_Head", "b_Jaw", "b_LeftEye", "b_RightEye", "b_LeftEar", "b_RightEar"] },
  { zone: "tail", on: "b_Tail01", from: "b_Tail01", to: "b_Tail04", covers: ["b_Tail01", "b_Tail02", "b_Tail03", "b_Tail04"] },
  ...legs.map(leg => ({ zone: leg.socket.endsWith("l") ? "legL" as const : "legR" as const,
    on: leg.upper, from: leg.upper, to: leg.sole, covers: [leg.upper, leg.lower, leg.end, leg.sole] })),
];
const loops = ["idle", "walk", "trot", "run", "swim", "sit", "sniff", "carry", "recover"];
const once = ["pet", "alert", "fetch", "attack", "death"];

export function canine(puppy: boolean): CreatureAsset {
  const stride = (metres: number, duty: number, phases: number[]) => ({
    stride: metres * (puppy ? .85 : 1),
    footfalls: phases.map((plant, i) => ({ foot: feet[i]!, plant, lift: (plant + duty) % 1 })),
  });
  return {
    kind: "creature", modelCredit: "Canine skeleton and base mesh adapted from NewDLC's 3d wolf (CC0).",
    source: { scripts: ["model.py", puppy ? "../pitbull/clips.py" : "clips.py"] },
    scale: 1, skeleton: { id: "canine", root: "b_Root", bones: 38 }, regions: [], materials: { canine_coat: coat, canine_leather: { dir: import.meta.dir, base: "leather.png" } },
    zones, sockets: [
      { name: "mouth", bone: "b_Jaw", of: ["b_Jaw"], at: "front" },
      { name: "head", bone: "b_Head", offset: [0, .04, .07] },
      { name: "overhead", bone: "b_Head", offset: [0, .21, 0] },
      { name: "collar", bone: "b_Neck", offset: [0, .06, .015] },
      { name: "pack", bone: "b_Spine03", offset: [0, .09, -.01] },
      ...legs.map(leg => ({ name: leg.socket, bone: leg.sole, offset: [0, leg.socket.startsWith("rear") ? -.037 : -.014, .015] as const })),
    ],
    clips: [...loops.map(name => ({ name, source: name, loop: true })), ...once.map(name => ({ name, source: name, loop: false })),
      { name: "call", source: "alert", loop: false }, { name: "startled", source: "pet", loop: false }],
    feet, ground: { maxStep: .15, maxTilt: 30, probe: .48, legs },
    gaits: {
      walk: stride(.36, .63, [0, .5, .23, .73]), trot: stride(.51, .48, [0, .5, .5, 0]),
      run: stride(.64, .36, [.06, .16, .57, .66]),
      swim: { stride: .75, stated: "The dog paddles with all four feet below the water." },
    },
    flat: 3,
    budgets: { triangles: [5500, 2000, 680, 180, 60], texture: { top: 512, megabytes: 2 } },
  };
}

export default canine(false);
