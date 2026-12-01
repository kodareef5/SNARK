// The jet's pack and its simulation agree (content/vehicles/jet-art.ts): its rig is the one its measures were written
// for, its wheels are where the simulation stands it, and its parts fill the boxes shots and contacts meet.
import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import rig from "../../content/vehicles/jet-rig.json" with { type: "json" };
import { JET_ART as A } from "../../content/vehicles/jet-art.ts";
import { JET, JET_VEHICLE } from "../../content/vehicles/jet.ts";
import { NO_CLIPS, Pose } from "../../shared/anim/clip.ts";
import { B_LOWER_LEG_L, B_LOWER_LEG_R, B_PROP_L, B_PROP_R, HUMAN_BONES, SOCKET_EYE } from "../../shared/anim/human.ts";
import { defaultLook, lookScales, REGION_COUNT, setRegion } from "../../shared/anim/look.ts";
import { createOccupantSeat, occupantSeat, seatBody } from "../../shared/anim/occupant.ts";
import { AnimState, HumanAnim } from "../../shared/anim/pose.ts";
import { boneToModel, Solved } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { measureSurface } from "../../tools/art/check.ts";
import { TriangleGrid } from "../../tools/pack/error.ts";
import { meshDistance } from "../../tools/pack/mesh-ray.ts";
import { unpackMeshes, type SourceLod, type SourceMesh } from "../../tools/pack/write.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";

const art = fromArt(() => {
  const pack = parsePack(new Uint8Array(readFileSync(new URL("../../assets/source/core/vehicles/jet/jet.snpk", import.meta.url))));
  return { pack, mesh: unpackMeshes(pack)[0]!, rig: pack.header.rigs[0]! };
});

test("the pack's rig is the jet's: its bones, their parents and pivots, and its anchors", () => {
  const names = Object.keys(rig.pivots);
  expect([art.rig.id, art.rig.skeleton, art.rig.names]).toEqual(["core:jet", "core:jet", names]);
  expect(art.rig.parent).toEqual(names.map((n, i) => i === 0 ? -1 : names.indexOf((rig.parents as Record<string, string>)[n] ?? "chassis")));
  art.rig.rest.forEach((value, i) => expect(value).toBeCloseTo(A.pivots[names[Math.floor(i / 3)]!]![i % 3]!, 3));
  expect(art.rig.sockets!.map((s) => s.name)).toEqual(Object.keys(rig.anchors));
});

test("the jet stands on its wheels and uses the cockpit sockets from its pack", () => {
  expect([JET.noseGear, JET.mainGear, JET.gearTrack]).toEqual([A.noseGear, A.mainGear, A.gearTrack]);
  const seat = JET_VEHICLE.seats[0]!;
  for (const [name, point] of [
    ["seat_pilot", seat.anchor], ["camera_pilot", A.camera], ["approach_left", seat.entry],
    ["throttle", seat.controls!.left], ["stick", seat.controls!.right],
  ] as const) {
    const socket = art.rig.sockets!.find(s => s.name === name);
    expect(socket, name).toMatchObject({ x: point[0], y: point[1], z: point[2] });
  }
  expect(JET_VEHICLE.weapons!.cannon!.muzzle).toEqual(A.muzzle);
  expect(JET_VEHICLE.weapons!.missiles!.rail).toEqual(A.rail);
  // Each wheel's lowest point is on the ground the simulation stands it on, under the belly's clearance.
  const fine = art.mesh.lods[0]!, wheels = ["wheel_nose", "wheel_main_left", "wheel_main_right"].map((n) => art.rig.names!.indexOf(n));
  for (const w of wheels) {
    let low = Infinity;
    for (let v = 0; v < fine.positions.length / 3; v++) if (fine.bones![v] === w) low = Math.min(low, fine.positions[v * 3 + 1]!);
    expect(low).toBeCloseTo(0, 1);
  }
  expect(A.belly).toBeGreaterThanOrEqual(JET.clearance);
});

