// BVH rotations follow the file's channel order. The cgspeed files supply a T-pose before the motion.
import { basename } from "node:path";
import { readFileSync } from "node:fs";
import { quatMul, quatRotate } from "../../shared/math/quat.ts";
import type { Gltf, GltfNode } from "./gltf.ts";

export const CMU_JOINTS: Readonly<Record<string, string>> = {
  pelvis: "Hips", spine_01: "LowerBack", spine_02: "Spine", spine_03: "Spine1", neck_01: "Neck1", Head: "Head",
  clavicle_l: "LeftShoulder", upperarm_l: "LeftArm", lowerarm_l: "LeftForeArm", hand_l: "LeftHand",
  clavicle_r: "RightShoulder", upperarm_r: "RightArm", lowerarm_r: "RightForeArm", hand_r: "RightHand",
  thigh_l: "LeftUpLeg", calf_l: "LeftLeg", foot_l: "LeftFoot", ball_l: "LeftToeBase",
  thigh_r: "RightUpLeg", calf_r: "RightLeg", foot_r: "RightFoot", ball_r: "RightToeBase",
  // CMU did not record fingers. Inherit the wrist turn so their local keys stay at rest.
  middle_01_l: "LeftHand", thumb_01_l: "LeftHand", middle_01_r: "RightHand", thumb_01_r: "RightHand",
};

interface Joint { node: GltfNode; start: number; channels: string[]; parent: number }

/** Read a CMU MotionBuilder take in metres, dropping the calibration frame and expressing it in the moving board frame. */
export function readSkateBvh(path: string, mirror = true): Gltf {
  return parseBvh(readFileSync(path, "utf8"), path, mirror);
}

