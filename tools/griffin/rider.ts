// Draws a survivor astride the griffin, posed by the game's own rider code, to judge the seat and the griffin's size.
//
//   bun tools/griffin/rider.ts                     the rider on ref/rider.json's contacts, at the size built and at 1.0
//   --try FILE      contacts to try, as points in the standing pose: writes what ref/rider.json would hold
//   --clip walk --frame 8    the pose it is drawn in (idle, 0)
//   --out DIR       where the pictures go (var/griffin/stage1/rider)
//
// The pack is built at 0.8 of the kit. For the picture at 1.0 the same griffin is drawn with a survivor 0.8 of its
// size, reaching for contacts 1.25 times as far apart: what a full-size survivor on a full-size kit griffin looks like.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { writeBones } from "../../client/core/render/characters.ts";
import { Pose, sampleClip } from "../../shared/anim/clip.ts";
import { HUMAN, HUMAN_BONES } from "../../shared/anim/human.ts";
import { defaultLook, lookColors, lookScales } from "../../shared/anim/look.ts";
import { createMountMotion, mountPose } from "../../shared/anim/mount.ts";
import { RIDER_TARGET_FLOATS, fitRiderControls } from "../../shared/anim/rider-controls.ts";
import { buildRig, type Rig } from "../../shared/anim/rigs.ts";
import { SEAT_DROP, riderTargets, seatFrame } from "../../shared/anim/seat.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { quatUnrotate } from "../../shared/math/quat.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { REGION_BASE, defaultPalette, nearestColour } from "../../shared/pack/palette.ts";
import type { Seat } from "../../shared/sim/seats.ts";
import { findAssets } from "../art/assets.ts";
import { materialsOf } from "../art/materials.ts";
import { buildPack, unpackMeshes, type SourceMesh } from "../pack/write.ts";
import { ModelView } from "../snap.ts";
import { rgbaOf } from "../snap/files.ts";
import { encodePng } from "../snap/png.ts";

const args = process.argv.slice(2);
const value = (name: string): string | undefined => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);
const FOLDER = "assets/source/core/creatures/griffin";
const BUILT = 0.8;
const PARTS = ["seat", "seat_2", "grip", "knee", "rest", "sole"] as const;
type Contacts = { bone: string } & Record<(typeof PARTS)[number], [number, number, number]>;

const griffin = parsePack(new Uint8Array(readFileSync(join(FOLDER, "griffin.snpk"))));
const humanSource = parsePack(new Uint8Array(readFileSync("assets/source/core/humans/human-bodies/human-bodies.snpk")));
const human = parsePack(buildPack(unpackMeshes(humanSource), humanSource.palette, [], humanSource.header.rigs));
const creatures = unpackMeshes(griffin).filter((m) => m.id === "core:griffin"), humans = unpackMeshes(human);
const rig = buildRig(griffin.header.rigs[0]!, griffin.clips)!;
const palette = defaultPalette(), bodyColors = new Uint8Array(6);
lookColors(defaultLook(), bodyColors);
bodyColors[0] = nearestColour(palette, 169, 129, 103);
bodyColors[1] = nearestColour(palette, 48, 55, 62);

const clip = value("clip") ?? "idle", frame = Number(value("frame") ?? 0);
sampleClip(rig.clips.get(clip)!, frame, rig.a);
solve(rig, rig.a, rig.solved);

/** Contacts given as points in the standing pose (idle, frame 0), as offsets from their bone's joint in its own axes. */
function fromStanding(file: string): Contacts {
  const tried = JSON.parse(readFileSync(file, "utf8")) as Contacts;
  const pose = new Pose(rig.bones), stood = new Solved(rig.bones), v = [0, 0, 0];
  sampleClip(rig.clips.get("idle")!, 0, pose);
  solve(rig, pose, stood);
  const b = rig.names.indexOf(tried.bone);
  const out = { bone: tried.bone } as Contacts;
  for (const part of PARTS) {
    const p = tried[part];
    quatUnrotate(stood.rot, b * 4, p[0] - stood.pos[b * 3]!, p[1] - stood.pos[b * 3 + 1]!, p[2] - stood.pos[b * 3 + 2]!, v, 0);
    out[part] = [+v[0]!.toFixed(3), +v[1]!.toFixed(3), +v[2]!.toFixed(3)];
  }
  return out;
}

