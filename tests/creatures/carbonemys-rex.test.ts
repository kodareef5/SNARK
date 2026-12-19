import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { writeBones } from "../../client/core/render/characters.ts";
import { CARBONEMYS } from "../../content/creatures/carbonemys.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { CreatureAnim, creaturePose } from "../../shared/anim/creature.ts";
import { LAYER_SHELL, SHELL_ACTION, SHELL_TICKS } from "../../shared/anim/shell.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { readAccessor, readGltf, restMatrices, type Gltf } from "../../tools/pack/gltf.ts";
import { join } from "node:path";
import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { skin } from "../../tools/art/measure.ts";
import { TriangleGrid } from "../../tools/pack/error.ts";
import { meshDistance } from "../../tools/pack/mesh-ray.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";
import { CREATURE_ASSETS } from "../fixtures/assets.ts";
import { test } from "../fixtures/needs-art.ts";
import { Harness } from "../fixtures/net.ts";
import { flatMap } from "../fixtures/map.ts";
import { writeMap, type MapData } from "../../shared/world/mapfile.ts";
import { BTN_JUMP, BTN_PRIMARY, BTN_USE, MODE_SWIM } from "../../shared/sim/character.ts";
import { V_HEALTH, V_OXYGEN } from "../../shared/sim/vitals.ts";

function mount(species: string, terrain: Partial<MapData> = {}) {
  const h = new Harness({}, 1, 60, { dev: true, map: writeMap(flatMap(4, terrain)) });
  const survivor = h.join("pilot");
  h.run(300);
  h.say(survivor, "enablecheats");
  h.say(survivor, "tp 118 120");
  const client = h.client(survivor)!, owner = h.host.records.byPid.get(client.pid)!;
  const e = h.host.spawnCreature("core:" + species, 120, 120, 1);
  expect(e).toBeGreaterThanOrEqual(0);
  const ents = h.world.ents, rec = h.host.records.byPid.get(ents.pid[e]!)!;
  expect(h.host.taming.give(rec, owner, 0, "forced")).toBe(true);
  rec.saddle = h.reg.index.get("core:saddle_" + species)!;
  h.host.refreshBody(rec);
  // Board from the flank through an actual use-key edge on dry ground.
  const pilot = h.pilots[0]!;
  const dx = ents.x[e]! - ents.x[client.ent]!, dz = ents.z[e]! - ents.z[client.ent]!;
  pilot.yaw = Math.atan2(dx, dz);
  pilot.pitch = Math.atan2(ents.y[e]! + h.reg.bodyHeight[rec.kind]! * .5 - ents.y[client.ent]! - 1.62, Math.hypot(dx, dz));
  if (terrain.seaLevel === undefined) {
    h.run(150); pilot.buttons = BTN_USE; h.run(100); pilot.buttons = 0;
  } else {
    // A level flooded to the surface puts the rider and turtle at different depths on entry.
    h.host.riding.mount(client, e);
  }
  h.run(400); expect(survivor.driving).toBe(e);
  pilot.yaw = 0; pilot.pitch = 0;
  return { h, e, rec, owner, ents, pilot: h.pilots[0]! };
}

