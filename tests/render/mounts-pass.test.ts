// The turrets' heads (client/core/render/passes/mounts.ts): each turret in view gets its head, one skinned draw for a
// mesh at a level however many there are, each head on its own ring and gun bones, aimed where its aim says; low poly
// draws the coarsest level rigid; the reach's sphere is one draw more; and a frame of a hundred makes nothing new. The
// turrets' emitter (client/core/mounts-late.ts) gives the muzzle and barrel the head is drawn with, kicked back.

import { expect, test } from "bun:test";
import { heapStats } from "bun:jsc";
import { toggleRange } from "../../client/core/range-guide.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { SESSION_ALIVE } from "../../shared/net/protocol.ts";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { BONE_FLOATS, DRAW_BLEND, DRAW_EMISSIVE, DRAW_SKINNED, DRAW_TEXTURED, type FramePacket } from "../../client/core/render/packet.ts";
import { MOUNT_RANGE_MESH as PASS_RANGE, MountPass, type HeadAim } from "../../client/core/render/passes/mounts.ts";
import type { Scene } from "../../client/core/render/scene.ts";
import { SOURCE_MOUNT, type ShotSource } from "../../client/core/emitters.ts";
import { KICK_BOLT, KICK_BULLET } from "../../client/core/mounts-late.ts";
import { HELD_MUZZLE, HELD_VENT } from "../../shared/content/kinds/weapons.ts";
import type { StructureDef } from "../../shared/content/kinds/structures.ts";
import type { StructureStore } from "../../shared/world/structures.ts";
import { INSTANCE_BYTES } from "../../shared/pack/pack.ts";
import { MOUNT_RANGE_MESH, turretMeshes } from "../../tools/pack/turrets.ts";
import { iconSubjects } from "../../tools/pack/icons.ts";
import { BareMounts, drawnGun, lineX0 as x0, turretLine, type MountsSession } from "../fixtures/mount-view.ts";
import { corePack } from "../fixtures/pack.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const AUTO = reg.index.get("core:turret_auto")!;
const facet = (reg.defs[AUTO] as StructureDef).mount!;
const head = corePack().meshIndex.get(facet.head)!;
const sphere = corePack().meshIndex.get(MOUNT_RANGE_MESH)!;

/** A flat map with rows of `n` auto turrets 25 metres ahead of a camera at (512, 3, 485) looking north. */
function line(n: number): { scene: Scene; pass: MountPass; cam: Camera; structs: StructureStore; refs: number[] } {
  const { scene, cam, structs, refs } = turretLine(AUTO, n);
  const pass = new MountPass(reg, scene.assets);
  scene.mountPass = pass;
  return { scene, pass, cam, structs, refs };
}

const heads = (p: FramePacket, mesh = head): { draws: number; instances: number; skinned: boolean } => {
  let draws = 0, instances = 0, skinned = true;
  for (let d = 0; d < p.drawCount; d++) if (p.drawMesh[d] === mesh) {
    draws++;
    instances += p.drawInstances[d]!;
    skinned &&= (p.drawFlags[d]! & DRAW_SKINNED) !== 0;
  }
  return { draws, instances, skinned };
};

test("every turret binds its base, both heads, its optics and the full kit icon", () => {
  const pack = corePack(), icons = iconSubjects(reg.defs, id => pack.meshIndex.has(id));
  for (const name of ["auto", "heavy", "tek"]) {
    const id = `core:turret_${name}`, def = reg.defs[reg.index.get(id)!] as StructureDef;
    for (const mesh of [def.mesh, def.mount!.head, def.mount!.parked!, def.mount!.light!]) {
      expect(pack.meshIndex.has(mesh)).toBe(true);
      expect(pack.header.meshes[pack.meshIndex.get(mesh)!]!.lods.length).toBe(3);
    }
    expect(icons.find(icon => icon.owner === `core:piece_turret_${name}`)?.mesh).toBe(`${id}/preview`);
  }
  expect(pack.meshIndex.has(MOUNT_RANGE_MESH)).toBe(true);
  expect(PASS_RANGE).toBe(MOUNT_RANGE_MESH);
});

