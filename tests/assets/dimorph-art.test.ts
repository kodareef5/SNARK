import { expect } from "bun:test";
import { fromArt, test } from "../fixtures/needs-art.ts";
import { readFileSync } from "node:fs";
import { DIMORPH, DIMORPH_REGIONS } from "../../content/creatures/dimorph.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { CreatureAnim, creaturePose } from "../../shared/anim/creature.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, rayZones, solve, zoneHit } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { MODE_FLYER } from "../../shared/sim/character.ts";
import { ACT_SWING } from "../../shared/sim/weapon.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";

const species = DIMORPH.find(d => d.type === "species")!;
const pack = fromArt(() => parsePack(readFileSync(SOURCE + "/core/creatures/dimorph/dimorph.snpk")));
const rig = fromArt(() => buildRig(pack.header.rigs[0]!, pack.clips)!);
const body = fromArt(() => unpackMeshes(pack).find(m => m.id === species.mesh)!);
const anim = fromArt(() => new CreatureAnim(rig, species.walkSpeed * 1.5, species.swimSpeed!));

function pose(name: string, tick: number) {
  sampleClip(rig.clips.get(name)!, tick, rig.a);
  solve(rig, rig.a, rig.solved);
}

function point(part: string) {
  const p: [number, number, number] = [0, 0, 0], socket = rig.sockets.get(part);
  if (socket) boneToModel(rig.solved, socket.bone, socket.x, socket.y, socket.z, p);
  else boneToModel(rig.solved, rig.names.indexOf(part), part === "tips_l" ? .22 : -.22, 0, -.054, p);
  return p;
}

test("the small flier keeps both wing tips and its tail at a distance", () => {
  expect(body.lods[0]!.indices.length / 3).toBeLessThanOrEqual(4250);
  expect(body.materials).toHaveLength(1);
  const far = body.lods.at(-1)!;
  expect(far.indices.length / 3).toBeLessThanOrEqual(64);
  for (const bone of ["tips_l", "tips_r", "tail_4"]) {
    expect(far.bones!.includes(rig.names.indexOf(bone))).toBe(true);
  }
  const flat = body.lods[body.flat!]!;
  for (const [i, region] of DIMORPH_REGIONS.entries()) {
    expect(flat.colors.includes(REGION_BASE + i), region.name).toBe(true);
    expect(new Set(region.colors.map(([c]) => c)).size, region.name).toBeGreaterThan(1);
  }
});

test("the wingbeat opens into a glide and narrows in a dive", () => {
  const span = () => point("tips_l")[0] - point("tips_r")[0];
  pose("idle", 0);
  expect(span()).toBeLessThan(.52);
  pose("glide", 0);
  expect(span()).toBeGreaterThan(1.5);
  pose("dive", 0);
  expect(span()).toBeLessThan(1.32);
  pose("fly", 0);
  const high = point("tips_l")[1];
  pose("fly", 6);
  expect(high - point("tips_l")[1]).toBeGreaterThan(.7);
  expect(anim.flyAt).toBeCloseTo(species.fly!.speed, 3);
  expect(anim.fastAt).toBeCloseTo(species.fly!.speed * species.fly!.sprintMul, 3);
});

test("an airborne bite closes on contact without interrupting the wingbeat", () => {
  const state = new AnimState();
  state.mode = MODE_FLYER;
  state.speed = 3;
  const strike = species.bite!.lands!;
  function gap(tick: number) {
    creaturePose(anim, state, tick, rig.a);
    solve(rig, rig.a, rig.solved);
    const a = point("mouth"), b = point("bite");
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  }
  gap(strike);
  const tip = point("tips_l");
  state.action = ACT_SWING;
  expect(gap(strike - 2)).toBeGreaterThan(.07);
  expect(gap(strike)).toBeLessThan(.03);
  expect(point("tips_l")).toEqual(tip);
});

test("each foot plants at walking speed and tucks back in flight", () => {
  for (const [part, tick] of [["foot_l", 0], ["foot_r", 6]] as const) {
    pose("walk", tick);
    const [, y, z] = point(part);
    pose("walk", tick + 1);
    expect(y).toBeCloseTo(0, 3);
    expect(z - point(part)[2]).toBeCloseTo(species.walkSpeed / 30, 3);
    pose("fly", tick);
    expect(point(part)[1]).toBeGreaterThan(.1);
    expect(point(part)[2]).toBeLessThan(-.14);
  }
});

test("the ground bite keeps the wings folded and clears the open jaws", () => {
  function muzzle(up: number) {
    const p = new Float64Array(3);
    boneToModel(rig.solved, rig.names.indexOf("head"), 0, up, .175, p);
    rayZones(rig, rig.solved, 2, p[1]!, p[2]!, -1, 0, 0, 3);
    return rig.names[zoneHit.bone];
  }
  pose("idle", 0);
  expect(muzzle(-.01)).toBe("jaw");
  pose("attack", species.bite!.lands! - 2);
  expect(muzzle(-.01)).toBeUndefined();
  expect(muzzle(-.08)).toBe("jaw");
  expect(point("tips_l")[0] - point("tips_r")[0]).toBeLessThan(.85);
  pose("attack", species.bite!.lands!);
  expect(muzzle(-.01)).toBe("jaw");
});

test("a gliding wing and narrow tail leave the air above them clear", () => {
  pose("glide", 0);
  const p = new Float64Array(3);
  boneToModel(rig.solved, rig.names.indexOf("wrist_l"), .08, 0, -.066, p);
  rayZones(rig, rig.solved, p[0]!, 2, p[2]!, 0, -1, 0, 3);
  expect(rig.names[zoneHit.bone]).toBe("wrist_l");
  expect(rayZones(rig, rig.solved, p[0]!, p[1]! + .065, 2, 0, 0, -1, 3)).toBe(0);
  boneToModel(rig.solved, rig.names.indexOf("tail_3"), 0, 0, -.08, p);
  rayZones(rig, rig.solved, 2, p[1]!, p[2]!, -1, 0, 0, 3);
  expect(rig.names[zoneHit.bone]).toBe("tail_3");
  expect(rayZones(rig, rig.solved, 2, p[1]! + .02, p[2]!, -1, 0, 0, 3)).toBe(0);
});