const contacts = value("try") ? fromStanding(value("try")!) : (JSON.parse(readFileSync(join(FOLDER, "ref/rider.json"), "utf8")) as Contacts);
if (value("try")) console.log(`ref/rider.json would hold:\n${JSON.stringify(contacts)}`);
const bone = rig.names.indexOf(contacts.bone);
const sockets = new Map(rig.sockets);
const put = (name: string, p: readonly number[], side = 1): void => void sockets.set(name, { bone, x: side * p[0]!, y: p[1]!, z: p[2]! });
put("seat", contacts.seat);
put("seat_2", contacts.seat_2);
for (const [side, sign] of [["l", 1], ["r", -1]] as const) for (const part of ["grip", "knee", "rest", "sole"] as const) put(`${part}_${side}`, contacts[part], sign);
const seated: Rig = { ...rig, sockets };
const rider: Seat["rider"] = { hands: ["grip_l", "grip_r"], feet: ["rest_l", "rest_r"], knees: ["knee_l", "knee_r"] };

function deform(mesh: SourceMesh, mat: Float32Array, place?: Float64Array, size = 1): SourceMesh {
  const a = mesh.lods[0]!, positions = new Float32Array(a.positions.length), normals = a.normals ? new Float32Array(a.normals.length) : undefined;
  for (let v = 0; v < positions.length / 3; v++) {
    for (let axis = 0; axis < 3; axis++) {
      let p = 0, n = 0;
      for (let k = 0; k < (a.weights ? 4 : 1); k++) {
        const w = a.weights?.[v * 4 + k] ?? 1, b = a.joints?.[v * 4 + k] ?? a.bones![v]!, i = b * 12 + axis * 4;
        p += w * (mat[i]! * a.positions[v * 3]! + mat[i + 1]! * a.positions[v * 3 + 1]! + mat[i + 2]! * a.positions[v * 3 + 2]! + mat[i + 3]!);
        if (normals) n += w * (mat[i]! * a.normals![v * 3]! + mat[i + 1]! * a.normals![v * 3 + 1]! + mat[i + 2]! * a.normals![v * 3 + 2]!);
      }
      positions[v * 3 + axis] = p * size;
      if (normals) normals[v * 3 + axis] = n;
    }
  }
  if (place) {
    for (let v = 0; v < positions.length / 3; v++) {
      const p = positions.slice(v * 3, v * 3 + 3), n = normals?.slice(v * 3, v * 3 + 3);
      for (let axis = 0; axis < 3; axis++) {
        positions[v * 3 + axis] = place[axis]! + place[3 + axis * 3]! * p[0]! + place[4 + axis * 3]! * p[1]! + place[5 + axis * 3]! * p[2]!;
        if (normals && n) normals[v * 3 + axis] = place[3 + axis * 3]! * n[0]! + place[4 + axis * 3]! * n[1]! + place[5 + axis * 3]! * n[2]!;
      }
    }
  }
  const colors = mesh.id.includes("human_") ? Uint8Array.from(a.colors, (c) => (c >= REGION_BASE && c < REGION_BASE + 6 ? bodyColors[c - REGION_BASE]! : c)) : a.colors;
  const lod = { ...a, positions, colors, normals, tangents: undefined, bones: undefined, joints: undefined, weights: undefined };
  // The survivor is drawn in flat colours: its pictures are not on this card.
  if (mesh.id.includes("human_")) return { id: mesh.id, lods: [{ positions, colors, indices: a.indices }] };
  return { ...mesh, skeleton: undefined, rig: undefined, bounds: undefined, lods: [lod] };
}

