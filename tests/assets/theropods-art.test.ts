import { expect } from "bun:test";
import { fromArt, test } from "../fixtures/needs-art.ts";
import { readFileSync } from "node:fs";
import { BARYONYX } from "../../content/creatures/baryonyx.ts";
import { CARNO } from "../../content/creatures/carno.ts";
import { DEINONYCHUS } from "../../content/creatures/deinonychus.ts";
import { YUTYRANNUS } from "../../content/creatures/yutyrannus.ts";
import { layer } from "../../shared/anim/creature.ts";
import { HUMAN, HUMAN_BONES, ZONE_HEAD, ZONE_NONE } from "../../shared/anim/human.ts";
import { createMountMotion, mountPose } from "../../shared/anim/mount.ts";
import { fitRiderControls, RIDER_TARGET_FLOATS } from "../../shared/anim/rider-controls.ts";
import { gripPose, GRIP_POSE_FLOATS } from "../../shared/anim/rider-grips.ts";
import { soleOffsets } from "../../shared/anim/rider-soles.ts";
import { riderTargets } from "../../shared/anim/seat.ts";
import { Pose, sampleClip } from "../../shared/anim/clip.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, rayZones, solve, Solved } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { TriangleGrid } from "../../tools/pack/error.ts";
import { readPicture } from "../../tools/pack/image.ts";
import { checkMasks } from "../../tools/pack/mask.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";

function hunter(defs: typeof BARYONYX) {
  const body = defs.find(d => d.type === "species")!, name = body.id.slice(5);
  const saddle = defs.find(d => d.type === "item" && d.saddle)!;
  if (saddle.type !== "item" || !saddle.saddle) throw new Error(name + " needs a saddle");
  const pack = parsePack(readFileSync(`${SOURCE}/core/creatures/${name}/${name}.snpk`));
  const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
  const meshes = unpackMeshes(pack);
  const point = (clip: string, frame: number, part: string) => {
    const bones = [body.combat?.primary, body.combat?.secondary].find(a => a?.clip === clip)?.bones;
    if (bones) {
      sampleClip(rig.clips.get("idle")!, 0, rig.a);
      layer(rig.a, rig.clips.get(clip)!, frame, Uint8Array.from(bones, b => rig.names.indexOf(b)));
    } else sampleClip(rig.clips.get(clip)!, frame, rig.a);
    solve(rig, rig.a, rig.solved);
    const p: [number, number, number] = [0, 0, 0], s = rig.sockets.get(part);
    const bone = s?.bone ?? rig.names.indexOf(part);
    if (bone < 0) throw new Error("Missing " + part);
    boneToModel(rig.solved, bone, s?.x ?? 0, s?.y ?? 0, s?.z ?? 0, p);
    return p;
  };
  return { body, rig, point, seat: saddle.saddle.seats[0]!, skin: meshes.find(m => m.id === body.mesh)!,
    gear: meshes.find(m => m.id === saddle.id + "/worn")! };
}

const bary = fromArt(() => hunter(BARYONYX)), yuty = fromArt(() => hunter(YUTYRANNUS));
const carno = fromArt(() => hunter(CARNO)), deinon = fromArt(() => hunter(DEINONYCHUS));

test("the hunters use fitted tack and fall below 100 triangles at range", () => {
  for (const { skin, gear } of [bary, yuty, carno, deinon]) {
    expect(gear.rig).toBe(skin.rig);
    expect(skin.lods[0]!.indices.length / 3).toBeLessThanOrEqual(13000);
    expect(gear.lods[0]!.indices.length / 3).toBeLessThanOrEqual(5400);
    for (const mesh of [skin, gear]) {
      expect(mesh.materials).toHaveLength(1);
      expect(mesh.lods.at(-1)!.indices.length / 3).toBeLessThan(100);
    }
  }
});

