// Export the equipped Rex and every native animation into one self-contained glTF file.
// bun tools/rex/saddle-glb.ts OUTPUT
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { linearToSrgb, srgbToLinear } from "../../client/core/render/color-space.ts";
import { regionDyes } from "../../client/core/render/surface.ts";
import { encodePng, readPicture } from "../pack/image.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { findAssets } from "../art/assets.ts";
import { materialsOf, pictureFiles } from "../art/materials.ts";
import { unpackMeshes } from "../pack/write.ts";

const out = resolve(process.argv[2] ?? "var/rex-tek/studio");
mkdirSync(out, { recursive: true });
const asset = (await findAssets()).find(a => a.id === "core:rex");
if (asset?.spec.kind !== "creature") throw Error("Install the Rex before exporting");
const pack = parsePack(readFileSync(asset.file));
const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
const library = materialsOf(asset);
const label = "Rex-Tek-Saddle";
type Entry = Record<string, unknown>;
function naturalBase(maps: Record<string, string>, palette: Uint8Array, tones: number[], grey: number) {
  const base = readPicture(maps.base!);
  const masks = [readPicture(maps.mask!), readPicture(maps.mask2!)];
  const gain = new Float64Array(18),
    weights = new Float64Array(6);
  const linear = Float64Array.from({ length: 256 }, (_, i) => srgbToLinear(i / 255));
  regionDyes(gain, palette, tones, 0, grey);
  for (let y = 0; y < base.height; y++)
    for (let x = 0; x < base.width; x++) {
      let neutral = 1;
      for (let k = 0; k < masks.length; k++) {
        const m = masks[k]!;
        const pos =
          (Math.floor((y * m.height) / base.height) * m.width + Math.floor((x * m.width) / base.width)) * m.channels;
        for (let c = 0; c < 3; c++) {
          const weight = m.data[pos + c]! / 255;
          weights[k * 3 + c] = weight;
          neutral -= weight;
        }
      }
      const pos = (y * base.width + x) * base.channels;
      for (let c = 0; c < 3; c++) {
        let factor = neutral;
        for (let n = 0; n < weights.length; n++) factor += weights[n]! * gain[n * 3 + c]!;
        const light = Math.max(0, Math.min(1, linear[base.data[pos + c]!]! * factor));
        base.data[pos + c] = Math.round(255 * linearToSrgb(light));
      }
    }
  return encodePng(base);
}

const parts: Buffer[] = [],
  bufferViews: Entry[] = [],
  accessors: Entry[] = [];
const nodes: Entry[] = [],
  images: Entry[] = [],
  textures: Entry[] = [],
  materials: Entry[] = [],
  meshes: Entry[] = [];
