import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { writeBones } from "../../../../../client/core/render/characters.ts";
import { BONE_FLOATS } from "../../../../../client/core/render/packet.ts";
import { sampleClip } from "../../../../../shared/anim/clip.ts";
import { speciesAnim, type CreatureAnim } from "../../../../../shared/anim/creature.ts";
import { defaultLook, lookColors, REGION_MAIN, REGION_SECOND, REGION_TRIM } from "../../../../../shared/anim/look.ts";
import { HUMAN } from "../../../../../shared/anim/human.ts";
import { createMountMotion, mountPose } from "../../../../../shared/anim/mount.ts";
import { RiderGrips } from "../../../../../shared/anim/rider-grips.ts";
import { soleOffsets } from "../../../../../shared/anim/rider-soles.ts";
import { fitRiderControls, RIDER_TARGET_FLOATS, RIDER_GRIP_RADIUS, RIDER_GRIP_LOW, RIDER_GRIP_HIGH, RIDER_FOREARM_ALIGNMENT } from "../../../../../shared/anim/rider-controls.ts";
import { buildRig, type Rig } from "../../../../../shared/anim/rigs.ts";
import { riderTargets, seatFrame, SEAT_FLOATS } from "../../../../../shared/anim/seat.ts";
import { solve } from "../../../../../shared/anim/skeleton.ts";
import { CORE_CONTENT } from "../../../../../content/core.ts";
import { compileContent } from "../../../../../shared/content/registry.ts";
import { quatMul, quatRotate } from "../../../../../shared/math/quat.ts";
import { REGION_BASE } from "../../../../../shared/pack/palette.ts";
import { fittedSaddleId, parsePack, textureOf, type Pack } from "../../../../../shared/pack/pack.ts";
import type { TextureRole } from "../../../../../shared/pack/texture.ts";
import type { Asset } from "../../../../../tools/art/assets.ts";
import { skin } from "../../../../../tools/art/measure.ts";
import { materialsOf, mipsOf } from "../../../../../tools/art/materials.ts";
import { normalMips, readPicture } from "../../../../../tools/pack/image.ts";
import { orderPack } from "../../../../../tools/pack/order.ts";
import { splitPack, writePages } from "../../../../../tools/pack/split.ts";
import { storeParts } from "../../../../../tools/pack/store.ts";
import { PackBlob, unpackMeshes } from "../../../../../tools/pack/write.ts";
import { ModelView, type ModelShot } from "../../../../../tools/snap.ts";
import { rgbaOf } from "../../../../../tools/snap/files.ts";
import { desktopPictures } from "./review_textures.ts";
import { sampleReviewPose } from "./review_pose.ts";

interface Shot {
  name: string;
  clip: string;
  frame: number;
  around: number;
  above: number;
  centre: [number, number, number];
  distance: number;
  frames?: number[];
}
interface Review { rig: string; saddle: string; armourRegions: number[]; glassShots: string[]; surfaceShots: string[]; shots: Shot[]; auditViews?: string[] }

const creature = process.argv[2] ?? "tek_trike";
const directory = resolve(import.meta.dir, "..", creature);
const scratch = resolve(process.argv[3] ?? "/private/tmp/snark-tek");
const output = join(scratch, "review");
mkdirSync(output, { recursive: true });
const plan: Review = JSON.parse(readFileSync(join(directory, "review.json"), "utf8"));
const width = 880, height = 580, fovY = .56;
const background = [.76, .79, .80] as const;
const python = process.env.SNARK_ART_PYTHON ?? `${process.env.HOME}/.venvs/snark-art/bin/python`;

async function asset(dir: string): Promise<Asset> {
  const name = basename(dir);
  return { name, id: "core:" + name, dir, file: join(dir, name + ".snpk"), spec: (await import(join(dir, "asset.ts"))).default };
}

