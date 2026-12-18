// The scene drawing with materials: what it asks of the asset library, what it puts in a frame packet, and what the
// software rasterizer makes of the packet.
import { expect, test } from "bun:test";
import { tierOf, type Tier } from "../../client/core/assets/tiers.ts";
import type { AssetRequest } from "../../client/core/assets/port.ts";
import { DRAW_BLEND, DRAW_CUTOUT, DRAW_NEAR, DRAW_ONE_BONE, DRAW_PLAIN, DRAW_SIZED, DRAW_SKINNED, DRAW_TEXTURED, DRAW_TWO_SIDED, SIZE_REGION, TRANSIENT_BUFFER, stepOf, type FramePacket } from "../../client/core/render/packet.ts";
import { drawProgram } from "../../client/core/render/programs.ts";
import type { Cutouts, OwnBody } from "../../client/core/render/scene.ts";
import "../../client/core/render/city-late.ts";
import { Falling } from "../../client/core/rubble.ts";
import { ACT_GROUP, AnimState } from "../../shared/anim/pose.ts";
import { hashBytes } from "../../shared/hash.ts";
import { INSTANCE_BYTES } from "../../shared/pack/pack.ts";
import { PICK_ENTITY, PICK_STRUCTURE } from "../../tools/snap/raster.ts";
import { SIZE_UNITS, nodeForms, scatterNodes } from "../../shared/world/nodes.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { CHUNK_SIZE } from "../../shared/coords.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { NodeChanges, type FarNodeSource } from "../../client/core/render/farnodes.ts";
import { Scene } from "../../client/core/render/scene.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { defaultPalette } from "../../shared/pack/palette.ts";
import { Heightfield, TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { buildPack, type SourceLod } from "../../tools/pack/write.ts";
import { CLUB, H, PANEL, POST, SHARD, TUBE_SADDLE, W, sceneRegistry, sceneSet, sceneWorld } from "../fixtures/sceneworld.ts";
import { TUBE, TUBE_RIG, tubeClips, tubeMesh } from "../fixtures/textured.ts";

type World = ReturnType<typeof sceneWorld>;
const BODY = DRAW_SKINNED | DRAW_PLAIN;
/** Yaw, in a structure's units, of a piece that faces the camera. */
const FACING = 32768;

/**
 * What a frame draws of a mesh, a row a draw: its level, flags and instances, and for a draw with a material that and its
 * run of indices. The rows are in `rows` order, as a step's draws come by what they bind (scene.ts order).
 */
function drawn(w: World, p: FramePacket, id: string): number[][] {
  return rows(w.draws(p, id).map((d) => [p.drawLod[d]!, p.drawFlags[d]!, p.drawInstances[d]!, ...((p.drawFlags[d]! & DRAW_TEXTURED) === 0 ? [] : [p.drawMaterial[d]!, p.drawFirstIndex[d]!, p.drawIndexCount[d]!])]));
}

/** Rows of numbers in order, by their first number, then their second, and so on. */
function rows(r: number[][]): number[][] {
  return r.sort((a, b) => {
    for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
    return a.length - b.length;
  });
}

const textured = (p: FramePacket, d: number): boolean => (p.drawFlags[d]! & DRAW_TEXTURED) !== 0;
const material = (w: World, id: string): number => w.manifest.materials!.findIndex((m) => m.id === id);

/** Everything a renderer reads of a frame but its texture work, hashed onto `h`. */
function hashPacket(p: FramePacket, h: number): number {
  const add = (a: ArrayBufferView, n = a.byteLength): void => void (h = hashBytes(new Uint8Array(a.buffer, a.byteOffset, n), h));
  const count = (...n: number[]): void => add(Float64Array.from(n));
  for (const a of [p.viewProj, p.nearViewProj, p.sky, p.sun]) add(a);
  count(p.camX, p.camY, p.camZ, p.light, p.fogStart, p.fogEnd, p.skipped, p.dropped, p.triangles, p.drawCount, p.tileCount, p.transientCount, p.boneCount);
  for (const a of [p.drawMesh, p.drawLod, p.drawSlot, p.drawBuffer, p.drawFirst, p.drawInstances]) add(a, p.drawCount * a.BYTES_PER_ELEMENT);
  // The flags' low 16 bits as they were held before a flag past them (DRAW_BENT), and those past them where any is set.
  const flags = p.drawFlags.subarray(0, p.drawCount);
  add(Uint16Array.from(flags));
  if (flags.some((f) => f > 0xffff)) add(Uint16Array.from(flags, (f) => f >>> 16));
  add(p.drawOffset, p.drawCount * 12);
  add(p.tiles, p.tileCount * 16);
  add(p.tileOrigin, p.tileCount * 8);
  add(p.transient, p.transientCount * INSTANCE_BYTES);
  add(p.transientIds, p.transientCount * 4);
  add(p.bones, p.boneCount * 48);
  for (const u of p.uploads) {
    count(u.buffer);
    add(u.data);
    add(u.slots);
  }
  for (const u of p.assetUploads) {
    count(u.slot, u.mesh, u.level, u.indexCount, u.indexBytes, u.of ?? -1, u.skinAt ?? -1);
    add(u.data);
  }
  count(...p.drops, -1, ...p.assetDrops);
  return h;
}

test("a scene streamed over a slow, lossy link draws with no material the card lacks, and ends pixel-equal to the scene with everything on the card", () => {
  // A creature and a survivor with a club in its hand, both seen from the side, the tube standing on no bones and
  // again as a loose thing, three panels, a fourth falling, a fifth about to be built, a shard of one lying tilted, and
  // the viewer's own body, looking out of its head with a club of its own.
  const fill = (w: World): void => {
    w.place(TUBE, 32, 23.2, { colors: [8, 7, 14, 6], yaw: Math.PI / 2 });
    w.place("core:survivor", 30.6, 23, { held: CLUB, yaw: Math.PI / 2 });
    w.place(POST, 33.4, 24, { colors: [9, 9, 9, 9] });
    w.remote.anim[w.place(SHARD, 36, 24.5, { y: 2.2, yaw: 0 })] = 12 << 12;
    w.scene.own = { kind: w.kind("core:survivor"), x: 32, y: -0.42, z: 20, yaw: 0, state: new AnimState(), tick: 0, firstPerson: true, colors: new Uint8Array(6), look: null, gear: Uint16Array.of(w.kind(CLUB), 0, 0, 0, 0, 0), id: 7 };
    for (let i = 0; i < 3; i++) w.structs.add(w.kind(PANEL), 30 + i * 2, 0, 26, FACING, 0, 1);
    w.scene.things = [{ mesh: w.mesh(TUBE), x: 38, y: 0, z: 29, level: -1 }];
    const falling = (w.scene.falling = new Falling(w.reg.halfY, () => 0));
    falling.count = 1;
    [falling.kind[0], falling.x[0], falling.y[0], falling.z[0], falling.yaw[0]] = [w.kind(PANEL), 27.5, 1.5, 25.5, FACING];
    Object.assign(w.scene.ghost, { kind: w.kind(PANEL), x: 28.5, y: 0, z: 24.5, yaw: FACING, color: 9 });
  };
  const whole = sceneWorld();
  fill(whole);
  for (let f = 0; f < 6; f++) whole.frame();
  const slow = sceneWorld({ latencyMs: 120, bytesPerSecond: 60e3, loss: 0.25, seed: 2 });
  fill(slow);

  // The first frame has the boot pack alone. Everything is there, flat, the tube at the finer of the levels in the pack.
  let p = slow.frame();
  expect([p.drawCount, p.skipped, p.texUploads.length]).toEqual([18, 0, 0]);
  for (let d = 0; d < p.drawCount; d++) expect(textured(p, d)).toBe(false);
  expect(drawn(slow, p, TUBE)).toEqual(rows([[1, 0, 1], [1, BODY, 1], [1, 0, 1]]));
  const before = slow.raster.color.slice();
  expect(before).not.toEqual(whole.raster.color);

  // `frame` throws at a draw with a material whose surface, base colour or masks the card lacks, and at a level drawn
  // with some of its sections. So does the rasterizer. In any frame a level of a mesh is drawn flat wherever it is
  // drawn, or with its materials wherever it is.
  const meshes = [TUBE, CLUB, PANEL];
  const [first, last] = [meshes.map(() => 0), meshes.map(() => 0)];
  for (let f = 1; f < 70; f++) {
    p = slow.frame();
    meshes.forEach((id, k) => {
      const opaque = slow.draws(p, id).filter((d) => (p.drawFlags[d]! & DRAW_BLEND) === 0);
      const flat = opaque.filter((d) => !textured(p, d));
      for (const d of flat) expect(opaque.some((other) => textured(p, other) && p.drawLod[other] === p.drawLod[d])).toBe(false);
      if (flat.length > 0) last[k] = f + 1;
      else first[k] ||= f;
    });
  }
  // Each mesh turned to its materials once, some seconds in, and stayed. Requests were lost on the way.
  expect(first).toEqual(last);
  expect(first.every((f) => f > 5 && f < 70)).toBe(true);
  const { stats, flying } = slow.scene.assets.residency;
  expect([stats.failed > 1, stats.dead, flying, slow.card.textures.size]).toEqual([true, 0, 0, 6]);

  // The last frame: a draw for each section, with its material, its run of indices and what the material's flags ask.
  const [hide, horn, wood, plank, lattice] = ["test:tube/hide", "test:tube/horn", "test:club/wood", PANEL, `${PANEL}/lattice`].map((id) => material(slow, id));
  // The standing panels, the shard, which is on a bone of its own, and the falling panel are drawn with their
  // materials, their cut-out lattices after every opaque draw. The one about to be built is see-through, and flat.
  const planks = (pieces: number, flags = 0): number[] => [0, flags | DRAW_TEXTURED, pieces, plank, 0, 3];
  const lattices = (pieces: number, flags = 0): number[] => [0, flags | DRAW_TEXTURED | DRAW_TWO_SIDED | DRAW_CUTOUT, pieces, lattice, 3, 3];
  expect(drawn(slow, p, PANEL)).toEqual(rows([planks(3), planks(1, BODY), planks(1), lattices(3), lattices(1, BODY), lattices(1), [0, DRAW_BLEND, 1]]));
  // The post is the tube on no bones and the creature is the tube on its own, both now at its finest level. The loose
  // thing is far enough off for the second.
  const tube = (flags: number, level = 0): number[][] => [[level, flags | DRAW_TEXTURED, 1, hide, 0, 1152 >> (level * 2)], [level, flags | DRAW_TEXTURED | DRAW_TWO_SIDED, 1, horn, 1152 >> (level * 2), 384 >> (level * 2)]];
  expect(drawn(slow, p, TUBE)).toEqual(rows([...tube(0), ...tube(BODY), ...tube(0, 1)]));
  // What is held hangs on the hand's bone as it did, and the viewer's own is drawn last, over everything. The bodies
  // they hang on have no materials, and are drawn flat.
  expect(drawn(slow, p, CLUB)).toEqual(rows([[0, BODY | DRAW_TEXTURED, 1, wood, 0, 36], [0, BODY | DRAW_NEAR | DRAW_TEXTURED, 1, wood, 0, 36]]));
  expect(drawn(slow, p, "core:mannequin/torso")).toEqual(rows([[0, BODY, 1], [0, BODY | DRAW_NEAR, 1]]));
  expect(textured(p, p.drawCount - 1)).toBe(true);
  expect(slow.raster.color).toEqual(whole.raster.color);
  expect(slow.raster.color).not.toEqual(before);
  // The creature, the survivor and the post are in the picture, and so are what has no id (the shard, the loose
  // thing and the falling panel) and the standing panels.
  const seen = (kind: number, id: number): number => slow.raster.pickKind.reduce((n, k, i) => n + (k === kind && (id < 0 || slow.raster.pickId[i] === id) ? 1 : 0), 0);
  expect([seen(PICK_ENTITY, 100) > 100, seen(PICK_ENTITY, 101) > 100, seen(PICK_ENTITY, 102) > 100, seen(PICK_ENTITY, 0) > 600, seen(PICK_STRUCTURE, -1) > 600]).toEqual([true, true, true, true, true]);
});

test("the view reaches as far along the ground from high up as from the ground, and a view a test holds stays as held", () => {
  const w = sceneWorld();
  const tierView = w.scene.assets.tier.viewDistance, ground = w.hf.heightAt(w.cam.x, w.cam.z);
  for (const y of [ground + 2, ground + 300, ground + 3000]) {
    w.cam.y = y;
    w.frame();
    // A sphere of this radius round the eye meets the ground the tier's view away, however high the eye.
    expect(w.scene.viewDistance).toBeCloseTo(Math.hypot(tierView, y - ground), 6);
    expect(Math.sqrt(w.scene.viewDistance ** 2 - (y - ground) ** 2)).toBeCloseTo(tierView, 6);
    expect(w.cam.far).toBeGreaterThanOrEqual(w.scene.viewDistance);
  }
  w.scene.viewDistance = 1900;
  w.frame();
  expect(w.scene.viewDistance).toBe(1900);
});

test("a step's cut-out draws come after all its opaque ones; as they were made, before them all and none are a switch away, and the first three draw the same picture", () => {
  // Rows of panels, the nearer hiding the farther, a creature among them and one past the split. Panels are structures,
  // made before the bodies, so as made a panel's lattice comes before the creatures.
  const w = sceneWorld({}, { split: 30 });
  for (let i = 0; i < 12; i++) w.structs.add(w.kind(PANEL), 27 + (i % 4) * 3, 0, 25 + Math.floor(i / 4) * 4, FACING, 0, 1);
  w.place(TUBE, 33, 27, { yaw: Math.PI / 2 });
  w.place(TUBE, 32, 60, { yaw: Math.PI / 2 });
  for (let f = 0; f < 8; f++) w.frame();
  const shot = (cutouts: Cutouts) => {
    w.scene.cutouts = cutouts;
    const p = w.frame();
    const draws = Array.from({ length: p.drawCount }, (_, d) => ({ step: stepOf(p, d), cut: (p.drawFlags[d]! & DRAW_CUTOUT) !== 0, what: [p.drawSlot[d], p.drawBuffer[d], p.drawFirst[d], p.drawFlags[d], p.drawMaterial[d], p.drawPass[d]].join() }));
    return { draws, picture: w.raster.color.slice() };
  };
  const [made, last, first] = [shot("made"), shot("last"), shot("first")];
  /** Whether some draw of a step that is cut out, or not, comes before one of the same step that is not, or is. */
  const before = (draws: typeof made.draws, cut: boolean): boolean => draws.some((a, i) => a.cut === cut && draws.slice(i + 1).some((b) => b.step === a.step && b.cut !== cut));
  expect([made.draws.some((d) => d.cut), before(made.draws, true), before(made.draws, false)]).toEqual([true, true, true]);
  expect([before(last.draws, true), before(first.draws, false)]).toEqual([false, false]);
  for (const o of [last, first]) {
    expect(o.draws.map((d) => d.step)).toEqual(made.draws.map((d) => d.step).sort((a, b) => a - b));
    expect(o.draws.map((d) => d.what).sort()).toEqual(made.draws.map((d) => d.what).sort());
    expect(o.picture).toEqual(made.picture);
  }
  // Left out, the cut-outs are the only draws missing.
  const none = shot("none");
  expect(none.draws.map((d) => d.what).sort()).toEqual(made.draws.filter((d) => !d.cut).map((d) => d.what).sort());
  expect(none.picture).not.toEqual(made.picture);
});

test("an opaque step's draws come nearest first and in a bucket by what they bind, a program, a material and a level at a time, so neighbours change less than as made; see-through draws keep their order, and the picture is the same", () => {
  // Panels in two chunks, each a plank and a cut-out lattice, tubes and posts among them, each a hide and a horn, and a
  // see-through panel about to be built.
  const w = sceneWorld();
  for (let i = 0; i < 12; i++) w.structs.add(w.kind(PANEL), 26 + (i % 6) * 2.5, 0, i < 6 ? 30 : 70, FACING, 0, 1);
  for (let i = 0; i < 6; i++) w.place(i % 2 ? TUBE : POST, 27 + i * 2, 25 + (i % 3), { colors: [8, 7, 14, 6], yaw: Math.PI / 2 });
  Object.assign(w.scene.ghost, { kind: w.kind(PANEL), x: 31, y: 0, z: 27, yaw: FACING, color: 9 });
  for (let f = 0; f < 8; f++) w.frame();
  const materials = w.manifest.materials!;
  const shot = (cutouts: Cutouts) => {
    w.scene.cutouts = cutouts;
    const p = w.frame();
    const draws = Array.from({ length: p.drawCount }, (_, d) => ({
      step: stepOf(p, d),
      cut: (p.drawFlags[d]! & DRAW_CUTOUT) !== 0,
      see: (p.drawFlags[d]! & DRAW_BLEND) !== 0,
      state: [drawProgram(p, d, materials[p.drawMaterial[d]!]), textured(p, d) ? p.drawMaterial[d] : -1, p.drawSlot[d]].join(),
      what: [p.drawSlot[d], p.drawBuffer[d], p.drawFirst[d], p.drawFlags[d], p.drawMaterial[d], p.drawPass[d]].join(),
    }));
    return { draws, picture: w.raster.color.slice() };
  };
  /** Programs, materials and levels changed from one draw to the next, and the instances a level is drawn from. */
  const changes = (draws: { state: string; what: string }[]): number => {
    const from = new Map<string, string>();
    let n = 0;
    draws.forEach((d, i) => {
      const [program, material, slot] = d.state.split(","), [, buffer, first] = d.what.split(",");
      const was = i > 0 ? draws[i - 1]!.state.split(",") : [];
      n += Number(program !== was[0]) + Number(material !== "-1" && material !== was[1]) + Number(slot !== was[2]) + Number(from.get(slot!) !== `${buffer} ${first}`);
      from.set(slot!, `${buffer} ${first}`);
    });
    return n;
  };
  // By what they bind alone, as before they went nearest first: each state is drawn in one run of its step's part, its
  // cut-outs or the rest.
  w.scene.nearFirst = false;
  const [made, last] = [shot("made"), shot("last")];
  const runs = last.draws.filter((d, i) => !d.see && (i === 0 || d.state !== last.draws[i - 1]!.state || d.step !== last.draws[i - 1]!.step));
  expect(new Set(runs.map((d) => `${d.step} ${d.cut} ${d.state}`)).size).toBe(runs.length);
  expect(changes(last.draws)).toBeLessThan(changes(made.draws));
  expect(last.draws.filter((d) => d.see).map((d) => d.what)).toEqual(made.draws.filter((d) => d.see).map((d) => d.what));
  expect(last.draws.map((d) => d.what).sort()).toEqual(made.draws.map((d) => d.what).sort());
  expect(last.picture).toEqual(made.picture);
  // Nearest first: the planks of the row 70 m off after the tubes, the posts and the row 30 m off, which share a bucket
  // and their states' runs; the same draws and the same picture.
  w.scene.nearFirst = true;
  const near = shot("last");
  const rest = near.draws.filter((d) => !d.see && !d.cut);
  const buffers = [...new Set(rest.map((d) => Number(d.what.split(",")[1])).filter((b) => b < 1 << 20))].sort((a, b) => a - b);
  const farthest = rest.findIndex((d) => Number(d.what.split(",")[1]) === buffers.at(-1));
  expect([buffers.length, rest.slice(farthest).every((d) => Number(d.what.split(",")[1]) === buffers.at(-1))]).toEqual([2, true]);
  expect(near.draws.map((d) => d.what).sort()).toEqual(made.draws.map((d) => d.what).sort());
  expect(near.picture).toEqual(made.picture);
});

test("a body drawn with its materials and the same body drawn flat agree in mean colour, as near as the palette and the two ways of lighting allow", () => {
  /** The mean colour of the pixels a body covers, seen from its side three metres off, bent as it idles. */
  const mean = (colors: readonly number[], tier: Partial<Tier>, flat: boolean): number[] => {
    const w = sceneWorld({}, tier);
    w.place(TUBE, 32, 23, { colors, yaw: Math.PI / 2 });
    let p = w.frame();
    for (let f = 0; f < 4; f++) p = w.frame();
    expect([p.drawLod[0], textured(p, 0)]).toEqual([0, !flat]);
    const sum = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < W * H; i++) {
      if (w.raster.pickKind[i] !== PICK_ENTITY) continue;
      for (let c = 0; c < 3; c++) sum[c]! += w.raster.color[i * 4 + c]!;
      n++;
    }
    expect(n).toBeGreaterThan(400);
    return sum.map((s) => s / n);
  };
  // The flat colours come no nearer the pictures than 12 of 255 a channel with four dyes and 17 with one (D154), and
  // the two ways of lighting differ by up to 7 off mid grey (D155). On the lit tiers, where LIT lights the flat body as
  // SURFACE lights a fully rough one, measured here: 13 and 10 under the graded noon sky (15 and 16 when the flat body
  // was drawn as low poly).
  for (const [colors, within] of [[[8, 7, 14, 6], 12 + 7], [[9, 9, 9, 9], 17 + 7]] as const) {
    const [drawn, flat] = [mean(colors, {}, false), mean(colors, { texture: 0 }, true)];
    for (let c = 0; c < 3; c++) expect(Math.abs(drawn[c]! - flat[c]!)).toBeLessThan(within);
  }
});

