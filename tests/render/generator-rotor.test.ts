import { expect, test } from "bun:test";
import { tierOf } from "../../client/core/assets/tiers.ts";
import "../../client/core/render/bases-late.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { GeneratorRotor, GeneratorRotors } from "../../client/core/render/generator-rotor.ts";
import { BONE_FLOATS, DRAW_SKINNED, TRANSIENT_BUFFER } from "../../client/core/render/packet.ts";
import { Frame } from "../../client/core/render/pass.ts";
import { Scene } from "../../client/core/render/scene.ts";
import { INSTANCE_BYTES } from "../../shared/pack/pack.ts";
import { iconSubjects } from "../../tools/pack/icons.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { corePack } from "../fixtures/pack.ts";
import { flatWorld } from "../fixtures/world.ts";

test("a generator accelerates, slows under damage and coasts through power loss", () => {
  const r = new GeneratorRotor(0);
  r.step(0, true, 1);
  expect(r.speed).toBe(0);
  r.step(200, true, 1);
  const starting = r.speed;
  r.step(1600, true, 1);
  const { speed, angle } = r;
  expect(speed).toBeGreaterThan(starting);
  r.step(1600, true, .1);
  expect([r.speed, r.angle]).toEqual([speed, angle]);
  r.step(3100, true, .1);
  expect(r.speed).toBeLessThan(speed / 2);
  const worn = r.speed;
  r.step(3100, false, .1);
  r.step(3300, false, .1);
  expect(r.speed).toBeLessThan(worn);
  expect(r.speed).toBeGreaterThan(0);
  const coast = r.angle;
  r.step(3300, true, 1);
  expect(r.angle).toBe(coast);
  r.step(4300, false, 1);
  expect(r.speed).toBeGreaterThan(worn);
  r.step(16000, false, 1);
  expect(r.speed).toBe(0);
  const rest = r.angle;
  r.step(17500, false, 1);
  expect(r.angle).toBe(rest);
});

test("the rotor travels the same arc when a frame takes longer", () => {
  const a = new GeneratorRotor(0), b = new GeneratorRotor(0);
  for (const t of [0, 550, 1300, 2400]) {
    const lit = t < 1300, hp = t < 550 ? 1 : .31;
    a.step(t, lit, hp);
    b.step(t, lit, hp);
    expect(a.angle).toBeCloseTo(b.angle, 9);
    b.step(t+80, lit, hp);
    b.step(t+230, lit, hp);
  }
});

artTest("a pair of generators share draws and keep their axles still", () => {
  const w = flatWorld(), pack = corePack(), cam = new Camera();
  const lit = w.kind("core:tek_generator_lit"), off = w.kind("core:tek_generator");
  const icons = iconSubjects(w.reg.defs, id => pack.meshIndex.has(id));
  expect(icons.find(i => i.owner === "core:piece_tek_generator")?.mesh).toBe("core:tek_generator");
  const first = w.structs.add(lit, 30, .75, 32, 0, 1, w.reg.maxHp[lit]!);
  w.structs.add(lit, 32, .75, 32, 8192, 1, w.reg.maxHp[lit]! / 5);
  const scene = new Scene(w, w.reg, pack);
  scene.assets.tier = tierOf("high");
  cam.x = 31; cam.y = 1; cam.z = 25; cam.update();
  const frame = (time: number, name: string, count: number) => {
    scene.now = time;
    const p = scene.build(cam, null), mesh = pack.meshIndex.get("core:" + name)!;
    const d = p.drawMesh.subarray(0, p.drawCount).indexOf(mesh);
    expect(d).toBeGreaterThanOrEqual(0);
    expect(p.drawInstances[d]).toBe(count);
    expect(p.drawFlags[d]! & DRAW_SKINNED).toBeTruthy();
    expect(p.drawBuffer[d]).toBe(TRANSIENT_BUFFER);
    const caster = p.casterMesh.subarray(0, p.casterCount).indexOf(mesh);
    expect(caster).toBeGreaterThanOrEqual(0);
    expect(p.casterBuffer[caster]).toBe(TRANSIENT_BUFFER);
    expect(p.casterFirst[caster]).toBe(p.drawFirst[d]);
    const b = new DataView(p.transient.buffer).getUint16(p.drawFirst[d]! * INSTANCE_BYTES + 12, true) * BONE_FLOATS;
    const v = p.bones;
    for (const row of [b, b+4, b+8]) {
      const at = (i: number) => v[i+1]! * .063 + v[i+3]!;
      expect(at(row)).toBeCloseTo(at(row+BONE_FLOATS), 6);
    }
    expect(v[b+4]).toBe(0);
    if (time && count === 2) {
      const other = b + BONE_FLOATS * 3;
      expect(v[other+4]!).toBeLessThan(v[b+BONE_FLOATS+4]!);
    }
    return Math.atan2(v[b+BONE_FLOATS+4]!, v[b+BONE_FLOATS+5]!);
  };
  expect(frame(0, "tek_generator_lit", 2)).toBe(0);
  const angle = frame(670, "tek_generator_lit", 2);
  expect(angle).toBeGreaterThan(0);
  expect(w.structs.swap(first, off)).toBe(true);
  expect(frame(670, "tek_generator", 1)).toBeCloseTo(angle);
  expect(frame(815, "tek_generator", 1)).toBeGreaterThan(angle);
});