const baseAsset = await asset(resolve(directory, "..", plan.rig));
const base = parsePack(readFileSync(baseAsset.file));
if (process.argv.includes("--native-motion")) {
  const donor = buildRig(base.header.rigs[0]!, base.clips)!;
  writeClips(donor);
  writeFileSync(join(output, "footfalls.json"), JSON.stringify(Object.fromEntries(donor.footfalls)));
  process.exit(0);
}
const bodyAsset = await asset(directory);
const file = readFileSync(bodyAsset.file), body = parsePack(file);
const index = body.meshIndex.get(bodyAsset.id)!;
const meta = body.header.meshes[index]!;
const localRig = meta.rig === undefined ? undefined : body.header.rigs[meta.rig];
const clipsForBody = localRig ? body.clips : base.clips;
const rig = buildRig(localRig ?? base.header.rigs[0]!, clipsForBody)!;
const registry = compileContent(CORE_CONTENT).registry!;
const anim = speciesAnim(registry, registry.index.get(bodyAsset.id)!, rig);
if (process.argv.includes("--leg-trial")) {
  const donor = buildRig(base.header.rigs[0]!, base.clips)!;
  const original = speciesAnim(registry, registry.index.get(baseAsset.id)!, donor);
  writeClips(donor, original, 4, "leg-donor");
  writeClips(rig, anim, 4, "leg-fitted");
  writeFileSync(join(output, "leg-pack.json"), JSON.stringify({ sha256: createHash("sha256").update(file).digest("hex"),
    strides: Object.fromEntries(rig.strides) }));
  process.exit(0);
}
const turns = new Float32Array(BONE_FLOATS * rig.bones);
const poses = plan.shots.map(shot => {
  sampleReviewPose(anim, shot.clip, shot.frame, rig.a);
  solve(rig, rig.a, rig.solved);
  writeBones(turns, 0, rig.solved, rig.rest, null, 0, 0, 0, 0);
  return { ...shot, matrices: Array.from(turns) };
});
writeFileSync(join(output, "shots.json"), JSON.stringify({ width, height, background, fovY,
  rig: { names: rig.names, parent: Array.from(rig.parent) }, shots: poses }));
if (process.argv.includes("--cameras")) process.exit(0);

const skinned = unpackMeshes(body)[index]!;
if (process.argv.includes("--geometry")) {
  await exportGeometry();
  process.exit(0);
}

function writeClips(rig: Rig, anim?: CreatureAnim, samples = 1, prefix = "", mode = 0): Record<string, number> {
  const clips: Record<string, number> = {};
  const stride = BONE_FLOATS * rig.bones;
  mkdirSync(join(output, prefix), { recursive: true });
  for (const [name, clip] of rig.clips) {
    const frames = (clip.frames - (clip.loop ? 0 : 1)) * samples + (clip.loop ? 0 : 1);
    const sequence = new Float32Array(stride * frames);
    for (let i = 0; i < frames; i++) {
      if (anim) sampleReviewPose(anim, name, i / samples, rig.a, mode);
      else sampleClip(clip, i / samples, rig.a);
      solve(rig, rig.a, rig.solved);
      writeBones(sequence, i * stride, rig.solved, rig.rest, null, 0, 0, 0, 0);
    }
    floats(join(prefix, name + ".f32"), sequence);
    clips[name] = frames;
  }
  return clips;
}

function makeView(pack: Pack, owner: Asset, parts: number[], maps?: Map<TextureRole, Uint8Array[]>, backdrop: readonly [number, number, number] = background): ModelView {
  const view = new ModelView(pack, width, height, backdrop);
  const materialIds = new Set(parts.flatMap(i => {
    const runs = pack.header.meshes[i]!.lods[0]!.sections ?? [];
    return runs.filter((_, j) => j % 3 === 0).map(m => pack.header.materials![m]!.id);
  }));
  const materials = materialsOf(owner);
  for (const [slot, t] of (pack.header.textures ?? []).entries()) {
    if (!pack.header.materials!.some(m => materialIds.has(m.id) && textureOf(m, t.role) === slot)) continue;
    const mat = materials.find(m => t.id === m.id + "/" + t.role);
    if (mat) {
      const pictures = maps?.get(t.role) ?? rgbaOf(mat, t.role, t.top, join(scratch, "rgba")).pictures;
      view.texture(slot, t.role, pictures);
    }
  }
  return view;
}

function overlay(front: ModelView, target: ModelView): void {
  const a = front.raster, b = target.raster;
  for (let i = 0; i < a.depth.length; i++) if (a.depth[i]! < b.depth[i]!) {
    b.depth[i] = a.depth[i]!;
    b.color.set(a.color.subarray(i * 4, i * 4 + 4), i * 4);
  }
}