test("a wall of one piece whose material tiles is the same two draws at 10 pieces and at 1,000", () => {
  const wall = (pieces: number, draw: boolean): { w: World; p: FramePacket } => {
    const w = sceneWorld();
    // Rows of 25, one behind another, all in one chunk. The camera stands before the first ten.
    w.cam.x = 17;
    for (let i = 0; i < pieces; i++) w.structs.add(w.kind(PANEL), 8 + (i % 25) * 2, 0, 30 + Math.floor(i / 25) * 0.8, FACING, 0, 1);
    let uploads = 0;
    let p = w.frame(100, draw);
    for (let f = 0; f < 5; f++) uploads += (p = w.frame(100, draw)).uploads.length;
    // The instances went to the card once, in the first frame, and not again when the piece turned to its materials.
    expect(uploads).toBe(0);
    return { w, p };
  };
  const [few, many] = [wall(10, true), wall(1000, false)];
  const [plank, lattice] = [material(few.w, PANEL), material(few.w, `${PANEL}/lattice`)];
  for (const [{ w, p }, pieces] of [[few, 10], [many, 1000]] as const) {
    expect(drawn(w, p, PANEL)).toEqual(rows([[0, DRAW_TEXTURED, pieces, plank, 0, 3], [0, DRAW_TEXTURED | DRAW_TWO_SIDED | DRAW_CUTOUT, pieces, lattice, 3, 3]]));
    expect([p.drawCount, p.dropped]).toEqual([2, 0]);
  }
  expect(many.p.triangles - few.p.triangles).toBe(990 * 2);
  // The picture is laid a metre wide on a piece two metres wide. The mesh says so, the packet need not, and the row is drawn.
  expect(few.w.manifest.meshes[few.w.mesh(PANEL)]!.uv).toEqual([0, 0, 2, 2]);
  expect(few.w.raster.pickKind.filter((kind) => kind === PICK_STRUCTURE).length).toBeGreaterThan(600);
});