test("the Carbonemys rider sits on the shell and both soles meet the stirrup treads", () => {
  const pack = parsePack(readFileSync(CREATURE_ASSETS.find(a => a.id === "core:carbonemys")!.file));
  const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
  const meshes = unpackMeshes(pack);
  const worn = meshes.find(m => m.id === "core:saddle_carbonemys/worn")!.lods[0]!;
  const shell = meshes.find(m => m.id === "core:carbonemys")!.lods[0]!;
  const item = CARBONEMYS.find(d => d.type === "item" && d.class === "saddle");
  if (item?.type !== "item") throw new Error("Missing Carbonemys saddle");
  const seat = item.saddle!.seats![0]!, soles = seat.rider!.soles!;
  solve(rig, rig.a, rig.solved);
  const point = (name: string) => {
    const socket = rig.sockets.get(name)!, at = new Float64Array(3);
    expect(rig.names[socket.bone]).toBe("shell");
    boneToModel(rig.solved, socket.bone, socket.x, socket.y, socket.z, at);
    return at;
  };
  const contact = point(seat.socket!);
  const gap = new TriangleGrid(shell).nearest(...seat.anchor);
  expect(gap).toBeGreaterThan(.03);
  expect(gap).toBeLessThan(.105);
  expect(new TriangleGrid(worn).nearest(...seat.anchor)).toBeLessThan(.005);
  seat.anchor.forEach((position, axis) => expect(contact[axis]).toBeCloseTo(position, 3));
  for (const socket of soles.sockets) {
    const [x, y, z] = point(socket);
    for (const dx of [-soles.half[0], soles.half[0]]) for (const dz of [-soles.half[1], soles.half[1]]) {
      let distance = Infinity;
      for (let i = 0; i < worn.positions.length; i += 3) {
        distance = Math.min(distance, Math.hypot(worn.positions[i]! - x! - dx, worn.positions[i + 1]! - y!, worn.positions[i + 2]! - z! - dz));
      }
      expect(distance).toBeLessThan(.002);
    }
  }
});

test("the ridden Carbonemys browses a bush into its own inventory and cannot jump on land", () => {
  const first = new Uint32Array(17); first.fill(1, 6);
  const f = mount("carbonemys", { nodes: [{ kinds: ["core:bush"], first, kind: new Uint8Array(1),
    x: Uint16Array.of(56 * 1024), z: Uint16Array.of(58.1 * 1024), yaw: new Uint16Array(1) }] });
  try {
    const { h, e, ents, pilot } = f;
    const berry = h.reg.index.get("core:berry")!;
    const before = ents.stamina[e]!;
    pilot.buttons = BTN_JUMP; h.run(300);
    expect(ents.y[e]).toBeCloseTo(0, 4); expect(ents.stamina[e]!).toBeGreaterThanOrEqual(before);
    pilot.pitch = -.35; pilot.buttons = 0; h.run(3100);
    pilot.buttons = BTN_PRIMARY; h.run(1800);
    expect(h.host.harvest!.hits).toBeGreaterThan(0);
    expect(h.host.items.inv(f.rec).total(berry)).toBeGreaterThan(0);
    expect(h.host.items.inv(f.owner).total(berry)).toBe(0);
  } finally { f.h.host.shutdown(); }
});

test("the Carbonemys rider can dive and surface with the turtle, with independent breath", () => {
  const f = mount("carbonemys", { seaLevel: 8 });
  try {
    const { h, ents, e, pilot } = f;
    const health = h.host.survival.value(f.rec, V_HEALTH);
    pilot.buttons = BTN_JUMP; h.run(3000);
    expect(ents.mode[e]).toBe(MODE_SWIM);
    const surface = ents.y[e]!;
    pilot.buttons = 0; pilot.pitch = -1; pilot.moveZ = 1; h.run(2000);
    expect(ents.y[e]!).toBeLessThan(surface - 2.5);
    expect(h.host.survival.value(f.owner, V_OXYGEN)).toBeLessThan(100);
    expect(h.host.survival.value(f.rec, V_OXYGEN)).toBeGreaterThan(h.host.survival.value(f.owner, V_OXYGEN));
    expect(h.host.survival.value(f.rec, V_HEALTH)).toBe(health);
    const deep = ents.y[e]!;
    pilot.moveZ = 0; pilot.buttons = BTN_JUMP; h.run(3200);
    expect(ents.y[e]!).toBeGreaterThan(deep + 2);
    expect(h.host.riding.riderOf(e)?.pid).toBe(f.owner.pid);
  } finally { f.h.host.shutdown(); }
});