test("riders can reach their grips and stand on both stirrups", () => {
  for (const { point, seat, gear, skin } of [bary, yuty, carno, deinon]) {
    const grid = new TriangleGrid(gear.lods[0]!);
    const at = point("idle", 0, seat.socket!);
    seat.anchor.forEach((value, i) => expect(at[i]).toBeCloseTo(value, 3));
    const back = new TriangleGrid(skin.lods[0]!);
    expect(back.nearest(...at)).toBeLessThan(.1);
    expect(grid.nearest(...at)).toBeLessThan(.005);
    for (const dz of [-.1, .1]) expect(grid.nearest(at[0], at[1], at[2] + dz)).toBeLessThan(.025);
    const rider = seat.rider!, soles = rider.soles!;
    for (const side of [0, 1] as const) {
      const [x, y, z] = point("idle", 0, soles.sockets[side]);
      for (const dz of [-.5, 0, .5]) expect(grid.nearest(x, y, z + dz * soles.half[1])).toBeLessThan(.005);
      const [gx, gy, gz] = point("idle", 0, rider.hands[side]);
      for (const sign of [-1, 1]) expect(grid.nearest(gx + sign * rider.grips!.radius, gy, gz)).toBeLessThan(.005);
    }
  }
});

test("the Baryonyx holds its snout steady while its tail and feet drive it", () => {
  const at = bary.point;
  const sweep = (part: string) => at("swim", 0, part)[0] - at("swim", 13, part)[0];
  expect(sweep("tail_6")).toBeGreaterThan(1.5);
  expect(Math.abs(sweep("bite"))).toBeLessThan(.1);
  expect(Math.abs(sweep("tail_2"))).toBeLessThan(.2);
  const kick = (foot: string) => at("swim", 6, foot)[1] - at("swim", 19, foot)[1];
  expect(kick("foot_l")).toBeLessThan(-.85);
  expect(kick("foot_r")).toBeGreaterThan(.85);
  expect(at("swim_ascend", 0, "bite")[1]).toBeGreaterThan(3.8);
  expect(at("swim_descend", 0, "bite")[1]).toBeLessThan(.4);
});

test("the strike socket makes a full circuit in the active spin window", () => {
  const sweep = (frame: number) => bary.point("tailspin", frame, "tail_sweep");
  expect(sweep(5)[2]).toBeLessThan(-2);
  expect(sweep(10)[0]).toBeLessThan(-2);
  expect(sweep(15)[2]).toBeGreaterThan(2);
  expect(sweep(20)[0]).toBeGreaterThan(2);
  expect(sweep(25)[2]).toBeLessThan(-2);
});

test("a Yutyrannus throws its head up to roar and down to bite", () => {
  const height = (name: string, f: number) => yuty.point(name, f, "bite")[1];
  expect(height("call", 12)).toBeGreaterThan(height("idle", 0) + .9);
  expect(height("attack", 10)).toBeLessThan(height("idle", 0) - 1);
});


test("the feathered hunter and its saddle fit a smaller mesh and texture budget", () => {
  expect(deinon.skin.lods[0]!.indices.length / 3).toBeLessThanOrEqual(5200);
  expect(deinon.gear.lods[0]!.indices.length / 3).toBeLessThanOrEqual(2500);
  expect(deinon.skin.textures!.every(t => t.top <= 1024)).toBe(true);
  expect(deinon.gear.textures!.every(t => t.top <= 512)).toBe(true);
});

test("the Deinonychus seat follows the ridge between its hips", () => {
  const back = new TriangleGrid(deinon.skin.lods[0]!);
  const leather = new TriangleGrid(deinon.gear.lods[0]!);
  const [x, y, z] = deinon.point("idle", 0, deinon.seat.socket!);
  expect(back.nearest(x, y, z)).toBeLessThan(.075);
  expect(leather.nearest(x, y, z)).toBeLessThan(.005);
  for (const dz of [-.1, .1]) {
    expect(leather.nearest(x, y, z + dz)).toBeLessThan(.025);
  }
});