test("a body that steps back to a level whose surface has not come keeps its materials: the finer level is drawn until it has", () => {
  const w = sceneWorld();
  // The surface of the tube's second level is asked for and does not come until it is let through.
  const surface = w.manifest.meshes.reduce((sum, m) => sum + m.levels.length, 0) + w.scene.assets.residency.slot(w.mesh(TUBE), 1);
  const held: AssetRequest[] = [];
  const ask = w.port.request.bind(w.port);
  w.port.request = (r) => (r.slot === surface ? void held.push(r) : ask(r));
  const body = w.place(TUBE, 32, 23, { colors: [8, 7, 14, 6] });
  let p = w.frame();
  for (let f = 0; f < 5; f++) p = w.frame();
  const [hide, horn] = [material(w, "test:tube/hide"), material(w, "test:tube/horn")];
  const flags = BODY | DRAW_TEXTURED;
  const finest = rows([[0, flags, 1, hide, 0, 1152], [0, flags | DRAW_TWO_SIDED, 1, horn, 1152, 384]]);
  expect(drawn(w, p, TUBE)).toEqual(finest);
  // Eight metres off the second level is wanted. The card has it, flat, from the boot pack.
  w.remote.z[body] = 28;
  for (let f = 0; f < 5; f++) expect(drawn(w, w.frame(), TUBE)).toEqual(finest);
  expect(held.length).toBe(1);
  w.port.request = ask;
  ask(held[0]!);
  for (let f = 0; f < 3; f++) p = w.frame();
  expect(drawn(w, p, TUBE)).toEqual(rows([[1, flags, 1, hide, 0, 288], [1, flags | DRAW_TWO_SIDED, 1, horn, 288, 96]]));
});

