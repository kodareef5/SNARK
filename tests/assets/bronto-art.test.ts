import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { BRONTO, BRONTO_REGIONS, BRONTO_SEAT_ANCHOR } from "../../content/creatures/bronto.ts";
import { Pose, sampleClip } from "../../shared/anim/clip.ts";
import { HUMAN, HUMAN_BONES, ZONE_HEAD, ZONE_TORSO } from "../../shared/anim/human.ts";
import { createMountMotion, mountPose } from "../../shared/anim/mount.ts";
import { fitRiderControls, RIDER_TARGET_FLOATS } from "../../shared/anim/rider-controls.ts";
import { gripPose, GRIP_POSE_FLOATS } from "../../shared/anim/rider-grips.ts";
import { soleOffsets } from "../../shared/anim/rider-soles.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { riderTargets, SEAT_FLOATS, seatFrame } from "../../shared/anim/seat.ts";
import { boneToModel, rayZones, solve, Solved } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { TriangleGrid } from "../../tools/pack/error.ts";
import { readPicture } from "../../tools/pack/image.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";

const pack = fromArt(() => parsePack(readFileSync(SOURCE + "/core/creatures/bronto/bronto.snpk")));
const rig = fromArt(() => buildRig(pack.header.rigs[0]!, pack.clips)!);
const meshes = fromArt(() => unpackMeshes(pack));
const body = fromArt(() => meshes.find(m => m.id === "core:bronto")!);
const saddle = fromArt(() => meshes.find(m => m.id === "core:saddle_bronto/worn")!);
const platform = fromArt(() => meshes.find(m => m.id === "core:saddle_bronto_platform/worn")!);

function pose(name: string, frame: number) {
  sampleClip(rig.clips.get(name)!, frame, rig.a);
  solve(rig, rig.a, rig.solved);
}

function point(name: string) {
  const p: [number, number, number] = [0, 0, 0], socket = rig.sockets.get(name)!;
  boneToModel(rig.solved, socket.bone, socket.x, socket.y, socket.z, p);
  return p;
}

test("both saddles share one material and keep a small distant mesh", () => {
  expect(saddle.rig).toBe(body.rig);
  expect(body.lods[0]!.indices.length / 3).toBeLessThanOrEqual(15000);
  expect(saddle.lods[0]!.indices.length / 3).toBeLessThanOrEqual(4000);
  expect(platform.rig).toBe(body.rig);
  expect(platform.materials![0]!.id).toBe(saddle.materials![0]!.id);
  expect(platform.lods[0]!.indices.length / 3).toBeLessThanOrEqual(6400);
  for (const mesh of [body, saddle, platform]) {
    expect(mesh.lods.at(-1)!.indices.length / 3).toBeLessThan(110);
    expect(mesh.materials).toHaveLength(1);
    const material = mesh.materials![0]!;
    for (const layer of ["base", "normal", "mro"] as const) {
      expect(mesh.textures![material[layer]]!.id).toBe(material.id + "/" + layer);
    }
  }
});

test("the flanks and neck blend through the shoulder on both sides", () => {
  const fine = body.lods[0]!, uv = fine.uvs!;
  const prefix = SOURCE + "/core/creatures/bronto/tex/bronto_";
  const flank = readPicture(prefix + "mask.png"), neck = readPicture(prefix + "mask2.png");
  const blend = [0, 0];
  for (let i = 0; i < uv.length / 2; i++) {
    const z = fine.positions[3 * i + 2]!;
    if (z < 3 || z > 4.3) continue;
    const at = Math.floor(uv[2 * i + 1]! * flank.height) * flank.width + Math.floor(uv[2 * i]! * flank.width);
    const a = flank.data[at * flank.channels]!, b = neck.data[at * neck.channels]!;
    if (Math.min(a, b) > 51) {
      expect(a + b).toBeLessThanOrEqual(255);
      const side = fine.positions[3 * i]! > 0 ? 1 : 0;
      blend[side] = blend[side]! + 1;
    }
  }
  expect(Math.min(...blend)).toBeGreaterThan(10);
});

test("both seats lie close to the back with their grips and stirrups in reach", () => {
  pose("idle", 0);
  const seat = point("seat");
  BRONTO_SEAT_ANCHOR.forEach((value, axis) => expect(seat[axis]).toBeCloseTo(value, 3));
  expect(new TriangleGrid(body.lods[0]!).nearest(...seat)).toBeLessThan(.3);
  for (const mesh of [saddle, platform]) {
    const grid = new TriangleGrid(mesh.lods[0]!);
    expect(grid.nearest(...seat)).toBeLessThan(.006);
    for (const side of ["l", "r"]) {
      const [x, y, z] = point("sole_" + side), [a, b, c] = point("grip_" + side);
      for (const d of [-1, 1]) {
        expect(grid.nearest(x, y, z + d * .07)).toBeLessThan(.006);
        expect(grid.nearest(a + d * .018, b, c)).toBeLessThan(.005);
      }
    }
  }
});

