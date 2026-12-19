import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { CASTOROIDES } from "../../content/creatures/castoroides.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { TriangleGrid } from "../../tools/pack/error.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";

const pack = parsePack(readFileSync(SOURCE + "/core/creatures/castoroides/castoroides.snpk"));
const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
const body = CASTOROIDES.find(d => d.type === "species")!;
const saddle = CASTOROIDES.find(d => d.type === "item")!;

const meshes = unpackMeshes(pack), skin = meshes.find(m => m.id === body.mesh)!;
const worn = meshes.find(m => m.id === saddle.id + "/worn")!;

function point(name: string, frame: number, socket: string) {
  sampleClip(rig.clips.get(name)!, frame, rig.a);
  solve(rig, rig.a, rig.solved);
  const p = [0, 0, 0], s = rig.sockets.get(socket)!;
  boneToModel(rig.solved, s.bone, s.x, s.y, s.z, p);
  return p;
}

test("the beaver keeps one body material and a separate fitted saddle", () => {
  expect(worn.rig).toBe(skin.rig);
  expect(skin.materials).toHaveLength(1);
  expect(skin.lods[0]!.indices.length / 3).toBeLessThan(8000);
  expect(skin.lods.at(-1)!.indices.length / 3).toBeLessThan(80);
  expect(worn.lods[0]!.indices.length / 3).toBeLessThanOrEqual(5000);
  expect(worn.lods.at(-1)!.indices.length / 3).toBeLessThanOrEqual(90);
  expect(worn.materials).toHaveLength(1);
  const tack = worn.materials![0]!;
  expect(tack.id.startsWith(body.mesh + "/")).toBe(true);
  expect(tack.id).not.toBe(skin.materials![0]!.id);
  for (const role of ["base", "normal", "mro"] as const) {
    expect(worn.textures![tack[role]]?.id).toBe(tack.id + "/" + role);
  }
});

test("both soles rest on the stirrups and the handles surround the hand sockets", () => {
  const grid = new TriangleGrid(worn.lods[0]!);
  function rest(name: string) {
    const s = rig.sockets.get(name)!, k = 3 * s.bone;
    return [rig.rest[k]! + s.x, rig.rest[k + 1]! + s.y, rig.rest[k + 2]! + s.z] as const;
  }
  const seat = saddle.saddle!.seats[0]!, at = point("idle", 0, seat.socket!);
  seat.anchor.forEach((value, i) => expect(at[i]).toBeCloseTo(value, 3));
  const back = new TriangleGrid(skin.lods[0]!);
  expect(back.nearest(...seat.anchor)).toBeLessThan(.1);
  expect(grid.nearest(...seat.anchor)).toBeLessThan(.005);
  const rider = seat.rider!, soles = rider.soles!, grips = rider.grips!;
  for (const side of [0, 1] as const) {
    const [x, y, z] = rest(soles.sockets[side]);
    for (const dz of [-.5, 0, .5]) expect(grid.nearest(x, y, z + dz * soles.half[1])).toBeLessThan(.005);
    const [gx, gy, gz] = rest(rider.hands[side]);
    expect(Math.sign(gx)).toBe(side === 0 ? 1 : -1);
    for (const sign of [-1, 1]) expect(grid.nearest(gx + sign * grips.radius, gy, gz)).toBeLessThan(.005);
  }
});

test("the planted forepaw holds its ground and the hind web sweeps back in water", () => {
  const first = point("walk", 0, "fore_foot_l"), last = point("walk", 10, "fore_foot_l");
  const travel = rig.strides.get("walk")! * 10 / rig.clips.get("walk")!.frames;
  expect(last[0]).toBeCloseTo(first[0]!, 2);
  expect(last[1]).toBeCloseTo(0, 2);
  expect(last[2]! + travel).toBeCloseTo(first[2]!, 2);
  const sweep = (side: string) => point("swim", 6, side)[2]! - point("swim", 19, side)[2]!;
  expect(sweep("hind_foot_l")).toBeGreaterThan(.4);
  expect(sweep("hind_foot_r")).toBeLessThan(-.4);
  expect(sweep("fore_foot_l")).toBeLessThan(.2);
});

test("the jaw closes on the first gnaw damage tick as the head drives down", () => {
  const tick = body.bite!.lands!, jaw = rig.sections.jaw;
  const gape = (frame: number) => {
    sampleClip(rig.clips.get("attack")!, frame, rig.a);
    return 2 * Math.asin(Math.abs(rig.a.rot[4 * jaw]!)) * 180 / Math.PI;
  };
  expect(gape(tick - 2)).toBeGreaterThan(18);
  expect(gape(tick)).toBeLessThan(1);
  const aim = point("attack", tick, "bite");
  expect(aim[1]).toBeLessThan(point("idle", 0, "bite")[1]! - .2);
  expect(aim[2]).toBeGreaterThan(1.4);
});