/** Draws the saddle and its rider over `target`. The audited pose writes them out for the rider check. */
async function ridden(target: ModelView | null, shot: ModelShot, audited = true): Promise<void> {
  const wornId = plan.saddle + "/worn";
  const fitted = body.meshIndex.get(fittedSaddleId(wornId, bodyAsset.id));
  const saddlePack = fitted === undefined ? base : body;
  const saddle = fitted ?? base.meshIndex.get(wornId)!;
  const worn = unpackMeshes(saddlePack)[saddle]!.lods[0]!;
  if (audited) {
    floats("saddle.f32", worn.positions);
    floats("saddle.u32", worn.indices);
  }
  if (target) {
    const saddleView = makeView(saddlePack, baseAsset, [saddle]);
    saddleView.draw({ ...shot, mesh: saddle, colors: [] });
    overlay(saddleView, target);
  }
  const seat = registry.saddleSeats[registry.index.get(plan.saddle)!]![0]!;
  const humanAsset = await asset(resolve(directory, "../../humans/human-bodies"));
  const human = parsePack(readFileSync(humanAsset.file));
  const native = human.header.rigs.find(r => r.id === "human_f")!;
  const rider = buildRig({ ...native, names: [...HUMAN.names], parent: Array.from(HUMAN.parent) }, human.clips)!;
  mountPose(createMountMotion(), { role: seat.rider?.posture ?? "ride", tick: 0, startTick: 0, durationTicks: 1 }, rider.a);
  solve(HUMAN, rider.a, rider.solved, rider.rest);
  const contacts = new Float64Array(RIDER_TARGET_FLOATS);
  if (riderTargets(rig, rig.solved, seat, contacts)) {
    const sole = native.soles?.find(s => s.mesh === "core:human_f/armor/hide/feet");
    const offsets = new Float64Array(6);
    const boots = sole && soleOffsets(sole.points, rider.rest, null, offsets) ? offsets : null;
    const bareHands = native.grips?.find(g => g.mesh === "core:human_f/hands") ?? null;
    const fingers = new RiderGrips().update(bareHands, null, contacts[RIDER_GRIP_RADIUS]!, contacts[RIDER_GRIP_LOW]!,
      contacts[RIDER_GRIP_HIGH]!, 0, contacts[RIDER_FOREARM_ALIGNMENT]!);
    fitRiderControls(rider.a, rider.solved, rider.rest, null, contacts, true, undefined, boots, fingers);
  }
  const frame = new Float64Array(SEAT_FLOATS), xyz = new Float64Array(3);
  const socket = rig.sockets.get(seat.socket!)!;
  seatFrame(rig.solved, socket, 0, 0, 0, 0, frame);
  for (let b = 0; b < rider.bones; b++) {
    const j = b * 3, p = rider.solved.pos;
    quatRotate(rig.solved.rot, socket.bone * 4, p[j]!, p[j + 1]!, p[j + 2]!, xyz, 0);
    for (let k = 0; k < 3; k++) p[j + k] = frame[k]! + xyz[k]!;
    quatMul(rider.solved.rot, b * 4, rig.solved.rot, socket.bone * 4, rider.solved.rot, b * 4);
  }
  const pieces = ["head", "hands", "armor/hide/torso", "armor/hide/legs", "armor/hide/feet", "hair/buzzed"]
    .map(id => human.meshIndex.get("core:human_f/" + id)!);
  const riderParts = unpackMeshes(human);
  const vertices: number[] = [], indices: number[] = [];
  const placed = new Float32Array(rider.bones * BONE_FLOATS);
  writeBones(placed, 0, rider.solved, rider.rest, null, 0, 0, 0, 0);
  for (const index of pieces) {
    const piece = riderParts[index]!.lods[0]!, offset = vertices.length / 3;
    const positions = new Float64Array(piece.positions.length);
    skin(piece, placed, positions);
    for (const p of positions) vertices.push(p);
    for (const vertex of piece.indices) indices.push(offset + vertex);
  }
  if (audited) {
    floats("rider.f32", Float32Array.from(vertices));
    floats("rider.u32", Uint32Array.from(indices));
  }
  const controls = seat.rider;
  const contactsOn = controls ? [...controls.hands, ...controls.feet, ...(controls.knees ?? []), ...(controls.soles?.sockets ?? [])] : [];
  const fixed = contactsOn.every(name => rig.sockets.get(name)?.bone === socket.bone);
  const fixedSaddle = worn.weights && worn.joints
    ? worn.weights.every((weight, i) => !weight || worn.joints![i] === socket.bone)
    : worn.bones?.every(bone => bone === socket.bone) ?? false;
  if (audited) writeFileSync(join(output, "seat.json"), JSON.stringify({ bone: socket.bone, fixed, fixedSaddle }));
  if (!target) return;
  const view = makeView(human, humanAsset, pieces);
  const colors = new Uint8Array(6);
  lookColors(defaultLook(), colors);
  const shirt = registry.defs[registry.index.get("core:hide_shirt")!]!;
  if (shirt.type !== "item" || !shirt.wear) throw new Error("Missing rider gear");
  for (const [i, region] of [REGION_MAIN, REGION_SECOND, REGION_TRIM].entries()) {
    colors[region - REGION_BASE] = shirt.wear.colors![i]!;
  }
  view.draw({ ...shot, rig: rider, mesh: pieces[0]!, also: pieces.slice(1), colors: Array.from(colors) });
  overlay(view, target);
}