test("the seated rider can reach the low tree without stretching", () => {
  const item = BRONTO.find(d => d.id === "core:saddle_bronto_platform")!;
  if (item.type !== "item") throw new Error("Missing platform saddle");
  const seat = item.saddle!.seats[0]!, grips = seat.rider!.grips!;
  const controls = new Float64Array(RIDER_TARGET_FLOATS);
  pose("run", 12);
  expect(riderTargets(rig, rig.solved, seat, controls)).toBe(true);
  const humans = parsePack(readFileSync(SOURCE + "/core/humans/human-bodies/human-bodies.snpk"));
  for (const human of humans.header.rigs) {
    const rest = Float32Array.from(human.rest);
    const hands = new Float64Array(GRIP_POSE_FLOATS), feet = new Float64Array(6);
    const grip = human.grips!.find(g => g.mesh.includes("/hide/"))!;
    const boots = human.soles!.find(s => s.mesh.includes("/hide/"))!;
    expect(gripPose(grip, grips.radius, grips.span[0], grips.span[1], null, hands)).toBe(true);
    expect(soleOffsets(boots.points, rest, null, feet)).toBe(true);
    const rider = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
    mountPose(createMountMotion(), { role: "ride", tick: 0, startTick: 0, durationTicks: 1 }, rider);
    solve(HUMAN, rider, solved, rest);
    expect(fitRiderControls(rider, solved, rest, null, controls, true, undefined, feet, hands)).toBeLessThan(.001);
  }
});

test("four foundations fit flush on the planks and stay level through a stride", () => {
  const deck = rig.names.indexOf("deck");
  for (const mesh of [platform.lods[0]!, platform.lods.at(-1)!]) {
    const grid = new TriangleGrid(mesh);
    for (const x of [-2.75, -1.5, 1.5, 2.75]) {
      for (const z of [-4.25, -3, 0, 1.25]) expect(grid.nearest(x, 5.875, z)).toBeLessThan(.018);
    }
  }
  const corner: [number, number, number] = [0, 0, 0];
  for (const [name, tick] of [["walk", 16], ["run", 5], ["attack", 19]] as const) {
    pose(name, tick);
    const [x, y, z] = point("deck");
    expect(Math.hypot(x, y - 6.25, z)).toBeLessThan(.002);
    boneToModel(rig.solved, deck, 3, -.375, -4.5, corner);
    expect(Math.hypot(corner[0] - 3, corner[1] - 5.875, corner[2] + 4.5)).toBeLessThan(.003);
  }
});

test("the rider keeps the same grip as the body leans into the swing", () => {
  const frame = new Float64Array(SEAT_FLOATS);
  const contacts = ["grip_l", "grip_r", "knee_l", "knee_r", "rest_l", "rest_r", "sole_l", "sole_r"];
  function sample(tick: number) {
    pose("attack", tick);
    seatFrame(rig.solved, rig.sockets.get("seat")!, 0, 0, 0, 0, frame);
    return contacts.flatMap(name => {
      const p = point(name);
      return [0, 1, 2].map(axis => p.reduce((s, v, i) => s + (v - frame[i]!) * frame[3 + axis + 3 * i]!, 0));
    });
  }
  const rest = sample(0);
  for (const tick of [16, 31, 44, 66]) {
    const local = sample(tick);
    expect(Math.max(...local.map((v, i) => Math.abs(v - rest[i]!)))).toBeLessThan(.001);
  }
});

test("the tail sweeps both rear quarters low enough to gather bushes", () => {
  for (const [name, sign] of [["attack", 1], ["attack_right", -1]] as const) {
    pose(name, 19);
    const left = point("tail_contact");
    expect(sign * left[0]).toBeLessThan(-4);
    pose(name, 31);
    const [x, y, z] = point("tail_contact");
    expect(Math.abs(x)).toBeLessThan(.25);
    expect(y).toBeGreaterThan(.85);
    expect(y).toBeLessThan(1.48);
    expect(z).toBeLessThan(-9);
    pose(name, 45);
    expect(sign * point("tail_contact")[0]).toBeGreaterThan(4);
  }
});

test("the front foot plants at travel speed and braces through contact", () => {
  const foot = (name: string, tick: number) => {
    pose(name, tick);
    return point("fore_foot_l");
  };
  const walk = foot("walk", 0), next = foot("walk", 10);
  expect(next[1]).toBeCloseTo(0, 2);
  expect(walk[2] - next[2]).toBeCloseTo(rig.strides.get("walk")! * 10 / rig.clips.get("walk")!.frames, 2);
  expect(foot("walk", 49)[1]).toBeGreaterThan(.18);
  const first = foot("attack", 19), last = foot("attack", 45);
  expect(Math.hypot(...last.map((v, i) => v - first[i]!))).toBeLessThan(.015);
});

