import { expect } from "bun:test";
import { fromArt, test } from "../fixtures/needs-art.ts";
import { readFileSync } from "node:fs";
import { DIMETRODON, DIMETRODON_REGIONS } from "../../content/creatures/dimetrodon.ts";
import { DIREBEAR } from "../../content/creatures/direbear.ts";
import { DIREWOLF } from "../../content/creatures/direwolf.ts";
import { Pose, sampleClip } from "../../shared/anim/clip.ts";
import { HUMAN, HUMAN_BONES, ZONE_HEAD, ZONE_TAIL, ZONE_TORSO } from "../../shared/anim/human.ts";
import { createMountMotion, mountPose } from "../../shared/anim/mount.ts";
import { fitRiderControls, RIDER_TARGET_FLOATS } from "../../shared/anim/rider-controls.ts";
import { gripPose, GRIP_POSE_FLOATS } from "../../shared/anim/rider-grips.ts";
import { soleOffsets } from "../../shared/anim/rider-soles.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { riderTargets } from "../../shared/anim/seat.ts";
import { boneToModel, solve, Solved } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { TriangleGrid } from "../../tools/pack/error.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";

function woodland(defs: typeof DIREBEAR) {
  const species = defs.find(d => d.type === "species")!, name = species.id.slice(5);
  const pack = parsePack(readFileSync(`${SOURCE}/core/creatures/${name}/${name}.snpk`));
  const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
  const meshes = unpackMeshes(pack);
  const at = (clip: string, tick: number, socket: string) => {
    sampleClip(rig.clips.get(clip)!, tick, rig.a);
    solve(rig, rig.a, rig.solved);
    const s = rig.sockets.get(socket)!, p: [number, number, number] = [0, 0, 0];
    boneToModel(rig.solved, s.bone, s.x, s.y, s.z, p);
    return p;
  };
  return { species, rig, at, body: meshes.find(m => m.id === species.mesh)!, worn: meshes.find(m => m.id.endsWith("/worn")) };
}

const bear = fromArt(() => woodland(DIREBEAR)), wolf = fromArt(() => woodland(DIREWOLF)), dimetro = fromArt(() => woodland(DIMETRODON));
const saddle = DIREBEAR.find(d => d.type === "item" && d.saddle)!;
if (saddle.type !== "item" || !saddle.saddle) throw new Error("The bear needs its saddle");
const bearSeat = saddle.saddle.seats[0]!, wolfSeat = fromArt(() => wolf.species.seats![0]!);

test("the bear saddle puts both grips and both stirrups on the rider sockets", () => {
  expect(bear.worn!.rig).toBe(bear.body.rig);
  const grid = new TriangleGrid(bear.worn!.lods[0]!);
  const at = (socket: string) => bear.at("idle", 0, socket);
  const rider = bearSeat.rider!, soles = rider.soles!;
  expect(grid.nearest(...at(bearSeat.socket!))).toBeLessThan(.005);
  for (const side of [0, 1] as const) {
    const [x, y, z] = at(soles.sockets[side]);
    for (const dz of [-.5, 0, .5]) expect(grid.nearest(x, y, z + dz * soles.half[1])).toBeLessThan(.005);
    const [gx, gy, gz] = at(rider.hands[side]);
    for (const sign of [-1, 1]) expect(grid.nearest(gx + sign * rider.grips!.radius, gy, gz)).toBeLessThan(.005);
  }
});

test("the bear saddle keeps its seat within twelve centimetres of the back", () => {
  const back = new TriangleGrid(bear.body.lods[0]!);
  const leather = new TriangleGrid(bear.worn!.lods[0]!);
  const [x, y, z] = bear.at("idle", 0, bearSeat.socket!);
  expect(back.nearest(x, y, z)).toBeLessThan(.12);
  for (const dz of [-.12, 0, .12]) {
    expect(leather.nearest(x, y, z + dz)).toBeLessThan(.035);
  }
});

test("the direwolf seats its rider directly on its back", () => {
  expect(wolf.worn).toBeUndefined();
  const seat = wolf.at("idle", 0, wolfSeat.socket!);
  expect(new TriangleGrid(wolf.body.lods[0]!).nearest(...seat)).toBeLessThan(.01);
  expect(wolfSeat.driver).toBe(true);
  expect(wolfSeat.rider!.soles).toBeUndefined();
});