if (process.argv.includes("--mount-mesh")) {
  const shot = plan.shots.find(s => s.name === "ridden")!;
  sampleReviewPose(anim, shot.clip, shot.frame, rig.a);
  solve(rig, rig.a, rig.solved);
  await ridden(null, { ...shot, mesh: index, rig, radius: 6, level: 0, colors: [] });
  process.exit(0);
}

if (bodyAsset.spec.kind !== "creature") throw new Error("The review needs a creature asset");
const colors = bodyAsset.spec.regions.map(r => r.sample);
const material = materialsOf(bodyAsset)[0]!;
const trials = process.argv.includes("--trials");
const trialRoles: TextureRole[] = ["mro", "mask", "mask2"];
const sources = body.header.textures!.filter(t => t.id.startsWith(material.id + "/")).map(t => {
  const top = trials && trialRoles.includes(t.role) ? 512 : t.top;
  return { ...t, top, mips: () => mipsOf(material, t.role, top) };
});
const maps = await desktopPictures(sources, python);
function shoot(view: ModelView, pose: Shot, hour?: number): ModelShot {
  sampleReviewPose(anim, pose.clip, pose.frame, rig.a);
  solve(rig, rig.a, rig.solved);
  const shot: ModelShot = { ...pose, perspective: { distance: pose.distance, fovY }, radius: 6, level: 0,
    mesh: index, rig, colors, textured: true, ...(hour === undefined ? { studio: {} } : { hour }),
    ...(pose.name.startsWith("ridden") ? { hides: rig.saddleHides } : {}) };
  view.draw(shot);
  return shot;
}

const detailShots = plan.glassShots.map(name => poses.find(p => p.name === name)!);
if (process.argv.includes("--normal-cap")) {
  const view = makeView(body, bodyAsset, [index], maps);
  const slot = body.header.textures!.findIndex(t => t.role === "normal");
  const normals = maps.get("normal")!;
  const full = body.header.textures![slot]!.top;
  for (const [name, top] of [["full", full], ["half", full / 2]] as const) {
    view.texture(slot, "normal", normals.slice(0, Math.log2(top) + 1));
    for (const pose of detailShots) {
      shoot(view, pose, 12);
      floats("normal-" + name + "-" + pose.name + ".rgba", view.raster.color);
    }
  }
  process.exit(0);
}
if (trials) {
  const view = makeView(body, bodyAsset, [index], maps);
  const trialShots = plan.surfaceShots.map(name => poses.find(p => p.name === name)!);
  const writeTrial = (name: string) => {
    for (const pose of trialShots) {
      shoot(view, pose, 12);
      floats(name + "-" + pose.name + ".rgba", view.raster.color);
      if (name === "all-512" || name === "mask2-256") {
        shoot(view, pose, 0);
        floats(name + "-night-" + pose.name + ".rgba", view.raster.color);
      }
    }
  };
  writeTrial("all-512");
  for (const role of trialRoles) {
    const slot = body.header.textures!.findIndex(t => t.role === role);
    const pictures = maps.get(role)!;
    view.texture(slot, role, pictures.slice(0, 9));
    writeTrial(role + "-256");
    view.texture(slot, role, pictures);
  }
  const before = process.argv.indexOf("--before-normal");
  if (before !== -1) {
    const source = sources.find(t => t.role === "normal")!;
    const untreated = await desktopPictures([{ ...source,
      mips: () => normalMips(readPicture(process.argv[before + 1]!)).pictures.slice(0, Math.log2(source.top) + 1) }], python);
    view.texture(body.header.textures!.findIndex(t => t.role === "normal"), "normal", untreated.get("normal")!);
    writeTrial("untreated");
  }
  process.exit(0);
}
for (const hour of [12, 0]) {
  const sky = hour === 12 ? [.62, .72, .83] as const : [.035, .045, .065] as const;
  const daylight = makeView(body, bodyAsset, [index], maps, sky);
  for (const pose of detailShots) {
    shoot(daylight, pose, hour);
    floats((hour === 12 ? "day-" : "night-") + pose.name + ".rgba", daylight.raster.color);
  }
}
if (process.argv.includes("--optics")) process.exit(0);
const view = makeView(body, bodyAsset, [index], maps);
for (const pose of poses) {
  const shot = shoot(view, pose);
  if (pose.name.startsWith("ridden")) await ridden(view, shot, pose.name === "ridden");
  writeFileSync(join(output, pose.name + ".rgba"), view.raster.color);
  for (const frame of pose.frames ?? []) {
    shoot(view, { ...pose, frame });
    floats(pose.name + "-" + frame + ".rgba", view.raster.color);
  }
}