function posedVertex(lod: SourceLod, vertex: number, rest: Float32Array, scale: Float32Array, solved: Solved, origin: number[]): number[] {
  const at = [...origin], point = [0, 0, 0];
  for (let joint = 0; joint < (lod.weights ? 4 : 1); joint++) {
    const index = vertex * 4 + joint, weight = lod.weights?.[index] ?? 1;
    if (!weight) continue;
    const bone = lod.joints?.[index] ?? lod.bones![vertex]!;
    const offset = (axis: number) => (lod.positions[vertex * 3 + axis]! - rest[bone * 3 + axis]!) * scale[bone * 3 + axis]!;
    boneToModel(solved, bone, offset(0), offset(1), offset(2), point);
    for (let k = 0; k < 3; k++) at[k]! += weight * point[k]!;
  }
  return at;
}

function checkFootwell(meshes: SourceMesh[], rest: Float32Array, scale: Float32Array, solved: Solved, origin: number[]): void {
  const fine = art.mesh.lods[0]!, chassis = art.rig.names!.indexOf("chassis");
  const hull = { ...fine, indices: fine.indices.filter(i => fine.bones![i] === chassis) };
  const views = [[4, 3.73, 4.15], [3.4, 3.75, 7.45], [-3.4, 3.75, 7.45]];
  for (const part of ["legs", "feet"]) {
    const lod = meshes.find(m => m.id === `core:human_m/${part}`)!.lods[0]!;
    let furthest = 0;
    for (let v = 0; v < lod.positions.length / 3; v++) {
      if (part === "legs" && lod.bones![v] !== B_LOWER_LEG_L && lod.bones![v] !== B_LOWER_LEG_R) continue;
      const point = posedVertex(lod, v, rest, scale, solved, origin);
      for (const view of views) {
        const ray = view.map((n, k) => n - point[k]!), length = Math.hypot(...ray);
        const hit = meshDistance(hull, point, ray.map(n => n / length));
        furthest = Math.max(furthest, hit / length);
      }
    }
    expect(furthest, part).toBeGreaterThan(0);
    expect(furthest, part).toBeLessThan(1);
  }
}

test("the seated pilot clears the canopy, sits in the footwell and reaches the grips", () => {
  const bodies = parsePack(readFileSync(new URL("../../assets/source/core/humans/human-bodies/human-bodies.snpk", import.meta.url)));
  const meshes = unpackMeshes(bodies), fine = art.mesh.lods[0]!, glass = art.rig.names!.indexOf("canopy");
  const canopy = { ...fine, indices: fine.indices.filter(i => fine.bones![i] === glass) };
  const surface = new TriangleGrid(canopy);
  const anim = new HumanAnim(NO_CLIPS), seat = JET_VEHICLE.seats[0]!;
  const frame = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
  for (const [rigId, part, size, yaw, pitch] of [
    ["human_m", "head", 0, 0, 0],
    ["human_m", "hair/buns/stage-2", 1, -.8, .35],
    ["human_f", "armor/hide/head", 1, .8, .35],
  ] as const) {
    const id = `core:${rigId}/${part}`, lod = meshes.find(m => m.id === id)!.lods[0]!;
    const rest = Float32Array.from(bodies.header.rigs.find(r => r.id === rigId)!.rest);
    const look = defaultLook(), scale = new Float32Array(HUMAN_BONES * 3);
    for (let region = 0; region < REGION_COUNT; region++) setRegion(look, region, size);
    lookScales(look, scale, rest);
    const occupant = createOccupantSeat(), state = new AnimState();
    occupantSeat(JET_VEHICLE, seat, frame, yaw, occupant);
    state.setMotion(0, 0, yaw, pitch);
    const solved = new Solved(HUMAN_BONES), origin = [0, 0, 0], point = [0, 0, 0];
    seatBody(anim, state, 30, occupant, rest, scale, new Pose(HUMAN_BONES), solved, new Float64Array(4), origin);
    let least = Infinity;
    for (let vertex = 0; vertex < lod.positions.length / 3; vertex++) {
      const at = posedVertex(lod, vertex, rest, scale, solved, origin);
      // A ray from seat height meets the inside of the glass even when the vertex pokes through.
      const roof = meshDistance(canopy, [at[0]!, seat.anchor[1], at[2]!], [0, 1, 0]);
      expect(roof, id).toBeFinite();
      least = Math.min(least, roof + seat.anchor[1] - at[1]!, surface.nearest(at[0]!, at[1]!, at[2]!));
    }
    expect(least, id).toBeGreaterThanOrEqual(.02);
    for (const [hand, grip] of [[B_PROP_L, seat.controls!.left], [B_PROP_R, seat.controls!.right]] as const) {
      expect(Math.hypot(...grip.map((n, k) => origin[k]! + solved.pos[hand * 3 + k]! - n)), id).toBeLessThan(.005);
    }
    if (part === "head") {
      checkFootwell(meshes, rest, scale, solved, origin);
      boneToModel(solved, SOCKET_EYE.bone, SOCKET_EYE.x, SOCKET_EYE.y, SOCKET_EYE.z, point);
      expect(Math.hypot(...A.camera.map((n, k) => origin[k]! + point[k]! - n)), id).toBeLessThan(.005);
    }
  }
});

