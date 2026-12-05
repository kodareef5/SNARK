import { expect, test } from "bun:test";
import { bindHash } from "../../tools/pack/write.ts";
import { artTest, fromArt } from "../fixtures/needs-art.ts";
import { jointBounds, tekBody } from "../fixtures/tek-body.ts";
import { coreRegistry } from "../fixtures/world.ts";

const body = fromArt(() => tekBody("trike"));

test("the Tek Trike uses the Trike saddle, charge and its own egg", () => {
  const registry = coreRegistry(), id = registry.index.get("core:tek_trike")!;
  const host = registry.saddleFits[registry.index.get("core:saddle_trike")!]!;
  expect(registry.family[id]).toBe(host);
  const family = registry.defs[host]!, tek = registry.defs[id]!;
  expect(tek.type === "species" && tek.combat?.charge).toEqual(family.type === "species" && family.combat?.charge);
  expect(tek.type === "species" && tek.breeds?.egg).toBe("core:egg_tek_trike");
});

artTest("the head shield spans the forelegs and the brows reach the charge", () => {
  const { owner, mesh, rig } = body;
  expect(mesh.sharedRig).toEqual({ id: "core:trike", bind: bindHash(owner.header.rigs[0]!) });
  const lod = mesh.lods[0]!, socket = rig.sockets.get("horn_contact")!;
  const targetZ = rig.rest[3 * socket.bone + 2]! + socket.z;
  const cheek = jointBounds(lod, rig.names.indexOf("frill_l"));
  const foreleg = jointBounds(lod, rig.names.indexOf("front_upper_l"));
  expect(cheek.max[0]).toBeGreaterThan(foreleg.max[0]! - .05);
  expect(cheek.max[1]! - cheek.min[1]!).toBeGreaterThan(1.0);
  for (const side of ["l", "r"]) {
    const horn = jointBounds(lod, rig.names.indexOf("horn_" + side));
    expect(horn.max[2]).toBeCloseTo(targetZ, 2);
    const ankle = jointBounds(lod, rig.names.indexOf("front_foot_" + side));
    expect(ankle.min[1]).toBeGreaterThan(0);
    const shoe = jointBounds(lod, rig.names.indexOf("front_toes_" + side));
    expect(shoe.min[1]).toBeCloseTo(0, 2);
    expect(shoe.max[0]! - shoe.min[0]!).toBeGreaterThan(.50);
  }
});

artTest("the dark shield glass and the powered optic have separate finishes", () => {
  const { mesh } = body;
  const shell = mesh.materials!.find(m => m.id.endsWith("/tek_shell"))!;
  const optic = mesh.materials!.find(m => m.id.endsWith("/tek_optic"))!;
  expect(shell.emissive).toBe(0);
  expect(shell.normal).toBeGreaterThanOrEqual(0);
  expect(shell.mro).toBeGreaterThanOrEqual(0);
  expect(optic.emissive).toBeGreaterThan(1);
  expect(optic.mro).toBeGreaterThanOrEqual(0);
  const far = new Set(mesh.lods.at(-1)!.bones!);
  for (const name of ["frill_r", "horn_l", "horn_r", "horn_nose", "tail_tip"]) {
    expect(far.has(body.rig.names.indexOf(name))).toBe(true);
  }
});