test("a body the frame has no bones to pose is drawn on one bone in the pose it stands in, with its materials", () => {
  // Six bodies of two bones each, and bones for ten: the nearest two are posed, and the rest stand in the tube's still pose,
  // which takes two bones of the frame's and is the pose it was made in.
  const at = [[32, 22.5], [31, 23], [33, 23.4], [30, 23.8], [34, 24.2], [32, 24.6]] as const;
  const w = sceneWorld({}, { bones: 10 });
  at.forEach(([x, z]) => w.place(TUBE, x, z, { colors: [8, 7, 14, 6] }));
  let p = w.frame();
  for (let f = 0; f < 4; f++) p = w.frame();
  const [hide, horn] = [material(w, "test:tube/hide"), material(w, "test:tube/horn")];
  const flags = BODY | DRAW_TEXTURED;
  expect(drawn(w, p, TUBE)).toEqual(rows([
    [0, flags, 2, hide, 0, 1152], [0, flags | DRAW_TWO_SIDED, 2, horn, 1152, 384],
    [0, flags | DRAW_ONE_BONE, 4, hide, 0, 1152], [0, flags | DRAW_ONE_BONE | DRAW_TWO_SIDED, 4, horn, 1152, 384],
  ]));
  expect([p.boneCount, w.scene.characters.posed, p.dropped]).toEqual([10, 2, 0]);
  const bodies = w.raster.color.slice();
  const ids = w.raster.pickId.slice();

  // The four are drawn as the tube standing on no bones is, where they stand.
  const posts = sceneWorld();
  at.forEach(([x, z], k) => posts.place(k < 2 ? TUBE : POST, x, z, { colors: [8, 7, 14, 6] }));
  for (let f = 0; f < 5; f++) posts.frame();
  let [same, other] = [0, 0];
  for (let i = 0; i < W * H; i++) {
    if (ids[i]! < 102 && posts.raster.pickId[i]! < 102) continue;
    if (ids[i] === posts.raster.pickId[i] && [0, 1, 2].every((c) => Math.abs(bodies[i * 4 + c]! - posts.raster.color[i * 4 + c]!) <= 1)) same++;
    else other++;
  }
  expect([same > 600, other]).toEqual([true, 0]);
});

test("a survivor's acts are asked for from the second frame, and a carried hatchet takes its clip once they come", () => {
  const w = sceneWorld({ latencyMs: 40, bytesPerSecond: 1e6 });
  w.place("core:survivor", 32, 24, { held: "core:hatchet" });
  const { assets, characters } = w.scene;
  const act = assets.table.skeletons.get(ACT_GROUP)!;
  const asked: number[] = [];
  const want = assets.wantClips.bind(assets);
  let frame = 0;
  assets.wantClips = (c) => (c === act && asked.push(frame), want(c));
  for (; frame < 2; frame++) w.frame(100, false);
  expect([asked, characters.anim.toolCarry]).toEqual([[1], null]);
  for (; frame < 30 && !characters.anim.toolCarry; frame++) w.frame(100, false);
  expect(characters.anim.toolCarry?.id).toBe("human/tool_carry");
});

test("a thing's textures are wanted as wide as its size and its distance show them", () => {
  // Pictures 256 pixels across, on a view 720 pixels high. A grown body 8 m off shows its material 112 pixels wide,
  // and wants the 128. Newly born it is a quarter the size, and the 64 will do. The post beside it is the tube at its
  // modelled size, and what is in a hand is as far off as its body.
  const top = (place: (w: World) => void): number[] => {
    const w = sceneWorld({}, {}, sceneSet(256));
    w.scene.viewHeight = 720;
    place(w);
    for (let f = 0; f < 12; f++) w.frame(100, false);
    expect(w.scene.assets.residency.flying).toBe(0);
    return ["test:tube/base", "test:tube/mask", "test:tube/normal", `${PANEL}/base`].map((id) => w.card.textures.get(w.manifest.textures!.findIndex((t) => t.id === id))?.top ?? 0);
  };
  const young = (w: World, n: number): void => void ([w.remote.span[n], w.remote.grown[n]] = [1000, 2000]);
  expect(top((w) => w.place(TUBE, 32, 28))).toEqual([128, 128, 128, 0]);
  expect(top((w) => young(w, w.place(TUBE, 32, 28)))).toEqual([64, 64, 64, 0]);
  expect(top((w) => w.place(POST, 32, 28))).toEqual([128, 128, 128, 0]);
  expect(top((w) => w.place(POST, 32, 23.5))).toEqual([256, 256, 256, 0]);
  // A club's picture is 0.6 m of it, so a survivor 3 m off shows it 95 pixels wide. It was authored at 64.
  expect(top((w) => w.place("core:survivor", 32, 23, { held: CLUB }))).toEqual([0, 0, 0, 64]);
});