/** A survivor on `socket`, on a griffin `size` of the kit, as meshes in the griffin's space. Returns them and how far the limbs miss. */
function sit(socket: string, size: number, driver: boolean): { meshes: SourceMesh[]; residual: number; at: Float64Array } {
  const small = BUILT / size;
  const seat: Seat = { id: socket, socket, anchor: [0, 0, 0], entry: [0, 0, 0], ...(driver ? { rider } : {}) };
  const targets = new Float64Array(RIDER_TARGET_FLOATS), origin = new Float64Array(12);
  const fitted = riderTargets(seated, rig.solved, seat, targets);
  seatFrame(rig.solved, sockets.get(socket)!, 0, 0, 0, 0, origin, SEAT_DROP * small);
  // riderTargets measures from an origin a full drop under the socket. Measure from the smaller rider's own.
  if (fitted) {
    const full = new Float64Array(12);
    seatFrame(rig.solved, sockets.get(socket)!, 0, 0, 0, 0, full);
    for (let i = 0; i < 6; i++) targets[2 + i * 3] = (targets[2 + i * 3]! - SEAT_DROP * (1 - small)) / small, targets[1 + i * 3]! /= small, targets[3 + i * 3]! /= small;
  }
  const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES), scales = new Float32Array(HUMAN_BONES * 3), look = defaultLook();
  const humanRig = human.header.rigs.find((r) => r.id === "human_m")!, rest = Float32Array.from(humanRig.rest);
  mountPose(createMountMotion(), { role: "ride", tick: 0, startTick: 0, durationTicks: 1 }, pose);
  lookScales(look, scales);
  solve(HUMAN, pose, solved, rest, scales);
  const residual = fitted ? fitRiderControls(pose, solved, rest, scales, targets, true) : 0;
  const hr = new Float32Array(HUMAN_BONES * 12);
  writeBones(hr, 0, solved, rest, scales, 0, 0, 0, 0);
  const prefix = "core:human_m/";
  const worn = humans.filter((m) => m.id.startsWith(prefix) && ["head", "torso", "hands", "legs", "feet"].includes(m.id.slice(prefix.length)));
  return { meshes: worn.map((m) => ({ ...deform(m, hr, origin, small), id: `${m.id}@${socket}` })), residual, at: origin };
}

const asset = (await findAssets(resolve("assets/source"))).find((a) => a.id === "core:griffin")!, materials = materialsOf(asset);
const textures = new Map((griffin.header.textures ?? []).map((t) => [t.id, rgbaOf(materials.find((m) => t.id === `${m.id}/${t.role}`)!, t.role, t.top).pictures] as const));
const outDir = value("out") ?? "var/griffin/stage1/rider";
mkdirSync(outDir, { recursive: true });
const cr = new Float32Array(rig.bones * 12);
writeBones(cr, 0, rig.solved, rig.rest, null, 0, 0, 0, 0);
const body = creatures.map((m) => deform(m, cr));
for (const size of [0.8, 1.0]) {
  const one = sit("seat", size, true), two = sit("seat_2", size, false);
  console.log(`griffin at ${size}: rider's limbs miss their contacts by ${(one.residual * 100).toFixed(1)} cm`);
  for (const [label, riders] of [["rider", one.meshes], ["two", [...one.meshes, ...two.meshes]]] as const) {
    const pack = parsePack(buildPack([...body, ...riders], palette)), view = new ModelView(pack, 1400, 1000, [0.8, 0.83, 0.86]);
    for (const [slot, t] of (pack.header.textures ?? []).entries()) {
      if (!textures.has(t.id)) throw new Error(`no pictures for ${t.id}: the griffin's are ${[...textures.keys()].join(", ")}`);
      view.texture(slot, t.role, textures.get(t.id)!);
    }
    const main = pack.meshIndex.get("core:griffin")!, also = pack.header.meshes.map((_, i) => i).filter((i) => i !== main);
    for (const [name, around, above, centre, radius] of [
      ["side", 90, 4, [0, 2.0, -0.3], 3.4], ["quarter", 38, 16, [0, 2.0, -0.2], 3.4], ["rear", 150, 22, [0, 2.2, -0.2], 3.0],
      ["close", 70, 12, [one.at[0]!, one.at[1]! + 0.7, one.at[2]! + 0.1], 1.5],
    ] as const) {
      view.draw({ mesh: main, also, level: 0, around, above, centre, radius, rig: null, colors: [0, 0, 0, 0, 0, 0], textured: true });
      const file = join(outDir, `${label}-${clip}${frame ? `-${frame}` : ""}-${size.toFixed(1)}-${name}.png`);
      writeFileSync(file, encodePng(1400, 1000, view.raster.color));
      console.log(file);
    }
  }
}