test("a hundred powered heads share draws and poses for their optics", () => {
  const { scene, pass, cam } = line(100);
  for (const name of ["medium", "high", "ultra"]) {
    scene.assets.tier = tierOf(name);
    for (let f = 0; f < 3; f++) scene.build(cam, null);
    const p = scene.build(cam, null), h = heads(p);
    expect([name, h.instances, h.skinned]).toEqual([name, 100, true]);
    expect(h.draws).toBeLessThanOrEqual(3);
    expect(pass.draws).toBe(h.draws + heads(p, corePack().meshIndex.get(facet.light!)!).draws);
  }
  scene.assets.tier = tierOf("lowpoly");
  scene.build(cam, null);
  const p = scene.build(cam, null), h = heads(p);
  expect([h.instances, h.draws, h.skinned]).toEqual([100, 1, false]);
  for (let d = 0; d < p.drawCount; d++) if (p.drawMesh[d] === head) expect(p.drawLod[d]).toBe(corePack().header.meshes[head]!.lods.length - 1);
});

test("switching a placed turret parks its head and extinguishes its optics", () => {
  const { scene, pass, cam, structs, refs } = line(2), parked = corePack().meshIndex.get(facet.parked!)!;
  const light = corePack().meshIndex.get(facet.light!)!;
  const aims = new Map<number, HeadAim>(refs.map(ref => [ref, { yaw: 1, pitch: 0.3 }]));
  pass.aims = aims;
  for (const tier of ["high", "lowpoly"] as const) {
    scene.assets.tier = tierOf(tier);
    structs.setMountOnline(refs[0]!, false);
    const p = scene.build(cam, null);
    expect([heads(p, head).instances, heads(p, parked).instances, heads(p, light).instances]).toEqual([1, 1, 1]);
    for (let d = 0; d < p.drawCount; d++) {
      if (p.drawMesh[d] === light) expect(p.drawFlags[d]! & DRAW_EMISSIVE).toBe(DRAW_EMISSIVE);
      if (p.drawMesh[d] === parked && tier === "high") {
        const bone = new DataView(p.transient.buffer, p.transient.byteOffset).getUint16(p.drawFirst[d]! * INSTANCE_BYTES + 12, true);
        expect(p.bones[bone * BONE_FLOATS]).toBeCloseTo(1, 5);
        expect(p.bones[(bone + 1) * BONE_FLOATS + 5]).toBeCloseTo(1, 5);
      }
    }
    structs.setMountOnline(refs[0]!, true);
    const on = scene.build(cam, null);
    expect([heads(on, head).instances, heads(on, parked).instances, heads(on, light).instances]).toEqual([2, 0, 2]);
  }
});

test("only online Dockyard Tek glass draws light before and after streaming", () => {
  const kind = reg.index.get("core:turret_tek")!;
  const { scene, structs, refs, cam } = turretLine(kind, 2);
  scene.mountPass = new MountPass(reg, scene.assets);
  scene.assets.tier = tierOf("high");
  cam.z = 506;
  cam.y = 1.45;
  cam.update();
  const lamp = corePack().meshIndex.get("core:turret_tek_light")!;
  const parked = corePack().meshIndex.get("core:turret_tek_head_off")!;
  const light = () => {
    const p = scene.build(cam, null);
    const draw = p.drawMesh.subarray(0, p.drawCount).indexOf(lamp);
    expect(heads(p, lamp).instances).toBe(1);
    expect(heads(p, parked).instances).toBe(1);
    return p.drawFlags[draw]! & (DRAW_EMISSIVE | DRAW_TEXTURED);
  };
  structs.setMountOnline(refs[0]!, false);
  scene.assets.textured = () => false;
  expect(light()).toBe(DRAW_EMISSIVE);
  const sections = scene.assets.table.sections;
  scene.assets.textured = (mesh, level) => (sections[mesh]![level]?.length ?? 0) > 0;
  expect(light()).toBe(DRAW_TEXTURED);
  structs.setMountOnline(refs[1]!, false);
  expect(heads(scene.build(cam, null), lamp).instances).toBe(0);
});

