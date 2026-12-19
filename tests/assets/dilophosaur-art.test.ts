import { expect } from "bun:test";
import { fromArt, test } from "../fixtures/needs-art.ts";
import { readFileSync } from "node:fs";
import { DILOPHOSAUR, DILOPHOSAUR_REGIONS } from "../../content/creatures/dilophosaur.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, rayZones, solve, zoneHit } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { readPicture } from "../../tools/pack/image.ts";
import { checkMasks } from "../../tools/pack/mask.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";

const pack = fromArt(() => parsePack(readFileSync(SOURCE + "/core/creatures/dilophosaur/dilophosaur.snpk")));
const rig = fromArt(() => buildRig(pack.header.rigs[0]!, pack.clips)!);
const body = fromArt(() => unpackMeshes(pack).find(m => m.id === "core:dilophosaur")!);
const species = DILOPHOSAUR.find(d => d.type === "species")!;
const combat = species.combat!;

function pose(name: string, frame: number) {
  sampleClip(rig.clips.get(name)!, frame, rig.a);
  solve(rig, rig.a, rig.solved);
}

function point(bone: number, x: number, y: number, z: number) {
  const p: [number, number, number] = [0, 0, 0];
  boneToModel(rig.solved, bone, x, y, z, p);
  return p;
}

function socket(name: string) {
  const s = rig.sockets.get(name)!;
  return point(s.bone, s.x, s.y, s.z);
}

function spread() {
  const l = point(rig.names.indexOf("frill_mid_l"), .358, 0, -.039);
  const r = point(rig.names.indexOf("frill_mid_r"), -.358, 0, -.039);
  return l[0] - r[0];
}

function gape() {
  const chin = point(rig.names.indexOf("jaw"), 0, -.128, .151);
  return socket("bite")[1] - chin[1];
}

test("the distant silhouette keeps the legs, tail, frill and six colours", () => {
  expect(body.lods[0]!.indices.length / 3).toBeLessThanOrEqual(8300);
  expect(body.materials).toHaveLength(1);
  const far = body.lods.at(-1)!;
  expect(far.indices.length / 3).toBeLessThanOrEqual(96);
  for (const name of ["frill_mid_l", "frill_mid_r", "tail_6", "toes_l", "toes_r", "jaw"]) {
    expect(far.bones!.includes(rig.names.indexOf(name)), name).toBe(true);
  }
  expect(species.regions).toEqual(DILOPHOSAUR_REGIONS);
  for (const [i, region] of DILOPHOSAUR_REGIONS.entries()) {
    expect(far.colors.includes(REGION_BASE + i), region.name).toBe(true);
    expect(new Set(region.colors.map(([c]) => c)).size, region.name).toBeGreaterThan(1);
  }
});

test("the frill lies back at rest and opens in pursuit and alarm", () => {
  pose("idle", 0);
  expect(spread()).toBeLessThan(.25);
  expect(point(rig.names.indexOf("frill_mid_l"), .358, 0, -.039)[2]).toBeLessThan(.49);
  pose("run", 0);
  expect(spread()).toBeGreaterThan(.55);
  expect(spread()).toBeLessThan(.68);
  pose("startled", 7);
  expect(spread()).toBeGreaterThan(.82);
  pose("startled", 17);
  expect(spread()).toBeLessThan(.25);
});

test("the warning precedes a level spit with both feet planted", () => {
  const move = combat.secondary!, spit = move.spit!;
  const clip = rig.clips.get(move.clip)!;
  expect(clip.frames).toBe(spit.ticks);
  pose(move.clip, spit.release - 5);
  expect(spread()).toBeGreaterThan(.81);
  const draw = socket(move.socket);
  pose(move.clip, spit.release);
  const [x, y, z] = socket(move.socket);
  expect(spread()).toBeGreaterThan(.82);
  expect(gape()).toBeGreaterThan(.1);
  expect(Math.abs(x)).toBeLessThan(.01);
  expect(y).toBeCloseTo(.734, 2);
  expect(z - draw[2]).toBeGreaterThan(.24);
  for (const side of ["l", "r"]) expect(socket("foot_" + side)[1]).toBeCloseTo(0, 3);
  pose(move.clip, clip.frames - 1);
  expect(spread()).toBeLessThan(.25);
  expect(gape()).toBeLessThan(.03);
});

test("the jaws snap shut on contact within the bite sweep", () => {
  const bite = combat.primary;
  pose(bite.clip, bite.lands - 3);
  expect(gape()).toBeGreaterThan(.12);
  for (const tick of [bite.lands, bite.through]) {
    pose(bite.clip, tick);
    expect(spread()).toBeGreaterThan(.8);
    expect(gape()).toBeLessThan(.03);
    const [, y, z] = socket(bite.socket);
    expect(y).toBeLessThan(.64);
    expect(z).toBeGreaterThan(1.16);
    expect(z + bite.radius).toBeLessThan(bite.reach);
  }
});

test("the feet plant at walking and hunting speed", () => {
  for (const [name, speed] of [["walk", species.walkSpeed], ["run", species.walkSpeed * species.sprintMul]] as const) {
    const frames = rig.clips.get(name)!.frames;
    expect(30 * rig.strides.get(name)! / frames).toBeCloseTo(speed, 3);
    for (const [foot, frame] of [["foot_l", 0], ["foot_r", frames / 2]] as const) {
      pose(name, frame);
      const start = socket(foot);
      pose(name, frame + 1);
      const next = socket(foot);
      expect(start[1]).toBeCloseTo(0, 3);
      expect(next[1]).toBeCloseTo(0, 3);
      expect(start[2] - next[2]).toBeCloseTo(speed / 30, 3);
    }
  }
});

test("the frill intercepts a shot only while spread and venom clears the jaws", () => {
  function cheek() {
    const [x, y] = point(rig.names.indexOf("head"), .265, 0, 0);
    rayZones(rig, rig.solved, x, y, 2, 0, 0, -1, 3);
    return rig.names[zoneHit.bone];
  }
  function muzzle(up: number, ahead: number) {
    const [, y, z] = point(rig.names.indexOf("head"), 0, up, ahead);
    rayZones(rig, rig.solved, 2, y, z, -1, 0, 0, 3);
    return rig.names[zoneHit.bone];
  }
  pose("idle", 0);
  expect(cheek()).toBeUndefined();
  expect(muzzle(-.018, .213)).toBe("jaw");
  pose("spit", combat.secondary!.spit!.release);
  expect(cheek()).toBe("frill_mid_l");
  expect(muzzle(-.018, .213)).toBeUndefined();
  expect(muzzle(-.083, .14)).toBe("jaw");
});

test("the body stripes and frill markings blend without overdyeing the skin", () => {
  const prefix = SOURCE + "/core/creatures/dilophosaur/tex/dilophosaur_dyes";
  const a = readPicture(prefix + "1.png"), b = readPicture(prefix + "2.png");
  expect(checkMasks(a, b).over).toBe(0);
  for (const m of [a, b]) {
    let mixed = 0;
    for (let i = 0; i < m.data.length; i += m.channels) {
      if (m.data[i]! > 20 && m.data[i + 1]! > 20) mixed++;
    }
    expect(mixed).toBeGreaterThan(m.width * m.height * .01);
  }
});