test("aiming the Rex bite at a real fallen animal harvests its carcass into the mount", () => {
  const f = mount("rex");
  try {
    const { h, ents, e, pilot } = f;
    const prey = h.host.spawnCreature("core:dodo", 120, 122.7, 1);
    expect(prey).toBeGreaterThanOrEqual(0);
    const dodo = h.host.records.byPid.get(ents.pid[prey]!)!;
    h.host.survival.hurt(dodo, 10000, 0); h.run(2200);
    const body = [...h.host.corpses.bodies.values()].find(b => b.kind === dodo.kind)!;
    const middle = h.host.corpses.middle(body);
    const dx = middle.x - ents.x[e]!, dz = middle.z - ents.z[e]!;
    pilot.yaw = Math.atan2(dx, dz);
    pilot.pitch = Math.atan2(middle.y - ents.y[e]! - h.reg.move[f.rec.kind]!.eyeHeight, Math.hypot(dx, dz));
    h.run(600); pilot.buttons = BTN_PRIMARY; h.run(1200);
    expect(h.host.corpses.blows).toBeGreaterThan(0);
    const loot = ["core:hide", "core:meat"].map(id => h.reg.index.get(id)!);
    expect(loot.some(id => h.host.items.inv(f.rec).total(id) > 0)).toBe(true);
    expect(loot.every(id => h.host.items.inv(f.owner).total(id) === 0)).toBe(true);
  } finally { f.h.host.shutdown(); }
});

function deliveryPose(source: Gltf, take: string, frame: number) {
  const nodes = source.json.nodes!.map(node => ({ ...node }));
  const action = source.json.animations!.find(a => a.name === take)!;
  for (const channel of action.channels) {
    const node = nodes[channel.target.node!]!, path = channel.target.path;
    if (node.name === "Root" || (path !== "scale" && path !== "translation" && path !== "rotation")) continue;
    const sampler = action.samplers[channel.sampler]!;
    const values = readAccessor(source, sampler.output);
    node[path] = Array.from(values.data.subarray(frame * values.size, (frame + 1) * values.size));
  }
  return restMatrices({ ...source, json: { ...source.json, nodes } });
}

test("the Carbonemys pack keeps the source's steps, strike and shell closure", () => {
  const asset = CREATURE_ASSETS.find(a => a.id === "core:carbonemys")!;
  const src = readGltf(join(asset.dir, "source.glb"));
  const pack = parsePack(readFileSync(asset.file)), rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
  const bones = { shell: "Shell", neck_1: "Neck.Base", skull: "Skull", jaw: "Jaw",
    fore_toes_l: "Fore.L.Toes", fore_toes_r: "Fore.R.Toes", hind_toes_l: "Hind.L.Toes",
    hind_toes_r: "Hind.R.Toes", socket_liners: "Socket.Liners" };
  const stored = (name: string) => pack.header.clips.find(c => c.id.endsWith("/" + name))!;
  for (const alias of ["torpor_in", "death"]) {
    expect(stored(alias).rotOffset).toBe(stored("retract").rotOffset);
    expect(stored(alias).rootOffset).toBe(stored("retract").rootOffset);
  }
  const point = new Float64Array(3);
  for (const [clip, take, frame, srcFrame] of [
    ["walk", "Walk", 19, 19], ["run", "Run", 12, 12], ["backup", "Backup", 40, 40],
    ["turn", "Turn", 63, 63], ["attack", "Bite", 12, 32], ["torpor_in", "Retract", 32, 32],
    ["torpor_in", "Retract", 37, 37], ["torpor_in", "Retract", 84, 84], ["torpor_out", "Retract", 52, 32],
  ] as const) {
    const matrices = deliveryPose(src, take, srcFrame);
    sampleClip(rig.clips.get(clip)!, frame, rig.a);
    solve(rig, rig.a, rig.solved);
    for (const [name, sourceName] of Object.entries(bones)) {
      // Ground strokes retarget the legs to a longer step. The shell, neck and head keep the delivery motion.
      if ((clip === "walk" || clip === "run") && name.includes("_toes_")) continue;
      const bone = rig.names.indexOf(name), matrix = matrices[src.json.nodes!.findIndex(n => n.name === sourceName)]!;
      // An off-centre point also witnesses the jaw rotation and the liner's expansion.
      boneToModel(rig.solved, bone, .1, .2, .3, point);
      for (let k = 0; k < 3; k++) {
        const native = matrix[k]! * .1 + matrix[4 + k]! * .2 + matrix[8 + k]! * .3 + matrix[12 + k]! * 4.04;
        expect(Math.abs(point[k]! - native)).toBeLessThan(.0015);
      }
    }
  }
});

