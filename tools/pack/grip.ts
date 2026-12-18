import {
  B_FINGERS_L,
  B_FINGERS_R,
  B_FINGERTIPS_L,
  B_FINGERTIPS_R,
  B_HAND_L,
  B_HAND_R,
  B_LOWER_ARM_L,
  B_LOWER_ARM_R,
  B_THUMB_L,
  B_THUMB_R,
} from "../../shared/anim/human.ts";
import { DIGITS, GRIP_FIRST, GRIP_ROWS, THUMB_TIP, THUMB_WEB, WRIST_BLEND } from "../../shared/anim/grip.ts";
import type { PackRig } from "../../shared/pack/pack.ts";
import { gauntlet } from "./gauntlet.ts";
import type { SourceLod, SourceMesh } from "./write.ts";

function blend(x: number, radius: number): number {
  const t = Math.min(1, Math.max(0, 0.5 + (0.5 * x) / radius));
  return t * t * (3 - 2 * t);
}

/** Find each finger by surface connectivity beyond the web, welding texture seams first. */
function digits(l: SourceLod, side: number, knuckle: number): Map<number, number> {
  const p = l.positions,
    parents = new Map<number, number>(),
    seam = new Map<string, number>();
  const root = (i: number): number => {
    while (i !== parents.get(i)) i = parents.get(i)!;
    return i;
  };
  for (let i = 0; i < l.bones!.length; i++) {
    const b = l.bones![i];
    if (b !== (side < 0 ? B_FINGERS_R : B_FINGERS_L) && b !== (side < 0 ? B_FINGERTIPS_R : B_FINGERTIPS_L)) continue;
    if (side * (p[i * 3]! - knuckle) < 0.016) continue;
    const key = p.subarray(3 * i, 3 * i + 3).join(",");
    parents.set(i, seam.get(key) ?? i);
    seam.set(key, i);
  }
  for (let k = 0; k < l.indices.length; k += 3) {
    for (let j = 0; j < 3; j++) {
      const a = l.indices[k + j]!,
        b = l.indices[k + ((j + 1) % 3)]!;
      if (parents.has(a) && parents.has(b)) parents.set(root(b), root(a));
    }
  }
  const groups = new Map<number, number[]>();
  for (const i of parents.keys()) {
    const r = root(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r)!.push(i);
  }
  const mid = (a: number[]) => a.reduce((s, i) => s + p[3 * i + 2]!, 0) / a.length;
  const fingers = [...groups.values()]
    .sort((a, b) => b.length - a.length)
    .slice(0, 4)
    .sort((a, b) => mid(b) - mid(a));
  const result = new Map<number, number>();
  fingers.forEach((rows, d) => rows.forEach((i) => result.set(i, d)));
  return result;
}

/** Derive a weighted first-person skin from the installed hands, keeping the exact wrist seam, UVs and skin dye. */
export function closeHands(meshes: readonly SourceMesh[], rigs: readonly PackRig[]): SourceMesh[] {
  const out: SourceMesh[] = [];
  for (const mesh of meshes) {
    if (mesh.id !== "core:human_m/hands" && mesh.id !== "core:human_f/hands") continue;
    const rig = rigs.find((r) => r.id === mesh.rig),
      l = mesh.lods[0]!,
      old = l.bones;
    if (!mesh.flat || !l.uvs || !rig || !old || !old.includes(B_FINGERTIPS_R)) continue;
    const small = mesh.id === "core:human_f/hands",
      p = l.positions,
      r = rig.rest;
    const positions = small ? p.slice() : p;
    const joints = new Uint8Array(old.length * 4),
      weights = new Float32Array(joints.length),
      bones = old.slice();
    for (const side of [-1, 1]) {
      const hand = side < 0 ? B_HAND_R : B_HAND_L,
        thumb = side < 0 ? B_THUMB_R : B_THUMB_L;
      const finger = side < 0 ? B_FINGERS_R : B_FINGERS_L,
        tip = side < 0 ? B_FINGERTIPS_R : B_FINGERTIPS_L;
      const base = side < 0 ? 0 : GRIP_ROWS,
        rows = digits(l, side, r[3 * finger]!);
      const axes = DIGITS[small ? 1 : 0];
      const wrist = 3 * hand;
      for (let i = 0; i < old.length; i++) {
        const b = old[i]!;
        if (b === (side < 0 ? B_LOWER_ARM_R : B_LOWER_ARM_L)) {
          bones[i] = joints[4 * i] = base + 2;
          weights[4 * i] = 1;
          continue;
        }
        if (b !== hand && b !== thumb && b !== finger && b !== tip) continue;
        const x = side * (p[3 * i]! - r[wrist]!);
        const z = p[3 * i + 2]! - r[wrist + 2]!;
        let a = base, c = base, t = 0;
        if (b === thumb) {
          // The old thumb includes wrist vertices shared with the sleeve.
          // Round the heel of the short thumb without moving the shared ring at the sleeve.
          if (small && z > .034) {
            const heel = blend(z - .041, .007) * (1 - blend(x - .003, .021));
            positions[3 * i]! += side * .014 * heel;
            positions[3 * i + 2]! -= .004 * heel;
          }
          const reach = x + z - (small ? .052 : .076);
          if (!small && reach < .018) {
            a = base + THUMB_WEB;
            t = blend(reach - .004, .014);
          } else if (reach < .058) {
            a = small ? base + THUMB_WEB : base;
            c = base + 1;
            t = small ? blend(reach - .016, .026) : blend(reach - .033, .015);
          } else {
            a = base + 1;
            c = base + THUMB_TIP;
            t = blend(reach - .062, .01);
          }
        } else if (b === hand && x < .06) {
          a = base + 2;
          t = WRIST_BLEND + (1 - WRIST_BLEND) * blend(x - .048, .012);
        } else {
          let d = rows.get(i);
          if (d === undefined) {
            d = 0;
            while (d < 3 && z < (axes[d]![3] + axes[d + 1]![3]) / 2) d++;
          }
          const start = base + GRIP_FIRST + 3 * d;
          const [knuckle, middle, end] = axes[d]!;
          if (x > (middle + end) / 2) {
            a = start + 1;
            c = start + 2;
            t = blend(x - end, .01);
          } else if (x > (knuckle + middle) / 2) {
            a = start;
            c = start + 1;
            t = blend(x - middle, .012);
          } else {
            c = start;
            t = blend(x - knuckle, .015);
          }
        }
        joints[4 * i] = a;
        joints[4 * i + 1] = c;
        weights[4 * i] = 1 - t;
        weights[4 * i + 1] = t;
        bones[i] = t > 0.5 ? c : a;
      }
    }
    const grip = { ...mesh, id: mesh.id + "/grip", flat: 1, lods: [{ ...l, positions, bones, joints, weights, error: 0 }] };
    out.push(grip);
    const worn = meshes.find(m => m.id === mesh.id.replace("/hands", "/armor/meridian/hands"));
    if (worn?.materials?.[1] && l.normals) out.push(gauntlet(grip, worn, r));
  }
  return out;
}