artTest("a suspended deck carries both generator joints and leaves its neighbour", () => {
  const w = flatWorld(), pack = corePack(), scene = new Scene(w, w.reg, pack);
  const p = scene.packet, lit = w.kind("core:tek_generator_lit"), mesh = pack.meshIndex.get("core:tek_generator_lit")!;
  const f = new Frame(p, w, scene.assets, scene.budget, scene.put, scene.casting, scene.transient);
  f.cam = new Camera();
  const x = f.cam.x = 31;
  f.cam.y = f.cam.z = 0;
  const ref = w.structs.add(lit, x+1, 1, 32, 0, 1, w.reg.maxHp[lit]!);
  const other = w.structs.add(lit, x+3, 1, 32, 0, 1, w.reg.maxHp[lit]!);
  p.deckSlots.set(ref >>> 16, Uint32Array.of(9, 0));
  p.deckPose.set(9, Float32Array.of(0,1,0,0, -1,0,0,0, 0,0,1,0, 5,6,7,1));
  const rotors = new GeneratorRotors(id => pack.meshIndex.get(id) ?? -1, w.reg.maxHp);
  rotors.begin(f);
  expect(rotors.draw(mesh, 0, ref >>> 16, Uint16Array.of(ref, other), 0, 2, 1)).toBe(true);
  rotors.decks();
  const position = (b: number) => [p.bones[b+3], p.bones[b+7], p.bones[b+11]];
  expect(position(0)).toEqual([4,7,39]);
  expect(position(BONE_FLOATS)).toEqual([4,7,39]);
  expect(position(2 * BONE_FLOATS)).toEqual([3,1,32]);
});

artTest("the Tek forge raises a hot charge only while refining and coasts when cut", () => {
  const w = flatWorld(), pack = corePack(), cam = new Camera();
  const lit = w.kind("core:forge_tek_lit"), off = w.kind("core:forge_tek");
  const ref = w.structs.add(lit, 31, 1.55, 32, 0, 1, w.reg.maxHp[lit]!);
  const scene = new Scene(w, w.reg, pack);
  scene.assets.tier = tierOf("high");
  cam.x = 31; cam.y = 1.55; cam.z = 26; cam.update();
  const sample = (now: number, powered = true) => {
    scene.now = now;
    const p = scene.build(cam, null), mesh = pack.meshIndex.get(powered ? "core:forge_tek_lit" : "core:forge_tek")!;
    const d = p.drawMesh.subarray(0, p.drawCount).indexOf(mesh);
    expect(d).toBeGreaterThanOrEqual(0);
    expect(p.drawFlags[d]! & DRAW_SKINNED).toBeTruthy();
    const b = new DataView(p.transient.buffer).getUint16(p.drawFirst[d]! * INSTANCE_BYTES + 12, true) * BONE_FLOATS;
    const shoes = b + BONE_FLOATS, melt = shoes + BONE_FLOATS;
    const v = p.bones;
    return {
      angle: Math.atan2(v[shoes+2]!, v[shoes]!),
      height: v[melt+7]! - .62*v[melt+5]!,
      turn: Math.atan2(v[melt+2]!, v[melt]!),
      lights: scene.fireLights.count, heat: scene.mirage.count,
    };
  };
  sample(0);
  const idle = sample(1250);
  expect(idle.angle).toBeGreaterThan(0);
  expect(idle.height).toBeCloseTo(-.62);
  expect(idle.lights).toBe(0);
  w.structs.setMountOnline(ref, true);
  expect(sample(1250).angle).toBe(idle.angle);
  const warm = sample(1800);
  expect(warm.height).toBeGreaterThan(idle.height);
  expect(warm.angle - idle.angle).toBeGreaterThan(.6);
  const hot = sample(4100);
  expect(hot.height).toBeGreaterThan(.03);
  expect(hot.turn).toBeCloseTo(-hot.angle);
  expect(hot.lights).toBe(1);
  expect(hot.heat).toBe(1);
  w.structs.setMountOnline(ref, false);
  sample(4100);
  const empty = sample(7200);
  expect(empty.height).toBeCloseTo(idle.height);
  expect(empty.lights).toBe(0);
  expect(empty.heat).toBe(0);
  w.structs.swap(ref, off);
  expect(sample(7200, false).angle).toBeCloseTo(empty.angle);
  expect(sample(7400, false).angle).not.toBe(empty.angle);
});

artTest("the chimney and industrial fan keep their pivots under foundation yaw", () => {
  const w = flatWorld(), pack = corePack(), cam = new Camera();
  for (const [i, name] of ["forge_lit", "forge_industrial_lit"].entries()) {
    const kind = w.kind("core:" + name);
    const ref = w.structs.add(kind, 29 + 4*i, i ? 2 : .85, 32, 8192, 1, w.reg.maxHp[kind]!);
    w.structs.setMountOnline(ref, true);
  }
  const scene = new Scene(w, w.reg, pack);
  scene.assets.tier = tierOf("high");
  cam.x = 31; cam.y = 1.5; cam.z = 23; cam.update();
  scene.now = 0;
  scene.build(cam, null);
  scene.now = 600;
  const p = scene.build(cam, null);
  for (const [name, height, depth] of [["forge_lit", .78, .06], ["forge_industrial_lit", .96, -1.31]] as const) {
    const d = p.drawMesh.subarray(0, p.drawCount).indexOf(pack.meshIndex.get("core:" + name)!);
    expect(d).toBeGreaterThanOrEqual(0);
    expect(p.drawFlags[d]! & DRAW_SKINNED).toBeTruthy();
    const b = new DataView(p.transient.buffer).getUint16(p.drawFirst[d]! * INSTANCE_BYTES + 12, true) * BONE_FLOATS;
    const v = p.bones;
    expect(v[b]).not.toBeCloseTo(v[b+BONE_FLOATS]!);
    for (const row of [b, b+4, b+8]) {
      const at = (i: number) => v[i+1]!*height + v[i+2]!*depth + v[i+3]!;
      expect(at(row)).toBeCloseTo(at(row+BONE_FLOATS), 5);
    }
  }
});