test("the plated collar stays rigid and the shell grounds before the toes lift", () => {
  const asset = CREATURE_ASSETS.find(a => a.id === "core:carbonemys")!;
  const pack = parsePack(readFileSync(asset.file)), rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
  const body = unpackMeshes(pack).find(mesh => mesh.id === asset.id)!.lods[0]!;
  const shell = rig.names.indexOf("shell");
  let belly = Infinity, collar = 0, loose = 0;
  for (let i = 0; i < body.bones!.length; i++) {
    const x = body.positions[3 * i]!, y = body.positions[3 * i + 1]!, z = body.positions[3 * i + 2]!;
    const plated = body.joints![4 * i] === shell && body.weights![4 * i]! > .999;
    if (plated) belly = Math.min(belly, y);
    if (z > .6 && z < .9 && Math.abs(x) > .38 && y > 1.58) {
      collar++;
      if (!plated) loose++;
    }
  }
  expect(collar).toBeGreaterThan(0);
  expect(loose).toBe(0);
  const tuck = rig.clips.get("torpor_in")!;
  for (const frame of [32, 37]) {
    sampleClip(tuck, frame, rig.a);
    solve(rig, rig.a, rig.solved);
    expect(Math.abs(belly + rig.a.root[1]!)).toBeLessThan(.002);
    for (const bone of rig.feet) {
      for (let axis = 0; axis < 3; axis++) {
        const at = 3 * bone + axis;
        expect(Math.abs(rig.solved.pos[at]! - rig.rest[at]!)).toBeLessThan(.002);
      }
    }
  }
  sampleClip(tuck, 47, rig.a);
  solve(rig, rig.a, rig.solved);
  const toe = rig.names.indexOf("fore_toes_l") * 3 + 1;
  expect(rig.solved.pos[toe]! - rig.rest[toe]!).toBeGreaterThan(.15);
});

test("shell orders follow the packed joints in both directions across a tick wrap", () => {
  const asset = CREATURE_ASSETS.find(a => a.id === "core:carbonemys")!;
  const pack = parsePack(readFileSync(asset.file)), rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
  const anim = new CreatureAnim(rig, 2.1, 3.2), clip = anim.retract!;
  const state = new AnimState();
  state.layer = LAYER_SHELL;
  state.layerStart = 245;
  for (const closed of [true, false]) {
    state.action = closed ? SHELL_ACTION : 0;
    for (const elapsed of [0, 21.5, 63, SHELL_TICKS]) {
      const frame = closed ? elapsed : SHELL_TICKS - elapsed;
      sampleClip(clip, frame, rig.b);
      creaturePose(anim, state, 245 + elapsed, rig.a);
      expect(rig.a.root).toEqual(rig.b.root);
      expect(rig.a.joint).toEqual(rig.b.joint);
      expect(rig.a.rot).toEqual(rig.b.rot);
    }
  }
});