/**
 * Three hundred frames of one of everything the scene draws, on low poly, with `saddled` the nearest and the farthest
 * tube wearing the tube's saddle: their hash, what they drew and uploaded, and what the network was asked for.
 */
function lowPoly(saddled: boolean) {
  // The chunk ahead and to the right is past the near node field, and holds trees and palms placed from the map.
  const wood = (hf: Heightfield, reg: Registry): FarNodeSource => {
    const dims = hf.dims;
    const kinds = ["core:tree", "core:palm"].map((id) => reg.index.get(id)!);
    const nodes = scatterNodes(dims, hf, 7, 24, nodeForms(reg), (x, z) => (x >= CHUNK_SIZE && z >= CHUNK_SIZE ? kinds : null));
    return { nodes, held: (chunk) => chunk !== 3, gone: () => undefined, changes: new NodeChanges(dims) };
  };
  const w = sceneWorld({ latencyMs: 40, bytesPerSecond: 150e3, loss: 0.7, seed: 1 }, tierOf("lowpoly"), undefined, wood);
  const { scene, cam, remote, structs, nodes, kind } = w;
  w.hf.seaLevel = -0.5;
  // One of everything the scene draws: pieces in two chunks, nodes near and far, bodies of both kinds, one young, one
  // riding, things in hands, a rigid creature, an arrow where it landed, the viewer's own body, beams, a ghost, falling
  // pieces and loose things.
  for (let i = 0; i < 10; i++) structs.add(kind(PANEL), 22 + i * 2, 0, 34, 0, 0, 1);
  for (let i = 0; i < 6; i++) structs.add(kind(i % 2 ? "core:wall" : "core:foundation"), 58 + i * 3, 1.5, 40, 16384 * i, 0, 1);
  // Nodes stand on their base, each at a size of its kind and turned.
  for (let i = 0; i < 4; i++) nodes.add(w.form(i % 2 ? "core:tree" : "core:rock", i * 5), 20 + i * 9, 0, 46, i * 9000, 0, 1);
  for (let i = 0; i < 8; i++) w.place(TUBE, 24 + i * 2.5, 23 + i * 5, { colors: [8, 7, 14, 6], yaw: i, saddle: saddled && (i === 0 || i === 7) ? TUBE_SADDLE : undefined });
  [remote.span[3], remote.grown[3]] = [1000, 800];
  w.place("core:survivor", 30, 24, { held: CLUB });
  const looked = w.place("core:survivor", 33, 27, { held: "core:hatchet", colors: [3, 4, 5] });
  remote.hasLook[looked] = 1;
  remote.seat[w.place("core:survivor", 36, 30)] = remote.id[0]! + 1;
  w.place("core:grazer", 28, 31);
  w.place(POST, 34, 29);
  remote.anim[w.place("core:arrow_stuck", 31, 22)] = 9 << 12;
  const own: OwnBody = { kind: kind("core:survivor"), x: 32, y: 0, z: 19, yaw: 0, state: new AnimState(), tick: 0, firstPerson: false, colors: new Uint8Array(6), look: null, gear: Uint16Array.of(kind(CLUB), 0, 0, 0, 0, 0), id: 7 };
  scene.own = own;
  scene.beams.push(40, 0, 50, 70, 0, 60);
  Object.assign(scene.ghost, { kind: kind(PANEL), x: 31, y: 0, z: 25, color: 9 });
  const falling = (scene.falling = new Falling(w.reg.halfY, () => 0));
  falling.count = 2;
  [falling.kind[0], falling.x[0], falling.y[0], falling.z[0], falling.kind[1], falling.x[1], falling.y[1], falling.z[1]] = [kind(PANEL), 29, 2, 28, kind("core:wall"), 35, 3, 29];
  scene.things = [{ mesh: w.mesh(TUBE), x: 26, y: 0, z: 36, level: -1 }, { mesh: w.mesh("core:crate"), x: 38, y: 0.5, z: 33, level: -1 }];

  let hash = 0;
  let [draws, rigid, uploads] = [0, 0, 0];
  const worn: number[] = [];
  for (let f = 0; f < 300; f++) {
    cam.yaw = Math.sin(f / 40) * 0.7;
    cam.z = 20 + f / 30;
    cam.pitch = -0.1 + Math.cos(f / 25) * 0.1;
    remote.tick = own.tick = f / 2;
    scene.hour = 6 + f / 30;
    own.firstPerson = f >= 150;
    // A piece is added, and later the frame has bones for few of the bodies and the poses the rest stand in.
    if (f === 100) structs.add(kind(PANEL), 42, 0, 34, 0, 0, 1);
    if (f === 200) scene.assets.tier = { ...tierOf("lowpoly"), bones: 70 };
    const p = w.frame(1000 / 60, false);
    hash = hashPacket(p, hash);
    draws += p.drawCount;
    uploads += p.assetUploads.length;
    for (const d of w.draws(p, `${TUBE_SADDLE}/worn`)) worn[p.drawLod[d]!] = (worn[p.drawLod[d]!] ?? 0) + p.drawInstances[d]!;
    for (let d = 0; d < p.drawCount; d++) {
      expect(textured(p, d)).toBe(false);
      if ((p.drawFlags[d]! & DRAW_ONE_BONE) !== 0) rigid++;
    }
    expect([p.texUploads.length, p.texDrops.length, p.assetUploads.filter((u) => u.of !== undefined).length, p.skipped, p.dropped]).toEqual([0, 0, 0, 0, 0]);
  }
  return { hash, draws, rigid, uploads, worn, log: w.port.log, texLedger: scene.assets.residency.texLedger };
}