test("an idle head rises out of its parked pose and reverses smoothly", () => {
  const { scene, cam, structs, refs } = line(1);
  const parked = corePack().meshIndex.get(facet.parked!)!;
  scene.assets.tier = tierOf("high");
  const angle = (mesh: number): number => {
    const p = scene.build(cam, null);
    const draw = p.drawMesh.subarray(0, p.drawCount).indexOf(mesh);
    expect(draw).toBeGreaterThanOrEqual(0);
    const at = p.drawFirst[draw]! * INSTANCE_BYTES + 12;
    const root = new DataView(p.transient.buffer, p.transient.byteOffset).getUint16(at, true);
    const b = (root + 1) * BONE_FLOATS;
    return Math.atan2(p.bones[b + 6]!, p.bones[b + 5]!) + (mesh === parked ? facet.parkMotion!.pitch : 0);
  };
  structs.setMountOnline(refs[0]!, false);
  const folded = angle(parked);
  structs.setMountOnline(refs[0]!, true);
  expect(angle(head)).toBeCloseTo(folded, 5);
  scene.now += 225;
  const moving = angle(head);
  expect(moving).toBeGreaterThan(folded);
  expect(moving).toBeLessThan(0);
  structs.setMountOnline(refs[0]!, false);
  expect(angle(parked)).toBeCloseTo(moving, 5);
  scene.now += 450;
  expect(angle(parked)).toBeCloseTo(folded, 5);
  structs.setMountOnline(refs[0]!, true);
  scene.now += 450;
  expect(angle(head)).toBeCloseTo(0, 5);
});

test("placement and prediction show the complete parked turret", () => {
  const { scene, cam } = line(0);
  const preview = corePack().meshIndex.get("core:turret_auto/preview")!;
  Object.assign(scene.ghost, { kind: AUTO, x: 512, y: 0.45, z: 510, color: 7 });
  expect(heads(scene.build(cam, null), preview).instances).toBe(1);
  Object.assign(scene.predicted.pieces[0]!, scene.ghost);
  scene.predicted.predicted = 1;
  scene.ghost.kind = 0;
  expect(heads(scene.build(cam, null), preview).instances).toBe(1);
});

test("a head's gun points where its aim says, its barrel ending at the muzzle", () => {
  const { scene, pass, cam, refs } = line(1);
  scene.assets.tier = tierOf("high");
  const aims = new Map<number, HeadAim>([[refs[0]!, { yaw: Math.PI / 2, pitch: 0.3 }]]);
  pass.aims = aims;
  const p = scene.build(cam, null);
  let first = -1;
  for (let d = 0; d < p.drawCount; d++) if (p.drawMesh[d] === head) first = new DataView(p.transient.buffer, p.transient.byteOffset).getUint16(p.drawFirst[d]! * INSTANCE_BYTES + 12, true);
  expect(first).toBeGreaterThanOrEqual(0);
  // The muzzle in the head's frame is ahead of the trunnion, as high over the pivot as the muzzle is.
  const up = facet.muzzle[1] - facet.pivot[1], ahead = facet.muzzle[2] - facet.pivot[2];
  const b = (first + 1) * BONE_FLOATS, m = p.bones;
  const at = (v: number[]): number[] => [0, 1, 2].map((r) => m[b + r * 4]! * v[0]! + m[b + r * 4 + 1]! * v[1]! + m[b + r * 4 + 2]! * v[2]! + m[b + r * 4 + 3]!);
  const pivot = [x0(1) - cam.x, 0.45 + facet.pivot[1] - cam.y, 510 - cam.z];
  const tip = at([0, up, ahead]);
  const want = [pivot[0]! + ahead * Math.cos(0.3), pivot[1]! + up + ahead * Math.sin(0.3), pivot[2]!];
  for (let k = 0; k < 3; k++) expect(tip[k]!).toBeCloseTo(want[k]!, 2);
  // The ring turns but does not pitch: its bone keeps the vertical.
  expect(m[(first) * BONE_FLOATS + 5]).toBeCloseTo(1, 6);
});

