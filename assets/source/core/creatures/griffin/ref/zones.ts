// Fits the griffin's hit capsules to its built skin and writes them to ref/zones.json, which rig-spec.ts gives outright.
//   bun assets/source/core/creatures/griffin/ref/zones.ts
//
// Each capsule runs along the line to the next joint (or, at the end of a chain, along the longest spread of its
// vertices). Its radius holds a share of the skin its bones move most, and its ends come in by a third of the radius.
// A wing's capsules lie along its spars and hold the spars' own skin, not the feathers: a shot through the feathers
// passes. Run it after a build that changed the skin or the bones, and build again.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { kit } from "../../../../../../content/creatures/griffin.ts";
import { parsePack } from "../../../../../../shared/pack/pack.ts";
import type { ZoneName } from "../../../../../../tools/art/spec.ts";
import { unpackMeshes } from "../../../../../../tools/pack/write.ts";

const HERE = import.meta.dir;
const RADIUS_SHARE = 0.65;
const END_IN = 1 / 3;

// Each capsule: its zone, the bone that carries it, the bones whose skin it covers, and the joint its line runs to.
// `share` is how much of the skin the radius holds, where it isn't RADIUS_SHARE. `radius` states it, for a bone that
// moves too little skin to fit one to: written as the kit's.
type Want = { zone: ZoneName; on: string; covers: string[]; to?: string; share?: number; radius?: number };
const wants: Want[] = [
  { zone: "torso", on: "pelvis", covers: ["pelvis", "haunch_l", "haunch_r"], to: "loin", share: 0.8 },
  { zone: "torso", on: "loin", covers: ["loin"], to: "chest" },
  { zone: "torso", on: "chest", covers: ["chest", "ribs_l", "ribs_r"], to: "withers" },
  { zone: "torso", on: "withers", covers: ["withers"], to: "neck_1" },
  { zone: "torso", on: "neck_1", covers: ["neck_1"], to: "neck_2" },
  { zone: "torso", on: "neck_2", covers: ["neck_2"], to: "neck_3" },
  { zone: "torso", on: "neck_3", covers: ["neck_3"], to: "skull" },
  { zone: "head", on: "skull", covers: ["skull"], share: 0.8 },
  { zone: "head", on: "jaw", covers: ["jaw"], share: 0.85 },
  ...[1, 3, 5, 7].map((i): Want => ({ zone: "tail", on: `tail_${i}`, covers: [`tail_${i}`, `tail_${i + 1}`], to: `tail_${i + 2}` })),
  { zone: "tail", on: "tail_9", covers: ["tail_9", "tail_10"], share: 0.75 },
  ...(["l", "r"] as const).flatMap((s): Want[] => {
    const side = s === "l" ? "L" : "R";
    const talons = ["hallux", "inner", "middle", "outer"].flatMap((t) => [`talon_${t}_1_${s}`, `talon_${t}_2_${s}`]);
    return [
      // The fore legs are the hand zones and the wings the arm zones, so content can give the wings a share of their own.
      { zone: `hand${side}`, on: `fore_scapula_${s}`, covers: [`fore_scapula_${s}`], to: `fore_radius_${s}` },
      { zone: `hand${side}`, on: `fore_radius_${s}`, covers: [`fore_radius_${s}`], to: `fore_pastern_${s}` },
      { zone: `hand${side}`, on: `fore_pastern_${s}`, covers: [`fore_pastern_${s}`], to: `fore_palm_${s}` },
      { zone: `hand${side}`, on: `fore_palm_${s}`, covers: [`fore_palm_${s}`, ...talons], share: 0.8 },
      { zone: `leg${side}`, on: `hind_thigh_${s}`, covers: [`hind_thigh_${s}`], to: `hind_tibia_${s}`, radius: kit(0.325) },
      { zone: `leg${side}`, on: `hind_tibia_${s}`, covers: [`hind_tibia_${s}`], to: `hind_hock_${s}` },
      { zone: `foot${side}`, on: `hind_hock_${s}`, covers: [`hind_hock_${s}`], to: `hind_paw_${s}` },
      { zone: `foot${side}`, on: `hind_paw_${s}`, covers: [`hind_paw_${s}`], share: 0.8 },
      ...[2, 3, 4, 5, 6].map((i): Want => ({ zone: `arm${side}`, on: `wing_${i}_spar_${s}`, covers: [`wing_${i}_spar_${s}`], to: `wing_${i + 1}_spar_${s}`, share: 0.5 })),
    ];
  }),
];