test("the finest mesh lies within the jet's half sizes, and its body boxes within the mesh", () => {
  const fine = art.mesh.lods[0]!, low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < fine.positions.length / 3; v++) for (let k = 0; k < 3; k++) {
    low[k] = Math.min(low[k]!, fine.positions[v * 3 + k]!); high[k] = Math.max(high[k]!, fine.positions[v * 3 + k]!);
  }
  expect(Math.max(-low[0]!, high[0]!)).toBeLessThanOrEqual(JET.halfWidth + .01);
  expect(Math.max(-low[2]!, high[2]!)).toBeLessThanOrEqual(JET.halfLength + .01);
  expect(high[1]!).toBeLessThanOrEqual(JET.height + .01);
  for (const b of JET.bodyBoxes) for (let k = 0; k < 3; k++) {
    expect(b.at[k]! - b.half[k]!).toBeGreaterThanOrEqual(low[k]! - .3);
    expect(b.at[k]! + b.half[k]!).toBeLessThanOrEqual(high[k]! + .3);
  }
});

test("the fuselage, both fixed wings and both fins carry a skin at any distance", () => {
  const levels = art.mesh.lods;
  for (const lod of [levels[0]!, levels[levels.length - 1]!]) {
    const chassis = art.rig.names!.indexOf("chassis");
    const skin = { ...lod, indices: lod.indices.filter(i => lod.bones![i] === chassis) };
    for (const [x, z, thickness] of [
      [.13, 6.5, .4], [.21, -2.3, 1.4], [3.46, -2.56, .04], [-3.46, -3.12, .04], [4.5, -3.2, .01], [-4.5, -3.2, .01],
    ] as const) {
      const top = 8 - meshDistance(skin, [x, 8, z], [0, -1, 0]);
      const bottom = meshDistance(skin, [x, 0, z], [0, 1, 0]);
      expect(top - bottom).toBeGreaterThan(thickness);
    }
    for (const side of [-1, 1]) {
      const fin = 6 - meshDistance(skin, [6 * side, 2.94, -6.21], [-side, 0, 0]);
      expect(fin).toBeGreaterThan(1.8);
      expect(fin).toBeLessThan(2.1);
    }
  }
});

test("every built level is closed and outward, within budget, and keeps the moving bones", () => {
  const budgets = [18000, 9000, 2600, 1000, 480];
  expect(art.mesh.lods.length).toBe(budgets.length);
  art.mesh.lods.forEach((lod, level) => {
    expect(lod.indices.length / 3).toBeLessThanOrEqual(budgets[level]!);
    const facts = measureSurface(lod);
    expect([facts.holes, facts.flipped, facts.insideOut]).toEqual([0, 0, 0]);
  });
  const fine = art.mesh.lods[0]!, used = new Set(fine.bones!);
  for (const name of ["gear_nose", "gear_main_left", "nozzle", "aileron_left", "stabilator_right", "rudder_left", "burner"]) expect(used.has(art.rig.names!.indexOf(name)), name).toBe(true);
});