test("a lone generator keeps its guide after closing and clears it on removal", () => {
  const { scene, world, cam, structs } = turretLine(AUTO, 0);
  const k = reg.index.get("core:tek_generator")!, ref = structs.add(k, 512, .75, 510, 0, 7, reg.maxHp[k]!);
  const s = {
    registry: reg, world, generatorRange: 68, turretRangeMultiplier: 1.25, sessionState: SESSION_ALIVE,
    tribe: { team: 7 }, station: { kind: k, ref }, open: { takeOnly: false },
    shown: 0, ownHandle: 0, own: { x: 512, y: 1, z: 508 },
  } as unknown as ClientSession;
  const mounts = new BareMounts(reg, world, null, scene, s);
  mounts.step(0);
  const guide = mounts.late.passOf(scene, reg).range;
  expect(guide.r).toBe(0);
  toggleRange(s, ref);
  s.open = s.station = null;
  mounts.step(16);
  expect(guide).toEqual({ x: 512, y: .75, z: 510, r: 68 });
  expect(heads(scene.build(cam, null), sphere).draws).toBe(1);
  scene.ghost.kind = AUTO;
  mounts.step(32);
  expect(guide.r).toBe(66.25);
  scene.ghost.kind = 0;
  mounts.step(48);
  expect(guide.r).toBe(68);
  structs.remove(ref);
  mounts.step(64);
  expect(guide.r).toBe(0);
});

test("the reach shown is one draw of light on a wire sphere, sized by its bone", () => {
  const { scene, pass, cam } = line(1);
  scene.assets.tier = tierOf("high");
  [pass.range.x, pass.range.y, pass.range.z, pass.range.r] = [512, 33, 510, 53];
  const p = scene.build(cam, null), h = heads(p, sphere);
  expect([h.draws, h.instances]).toEqual([1, 1]);
  for (let d = 0; d < p.drawCount; d++) if (p.drawMesh[d] === sphere) expect(p.drawFlags[d]! & (DRAW_BLEND | DRAW_EMISSIVE)).toBe(DRAW_BLEND | DRAW_EMISSIVE);
  // Lines, not a skin: the wire covers a few hundredths of its sphere.
  const lod = turretMeshes().find((m) => m.id === MOUNT_RANGE_MESH)!.lods[0]!, at = lod.positions, ix = lod.indices;
  const heights = at.filter((_, i) => i % 3 === 1);
  expect([Math.min(...heights), Math.max(...heights)]).toEqual([-1, 1]);
  expect(heights.filter(y => y < -.5).length).toEqual(heights.filter(y => y > .5).length);
  let area = 0;
  for (let k = 0; k < ix.length; k += 3) {
    const [a, b, c] = [ix[k]! * 3, ix[k + 1]! * 3, ix[k + 2]! * 3];
    const u = [at[b]! - at[a]!, at[b + 1]! - at[a + 1]!, at[b + 2]! - at[a + 2]!], v = [at[c]! - at[a]!, at[c + 1]! - at[a + 1]!, at[c + 2]! - at[a + 2]!];
    area += Math.hypot(u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!) / 2;
  }
  // Each face is there both ways round.
  const wire = area / 2 / (4 * Math.PI);
  expect(wire).toBeGreaterThan(0.01);
  expect(wire).toBeLessThan(0.06);
  pass.range.r = 0;
  expect(heads(scene.build(cam, null), sphere).draws).toBe(0);
});

test("frames of a hundred heads turning make nothing new", () => {
  const { scene, pass, cam, refs } = line(100);
  scene.assets.tier = tierOf("high");
  const aims = new Map<number, HeadAim>(refs.map((r) => [r, { yaw: 0, pitch: 0 }]));
  pass.aims = aims;
  const turn = (f: number): void => {
    for (const a of aims.values()) {
      a.yaw = Math.sin(f * 0.05);
      a.pitch = 0.2 * Math.cos(f * 0.07);
    }
    scene.build(cam, null);
  };
  for (let f = 0; f < 200; f++) turn(f);
  Bun.gc(true);
  const before = heapStats().objectCount;
  for (let f = 200; f < 500; f++) turn(f);
  Bun.gc(true);
  expect(heapStats().objectCount - before).toBeLessThan(40);
});