test("the raised neck curves into the skull and carries its own hit surface", () => {
  const species = BRONTO.find(d => d.type === "species")!;
  const head = species.footprint!.head!;
  pose("walk", 0);
  const [x, y, z] = point("head");
  expect(Math.hypot(x, y - head.up, z - head.ahead)).toBeLessThan(head.radius);
  const height = (name: string) => rig.solved.pos[3 * rig.names.indexOf(name) + 1]!;
  expect(height("neck_5") - height("neck_3")).toBeGreaterThan(1.45);
  expect(height("head") - height("neck_7")).toBeLessThan(.38);
  const neck = 3 * rig.names.indexOf("neck_4");
  const neckY = rig.solved.pos[neck + 1]!, neckZ = rig.solved.pos[neck + 2]!;
  expect(rayZones(rig, rig.solved, 3, neckY, neckZ, -1, 0, 0, 6)).toBe(ZONE_TORSO);
  pose("idle_groom", 51);
  expect(rayZones(rig, rig.solved, 3, neckY, neckZ, -1, 0, 0, 6)).toBe(0);
});

test("the jaw closes between chews and a shot can pass through the open bite", () => {
  function bite(name: string, frame: number, open: boolean) {
    pose(name, frame);
    const [x, y, z] = point("mouth"), upper: [number, number, number] = [0, 0, 0];
    boneToModel(rig.solved, rig.names.indexOf("head"), 0, .03, .865, upper);
    const [a, b, c] = upper;
    const gap = Math.hypot(a - x, b - y, c - z);
    const shot = (h: number, w: number) => rayZones(rig, rig.solved, 3, h, w, -1, 0, 0, 6);
    expect(shot(b + .04, c)).toBe(ZONE_HEAD);
    expect(shot(y - .06, z)).toBe(ZONE_HEAD);
    expect(shot((y + b) / 2, (z + c) / 2)).toBe(open ? 0 : ZONE_HEAD);
    return gap;
  }
  expect(bite("idle", 0, false)).toBeLessThan(.01);
  expect(bite("idle", 32, true)).toBeGreaterThan(.09);
  expect(bite("idle_groom", 51, true)).toBeGreaterThan(.23);
  expect(bite("idle_groom", 60, false)).toBeLessThan(.01);
  expect(bite("call", 26, true)).toBeGreaterThan(.29);
});

test("the long neck bows to browse and folds aside when the body falls", () => {
  pose("idle", 0);
  expect(point("mouth")[1]).toBeGreaterThan(7.6);
  pose("call", 26);
  expect(point("mouth")[1]).toBeGreaterThan(9);
  pose("idle_groom", 51);
  expect(point("mouth")[1]).toBeLessThan(1);
  expect(point("mouth")[1]).toBeGreaterThan(.25);
  pose("death", rig.clips.get("death")!.frames - 1);
  expect(point("mouth")[1]).toBeGreaterThan(.3);
  expect(point("mouth")[1]).toBeLessThan(1);
  const chest = 3 * rig.names.indexOf("chest");
  const offset = point("seat")[0] - rig.solved.pos[chest]!;
  expect(Math.abs(offset)).toBeGreaterThan((BRONTO_SEAT_ANCHOR[1] - 3.42) * .95);
});

test("the distant silhouette retains its neck, tail and six pigments", () => {
  const far = body.lods.at(-1)!;
  for (const [i, region] of BRONTO_REGIONS.entries()) {
    expect(far.colors.includes(REGION_BASE + i), region.name).toBe(true);
    expect(new Set(region.colors.map(([c]) => c)).size).toBeGreaterThan(1);
  }
  const forward = far.positions.filter((_, i) => i % 3 === 2);
  expect(Math.min(...forward)).toBeLessThan(-12.5);
  expect(Math.max(...forward)).toBeGreaterThan(11.1);
  for (const bone of ["head", "tail_9"]) expect(far.bones!.includes(rig.names.indexOf(bone))).toBe(true);
});

test("the hide leaves room above a standing survivor between the legs", () => {
  const points = body.lods[0]!.positions;
  let clearance = Infinity;
  for (let i = 0; i < points.length; i += 3) {
    if (Math.abs(points[i + 2]!) < 1.25 && Math.abs(points[i]!) < .7) clearance = Math.min(clearance, points[i + 1]!);
  }
  expect(clearance).toBeGreaterThan(1.91);
  expect(clearance).toBeLessThan(2.15);
});