test("low poly asks for no surface and no texture, draws nothing with a material, and its packets are what they were", () => {
  const { hash, draws, rigid, uploads, log, texLedger, worn } = lowPoly(false);
  // It asked the network for the survivors' acts alone: the post is drawn at the tier's finest level, which the boot file holds.
  expect(log.filter((line) => !line.includes(` ask ${log[0]!.split(" ")[2]} `))).toEqual([]);
  // The far wood is about a draw a frame, every mesh of a tile in one, and the pulled draws' three levels are uploads in
  // place of the palm's last level.
  expect([draws, rigid, uploads, texLedger, worn]).toEqual([7514, 108, 21, 0, []]);
  // Taken from the scene as it was before it drew anything with a material. A change here changes what low poly draws.
  // It was 3323304581 before the dodo's grey box joined the pack, which numbers the meshes after it one on, 289722570
  // before the palette was refitted and the horn's flat colour became 177, and 3173910610 until a loose thing's up
  // turned from down to up: negating that column of its bone gives that hash again. It was 57387346 until draw flags took
  // 16 bits each, and hashed a byte each it was that still; then 2089007614 until the nodes here were turned and sized,
  // stood on their bases and were drawn sized, and seven more kinds' grey boxes numbered the meshes after the tree's on;
  // then 1755989135 until three more kinds' grey boxes did the same, and 3019125801 until the dodo was drawn as its
  // model, so that its grey box left this pack. It was 946480213 until low poly's sun stood where the lit tiers' does
  // and the far wood was drawn (D260): the sun alone gives 1662333099, and less the far wood's draws, buffers and the
  // palm's level, every frame is as with the sun alone but for the first frame's level uploads, where the tree's comes
  // first, since the far wood draws it before the near store does. It was 133088346 until the trees grew at the art's sizes:
  // the palm from 0.85 to 1.15 of its model, not 0.8 to 1.25 (with the tree at 0.85 to 1.2 as well, 1199806411); the elder
  // oak a kind of its own, whose grey box numbers the meshes after it on (3610121629); and the common tree a young oak from
  // 0.4 to 0.75, at which the far wood is two draws fewer over the 300 frames. It was 3057706620 until the limestone grew
  // at 0.8 to 1.25 of its models, not 0.6 to 1.5: the two rocks here are the first of its six at the first and the eleventh
  // of its sizes, drawn as the kind's grey box in this pack. Its variants and its footing alone leave it as it was. It was
  // 1700240194 until far nodes were drawn as rows of an atlas, every mesh of a tile in one draw (DRAW_PULLED), each
  // instance naming its row: the far wood's draws, its instances' bytes and order, and the levels uploaded moved, the
  // palm's last level for the pulled draws' three. The hand-over band (hand.ts) alone leaves it as it was: every node
  // here stands within 152 m, and with the band past the near field it is this again. It was 4087841682 until the common
  // tree grew at 0.85 to 1.15 of its models, not 0.4 to 0.75, and the 300 frames took two draws more: the sizes alone give
  // it, and its four young variants and the elders' boxes alone leave it as it was. It was 3734161494 until the pack held
  // four meshes more, numbered after or among the others: the wooden club, the slingshot and its stone (2299377612 with
  // those alone) and the grey box of feces lying (3294409758 with that alone). The draws, the triangles and the uploads
  // are as they were. It was 4244515908 until Miami's ruin blocks took mesh numbers of their own, then 1069497684 until
  // the pack held the mortar and pestle's grey box (content/items/stations.ts); without it and sparkpowder it is that again.
  // It was 543691550 until the pack held the smoke and poison clouds' boxes, which are never drawn (render/clouds.ts draws
  // a cloud as puffs); without the two grenades, their clouds and the poison's buff (content/items/explosives.ts) it is that again.
  // It was 828002586 until Miami's third round of ruins added 160 static box definitions, which take mesh numbers before
  // the grey boxes'; the draws, triangles and uploads are as they were.
  // It was 3699520576 until the pack held the obelisk's and its terminal's grey boxes (content/terminals.ts); without them,
  // and the proving ground's obelisk, it is that again.
  // It was 1227352852 until the sloped statics' grey boxes (content/slopes.ts) took mesh numbers; without them it is that again.
  // It was 3382680890 until San Francisco's 8 m solid (zmass8, content/ruins.ts) added eight static boxes the same way.
  // It was 3260333166 until the pack held the sleeping bag's and the bunk bed's grey boxes; without those two it is that again.
  // It was 3479987675 until the pteranodon's grey box (content/creatures/pteranodon.ts) took a mesh number; without the
  // pteranodon and its beach entry it is that again.
  // It was 1901866876 until the sign letters' grey boxes (content/lettering.ts) and the oil rock's, crystal's, obsidian
  // rock's and clam's (content/items/nodes.ts) took mesh numbers: 1076386992 with the letters alone, 2385450423 with the
  // nodes alone (the eleven the proving ground lists do not move it).
  // It was 1918661154 until the smithy's and the fabricator's grey boxes (content/items/stations.ts, S2) took mesh numbers;
  // without the two stations, their pieces and polymer's and electronics' recipes it is that again.
  // It was 11868317 until the vehicles' three road pieces' grey boxes (content/vehicles/roads.ts) numbered the meshes after them on; without the roads it is that again.
  // It was 802027835 until the preserving bin's grey box (content/items/stations.ts, S3) numbered the meshes after it on;
  // without the bin, its lit kind, its piece and its engram it is that again.
  // It was 4019050983 until the refining forge's grey boxes (content/items/stations.ts, S1) took mesh numbers; without the
  // forge, its item and engram and the two recipes fired at it it is that again.
  // It was 1588438482 until the ruins' sloped parts (content/ruins.ts, round five's flights, ramps, pitched roofs and
  // fallen plates) took mesh numbers; without them it is that again.
  // It was 1425549560 until the street wrecks' kinds (content/vehicles/wrecks.ts) took mesh numbers; without them it is that again.
  // It was 3505982741 until the pteranodon was drawn on its own art in place of its grey box; with its mesh a box again it is that again.
  // It was 818617635 until clips were stored to 0.025 degrees (pack version 5): only the bone rows moved.
  // It was 1504947198 (and 7,900 draws) until chunks were drawn by 16 m cell: a chunk's instances are uploaded in the
  // order of their cells, and the pieces' and nodes' draws whose cells are out of view are left out. Each of the 300
  // frames draws the picture it did.
  // It was 3243977566, with 7,613 draws of which 767 were on one bone, until bodies were thinned by distance: loose things
  // and the dead take their bones before the living (the order of the rows); a body left on one bone stands in a pose,
  // whose bones the frame keeps for it and whose first bone its draw's offset names, in a draw after the rest (the order
  // of draws); and from frame 200 the frame has 66 bones, not 40, as few as leaves bones for those poses and drops
  // nothing. It has 70 since a survivor has 30 bones, not 28: the same bodies are posed and the same stand in. Every body here is near enough to be posed every frame: posing all of them every frame gives this hash too.
  // It was 4216232697 until a see-through draw made ahead of opaque ones went after them, the rest as made: in each of the
  // 300 frames the sea's draw stood ahead of two opaque ones. It was 1980140685 until nodes were scattered by their chunks'
  // frame keys (shared/coords.ts), which moves every tree, rock and bush; with the chunk's number in the key's place it is
  // that again.
  // It was 3496737782 until the four native road bridge slabs added meshes ahead of the test meshes. Only drawMesh,
  // drawSlot and assetUploads' mesh/slot indices rise by four; all other packet bytes and rendered pixels are identical.
  // It was 4205793695 until the sea was made ahead of the statics, the first of the see-through draws, which go as made:
  // its tiles take the first of the frame's transient instances and its draw goes after the opaque ones all the same.
  // It was 366790760 until the harbours' wrecks added thirty stand-in meshes ahead of the test meshes, as the bridge slabs did.
  // It was 1616556435 until the frozen human packs had the fingertips' two bones: a posed survivor's rows are 30, not 28,
  // and the frame's 70 bones pose and stand in the bodies its 66 did. The draws, triangles and uploads are as they were.
  // It was 3788414068 until the ruins' facade modules and breaks (content/ruins.ts) added their grey meshes ahead of the
  // test meshes; without them it is that again. It was 1115872953 until the street furniture (content/street.ts) added
  // its grey meshes ahead of them; without those it is that again. It was 374367094 until a static's vertices said
  // their corner of their face and its outer borders in the byte a body's bone has (world-surfaces.ts ownVertex): only
  // the uploads' vertex bytes moved, and low poly reads none of them. It was 1589639950 until the door-to-curb kit and
  // the street's walks, curbs and drains, the ruins' broken wall tops, rubble, leaning pieces and vines and the broken
  // parapets of whole tops (content/ruins.ts) added their grey meshes; without them it is that again. It was 3316382992
  // until the far wood was drawn after the near store, which its draws may be hidden behind, and an opaque step's draws
  // went nearest first.
  // The eight tanker salvage meshes shift the mesh indices used by this fixture. It was 1887476422 until the street's
  // new signs (one way, do not enter, no parking, the speed limits, crossing, dead end and a bare post, content/street.ts)
  // added their grey meshes; without those it is that again. It was 2381528838 until a tall building's cornice added its
  // grey mesh; without it it is that again.
  // It was 1469328006 before the parked trailer moved the mesh indices.
  // The obelisk meshes move the handles again.
  // It was 2537772709 until the street's working lamp (content/street.ts `lamp_lit`) added its grey mesh; without it
  // it is that again. It was 2546408971 until a tower's plant floor, screen, open storey's shade and hanging slab added
  // theirs; without them it is that again. It was 946739524 until the street's speed limits 25, 35 and 45, pay stations
  // and crosswalk bars added theirs; without them it is that again. It was 3461533038 until the yield sign and its bent
  // form added theirs; without them it is that again. It was 44264498 until a low roofline's attic and raised parapet,
  // the street list's bare balcony bay and cut shop fronts, and the ruins' ivy, moss and vines of uneven strands and the
  // plants' vine meshes added theirs; without them it is that again. It was 806818637 until a tall building's cladding,
  // a plant room's louvres and the footed shrub's shape added theirs; without them it is that again. It was 2113431422
  // until the view was measured along the ground (Scene.alongGround): low poly's fog ends a little farther off with the
  // camera up; with the view as a distance from the eye it is that again. It was 48987352 until the street corners' curb
  // returns (content/curbs.ts) added their grey meshes; without them it is that again. It was 2365985713 until a
  // marina's dock kit (content/docks.ts) and the soul balls and their flash (tools/pack/balls.ts) added their grey
  // meshes (3112871861 with the docks alone, 3364631049 with the balls alone); without them it is that again.
  // It was 3725999613 until the supply drop's capsule (content/core.ts) moved the kinds' numbers.
  // It was 3401682789 until the things blocked out (content/items/blockouts.ts) and their box moved them again.
  // It was 2788795000 until the bent street sections (content/bends.ts) added their grey meshes (554916778 with those
  // and without the capsule and the things blocked out). It was 2690609907 until a sinking walk's slopes
  // (content/bends.ts) added their kinds after them; without those it is that again.
  // It was 2681943990 until the finishes of materials made from recipes (content/ruins.ts) added their kinds.
  // And 927678146 until render in rose and mint and stucco in limestone added theirs, and 1143400506 until a shed's
  // sheet in limestone, mint and clay and its monitor's seam. It was 2280214352 until the skate park's kicker, rail and
  // ledge (content/skate-park.ts) added their grey meshes, 3630105137 until the two parked Concept 003 meshes shifted
  // handles, 1615357347 until the city's broken forms (content/breaks) added theirs, and 563689127 until the wrecks'
  // stripped forms (content/vehicles/salvage.ts) added theirs. It was 3091927605 until every body's shell and the nine
  // bodies' stripped looks that only salvage leaves (content/vehicles/wrecks.ts SALVAGED_LOOKS) added their meshes.
  // The launcher and its effects add mesh handles after the salvaged bodies.
  // It was 2832364003 until the kinds drawn as nothing lost the grey meshes nothing drew (shared/content/slots.ts): the
  // 216 collision pieces under bent kerbs (content/bends.ts) and the Tide Eye's three (content/terminals.ts), which
  // numbers the meshes after them that many back. With the 43 of the orb's shell as well it had been 3115831847.
  // It was 1909060155 until the building pieces past the first nine (content/building.ts) and the triangle slot's mark added theirs (3190097451 with them and without the orb).
  // It was 1436136949 until the map events' two crates (content/core.ts) moved the kinds' numbers after them.
  // It was 1377212791 until the UFO's core (content/core.ts) took its own mesh for the box.
  // Tek and the screen props shift the mesh indices in both packets.
  // It was 2684164804 until the laid fallen front (content/ruins.ts front12) and the three more billboards with their bare
  // forms (content/street.ts BOARDS) numbered the meshes after them on.
  // It was 763957391 until the tall and the grand billboard and their bare forms did the same.
  // Boat wreck kinds renumber the meshes. Distant loose items now use their coarser levels.
  // It was 2041450253 until the Tek Generator's, the teleporter's, the tek shield's and the turrets' meshes took numbers.
  // It was 4048830402 until the teleporter's pad took one shape for both kinds and its own two meshes.
  // The six collection kits renumber the meshes in these two packets.
  // It was 159420059 until the muzzle flash and the flare (tools/pack/muzzle.ts) took mesh numbers.
  // It was 3244443286 until the cube that stood in for a flash and a blast gave up its number: with it back, it is that again.
  // It was 1216111274 until the beds were walked on frames and posts of their own and drawn as their box (content/building.ts):
  // the sleeping bag's coarsest level is its walked pad; drawn as its box at every level it is that again.
  // It was 3456922267 until the uplink's dish, desk and terminal (content/items/uplink.ts) took mesh numbers before the sports
  // balls; without them it is that again. It was 1573146138 until the wall TV (content/items/tv.ts) took its kinds.
  // The Grayzer driveway adds one mesh and three level slots. Leaving it out restores 2776243960.
  // The two death lights drop a mesh upload and skip the 40 frames with both caches out of sight.
  // The beaver dam and Tek machines shift mesh and slot numbers in both packets.
  expect(hash).toBe(1827260580);

  // The same scene with a saddle on the nearest and the farthest tube (FL5). Each is drawn on its tube's bones, rigid with
  // it when the frame has no bones to pose it, at its tube's level or, where the tube is drawn coarser, at the coarsest of
  // its own two: low poly draws nothing finer than a mesh's second level. Its one draw where it is seen is all that is
  // new, with its level's one upload; the network is asked for nothing more, as the boot file holds both its levels. The
  // pin moved only for this: without the saddles it is the hash above.
  const saddled = lowPoly(true);
  expect(saddled.log).toEqual(log);
  expect([saddled.draws - draws, saddled.rigid - rigid, saddled.uploads - uploads, saddled.texLedger, saddled.worn[0] ?? 0, saddled.worn[1]]).toEqual([273, 71, 1, 0, 0, 273]);
  // It was 1277817829 until the sign letters' and the four resource nodes' grey boxes took mesh numbers, as above:
  // 1675711496 with the letters alone, 3184345957 with the nodes alone.
  // It was 295710133 until the smithy's and the fabricator's grey boxes (S2), as above; without them it is that again.
  // It was 738198866 until the vehicles' three road pieces' grey boxes (content/vehicles/roads.ts) numbered the meshes after them on; without the roads it is that again.
  // It was 850823663 until the preserving bin's grey box (S3), as above; without the bin it is that again.
  // It was 1344453007 until the refining forge's grey boxes (S1), as above; without the forge it is that again.
  // It was 1941699530 until the ruins' sloped parts, as above; without them it is that again.
  // It was 2182034391 until the street wrecks' kinds, as above; without them it is that again.
  // It was 1893532195 until the pteranodon was drawn on its own art, as above.
  // It was 3121847286 until clips were stored to 0.025 degrees, as above, and 359459847 until chunks were drawn by cell.
  // It was 1443514794, with 97 more draws on one bone, until bodies without bones stood in a pose, as above, and
  // 2400700468 until the sea's draw went after the opaque ones, as above, and 3112331256 until nodes were scattered by
  // their chunks' frame keys, as above.
  // It was 2005316451 until the road bridge meshes changed those same indices, as above, and 207021915 until the sea was
  // made ahead of the statics, as above, and 3258779310 until the harbours' wrecks' meshes, as above, and 3199521479
  // until a survivor had 30 bones, as above, and 3920878120 until the ruins' facade modules and breaks, as above.
  // It was 2430603422 until the street furniture's grey meshes; without them it is that again. It was 3628556772 until
  // a static's vertices said their faces' corners and outer borders, as the hash above, and 2281949996 until the ruins'
  // kit, street pieces, broken tops, rubble, leaning pieces, vines and broken parapets, as above, and 1004296491 until
  // the far wood was drawn after the near store and opaque draws went nearest first, as above, 3205222107 until the
  // street's new signs, as above, and 1872585659 until a tall building's cornice, as above.
  // It was 1672489163 before the trailer, as above, 1576802991 until the street's working lamp, as above, and
  // 1144228197 until a tower's tops, as above, and 397096185 until the street's pay stations, crosswalks and three
  // speed limits, as above, 102222647 until the yield signs, as above, and 2142902571 until a low roofline's, the street
  // list's and the ivy, as above, and 1161881608 until the cladding, the plant room's louvres and the shrub's shape,
  // and 1911735803 until the view was measured along the ground, as above, and 801807325 until the curb returns, as above,
  // and 307392466 until a marina's dock kit and the soul balls' meshes, as above (3681705146 with the docks alone,
  // 2882051178 with the balls alone).
  // And 3143791074 until the supply drop's capsule.
  // And 2064018380 until the things blocked out and their box.
  // And 3496432371 until the bent street sections, as above (1784790367 with those alone), and 1840630290 until a
  // sinking walk's slopes, as above.
  // And 2416789718 until the finishes of materials made from recipes, as above.
  // And 3120527 until the three finishes above, 1760943328 until the shed's, 2591537817 until the skate park's,
  // 1800001343 until the two parked Concept 003 meshes, 4134447771 until the city's broken forms, 2206766379
  // until the wrecks' stripped forms, and 3892484967 until the shells and the looks only salvage leaves, as above.
  // And 2924218475 until the kinds drawn as nothing lost their grey meshes, as above (3330468365 with the orb's shell's).
  // And 1982246606 until the building pieces, as above (1220435809 with them and without the orb).
  // And 2246990923 until the map events' two crates, and 3436127037 until the UFO's core took its own mesh, as above.
  // And 3617411346 until the laid fallen front and the billboards' other sizes, as above.
  // And 3606419820 until the tall and the grand billboard, as above.
  // The saddled scene uses the same wreck kinds and distance-based loose item levels.
  // And 3741717295 until the devices' meshes, as above.
  // And 1056611150 until the pad's shape and meshes, as above.
  // And 1715220333 until the muzzle flash and the flare, as above.
  // And 4115179552 until the cube gave up its number, as above.
  // And 1220954812 until the beds' walked frames, as above.
  // And 3544498693 until the uplink's kinds, and 769416338 until the wall TV's, as above.
  // The same driveway shifts the saddled scene's mesh and slot numbers. Without it this is 217396011.
  expect(saddled.hash).toBe(423053803);
});