test("low poly pitches a tracking barrel to either pole beside rigid idle heads", () => {
  const { scene, pass, cam, refs } = line(2);
  scene.assets.tier = tierOf("lowpoly");
  for (const pitch of [Math.PI / 2, -Math.PI / 2]) {
    pass.aims = new Map([[refs[0]!, { yaw: -Math.PI, pitch }]]);
    const p = scene.build(cam, null);
    let posed = 0, idle = 0;
    for (let d = 0; d < p.drawCount; d++) if (p.drawMesh[d] === head) {
      if (!(p.drawFlags[d]! & DRAW_SKINNED)) { idle += p.drawInstances[d]!; continue; }
      const at = p.drawFirst[d]! * INSTANCE_BYTES + 12;
      const bone = new DataView(p.transient.buffer, p.transient.byteOffset).getUint16(at, true);
      const gun = (bone + 1) * BONE_FLOATS;
      expect(p.bones[gun + 6]!).toBeCloseTo(Math.sign(pitch), 5);
      expect(p.bones[gun + 2]!).toBeCloseTo(0, 5);
      expect(p.bones[gun + 10]!).toBeCloseTo(0, 5);
      posed += p.drawInstances[d]!;
    }
    expect([posed, idle]).toEqual([1, 1]);
  }
});

const TEK = reg.index.get("core:turret_tek")!;
/** A session whose body stands at the camera, so the line is within the turrets' reach. */
const near = (): MountsSession => ({ shown: 0, own: { x: 512, z: 485 }, ownHandle: 0 });
/** A unit way of `yaw` and `pitch`, as a head aims. */
const way = (yaw: number, pitch: number): [number, number, number] => [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];

test("the turrets' emitter gives the muzzle and barrel its head is drawn with, kicked back", () => {
  const { scene, world, cam, structs, refs } = turretLine(AUTO, 1);
  scene.assets.tier = tierOf("high");
  const mounts = new BareMounts(reg, world, null, scene, near()), late = mounts.late;
  const source: ShotSource = { kind: SOURCE_MOUNT, id: refs[0]!, own: false, ammo: 0, x: 0, y: 0, z: 0 };
  const out = [0, 0, 0], axis = [0, 0, 0], up = facet.muzzle[1] - facet.pivot[1], ahead = facet.muzzle[2] - facet.pivot[2];
  mounts.step(0);
  let now = 1000;
  for (const [yaw, pitch] of [[0, 0], [1.1, 0.4], [-2.5, -0.6], [Math.PI, 1.2]] as const) {
    late.fired(source, ...way(yaw, pitch), now);
    for (const after of [0, 60]) {
      if (after > 0) mounts.step(now + after);
      const m = late.mounts.get(refs[0]!)!, kick = m.kick;
      expect(kick).toBeCloseTo(after === 0 ? KICK_BULLET : KICK_BULLET * (1 - after / 120) ** 2, 6);
      const drawn = drawnGun(scene.build(cam, null), head, up, ahead, cam)!;
      expect(late.firedFrom(source, HELD_MUZZLE, out, axis)).toBe(true);
      for (let k = 0; k < 3; k++) {
        expect(out[k]!).toBeCloseTo(drawn.tip[k]!, 3);
        expect(axis[k]!).toBeCloseTo(drawn.axis[k]!, 5);
        expect(axis[k]!).toBeCloseTo(way(yaw, pitch)[k]!, 5);
      }
      // The kick takes the drawn muzzle back along its barrel.
      expect(Math.hypot(out[0]! - m.x, out[1]! - (m.y + up), out[2]! - m.z)).toBeCloseTo(ahead - kick, 6);
    }
    now += 1000;
  }
  // Only a muzzle is given; a parked head, an unpowered one, and a ref with no structure give none.
  expect(late.firedFrom(source, HELD_VENT, out, axis)).toBe(false);
  structs.setMountOnline(refs[0]!, false);
  expect(late.firedFrom(source, HELD_MUZZLE, out, axis)).toBe(false);
  late.fired(source, 0, 0, 1, now);
  expect(late.firedFrom(source, HELD_MUZZLE, out, axis)).toBe(false);
  const none = { ...source, id: refs[0]! + 5 };
  late.fired(none, 0, 0, 1, now);
  expect(late.mounts.get(none.id)!.kind).toBe(-1);
  expect(late.firedFrom(none, HELD_MUZZLE, out, axis)).toBe(false);
});

