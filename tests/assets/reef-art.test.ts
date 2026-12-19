import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { CNIDARIA, CNIDARIA_REGIONS } from "../../content/creatures/cnidaria.ts";
import { COELACANTH, COELACANTH_REGIONS } from "../../content/creatures/coelacanth.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, rayZones, solve, zoneHit } from "../../shared/anim/skeleton.ts";
import { MATERIAL_BLEND, MATERIAL_SHADOWLESS, parsePack } from "../../shared/pack/pack.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";

function swimmer(id: string) {
  const pack = parsePack(readFileSync(SOURCE + "/core/creatures/" + id + "/" + id + ".snpk"));
  const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
  const body = unpackMeshes(pack).find(m => m.id === "core:" + id)!;
  function pose(name: string, frame: number) {
    sampleClip(rig.clips.get(name)!, frame, rig.a);
    solve(rig, rig.a, rig.solved);
  }
  function joint(name: string, axis: number) {
    return rig.solved.pos[3 * rig.names.indexOf(name) + axis]!;
  }
  return { rig, body, fine: body.lods[0]!, far: body.lods[body.flat!]!, pose, joint };
}

const fish = fromArt(() => swimmer("coelacanth"));
const jelly = fromArt(() => swimmer("cnidaria"));

test("the coelacanth alternates paired fins and sweeps its tail harder at speed", () => {
  const { pose, joint } = fish;
  pose("swim", 7);
  expect(joint("wrist_r", 1) - joint("wrist_l", 1)).toBeGreaterThan(.02);
  pose("swim", 22);
  expect(joint("wrist_l", 1) - joint("wrist_r", 1)).toBeGreaterThan(.02);
  pose("swim", 0);
  const tail = joint("tip", 0);
  pose("swim_sprint", 0);
  expect(joint("tip", 0)).toBeGreaterThan(tail * 1.3);
  pose("swim_sprint", 9);
  expect(joint("tip", 0)).toBeLessThan(-.09);
  expect(Math.abs(joint("head", 0))).toBeLessThan(.01);
});

test("the bell transmits light and takes hits on the moving rim", () => {
  const { body, rig, pose, joint } = jelly;
  const flags = body.materials![0]!.flags;
  expect(flags & MATERIAL_BLEND).toBeTruthy();
  expect(flags & MATERIAL_SHADOWLESS).toBeTruthy();
  for (const frame of [0, 14]) {
    pose("attack", frame);
    const x = joint("rib_0", 0), z = joint("rib_0", 2);
    expect(rayZones(rig, rig.solved, x, 2, z, 0, -1, 0, 2)).toBeTruthy();
    expect(rayZones(rig, rig.solved, x + .45, 2, z, 0, -1, 0, 2)).toBeFalsy();
  }
});

test("the bell contracts before it rises and the trailing threads drift apart", () => {
  const { pose, joint } = jelly;
  pose("swim_idle", 0);
  const open = joint("rib_0", 0) - joint("bell", 0);
  const low = joint("bell", 1);
  expect(joint("fore_l_2", 2)).toBeLessThan(joint("fore_r_2", 2) - .05);
  pose("swim_idle", 29);
  expect(joint("rib_0", 0) - joint("bell", 0)).toBeLessThan(open - .03);
  expect(joint("fore_l_2", 2)).toBeGreaterThan(joint("fore_r_2", 2) + .05);
  pose("swim_idle", 58);
  expect(joint("bell", 1) - low).toBeGreaterThan(.08);
});

test("the sting follows the front threads through the contact window", () => {
  const attack = CNIDARIA.find(d => d.type === "species")!.combat!.primary!;
  const { rig, pose, joint } = jelly;
  const s = rig.sockets.get(attack.socket)!;
  const p = [0, 0, 0];
  for (const frame of [attack.lands, attack.through]) {
    pose(attack.clip, frame);
    boneToModel(rig.solved, s.bone, s.x, s.y, s.z, p);
    expect(p[2]!).toBeGreaterThan(.55);
    expect(Math.abs(p[2]! - joint("fore_l_2", 2))).toBeLessThan(.08);
    expect(Math.hypot(p[0]!, p[2]!) + attack.radius).toBeLessThan(attack.reach);
  }
  pose(attack.clip, 5);
  expect(joint("fore_l_2", 2)).toBeLessThan(-.15);
});

test("both bodies settle on their sides clear of the bed", () => {
  for (const { rig, pose, fine } of [fish, jelly]) {
    pose("death", rig.clips.get("death")!.frames - 1);
    const p = [0, 0, 0];
    let lowest = Infinity;
    for (let v = 0; v < fine.positions.length / 3; v++) {
      let height = 0;
      for (let k = 4 * v; k < 4 * v + 4; k++) {
        const bone = fine.joints![k]!, rest = 3 * bone, at = 3 * v;
        boneToModel(rig.solved, bone, fine.positions[at]! - rig.rest[rest]!,
          fine.positions[at + 1]! - rig.rest[rest + 1]!, fine.positions[at + 2]! - rig.rest[rest + 2]!, p);
        height += fine.weights![k]! * p[1]!;
      }
      lowest = Math.min(lowest, height);
    }
    expect(lowest).toBeGreaterThanOrEqual(0);
    expect(lowest).toBeLessThan(.015);
  }
});

test("the small swimmers keep their markings and moving tips at distance", () => {
  for (const [animal, definitions, regions, tip, budget] of [
    [fish, COELACANTH, COELACANTH_REGIONS, "tip", 3700],
    [jelly, CNIDARIA, CNIDARIA_REGIONS, "fore_l_2", 5500],
  ] as const) {
    expect(definitions.find(d => d.type === "species")!.regions).toEqual(regions);
    const { body, rig, fine, far } = animal;
    expect(body.materials).toHaveLength(1);
    expect(fine.indices.length / 3).toBeLessThanOrEqual(budget);
    expect(body.lods.at(-1)!.indices.length / 3).toBeLessThan(100);
    expect(far.bones!.includes(rig.names.indexOf(tip))).toBe(true);
    const material = body.materials![0]!;
    for (const role of ["mask", "mask2"] as const) expect(body.textures![material[role]]!.role).toBe(role);
    for (const [i, region] of regions.entries()) {
      expect(far.colors.includes(REGION_BASE + i), region.name).toBe(true);
      expect(new Set(region.colors.map(([c]) => c)).size, region.name).toBeGreaterThan(1);
    }
  }
});

test("the coelacanth closes its lips between gulps and follows with its gills", () => {
  const { pose, rig } = fish;
  function hit(name: string, up: number, ahead: number) {
    const p = new Float64Array(3);
    boneToModel(rig.solved, rig.names.indexOf(name), 0, up, ahead, p);
    rayZones(rig, rig.solved, 2, p[1]!, p[2]!, -1, 0, 0, 3);
    return rig.names[zoneHit.bone];
  }
  pose("swim_idle", 0);
  expect(hit("head", .001, .183)).toBe("jaw");
  const angle = (name: string) => 2 * Math.acos(rig.a.rot[rig.names.indexOf(name) * 4 + 3]!);
  const closed = angle("jaw"), still = angle("gill_l");
  pose("swim_idle", 7);
  expect(angle("gill_l") - still).toBeGreaterThan(.04);
  pose("swim_idle", 14);
  expect(closed - angle("jaw")).toBeGreaterThan(.03);
  pose("attack", 10);
  expect(hit("head", .001, .183)).toBeUndefined();
  expect(hit("head", -.03, .183)).toBe("jaw");
  expect(hit("dorsal_rear", .05, -.015)).toBe("dorsal_rear");
});