test("a sized draw at the size a mesh was made draws as it always did, flat and with materials; at another size it is that much larger", () => {
  /** Pieces turned several ways, drawn again as sized draws whose instances carry `size`, and what the rasterizer made of each. */
  const pictures = (tier: Partial<Tier>, size: number): [Uint8ClampedArray, Uint8ClampedArray, number] => {
    const [plain, sized] = [sceneWorld({}, tier), sceneWorld({}, tier)];
    for (const w of [plain, sized]) for (let i = 0; i < 3; i++) w.structs.add(w.kind(PANEL), 30 + i * 2, 0, 26, FACING + i * 7000, 0, 1);
    let flagged = 0;
    for (let f = 0; f < 8; f++) {
      plain.frame();
      const p = sized.frame(100, false);
      for (const u of p.uploads) for (let i = 0; i * INSTANCE_BYTES < u.data.length; i++) u.data[i * INSTANCE_BYTES + 14 + SIZE_REGION] = size;
      for (let d = 0; d < p.drawCount; d++) {
        if (p.drawBuffer[d] === TRANSIENT_BUFFER || (p.drawFlags[d]! & DRAW_SKINNED) !== 0) continue;
        p.drawFlags[d]! |= DRAW_SIZED;
        flagged++;
      }
      sized.raster.render(p);
    }
    expect(flagged).toBeGreaterThanOrEqual(8);
    const covered = (w: World): number => w.raster.pickKind.filter((k) => k === PICK_STRUCTURE).length;
    expect(covered(plain)).toBeGreaterThan(600);
    return [plain.raster.color, sized.raster.color, covered(sized) / covered(plain)];
  };
  for (const tier of [{}, tierOf("lowpoly")]) {
    const [plain, same] = pictures(tier, SIZE_UNITS);
    expect(same).toEqual(plain);
    const [, larger, grown] = pictures(tier, SIZE_UNITS * 1.5);
    expect(larger).not.toEqual(plain);
    expect(grown).toBeGreaterThan(1.5);
  }
});