test("both human rigs stay in reach through the bear swipe and wolf bite", () => {
  const humans = parsePack(readFileSync(SOURCE + "/core/humans/human-bodies/human-bodies.snpk"));
  for (const [mount, seat, move] of [[bear, bearSeat, bear.species.combat!.secondary!],
    [wolf, wolfSeat, wolf.species.combat!.primary!]] as const) {
    const anchor = mount.at("idle", 0, seat.socket!);
    seat.anchor.forEach((v, i) => expect(anchor[i]).toBeCloseTo(v, 3));
    const controls = new Float64Array(RIDER_TARGET_FLOATS);
    mount.at(move.clip, move.lands, seat.socket!);
    expect(riderTargets(mount.rig, mount.rig.solved, seat, controls)).toBe(true);
    for (const human of humans.header.rigs) {
      const rest = Float32Array.from(human.rest);
      const hands = new Float64Array(GRIP_POSE_FLOATS), feet = new Float64Array(6);
      const grips = seat.rider!.grips;
      if (grips) {
        const grip = human.grips!.find(g => g.mesh.includes("/hide/"))!;
        const boots = human.soles!.find(s => s.mesh.includes("/hide/"))!;
        expect(gripPose(grip, grips.radius, grips.span[0], grips.span[1], null, hands)).toBe(true);
        expect(soleOffsets(boots.points, rest, null, feet)).toBe(true);
      }
      const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
      mountPose(createMountMotion(), { role: "ride", tick: 0, startTick: 0, durationTicks: 1 }, pose);
      solve(HUMAN, pose, solved, rest);
      const error = fitRiderControls(pose, solved, rest, null, controls, true, undefined, grips ? feet : null, grips ? hands : null);
      expect(error, mount.species.id).toBeLessThan(.001);
    }
  }
});

test("the Dimetrodon sail rises from the back with a separately dyed rim", () => {
  const fine = dimetro.body.lods[0]!;
  function height(region: string) {
    const color = REGION_BASE + DIMETRODON_REGIONS.findIndex(r => r.name === region);
    return Math.max(...fine.positions.filter((_, i) => i % 3 === 1 && fine.colors[(i - 1) / 3] === color));
  }
  expect(height("Sail")).toBeGreaterThan(height("Scales") + .2);
  expect(height("Sail edge")).toBeGreaterThan(height("Sail") + .2);
  expect(dimetro.rig.sockets.has("seat")).toBe(false);
});

test("the woodland rigs track each paw, distinguish head hits and bite low", () => {
  for (const { species, rig, body, at } of [bear, wolf, dimetro]) {
    expect(body.materials).toHaveLength(1);
    expect(body.lods.at(-1)!.indices.length / 3).toBeLessThan(100);
    for (const [i, region] of species.regions!.entries()) {
      expect(body.lods[0]!.colors.includes(REGION_BASE + i), region!.name).toBe(true);
    }
    expect(rig.zone[rig.names.indexOf("jaw")]).toBe(ZONE_HEAD);
    expect(rig.zone[rig.names.indexOf("chest")]).toBe(ZONE_TORSO);
    expect(rig.zone[rig.names.indexOf("tail_1")]).toBe(ZONE_TAIL);
    for (const part of ["fore", "hind"]) for (const side of ["l", "r"]) {
      const paw = rig.names.indexOf(part + "_paw_" + side);
      expect(rig.feet.includes(paw)).toBe(true);
      expect(rig.sockets.get(part + "_foot_" + side)!.bone).toBe(paw);
    }
    const move = species.combat!.primary!, hit = at(move.clip, move.lands, move.socket);
    const mouth = at(move.clip, move.lands, "mouth");
    expect(hit[1]).toBeLessThan(at("idle", 0, move.socket)[1] - .15);
    expect(Math.hypot(hit[0] - mouth[0], hit[1] - mouth[1], hit[2] - mouth[2])).toBeLessThan(.08);
  }
});

test("woodland jaws close on contact and part for a full bite", () => {
  for (const { at, species } of [bear, wolf, dimetro]) {
    const gap = (clip: string, f: number) => {
      const jaw = at(clip, f, "mouth"), snout = at(clip, f, "bite");
      return Math.hypot(...jaw.map((v, i) => v - snout[i]!));
    };
    expect(gap("idle", 0)).toBeLessThan(.05);
    expect(gap("attack", 6)).toBeGreaterThan(.17);
    expect(gap("attack", species.combat!.primary!.lands)).toBeLessThan(.05);
    expect(gap("torpor_eat", 8)).toBeGreaterThan(gap("torpor_eat", 0) + .026);
  }
});

test("the bear raises a paw and rakes inward across the contact window", () => {
  const swipe = bear.species.combat!.secondary!;
  const claw = (tick: number) => bear.at(swipe.clip, tick, swipe.socket);
  const wind = claw(swipe.lands - 4), hit = claw(swipe.lands), end = claw(swipe.through);
  expect(wind[1] - hit[1]).toBeGreaterThan(.4);
  expect(wind[0] - end[0]).toBeGreaterThan(.6);
  expect(end[2] - claw(0)[2]).toBeGreaterThan(.7);
  expect(claw(swipe.ticks)[1]).toBeCloseTo(claw(0)[1], 2);
});