const textureIds = new Map<string, number>();
let byteLength = 0;
function buffer(data: Uint8Array) {
  const offset = byteLength,
    padding = (4 - (data.byteLength % 4)) % 4;
  parts.push(Buffer.from(data), Buffer.alloc(padding));
  byteLength += data.byteLength + padding;
  return bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: data.byteLength }) - 1;
}
function accessor(data: Float32Array | Uint8Array | Uint32Array, type: string, width: number, bounds = false) {
  const componentType = data instanceof Float32Array ? 5126 : data instanceof Uint8Array ? 5121 : 5125;
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  const row: Entry = { bufferView: buffer(bytes), componentType, type, count: data.length / width };
  if (bounds) {
    const min = Array<number>(width).fill(Infinity),
      max = Array<number>(width).fill(-Infinity);
    for (let i = 0; i < data.length; i++) {
      const k = i % width;
      min[k] = Math.min(min[k]!, data[i]!);
      max[k] = Math.max(max[k]!, data[i]!);
    }
    Object.assign(row, { min, max });
  }
  return accessors.push(row) - 1;
}
function texture(path: string, make?: () => Uint8Array) {
  const cached = textureIds.get(path);
  if (cached !== undefined) return { index: cached };
  const source = images.push({ mimeType: "image/png", bufferView: buffer(make ? make() : readFileSync(path)) }) - 1;
  const index = textures.push({ source }) - 1;
  textureIds.set(path, index);
  return { index };
}
const joints = Array.from({ length: rig.bones }, (_, i) => i);
const at = (b: number) => Array.from(rig.rest.slice(b * 3, b * 3 + 3));
const ibm = new Float32Array(rig.bones * 16);
for (const b of joints) {
  const parent = rig.parent[b]!,
    origin = at(b),
    children = joints.filter((c) => rig.parent[c] === b);
  nodes.push({
    name: rig.names[b],
    translation: parent < 0 ? origin : origin.map((v, i) => v - at(parent)[i]!),
    ...(children.length ? { children } : {}),
  });
  const matrix = ibm.subarray(16 * b, 16 * b + 16);
  matrix[0] = matrix[5] = matrix[10] = matrix[15] = 1;
  matrix.set(
    origin.map((x) => -x),
    12,
  );
}
const skins = [{ name: "Rex", joints, skeleton: 0, inverseBindMatrices: accessor(ibm, "MAT4", 16) }];
let emission = false;
const available = unpackMeshes(pack);
const equipment = [asset.id, "core:saddle_rex_tek/worn"].map(id => {
  const mesh = available.find(m => m.id === id);
  if (!mesh) throw Error("The native pack is missing " + id);
  return mesh;
});
for (const mesh of equipment) {
  const lod = mesh.lods[0]!,
    vertices = lod.positions.length / 3;
  const boneIds = lod.joints ?? new Uint8Array(vertices * 4),
    weights = lod.weights ?? new Float32Array(vertices * 4);
  if (!lod.joints)
    for (let i = 0; i < vertices; i++) {
      boneIds[i * 4] = lod.bones![i]!;
      weights[i * 4] = 1;
    }
  const attributes = {
    POSITION: accessor(lod.positions, "VEC3", 3, true),
    NORMAL: accessor(lod.normals!, "VEC3", 3),
    TEXCOORD_0: accessor(lod.uvs!, "VEC2", 2),
    JOINTS_0: accessor(boneIds, "VEC4", 4),
    WEIGHTS_0: accessor(weights, "VEC4", 4),
  };
  const primitives: Entry[] = [];
  for (const [slot, m] of mesh.materials!.entries()) {
    const source = library.find((s) => s.id === m.id)!,
      maps = pictureFiles(source);
    const pbr: Entry = { baseColorFactor: [...m.tint, 1], metallicFactor: maps.packed ? 1 : 0, roughnessFactor: 1 };
    const mat: Entry = { name: source.name, pbrMetallicRoughness: pbr, doubleSided: !!source.spec.twoSided };
    if (maps.base) pbr.baseColorTexture = texture(maps.base);
    if (maps.normal) mat.normalTexture = texture(maps.normal);
    if (maps.packed) {
      pbr.metallicRoughnessTexture = texture(maps.packed);
      mat.occlusionTexture = texture(maps.packed);
    }
    if (maps.mask && maps.mask2 && asset.spec.kind === "creature") {
      const regions = asset.spec.regions;
      mat.extras = {
        snarkDyeMasks: [texture(maps.mask).index, texture(maps.mask2).index],
        snarkUndyedBase: texture(maps.base!).index,
        snarkDyeRegions: regions.map((r) => r.name),
      };
      pbr.baseColorTexture = texture(m.id + "/natural", () =>
        naturalBase(
          maps,
          pack.palette,
          regions.map((r) => r.sample),
          m.grey,
        ),
      );
    }
    const strength = source.spec.emissive ?? 0;
    if (strength > 0) {
      mat.emissiveFactor = [...m.tint];
      mat.extensions = { KHR_materials_emissive_strength: { emissiveStrength: strength } };
      emission = true;
    }
    const indices: number[] = [];
    for (let t = 0; t < lod.indices.length; t += 3)
      if ((lod.sections?.[t / 3] ?? 0) === slot) indices.push(lod.indices[t]!, lod.indices[t + 1]!, lod.indices[t + 2]!);
    if (indices.length)
      primitives.push({
        attributes,
        indices: accessor(Uint32Array.from(indices), "SCALAR", 1),
        material: materials.push(mat) - 1,
      });
  }
  nodes.push({ name: mesh.id, mesh: meshes.push({ name: mesh.id, primitives }) - 1, skin: 0 });
}
const animations = [...rig.clips].map(([name, clip]) => {
  const count = clip.frames + (clip.loop ? 1 : 0);
  const times = accessor(
    Float32Array.from({ length: count }, (_, i) => i / 30),
    "SCALAR",
    1,
    true,
  );
  const samplers: Entry[] = [],
    channels: Entry[] = [];
  function channel(node: number, path: string, output: number) {
    channels.push({
      target: { node, path },
      sampler: samplers.push({ input: times, output, interpolation: "LINEAR" }) - 1,
    });
  }
  const root = new Float32Array(count * 3);
  for (let f = 0; f < count; f++)
    for (let a = 0; a < 3; a++) root[f * 3 + a] = rig.rest[a]! + clip.root[(f % clip.frames) * 3 + a]!;
  channel(0, "translation", accessor(root, "VEC3", 3));
  for (const b of joints) {
    const q = new Float32Array(count * 4);
    for (let f = 0; f < count; f++) {
      const at = ((f % clip.frames) * rig.bones + b) * 4;
      q.set(clip.rot.subarray(at, at + 4), f * 4);
    }
    channel(b, "rotation", accessor(q, "VEC4", 4));
  }
  return { name, samplers, channels, extras: { loop: clip.loop } };
});
const credit = readFileSync(join(asset.dir, "CREDIT.txt"), "utf8").trim();
const rootNode = nodes.push({
  name: label,
  children: [0, ...equipment.map((_, i) => rig.bones + i)],
}) - 1;
const doc = {
  asset: { version: "2.0", generator: "SNARK Rex saddle review", copyright: credit },
  scene: 0,
  scenes: [{ nodes: [rootNode] }],
  nodes,
  skins,
  meshes,
  materials,
  textures,
  images,
  animations,
  accessors,
  bufferViews,
  buffers: [{ byteLength }],
  ...(emission ? { extensionsUsed: ["KHR_materials_emissive_strength"] } : {}),
};
const json = Buffer.from(JSON.stringify(doc)),
  padded = (json.length + 3) & ~3;
const header = Buffer.alloc(20),
  binary = Buffer.alloc(8);
header.writeUInt32LE(0x46546c67);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(28 + padded + byteLength, 8);
header.writeUInt32LE(padded, 12);
header.writeUInt32LE(0x4e4f534a, 16);
binary.writeUInt32LE(byteLength);
binary.writeUInt32LE(0x004e4942, 4);
writeFileSync(
  join(out, label + ".glb"),
  Buffer.concat([header, json, Buffer.alloc(padded - json.length, 32), binary, ...parts]),
);