test("a body is drawn at every level its mesh has, eight of them as well as five", () => {
  // The tube made flat with eight levels, the coarsest a long way from the finest.
  const tube = tubeMesh();
  const lods = Array.from({ length: 8 }, (_, l): SourceLod => {
    const { positions, colors, indices, bones } = tube.lods[Math.min(l, 2)]!;
    return { positions, colors, indices, bones, error: l === 0 ? undefined : 0.01 * 2 ** l };
  });
  const pack = parsePack(buildPack([{ id: TUBE, skeleton: TUBE, rig: TUBE, lods }], defaultPalette(), tubeClips(), [TUBE_RIG]));
  const reg = sceneRegistry();
  const dims = { chunksX: 2, chunksZ: 2 };
  const hf = new Heightfield(dims, TERRAIN_CELL, -32, 1 / 256);
  const structs = new StructureStore(dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts);
  const scene = new Scene({ dims, hf, structs }, reg, pack);
  const cam = new Camera();
  const remote = new RemoteSample();
  [remote.count, remote.id[0], remote.kind[0], remote.x[0], remote.y[0], remote.z[0], remote.flags[0]] = [1, 100, reg.index.get(TUBE)!, 0, 0, 0, 1];
  const level = (far: number): number => {
    [cam.x, cam.z] = [0, -far];
    const p = scene.build(cam, remote);
    return p.drawLod[[...Array(p.drawCount).keys()].find((d) => p.drawMesh[d] === pack.meshIndex.get(TUBE))!]!;
  };
  expect([level(3), level(5000)]).toEqual([0, 7]);
});

test("a loose thing is turned, not mirrored: its bone takes +Y up and keeps the handedness of the model", () => {
  const w = sceneWorld();
  const p = w.scene.packet;
  for (const [dx, dy, dz] of [[0, 0, 1], [0.6, 0, 0.8], [0, 0.6, 0.8], [0.48, -0.6, -0.64]] as const) {
    p.beginFrame();
    w.scene.characters.begin();
    expect(w.scene.characters.loose(p, w.mesh(PANEL), 0, 0, 0, dx, dy, dz, 1)).toBe(true);
    const b = p.bones;
    const det = b[0]! * (b[5]! * b[10]! - b[6]! * b[9]!) - b[1]! * (b[4]! * b[10]! - b[6]! * b[8]!) + b[2]! * (b[4]! * b[9]! - b[5]! * b[8]!);
    expect([det, b[5]! > 0]).toEqual([expect.closeTo(1, 6), true]);
  }
});