export function parseBvh(source: string, path: string, mirror: boolean): Gltf {
  const words = source.match(/[^\s{}]+|[{}]/g) ?? [];
  let at = 0, width = 0;
  const error = (message: string): never => { throw new Error(`${path}: ${message} near token ${at}`); };
  function next(): string { return words[at++] ?? error("unexpected end"); }
  function expect(w: string): void { if (next() !== w) error(`expected ${w}`); }
  function number(): number { const v = Number(next()); return Number.isFinite(v) ? v : error("expected number"); }
  const joints: Joint[] = [];
  const unit = .0254 / .45; // CMU uses 0.45 units per inch.
  function joint(parent: number, end = false): void {
    const name = end ? `end_${parent}` : next();
    const id = joints.length;
    expect("{"); expect("OFFSET");
    const offset = [number() * unit, number() * unit, number() * unit];
    const node: GltfNode = { name, translation: offset };
    if (parent >= 0) (joints[parent]!.node.children ??= []).push(id);
    const channels: string[] = [];
    joints.push({ node, parent, start: width, channels });
    if (!end) {
      expect("CHANNELS");
      const count = number();
      if (!Number.isInteger(count) || count < 0 || count > 6) error("invalid channel count");
      for (let i = 0; i < count; i++) {
        const ch = next();
        if (!/^[XYZ](position|rotation)$/.test(ch) || channels.includes(ch)) error(`invalid channel ${ch}`);
        channels.push(ch);
      }
      width += count;
    }
    while (words[at] !== "}") {
      const kind = next();
      if (kind === "JOINT") joint(id);
      else if (kind === "End") { expect("Site"); joint(id, true); }
      else error(`unexpected ${kind}`);
    }
    expect("}");
  }
  expect("HIERARCHY"); expect("ROOT"); joint(-1);
  expect("MOTION"); expect("Frames:"); const frames = number();
  expect("Frame"); expect("Time:"); const dt = number();
  if (!Number.isInteger(frames) || frames < 2 || dt <= 0 || words.length - at !== frames * width) error("invalid motion length");
  const values = Float64Array.from(words.slice(at), Number);
  if (!values.every(Number.isFinite)) error("nonfinite motion channel");
  const steps = frames - 1, root = joints[0]!;
  const positions = (f: number, axis: string): number => values[f * width + root.channels.indexOf(axis + "position")]! * unit;
  if (!["X", "Y", "Z"].every(axis => root.channels.includes(axis + "position"))) error("root needs XYZ positions");
  const json: Gltf["json"] = { nodes: joints.map(j => j.node), accessors: [], bufferViews: [], animations: [] };
  const buffers: Uint8Array[] = [];
  function accessor(data: Float32Array, size: number): number {
    const i = buffers.length;
    buffers.push(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    json.bufferViews!.push({ buffer: i, byteLength: data.byteLength });
    json.accessors!.push({ bufferView: i, componentType: 5126, count: data.length / size, type: size === 1 ? "SCALAR" : `VEC${size}` });
    return i;
  }
  const times = accessor(Float32Array.from({ length: steps }, (_, i) => i * dt), 1);
  const anim: NonNullable<Gltf["json"]["animations"]>[number] = { name: basename(path, ".bvh"), channels: [], samplers: [] };
  json.animations!.push(anim);
  function track(node: number, property: string, data: Float32Array, size: number): void {
    anim.channels.push({ sampler: anim.samplers.length, target: { node, path: property } });
    anim.samplers.push({ input: times, output: accessor(data, size) });
  }
  const local = new Float64Array(4), turn = new Float64Array(4), normal = new Float64Array(4);
  const restPos: number[][] = [], restRot: Float64Array[] = [];
  for (const [id, j] of joints.entries()) {
    const n = j.node, rest = n.translation!;
    const rotations = new Float32Array(steps * 4);
    for (let f = 0; f < frames; f++) {
      local.set([0, 0, 0, 1]);
      for (const [i, ch] of j.channels.entries()) {
        if (ch.endsWith("position")) { if (id !== 0) error("non-root translation"); continue; }
        const a = values[f * width + j.start + i]! * Math.PI / 360;
        turn.fill(0); turn["XYZ".indexOf(ch[0]!)] = Math.sin(a); turn[3] = Math.cos(a);
        quatMul(local, 0, local, 0, turn, 0);
      }
      if (f === 0) {
        n.rotation = [...local];
        const world = local.slice(), point = [...rest];
        if (j.parent >= 0) {
          const parent = restRot[j.parent]!;
          quatMul(world, 0, parent, 0, local, 0);
          quatRotate(parent, 0, rest[0]!, rest[1]!, rest[2]!, point, 0);
          for (let k = 0; k < 3; k++) point[k]! += restPos[j.parent]![k]!;
        }
        restRot.push(world); restPos.push(point);
        continue;
      }
      if (!id) {
        // The board owns travel and yaw. Keep the rider's facing relative to the tangent.
        const a = Math.max(1, f - 12), b = Math.min(frames - 1, f + 12);
        const heading = Math.atan2(positions(b,"X") - positions(a,"X"), positions(b,"Z") - positions(a,"Z"));
        normal.set([0, Math.sin(-heading / 2), 0, Math.cos(heading / 2)]);
        quatMul(local, 0, normal, 0, local, 0);
      }
      if (mirror) { local[1]! *= -1; local[2]! *= -1; }
      rotations.set(local, (f - 1) * 4);
    }
    if (j.channels.some(ch => ch.endsWith("rotation"))) track(id, "rotation", rotations, 4);
  }
  const floor = Math.min(...restPos.map(p => p[1]!));
  const travel = new Float32Array(steps * 3);
  for (let f = 1; f < frames; f++) travel[(f - 1) * 3 + 1] = positions(f, "Y") + floor;
  track(0, "translation", travel, 3);
  if (mirror) for (const { node } of joints) {
    const name = node.name!;
    if (name.startsWith("Left")) node.name = "Right" + name.slice(4);
    else if (name.startsWith("Right")) node.name = "Left" + name.slice(5);
    else if (/^[LR](?:HipJoint|Thumb)$/.test(name)) node.name = (name[0] === "L" ? "R" : "L") + name.slice(1);
    node.translation![0]! *= -1;
    node.rotation![1]! *= -1; node.rotation![2]! *= -1;
  }
  return { path, json, buffers };
}