test("the distant Carbonemys keeps one body draw and a small mouth interior", () => {
  const asset = CREATURE_ASSETS.find(a => a.id === "core:carbonemys")!;
  const pack = parsePack(readFileSync(asset.file)), body = unpackMeshes(pack).find(m => m.id === asset.id)!;
  const header = pack.header.meshes[pack.meshIndex.get(asset.id)!]!;
  const level = body.flat! - 1, surface = body.lods[level]!;
  const fine = header.lods[0]!, distant = header.lods[level]!, flat = header.lods[level + 1]!;
  expect(body.materials).toHaveLength(1);
  expect(fine.sections).toEqual([fine.sections![0]!, 0, fine.indexCount]);
  expect(distant.sections).toEqual([fine.sections![0]!, 0, distant.indexCount]);
  expect(fine.vertexCount).toBeLessThan(fine.indexCount / 3 * .70);
  expect(distant.error).toBeLessThan(flat.error * .8);
  let mouth = 0;
  // Both mouth swatches occupy the bottom 12 rows of the 2K atlas.
  for (let i = 0; i < surface.indices.length; i += 3) {
    if ([0, 1, 2].every(k => surface.uvs![surface.indices[i + k]! * 2 + 1]! > 1 - 12 / 2048)) mouth++;
  }
  expect(mouth).toBeGreaterThan(0);
  expect(mouth).toBeLessThan(surface.indices.length / 3 * .05);
});

test("the Carbonemys forefoot keeps the original weighted bend into its toes", () => {
  const asset = CREATURE_ASSETS.find(a => a.id === "core:carbonemys")!;
  const pack = parsePack(readFileSync(asset.file)), rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
  const body = unpackMeshes(pack).find(m => m.id === asset.id)!.lods[0]!;
  const glb = readGltf(join(asset.dir, "source.glb"));
  const attrs = glb.json.meshes![0]!.primitives[0]!.attributes;
  const positions = readAccessor(glb, attrs.POSITION!).data, weights = readAccessor(glb, attrs.WEIGHTS_0!).data;
  const joints = readAccessor(glb, attrs.JOINTS_0!).data;
  const names = glb.json.skins![0]!.joints.map(j => glb.json.nodes![j]!.name);
  const at = weights.findIndex((w, i) => i % 4 === 0 && w > .68 && w < .8 && weights[i + 1]! > .2 &&
    names[joints[i]!] === "Fore.R.Foot" && names[joints[i + 1]!] === "Fore.R.Toes");
  expect(at).toBeGreaterThanOrEqual(0);
  const point = Array.from(positions.slice(at / 4 * 3, at / 4 * 3 + 3), n => n * 4.04);
  let nearest = Infinity, vertex = -1;
  for (let v = 0; v < body.positions.length; v += 3) {
    const distance = Math.hypot(...point.map((n, axis) => n - body.positions[v + axis]!));
    if (distance < nearest) { nearest = distance; vertex = v / 3; }
  }
  expect(nearest).toBeLessThan(.0002);
  for (const [slot, name] of ["fore_foot_r", "fore_toes_r"].entries()) {
    expect(rig.names[body.joints![4 * vertex + slot]!]).toBe(name);
    expect(body.weights![4 * vertex + slot]!).toBeCloseTo(weights[at + slot]!, 2);
  }
});

test("the distant tucked shell covers the leg openings with its moving scutes", () => {
  const asset = CREATURE_ASSETS.find(a => a.id === "core:carbonemys")!;
  const pack = parsePack(readFileSync(asset.file)), rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
  const body = unpackMeshes(pack).find(m => m.id === asset.id)!;
  const clip = rig.clips.get("retract")!;
  sampleClip(clip, clip.frames - 1, rig.a);
  solve(rig, rig.a, rig.solved);
  const matrices = new Float32Array(rig.bones * 12);
  writeBones(matrices, 0, rig.solved, rig.rest, null, 0, 0, 0, 0);
  const furthest = body.lods.at(-1)!, liner = rig.names.indexOf("socket_liners");
  const points = new Float64Array(furthest.positions.length);
  skin(furthest, matrices, points);
  const scutes = { ...furthest, positions: Float32Array.from(points), indices: furthest.indices.filter(v => furthest.bones![v] === liner) };
  expect(meshDistance(scutes, [3, .38, .62], [-1, 0, 0])).toBeLessThan(2.50);
  expect(meshDistance(scutes, [3, .43, -.96], [-1, 0, 0])).toBeLessThan(2.50);
});