test("a Tek head kicks back further and longer than a bullet turret's", () => {
  const { world, refs } = turretLine(TEK, 1);
  const mounts = new BareMounts(reg, world, null, undefined, near()), late = mounts.late;
  const source: ShotSource = { kind: SOURCE_MOUNT, id: refs[0]!, own: false, ammo: 0, x: 0, y: 0, z: 0 };
  mounts.step(0);
  late.fired(source, 0, 0, 1, 100);
  const m = late.mounts.get(refs[0]!)!;
  const kicks = [100, 200, 300, 399, 400].map((now) => (mounts.step(now), m.kick));
  expect(kicks[0]).toBe(KICK_BOLT);
  expect(kicks[1]! / KICK_BOLT).toBeCloseTo((2 / 3) ** 2, 6);
  expect(kicks[3]).toBeGreaterThan(0);
  expect(kicks[4]).toBe(0);
  // Back at rest and still, a head no row holds is let go.
  expect(late.mounts.has(refs[0]!)).toBe(false);
});

test("frames of a hundred heads firing and kicking make nothing new", () => {
  const { scene, world, cam, refs } = turretLine(TEK, 100);
  scene.assets.tier = tierOf("high");
  const mounts = new BareMounts(reg, world, null, scene, near()), late = mounts.late;
  const source: ShotSource = { kind: SOURCE_MOUNT, id: 0, own: false, ammo: 0, x: 0, y: 0, z: 0 };
  const out = new Float64Array(3), axis = new Float64Array(3);
  let answered = 0;
  const frame = (f: number): void => {
    mounts.step(f * 16);
    for (let k = 0; k < refs.length; k++) {
      source.id = refs[k]!;
      // Each fires every twelfth frame, within the hold, so none is let go.
      if ((f + k) % 12 === 0) late.fired(source, Math.sin(f * 0.05), 0.2 * Math.cos(f * 0.07), Math.cos(f * 0.05), f * 16);
      if (late.firedFrom(source, HELD_MUZZLE, out, axis)) answered++;
    }
    scene.build(cam, null);
  };
  for (let f = 0; f < 200; f++) frame(f);
  Bun.gc(true);
  const before = heapStats().objectCount;
  for (let f = 200; f < 500; f++) frame(f);
  Bun.gc(true);
  expect(heapStats().objectCount - before).toBeLessThan(40);
  expect(answered).toBeGreaterThan(400 * 100);
});

test("a turret's head waits for its chunk to be laid out near, so none hangs over a base not yet drawn", () => {
  const { scene, pass, cam, structs } = line(4);
  // Four more 90 m on, in the chunk past: the near store lays out one new chunk a frame at the least.
  for (let k = 0; k < 4; k++) structs.setMountOnline(structs.add(AUTO, 506 + k * 1.8, 0.45, 600, 0, 0, 3000), true);
  scene.layOutMs = 0;
  pass.drawnNear = (chunk) => scene.drawnNear(chunk);
  // The first line of four straddles two chunks, two turrets each: three chunks, laid out nearest first.
  const seen: number[] = [];
  for (let f = 0; f < 4; f++) {
    scene.now = f * 16;
    seen.push(heads(scene.build(cam, null)).instances);
  }
  expect(seen).toEqual([2, 4, 8, 8]);
  // Without the scene's word every head is drawn from the first frame, as before.
  const plain = line(4);
  for (let k = 0; k < 4; k++) plain.structs.setMountOnline(plain.structs.add(AUTO, 506 + k * 1.8, 0.45, 600, 0, 0, 3000), true);
  plain.scene.layOutMs = 0;
  expect(heads(plain.scene.build(plain.cam, null)).instances).toBe(8);
});