const pack = parsePack(readFileSync(join(HERE, "../griffin.snpk")));
const rig = pack.header.rigs.find((r) => r.id === "core:griffin")!;
const lod = unpackMeshes(pack).find((m) => m.id === "core:griffin")!.lods[0]!;
const names = rig.names!;
const pos = lod.positions;
const count = pos.length / 3;
// Each vertex's strongest bone.
const owner = new Int32Array(count);
for (let v = 0; v < count; v++) {
  let best = 0;
  for (let k = 1; k < 4; k++) if (lod.weights![v * 4 + k]! > lod.weights![v * 4 + best]!) best = k;
  owner[v] = lod.joints![v * 4 + best]!;
}
const percentile = (xs: number[], q: number): number => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * q))]!;
const joint = (name: string): number[] => {
  const b = names.indexOf(name);
  if (b < 0) throw new Error(`no bone ${name}`);
  return [0, 1, 2].map((k) => rig.rest[b * 3 + k]!);
};

const out = wants.map((w) => {
  const bones = new Set(w.covers.map((n) => names.indexOf(n)));
  const verts: number[] = [];
  for (let v = 0; v < count; v++) if (bones.has(owner[v]!)) verts.push(v);
  const at = joint(w.on);
  const round = (p: number[]): number[] => p.map((c, k) => +(c - at[k]!).toFixed(3));
  if (verts.length < 12) {
    // Too little skin to fit: the capsule runs from joint to joint with the radius stated.
    if (!w.to || !w.radius) throw new Error(`${w.on} moves ${verts.length} vertices and states no radius`);
    console.log(`${w.on.padEnd(16)} stated: radius ${w.radius.toFixed(2)} m (${verts.length} vertices)`);
    return { zone: w.zone, on: w.on, a: [0, 0, 0], b: round(joint(w.to)), radius: w.radius, covers: w.covers };
  }
  const mid = [0, 1, 2].map((k) => verts.reduce((s, v) => s + pos[v * 3 + k]!, 0) / verts.length);
  // Along the line to the next joint where there is one, which keeps neighbouring zones apart; otherwise along the
  // longest axis of the skin's spread, found by repeated multiplication.
  const spread = [0, 1, 2].map((i) => [0, 1, 2].map((j) => verts.reduce((s, v) => s + (pos[v * 3 + i]! - mid[i]!) * (pos[v * 3 + j]! - mid[j]!), 0)));
  let d = [0.31, 0.47, 0.83];
  for (let k = 0; k < 64; k++) {
    const n = [0, 1, 2].map((i) => spread[i]![0]! * d[0]! + spread[i]![1]! * d[1]! + spread[i]![2]! * d[2]!);
    const l = Math.hypot(...n);
    d = n.map((c) => c / l);
  }
  if (w.to) {
    const line = joint(w.to).map((c, k) => c - at[k]!);
    const l = Math.hypot(...line);
    d = line.map((c) => c / l);
  }
  const along: number[] = [];
  const away: number[] = [];
  for (const v of verts) {
    const r = [0, 1, 2].map((k) => pos[v * 3 + k]! - mid[k]!);
    const t = r[0]! * d[0]! + r[1]! * d[1]! + r[2]! * d[2]!;
    along.push(t);
    away.push(Math.hypot(r[0]! - t * d[0]!, r[1]! - t * d[1]!, r[2]! - t * d[2]!));
  }
  const radius = percentile(away, w.share ?? RADIUS_SHARE);
  let t0 = percentile(along, 0.03) + radius * END_IN;
  let t1 = percentile(along, 0.97) - radius * END_IN;
  if (t1 < t0) t0 = t1 = (t0 + t1) / 2;
  console.log(`${w.on.padEnd(16)} length ${(t1 - t0).toFixed(2)} m  radius ${radius.toFixed(2)} m  (${verts.length} vertices)`);
  return { zone: w.zone, on: w.on, a: round(mid.map((c, k) => c + d[k]! * t0)), b: round(mid.map((c, k) => c + d[k]! * t1)), radius: +radius.toFixed(3), covers: w.covers };
});
writeFileSync(join(HERE, "zones.json"), JSON.stringify(out, null, 1) + "\n");
console.log(`wrote ${join(HERE, "zones.json")}: ${out.length} capsules`);