function floats(path: string, values: ArrayBufferView): void {
  writeFileSync(join(output, path), new Uint8Array(values.buffer, values.byteOffset, values.byteLength));
}

async function exportGeometry(): Promise<void> {
  const lod = skinned.lods[0]!;
  for (const [level, surface] of skinned.lods.entries()) {
    const path = level === 0 ? "" : "level-" + level + "/";
    mkdirSync(join(output, path), { recursive: true });
    floats(path + "rest.f32", surface.positions);
    if (surface.uvs) floats(path + "uv.f32", surface.uvs);
    floats(path + "tri.u32", surface.indices);
    const joints = surface.joints ?? Uint8Array.from({ length: surface.bones!.length * 4 }, (_, i) => surface.bones![i >> 2]!);
    const weights = surface.weights ?? Float32Array.from(joints, (_, i) => i % 4 === 0 ? 1 : 0);
    floats(path + "joints.u8", joints);
    floats(path + "weights.f32", weights);
  }
  const clips = writeClips(rig, anim);
  const baseMesh = unpackMeshes(base).find(m => m.id === baseAsset.id)!.lods[0]!;
  const soles = (p: Float32Array, bones: Uint8Array) => rig.feet.map(b => {
    const leg = new Set([b, rig.parent[b]!, ...rig.names.flatMap((_, k) => rig.parent[k] === b ? [k] : [])]);
    let y = Infinity;
    for (let i = 0; i < bones.length; i++) if (leg.has(bones[i]!)) y = Math.min(y, p[i * 3 + 1]!);
    return { foot: rig.names[b], metres: y };
  });
  const assembly = parsePack(file);
  if (meta.sharedRig) {
    assembly.header.rigs = [base.header.rigs[0]!];
    assembly.header.meshes[index]!.rig = 0;
    delete assembly.header.meshes[index]!.sharedRig;
  }
  const blob = new PackBlob();
  blob.append(assembly.blob);
  const split = splitPack(orderPack(blob.file(assembly.header)), creature, { boot: () => false });
  const { manifest } = split;
  const first = await storeParts(split.files, manifest, { only: manifest.files.flatMap((f, i) => f.role === "mesh" ? [i] : []), workers: 1, cache: join(scratch, "parts") });
  const page = first.files.findIndex(f => f.role === "page");
  first.files[page]!.bytes = writePages(manifest, split.blobs);
  await storeParts(first.files, manifest, { only: [page], workers: 1, cache: join(scratch, "parts") });
  const allLevels = manifest.meshes.map(mesh => ({ id: mesh.id, levels: mesh.levels.map(l => ({
    triangles: l.tris, vertices: l.verts, textured: l.sections !== undefined,
    meshBytes: l.parts.reduce((n, p, k) => n + (k === 0 && l.file === page ? 0 : p.stored ?? p.bytes), 0),
  })) }));
  const levels = allLevels.find(m => m.id === bodyAsset.id)!.levels;
  const pages = manifest.pages!.reduce((n, p) => n + (p.part.stored ?? p.part.bytes), 0);
  const storedBytes = allLevels.reduce((sum, m) => sum + m.levels.reduce((n, l) => n + l.meshBytes, 0), pages);
  const texturePngSha256 = Object.fromEntries([...new Bun.Glob("tex/**/*.png").scanSync(directory)].filter(path => !bodyAsset.spec || !plan.auditViews || /tex\/(body_|normal\/|mask2\/)/.test(path)).sort().map(path =>
    [path, createHash("sha256").update(readFileSync(join(directory, path))).digest("hex")]));
  const report = { levels, allLevels, pageBytes: pages, storedBytes, nativeBytes: file.length, sha256: createHash("sha256").update(file).digest("hex"),
    texturePngSha256, rig: rig.id, nativeBind: meta.sharedRig, baseSoles: soles(baseMesh.positions, baseMesh.bones!),
    soles: soles(lod.positions, lod.bones!), names: rig.names, saddleHides: rig.saddleHides, rest: Array.from(rig.rest), clips };
  writeFileSync(join(output, "pack.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
  if (process.argv.includes("--subframes")) {
    writeClips(rig, anim, 2, "subframes");
    for (const [mode, state] of (anim.combat?.modes ?? []).entries()) {
      if (mode > 0) writeClips(rig, anim, 2, "subframes-" + state.clip, mode);
    }
  }
}
await exportGeometry();