test("both human rigs reach the irons through a spin, call, charge and leap", () => {
  const humans = parsePack(readFileSync(SOURCE + "/core/humans/human-bodies/human-bodies.snpk"));
  const moves = [[carno, "charge", 3], [deinon, "attack", 12], [bary, "tailspin", 5], [yuty, "call", 12]] as const;
  for (const [hunter, clip, tick] of moves) {
    const { rig, seat } = hunter, { radius, span } = seat.rider!.grips!;
    const controls = new Float64Array(RIDER_TARGET_FLOATS);
    hunter.point(clip, tick, "seat");
    expect(riderTargets(rig, rig.solved, seat, controls)).toBe(true);
    for (const human of humans.header.rigs) {
      const rest = Float32Array.from(human.rest), grip = human.grips!.find(g => g.mesh.includes("/hide/"))!;
      const boots = human.soles!.find(s => s.mesh.includes("/hide/"))!;
      const hands = new Float64Array(GRIP_POSE_FLOATS), feet = new Float64Array(6);
      expect(gripPose(grip, radius, span[0], span[1], null, hands)).toBe(true);
      expect(soleOffsets(boots.points, rest, null, feet)).toBe(true);
      const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
      mountPose(createMountMotion(), { role: "ride", tick: 0, startTick: 0, durationTicks: 1 }, pose);
      solve(HUMAN, pose, solved, rest);
      expect(fitRiderControls(pose, solved, rest, null, controls, true, undefined, feet, hands)).toBeLessThan(.001);
    }
  }
});

test("the Carno lowers its horns for contact and lifts them as it stops", () => {
  const charge = carno.body.combat!.charge!, { socket } = charge.attack;
  const at = carno.point;
  expect(at("charge_windup", charge.windup, socket)[1]).toBeLessThan(1.35);
  const [, up, ahead] = at("charge", 3, socket);
  expect(up).toBeGreaterThan(.65);
  expect(up).toBeLessThan(1.3);
  expect(ahead).toBeGreaterThan(at("charge", 3, "bite")[2]);
  expect(ahead + charge.attack.radius).toBeLessThan(charge.attack.reach);
  expect(at("charge_stop", charge.recovery, socket)[1]).toBeGreaterThan(2.5);
});

test("the Deinonychus crouches then kicks forward with its raised claw", () => {
  const pounce = deinon.body.combat!.primary!, at = deinon.point;
  expect(at(pounce.clip, pounce.leap!, "pelvis")[1]).toBeLessThan(at("idle", 0, "pelvis")[1] - .1);
  const [, up, ahead] = at(pounce.clip, pounce.lands, pounce.socket);
  expect(ahead).toBeGreaterThan(.65);
  expect(up).toBeGreaterThan(.4);
  expect(at(pounce.clip, pounce.ticks, "foot_l")[1]).toBeCloseTo(0, 2);
  expect(at("call", 15, "bite")[1]).toBeGreaterThan(at("idle", 0, "bite")[1] + .4);
});

test("both bites meet the lower jaw on the first damage tick", () => {
  for (const [hunter, attack] of [[carno, carno.body.combat!.primary!], [deinon, deinon.body.combat!.secondary!]] as const) {
    const { clip, lands } = attack;
    const gap = (f: number) => {
      const a = hunter.point(clip, f, "bite"), b = hunter.point(clip, f, "mouth");
      return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    };
    expect(gap(lands - 2)).toBeGreaterThan(.2);
    expect(gap(lands)).toBeLessThan(.01);
    expect(hunter.point(clip, lands, "bite")[1]).toBeLessThan(1.2);
  }
});

test("the hunters close their mouths and expose air between the teeth on calls", () => {
  for (const [hunter, apex] of [[carno, 11], [deinon, 15]] as const) {
    const { point, rig } = hunter;
    expect(rig.hitSurfaces?.bone[rig.names.indexOf("jaw")]).toBeDefined();
    const end = rig.clips.get("call")!.frames - 1;
    for (const [clip, frame] of [["idle", 31], ["walk", 6], ["run", 0], ["swim", 8], ["call", apex], ["call", end]] as const) {
      const upper = point(clip, frame, "bite"), lower = point(clip, frame, "mouth");
      const gap = Math.hypot(upper[0] - lower[0], upper[1] - lower[1], upper[2] - lower[2]);
      const open = clip === "call" && frame === apex;
      if (open) expect(gap).toBeGreaterThan(.25);
      else expect(gap).toBeLessThan(.01);
      const shoot = (y: number, z: number) => rayZones(rig, rig.solved, 2, y, z, -1, 0, 0, 4);
      expect(shoot(upper[1], upper[2])).toBe(ZONE_HEAD);
      expect(shoot(lower[1], lower[2])).toBe(ZONE_HEAD);
      expect(shoot((upper[1] + lower[1]) / 2, (upper[2] + lower[2]) / 2)).toBe(open ? ZONE_NONE : ZONE_HEAD);
    }
  }
});

test("the supporting foot holds its ground as the hips cross over it", () => {
  for (const { point, rig } of [carno, deinon]) {
    for (const clip of ["walk", "trot", "run"]) {
      const frames = rig.clips.get(clip)!.frames, stride = rig.strides.get(clip)!;
      for (const side of ["l", "r"]) {
        const foot = "foot_" + side, start = side === "l" ? 0 : frames / 2;
        const [x, , z] = point(clip, start, foot);
        const [px, py, pz] = point(clip, start + 2, foot);
        expect(Math.hypot(px - x, py, pz - z + 2 * stride / frames)).toBeLessThan(.004);
        const hips = point(clip, start + 2, "pelvis");
        expect(Math.sign(hips[0])).toBe(Math.sign(x));
        expect(hips[1]).toBeLessThan(point(clip, start, "pelvis")[1]);
      }
    }
  }
});

test("each dye keeps a distinct core and blends at its edges", () => {
  for (const name of ["carno", "deinonychus"]) {
    const path = SOURCE + "/core/creatures/" + name + "/tex/" + name;
    const a = readPicture(path + "_mask.png"), b = readPicture(path + "_mask2.png");
    const report = checkMasks(a, b);
    expect(report.over).toBe(0);
    expect(Math.min(...report.cover)).toBeGreaterThan(.005);
    for (const map of [a, b]) {
      for (let k = 0; k < 3; k++) {
        let solid = 0, blend = 0;
        for (let i = k; i < map.data.length; i += map.channels) {
          const value = map.data[i]!;
          if (value > 235) solid++;
          if (value > 40 && value < 215) blend++;
        }
        expect(solid).toBeGreaterThan(100);
        expect(blend).toBeGreaterThan(100);
      }
    }
  }
});

test("the fitted stirrups leave the boot room below each iron bow", () => {
  for (const { point, seat, gear } of [carno, deinon]) {
    const grid = new TriangleGrid(gear.lods[0]!);
    for (const socket of seat.rider!.soles!.sockets) {
      const [x, y, z] = point("idle", 0, socket);
      expect(grid.nearest(x, y + .18, z + .043)).toBeLessThan(.02);
      expect(grid.nearest(x, y + .085, z + .043)).toBeGreaterThan(.065);
    }
  }
});

test("the head, exposed neck and base of the tail meet their blockers", () => {
  for (const { point, body } of [carno, deinon]) {
    const { head, parts } = body.footprint!;
    for (const socket of ["head", "bite"]) {
      const [x, y, z] = point("idle", 0, socket);
      expect(Math.hypot(x, y - head!.up, z - head!.ahead)).toBeLessThan(head!.radius);
    }
    for (const bone of ["neck_2", "tail_2"]) {
      const [x, y, z] = point("idle", 0, bone);
      expect(parts!.some(({ from, to, up, radius }) => {
        const dz = Math.max(0, Math.min(from, to) - z, z - Math.max(from, to));
        return Math.hypot(x, y - up, dz) < radius;
      }), body.id + "/" + bone).toBe(true);
    }
  }
});
