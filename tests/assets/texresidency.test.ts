// The asset library streaming surfaces and textures: a body is drawn with its materials only when the card holds all
// that takes, textures climb a step at a time within their share of the card, and low poly asks for none of it.
import { expect, test } from "bun:test";
import { FAIL_NET, FAIL_PICTURE, type AssetArrival } from "../../client/core/assets/port.ts";
import { SMALL_PART, FIRST, IN_FLIGHT_HELD, OVERFLOW, SMALL_LANES_HELD } from "../../client/core/assets/residency.ts";
import { inspectMesh, inspectTexture, type LevelInspection, type TextureInspection } from "../../client/core/assets/inspect.ts";
import { forTouch, tierOf, type Tier } from "../../client/core/assets/tiers.ts";
import { ROAD_MATERIAL, SURFACE_NAMES, surfaceMaterial } from "../../content/surfaces.ts";
import { FramePacket } from "../../client/core/render/packet.ts";
import { MANIFEST_VERSION, parseManifest, type Manifest, type ManifestLevel, type ManifestMesh } from "../../shared/pack/manifest.ts";
import { SKIN_BYTES, SURFACE_BYTES, VERTEX_BYTES, parsePack, type PackHeader, type PackMaterial } from "../../shared/pack/pack.ts";
import { TEXTURE_FORMATS, TEXTURE_HEADER_BYTES, TEXTURE_MAGIC, TEXTURE_VERSION, blockOf, pictureBytes, stepBytes, stepOf, textureBytes, topIn, type TextureFormat, type TextureRole } from "../../shared/pack/texture.ts";
import { Rng } from "../../shared/rng.ts";
import { astcBlock } from "../../tools/pack/encode.ts";
import { partHash } from "../../tools/pack/manifest.ts";
import { bootManifest, splitPack, writePages, type SplitFile } from "../../tools/pack/split.ts";
import { writeTextureFile } from "../../tools/pack/texture.ts";
import { PackBlob } from "../../tools/pack/write.ts";
import type { NetOptions } from "../fixtures/assetnet.ts";
import { assetWorld, type Thing } from "../fixtures/assetworld.ts";
import { tubePack } from "../fixtures/textured.ts";

type Set = { files: SplitFile[]; manifest: Manifest };

/** Bytes that mean nothing, the same for the same seed. */
function noise(bytes: number, rng: Rng): Uint8Array {
  const words = new Uint32Array((bytes + 3) >> 2);
  for (let i = 0; i < words.length; i++) words[i] = rng.u32();
  return new Uint8Array(words.buffer, 0, bytes);
}

const LEVELS = 3;
/** The textures of a body: its hide's base colour, normal, packed map and two masks, and its horn's base colour. */
const MAPS = 6;
const [BASE, NORMAL, MRO, MASK, MASK2, HORN] = [0, 1, 2, 3, 4, 5];

/**
 * A set listed by hand, its bytes noise. Each body has three levels: two with a surface and a skin, in the mesh file,
 * and a flat one in the boot file. It is drawn in two sections. Its hide has every map, `top` pixels across, with the
 * packed map and the masks authored a step under. Its horn has a base colour and nothing else.
 */
function texturedSet(bodies: number, top: number, formats: readonly TextureFormat[] = ["bc"], verts = 7000): Set {
  const rng = new Rng(5);
  const boot = new PackBlob();
  const header: PackHeader = { paletteOffset: boot.append(new Uint8Array(1024)), meshes: [], rigs: [], clips: [] };
  const manifest: Manifest = { version: MANIFEST_VERSION, files: [], boot: 0, clipHash: 0, meshes: [], materials: [], textures: [] };
  const stream: Uint8Array[] = [];
  let streamed = 0;
  for (let i = 0; i < bodies; i++) {
    const mesh: ManifestMesh = { id: `t:body_${i}`, center: [0, 1, 0], half: [1, 1, 1], levels: [], flat: LEVELS - 1 };
    [verts, verts >> 2, 40].forEach((count, l) => {
      const tris = count * 2;
      const sizes = [tris * 6 + count * VERTEX_BYTES, count * SURFACE_BYTES, count * SKIN_BYTES].slice(0, l < mesh.flat! ? 3 : 1);
      const parts = sizes.map((bytes) => noise(bytes, rng));
      const level: ManifestLevel = { file: l < mesh.flat! ? 1 : 0, at: streamed, verts: count, tris, index: 2, error: [0, 0.06, 0.4][l]!, parts: parts.map((p) => ({ bytes: p.length, hash: partHash(p) })) };
      if (l < mesh.flat!) {
        level.sections = [2 * i, 0, tris * 2, 2 * i + 1, tris * 2, tris];
        stream.push(...parts);
        streamed += sizes.reduce((a, b) => a + b, 0);
      } else level.at = boot.append(parts[0]!);
      mesh.levels.push(level);
    });
    manifest.meshes.push(mesh);
    const material = (id: string, span: number, maps: number[]): PackMaterial => ({ id, base: maps[0]!, normal: maps[1]!, mro: maps[2]!, mask: maps[3]!, mask2: maps[4]!, tint: [1, 1, 1], grey: 0.5, emissive: 0, flags: 0, cutoff: 0, span });
    manifest.materials!.push(material(`t:hide_${i}`, 2, [BASE, NORMAL, MRO, MASK, MASK2].map((k) => MAPS * i + k)), material(`t:horn_${i}`, 1, [MAPS * i + HORN, -1, -1, -1, -1]));
    const maps: [TextureRole, number][] = [["base", top], ["normal", top], ["mro", top >> 1], ["mask", top >> 1], ["mask2", top >> 1], ["base", top >> 1]];
    for (const [role, size] of maps) manifest.textures!.push({ id: `t:${role}_${manifest.textures!.length}`, role, top: size, in: {} });
  }
  const files: SplitFile[] = [
    { name: "t.boot.snpk", role: "boot", bytes: boot.file(header) },
    { name: "t.mesh.snpk", role: "mesh", bytes: Buffer.concat(stream) },
  ];
  // The flat levels were placed in the boot file's blob, which starts after its header.
  const blobAt = parsePack(files[0]!.bytes).blobAt;
  for (const mesh of manifest.meshes) mesh.levels[LEVELS - 1]!.at += blobAt;
  for (const format of formats) {
    const head = new Uint8Array(TEXTURE_HEADER_BYTES);
    new DataView(head.buffer).setUint32(0, TEXTURE_MAGIC, true);
    new DataView(head.buffer).setUint16(4, TEXTURE_VERSION, true);
    new DataView(head.buffer).setUint16(6, TEXTURE_FORMATS.indexOf(format), true);
    new DataView(head.buffer).setUint32(8, manifest.textures!.length, true);
    const runs: Uint8Array[] = [head];
    let at = head.length;
    for (const tex of manifest.textures!) {
      // ASTC in the blocks the build gives each role.
      const block = format === "astc" ? astcBlock(tex.role, false) : blockOf(format, {});
      const hash: string[] = [];
      for (let k = 0; k <= stepOf(topIn(format, tex.top)); k++) {
        runs.push(noise(stepBytes(format, tex.role, k, block), rng));
        hash.push(partHash(runs[runs.length - 1]!));
      }
      tex.in[format] = { file: files.length, at, hash, ...(format === "astc" && block !== 4 ? { block } : {}) };
      at += textureBytes(format, tex.role, topIn(format, tex.top), block);
    }
    files.push({ name: `t.tex.${format}.sntx`, role: "tex", bytes: Buffer.concat(runs) });
  }
  manifest.files = files.map((f, k) => ({ name: f.name, bytes: f.bytes.length, role: f.role, ...(k > 1 ? { format: formats[k - 2]! } : {}) }));
  parseManifest(JSON.stringify(manifest));
  return { files, manifest };
}

const SET = texturedSet(4, 512);
/** A body's textures at their widest, and at their narrowest. */
const WIDE = [512, 512, 256, 256, 256, 256];
const NARROW = [64, 64, 64, 64, 64, 64];
/** The slot the port knows a texture by: the levels and their surfaces come first. */
const texSlot = (set: Set, texture: number): number => 2 * LEVELS * set.manifest.meshes.length + texture;
const world = (things: readonly Thing[], net: NetOptions = {}, tier: Partial<Tier> = {}, set = SET, format: TextureFormat = "bc", sight = Infinity) =>
  assetWorld(set, things, { keep: true, bytesPerSecond: 20e6, ...net }, tier, format, sight);
type World = ReturnType<typeof world>;
/** How wide the card's copy of each of a body's textures is. 0 for none. */
const tops = (w: World, body: number): number[] => Array.from({ length: MAPS }, (_, k) => w.card.textures.get(MAPS * body + k)?.top ?? 0);
/** The requests for a slot, in order: the whole line, or only what follows the urgency. */
const asks = (w: World, slot: number): string[] => w.port.log.filter((line) => line.split(" ")[1] === "ask" && line.split(" ")[2] === String(slot));
const kinds = (w: World, slot: number): string[] => asks(w, slot).map((line) => line.split(" ").slice(4).join(" "));
const once = (w: World): boolean => [...w.port.over.values()].every((times) => times === 1);

test("a bare texture counts as wide only where it is shown wider than a first step", () => {
  // The same body seen from 3.5 m, where its hide covers 294 pixels, and from 300 m, where it covers under 4.
  const near = world([{ mesh: 0, x: 0, z: 300 }]), far = world([{ mesh: 0, x: 0, z: 300 }]);
  near.frame(296.5);
  far.frame(0);
  // The first frame draws each flat, with every texture bare. Only from near are they wider than a first step.
  expect([near.r.bare(), near.r.bareWide(), far.r.bare(), far.r.bareWide()]).toEqual([MAPS, MAPS, MAPS, 0]);
  near.run(4, 296.5);
  expect([near.r.bare(), near.r.bareWide()]).toEqual([0, 0]);
});

test("while the page holds climbs a texture stays at its first step, and climbs once it lets go", () => {
  const w = world([{ mesh: 0, x: 0, z: 300 }]);
  w.r.firstsOnly = true;
  const z = w.run(4, 296.5);
  const climbed = (): boolean => w.port.log.some((line) => line.split(" ")[1] === "ask" && Number(line.split(" ")[2]) >= texSlot(SET, 0) && line.split(" ").slice(4).join(" ").startsWith("x"));
  // The body has its materials at 64 pixels, and nothing finer was asked for.
  expect([[...w.shown], tops(w, 0), climbed()]).toEqual([[1], NARROW, false]);
  w.r.firstsOnly = false;
  w.run(4, z);
  expect([tops(w, 0), climbed()]).toEqual([WIDE, true]);
});

test("on a slow, lossy link a body turns from flat to its materials when the card holds all that takes, and its textures then climb straight to the step they are shown at", () => {
  const upload = 16 * 1024;
  const w = world([0, 1, 2].map((i) => ({ mesh: i, x: (i - 1) * 3, z: 300 })), { latencyMs: 80, bytesPerSecond: 1.2e6, loss: 0.1, seed: 4 }, { uploadBytes: upload });
  w.frame(0);
  // The first frame draws every body flat, from the boot pack.
  expect([...w.shown, ...w.drawn]).toEqual([0, 0, 0, 2, 2, 2]);
  const end = w.run(10, 0, 29.65);
  w.run(8, end);
  // The world throws if a frame draws a body with materials while the card lacks its surface, a base colour or a mask,
  // and if the library's count of the card is ever not the card's own. None did, and no body once shown fell back.
  expect([w.settled(), [...w.shown], [...w.lapsed], w.r.stats.skipped]).toEqual([true, [1, 1, 1], [0, 0, 0], 0]);
  // At 3.5 m a hide 2 m across covers 294 pixels and wants its 512, with the packed map and the masks a step under,
  // as they were authored. The bodies 4.6 m off to the sides want a step less of everything.
  expect([0, 1, 2].map((body) => tops(w, body))).toEqual([WIDE.map((top) => top >> 1), WIDE, WIDE.map((top) => top >> 1)]);
  // Each texture was made at 64 and then at bigger sizes up to the one it has, each from a request of its own that went
  // straight to the step it was shown at then, with the steps before it: fewer than a step a request would have made.
  let steps = 0;
  for (let t = 0; t < 3 * MAPS; t++) {
    const made = w.card.made.filter(([texture]) => texture === t).map(([, top]) => top);
    expect([made[0], made.every((top, k) => k === 0 || top > made[k - 1]!)]).toEqual([64, true]);
    // Steps a request asked for, each request's more than the one's before, a lost one's among them.
    const asked = kinds(w, texSlot(SET, t)).filter((kind) => !kind.endsWith("fresh")).filter((kind, k, all) => all.indexOf(kind) === k).map((kind) => (kind === "" ? 1 : Number(kind.slice(1))));
    expect([asked.every((n, k) => k === 0 || n > asked[k - 1]!), made.every((top) => asked.includes(Math.log2(top / 64) + 1))]).toEqual([true, true]);
    steps += Math.log2(made.at(-1)! / 64) + 1;
  }
  expect(w.card.made.length).toBeLessThan(steps);
  // No texture climbed past its first step while any shown lacked its first, lost ones asked again included.
  const texAsks = w.port.log.filter((line) => line.split(" ")[1] === "ask" && Number(line.split(" ")[2]) >= texSlot(SET, 0));
  const climbs = texAsks.map((line, k) => (line.split(" ").slice(4).join(" ").startsWith("x") ? k : -1)).filter((k) => k >= 0);
  const firsts = texAsks.map((line, k) => (line.split(" ").slice(4).join(" ").startsWith("x") ? -1 : k)).filter((k) => k >= 0);
  expect([climbs.length > 0, Math.max(...firsts) < Math.min(...climbs)]).toEqual([true, true]);
  // Requests were lost and asked again, and still no part crossed the link twice: a step up asks for the steps before
  // it too, and those the port had kept.
  expect(w.r.stats.failed).toBeGreaterThan(3);
  expect([once(w), w.r.stats.fetched, w.r.stats.cached > 0]).toEqual([true, w.r.stats.used, true]);
  // Rows went up a frame's allowance at a time.
  expect([w.card.mostBand, w.mostRows()]).toEqual([upload, upload]);
  // What a material is not drawn without is asked for before its normal and its packed map, and before everything else.
  const firstAsk = (t: number): number => w.port.log.indexOf(asks(w, texSlot(SET, t))[0]!);
  for (let body = 0; body < 3; body++) expect(Math.max(...[BASE, MASK, MASK2].map((k) => firstAsk(MAPS * body + k)))).toBeLessThan(Math.min(firstAsk(MAPS * body + NORMAL), firstAsk(MAPS * body + MRO)));
  expect(asks(w, texSlot(SET, BASE))[0]!.split(" ")[3]).toBe(Math.fround(FIRST * (1 + 1 / Math.hypot(3, 300))).toFixed(4));
  // Standing still, nothing more is asked for or let go.
  const { requests } = w.r.stats;
  w.run(3, end);
  expect([w.r.stats.requests - requests, w.r.flying, w.dropped]).toEqual([0, 0, { levels: 0, textures: 0 }]);
});

test("the textures shown without their first step are counted, every map of each body's materials at first, and none once each has its first step", () => {
  const w = world([0, 1, 2].map((i) => ({ mesh: i, x: (i - 1) * 3, z: 300 })));
  w.frame(0);
  expect(w.r.bare()).toBe(3 * MAPS);
  expect(w.r.pendingBytes()).toBeGreaterThan(0);
  const end = w.run(10, 0, 29.65);
  w.run(2, end);
  expect([w.settled(), w.r.bare()]).toEqual([true, 0]);
  expect(w.r.pendingBytes()).toBe(0);
});

test("title art shares one allowance and a larger texture can still finish", () => {
  const w = world([0, 1, 2].map((i) => ({ mesh: i, x: (i - 1) * 3, z: 0 })), { protocol: "h2", latencyMs: 12 });
  w.r.flightBytes = SMALL_PART;
  let together = false, alone = false;
  for (let frame = 0; frame < 96; frame++) {
    w.frame(-3.5);
    if (w.r.flyingBytes > SMALL_PART) {
      expect(w.r.flying).toBe(1);
      alone = true;
    } else if (w.r.flying > 1) together = true;
    if (!w.r.flying && alone) break;
  }
  expect([together, alone, w.r.flyingBytes, w.settled(), tops(w, 1)]).toEqual([true, true, 0, true, WIDE]);
});

test("held back while large requests are under way, all but one of them are given up within the frame, and asked for again once it is not", () => {
  const w = world([0, 1, 2].map((i) => ({ mesh: i, x: (i - 1) * 3, z: 0 })), { latencyMs: 80, bytesPerSecond: 0.2e6 });
  let k = 0;
  for (; k < 600 && w.r.flyingLarge < 2; k++) w.frame(-3.5);
  expect(w.r.flyingLarge).toBeGreaterThan(1);
  const cancelled = w.r.stats.cancelled, large = w.r.flyingLarge;
  w.r.holdBack = true;
  w.frame(-3.5);
  expect([w.r.flyingLarge, w.r.stats.cancelled - cancelled]).toEqual([IN_FLIGHT_HELD - SMALL_LANES_HELD, large - (IN_FLIGHT_HELD - SMALL_LANES_HELD)]);
  w.r.holdBack = false;
  w.run(30, -3.5);
  expect([w.settled(), tops(w, 1)]).toEqual([true, WIDE]);
});

test("a level and its surface that would pass a frame's bytes together go up in two frames, and the level is drawn once its surface is there", () => {
  const [level, surface, skin] = SET.manifest.meshes[0]!.levels[0]!.parts.map((p) => p.bytes);
  const upload = level! + surface! + skin! - 1;
  const w = world([0, 1, 2].map((i) => ({ mesh: i, x: (i - 1) * 3, z: 0 })), { bytesPerSecond: 50e6 }, { uploadBytes: upload });
  const went = new Map<string, number>();
  for (let f = 0; f < 180; f++) {
    w.frame(-3.5);
    let bytes = 0;
    for (const u of w.packet.assetUploads) {
      if (u.level < LEVELS - 1) bytes += u.data.length;
      went.set(`${u.of === undefined ? "level" : "surface"} ${u.of ?? u.slot}`, f);
    }
    for (const u of w.packet.texUploads) bytes += u.data.length;
    expect(bytes).toBeLessThanOrEqual(upload);
    // A body drawn at a level of the mesh file has that level's surface on the card: it is never drawn flat on its way to it.
    for (let i = 0; i < 3; i++) if (w.drawn[i]! < LEVELS - 1) expect(w.card.surfaces.has(w.r.slot(i, w.drawn[i]!))).toBe(true);
  }
  const slots = [0, 1, 2].map((i) => w.r.slot(i, 0));
  expect(slots.map((s) => went.get(`surface ${s}`)! > went.get(`level ${s}`)!)).toEqual([true, true, true]);
  expect([w.settled(), [...w.shown], [...w.lapsed], [...w.drawn]]).toEqual([true, [1, 1, 1], [0, 0, 0], [0, 0, 0]]);
});

test("a level and a surface each larger than a frame's bytes go up in pieces of them, and are drawn once the last piece is there", () => {
  const [level, surface] = SET.manifest.meshes[0]!.levels[0]!.parts.map((p) => p.bytes);
  const upload = Math.floor(Math.min(level!, surface!) / 3);
  const w = world([0, 1, 2].map((i) => ({ mesh: i, x: (i - 1) * 3, z: 0 })), { bytesPerSecond: 50e6 }, { uploadBytes: upload });
  const pieces = { level: 0, surface: 0 };
  for (let f = 0; f < 600; f++) {
    w.frame(-3.5);
    let bytes = 0;
    for (const u of w.packet.assetUploads) {
      if (u.level < LEVELS - 1) bytes += u.data.length;
      if (u.whole !== undefined) pieces[u.of === undefined ? "level" : "surface"]++;
    }
    for (const u of w.packet.texUploads) bytes += u.data.length;
    expect(bytes).toBeLessThanOrEqual(upload);
    // The card draws only what it holds whole (assetWorld), and a body of the mesh file only with its surface.
    for (let i = 0; i < 3; i++) if (w.drawn[i]! < LEVELS - 1) expect(w.card.surfaces.has(w.r.slot(i, w.drawn[i]!))).toBe(true);
  }
  expect([pieces.level >= 3 * 3, pieces.surface >= 3 * 3, w.card.coming.size]).toEqual([true, true, 0]);
  expect([w.settled(), [...w.shown], [...w.lapsed], [...w.drawn]]).toEqual([true, [1, 1, 1], [0, 0, 0], [0, 0, 0]]);
});

test("the same seed gives the same requests and the same rows in the same frames", () => {
  const runs = [0, 1].map(() => {
    const w = world([0, 1, 2].map((i) => ({ mesh: i, x: (i - 1) * 3, z: 60 })), { latencyMs: 60, bytesPerSecond: 2e6, loss: 0.2, seed: 9 }, { uploadBytes: 32 * 1024 });
    const rows: string[] = [];
    for (let f = 0, z = 0; f < 300; f++) {
      w.frame((z += 0.19));
      for (const u of w.packet.assetUploads) rows.push(`${f} ${u.slot} ${u.of ?? ""}`);
      for (const u of w.packet.texUploads) rows.push(`${f} ${u.slot} ${u.top} ${u.size} ${u.row} ${u.rows} ${u.last}`);
    }
    return [w.port.log, rows];
  });
  expect([runs[0]![0]!.length > 40, runs[0]![1]!.length > 200]).toEqual([true, true]);
  expect(runs[1]).toEqual(runs[0]!);
});

test("textures keep to their share: the least lately drawn goes whole and its body is drawn flat, and levels make way for textures", () => {
  // Four bodies 200 m apart, each seen only from near it. One body's textures at their widest are 1.05 MB, so the share holds two bodies' and not three.
  const share = 2.4e6;
  const stops = [0, 1, 2, 3].map((i) => 200 * i - 3.5);
  const w = world([0, 1, 2, 3].map((i) => ({ mesh: i, z: 200 * i })), {}, { gpuBytes: 6e6, textureShare: share / 6e6 }, SET, "bc", 120);
  for (const z of stops.slice(0, 2)) w.run(3, z);
  expect([tops(w, 0), tops(w, 1), w.dropped.textures]).toEqual([WIDE, WIDE, 0]);
  w.run(3, stops[2]!);
  // The third body's came in, and for them the first body's went, each all at once, in the order they were last drawn in, until there was room.
  expect([tops(w, 0), tops(w, 2), w.dropped]).toEqual([[0, 0, 0, 256, 256, 256], WIDE, { levels: 0, textures: 3 }]);
  w.run(3, stops[3]!);
  expect([tops(w, 0), tops(w, 1), tops(w, 3)]).toEqual([[0, 0, 0, 0, 0, 0], [0, 0, 0, 256, 256, 256], WIDE]);
  expect(w.card.mostTex).toBeLessThanOrEqual(share);
  expect(w.card.mostTex).toBeGreaterThan(share * 0.9);
  // Back at the first body: its finest level and its surface are still on the card, and it is drawn flat until its base colour is back.
  w.frame(stops[0]!);
  expect([w.drawn[0], w.shown[0], w.card.surfaces.has(w.r.slot(0, 0))]).toEqual([0, 0, true]);
  w.run(3, stops[0]!);
  expect([w.shown[0], tops(w, 0)]).toEqual([1, WIDE]);
  // It was made again from its 64 and then its 512, out of parts the port had kept: nothing crossed the link twice.
  expect(w.card.made.filter(([texture]) => texture === BASE).map(([, top]) => top)).toEqual([64, 512, 64, 512]);
  expect(once(w)).toBe(true);

  // A card with room for two bodies' textures and little more: the levels of the bodies left behind go, and the textures never give them room.
  const budget = 2.8e6;
  const tight = world([0, 1, 2, 3].map((i) => ({ mesh: i, z: 200 * i })), {}, { gpuBytes: budget, textureShare: 0.85 }, SET, "bc", 120);
  for (const z of [...stops, stops[0]!]) tight.run(3, z);
  expect(tight.dropped.levels).toBeGreaterThan(4);
  expect(tight.dropped.textures).toBeGreaterThan(9);
  expect(tight.card.most).toBeLessThanOrEqual(budget * OVERFLOW);
  expect(tight.card.mostTex).toBeLessThanOrEqual(budget * 0.85);
  expect([tight.shown[0], tops(tight, 0), tight.r.stats.skipped]).toEqual([1, WIDE, 0]);
});

test("a texture in view that holds more than is wanted of it is remade smaller when another needs the room, and its body is never drawn flat for it", () => {
  // Two bodies 150 m apart, both always in view, and a share that holds one body's textures at their widest and a third more.
  const share = 1.4e6;
  const w = world([{ mesh: 0, z: 0 }, { mesh: 1, z: 150 }], {}, { gpuBytes: 4e6, textureShare: share / 4e6 });
  w.run(4, -3.5);
  expect([tops(w, 0), tops(w, 1)]).toEqual([WIDE, NARROW]);
  // Beside the second body, the first is 146 m off and still holds its 512s. As many are given back as the second needs room for.
  const far = [64, 64, 64, 256, 256, 256];
  w.run(6, 146.5);
  expect([tops(w, 0), tops(w, 1), w.r.stats.shrunk]).toEqual([far, WIDE, 3]);
  // And back again. Nothing was let go, neither body was ever drawn flat for it, and the share was kept to.
  w.run(6, -3.5);
  expect([tops(w, 0), tops(w, 1), w.r.stats.shrunk, w.dropped.textures, [...w.lapsed]]).toEqual([WIDE, far, 6, 0, [0, 0]]);
  expect(w.card.mostTex).toBeLessThanOrEqual(share * OVERFLOW);
  // It settles: nothing is asked for while nothing moves.
  const { requests } = w.r.stats;
  w.run(3, -3.5);
  expect(w.r.stats.requests - requests).toBe(0);
});

test("what cannot be had: a body is drawn without a normal, a texture stays at the step before a bad one, and a body without its surface or its base colour stays flat", () => {
  const set: Set = { files: SET.files, manifest: JSON.parse(JSON.stringify(SET.manifest)) as Manifest };
  const bad = "0000000000000000";
  const steps = (texture: number): string[] => set.manifest.textures![texture]!.in.bc!.hash;
  steps(NORMAL)[0] = bad;
  steps(MAPS + BASE)[2] = bad;
  set.manifest.meshes[2]!.levels[0]!.parts[1]!.hash = bad;
  steps(3 * MAPS + MASK2)[0] = bad;
  const w = world([0, 1, 2, 3].map((i) => ({ mesh: i, x: 3 * i, z: 0 })), { latencyMs: 20 }, {}, set);
  w.run(8, -3.5);
  // A normal whose first step is wrong is asked for twice. Its body is drawn with its materials all the same.
  expect([kinds(w, texSlot(set, NORMAL)), w.shown[0], tops(w, 0)]).toEqual([["", "fresh"], 1, [512, 0, 256, 256, 256, 256]]);
  // Until it was asked for again, no texture climbed past its first step: a texture shown with none goes first.
  const normal = w.port.log.filter((line) => line.split(" ")[1] === "ask" && line.split(" ")[2] === String(texSlot(set, NORMAL))).map((line) => w.port.log.indexOf(line));
  const climbed = w.port.log.findIndex((line) => line.split(" ")[1] === "ask" && Number(line.split(" ")[2]) >= texSlot(set, 0) && line.split(" ").slice(4).join(" ").startsWith("x"));
  expect(climbed).toBeGreaterThan(normal[1]!);
  // A base colour whose 256 is wrong stays at 128. The 256 was asked for twice, with the two steps before it, and then the 128.
  expect([kinds(w, texSlot(set, MAPS + BASE)), w.shown[1], tops(w, 1)[BASE]]).toEqual([["", "x3", "x3 fresh", "x2"], 1, 128]);
  // A surface that is wrong came with its level, twice. Then the level was asked for alone, and is drawn flat.
  expect([kinds(w, w.r.slot(2, 0)), w.drawn[2], w.shown[2]]).toEqual([["x3", "x3 fresh", ""], 0, 0]);
  // A mask that cannot be had at all leaves its body flat.
  expect([kinds(w, texSlot(set, 3 * MAPS + MASK2)), w.drawn[3], w.shown[3]]).toEqual([["", "fresh"], 0, 0]);
  expect([w.r.stats.dead, w.r.stats.skipped, w.r.flying]).toEqual([4, 0, 0]);
  const { requests } = w.r.stats;
  w.run(3, -3.5);
  expect(w.r.stats.requests - requests).toBe(0);
});

test("through random flights, tiers, budgets, lost contexts and refused textures, no frame draws what the card lacks and the count of the card stays exact", () => {
  const did = { shown: 0, shrunk: 0, dropped: 0, failed: 0 };
  for (let episode = 16; episode < 24; episode++) {
    const rng = new Rng(episode);
    const pick = <T>(of: readonly T[]): T => of[rng.int(of.length)]!;
    const tier = (): Partial<Tier> => ({ gpuBytes: pick([0.6e6, 1.5e6, 4e6, 100e6]), textureShare: pick([0.2, 0.6, 0.9]), uploadBytes: pick([4096, 64 * 1024, 1e6]), texture: pick([0, 64, 256, 1024]) });
    const things = [0, 1, 2, 3].map((i) => ({ mesh: i, x: rng.range(-4, 4), z: pick([0, 30, 150]), size: pick([1, 0.3]) }));
    const w = world(things, { latencyMs: pick([0, 150]), bytesPerSecond: pick([0.5e6, 20e6]), loss: pick([0, 0.2]), seed: episode, keep: episode % 2 === 0 }, tier(), SET, "bc", pick([Infinity, 100]));
    // The world throws at the first frame that breaks either rule.
    for (let f = 0, z = 0, speed = 0; f < 700; f++) {
      if (rng.float() < 0.02) {
        const what = rng.int(6);
        if (what === 0) [z, speed] = [pick([0, 30, 150]) - rng.range(1, 6), 0];
        else if (what === 1) speed = rng.range(-40, 40);
        else if (what === 2) w.assets.tier = { ...w.assets.tier, ...tier() };
        else if (what === 3) {
          w.card.clear();
          w.r.reset();
        } else if (what === 4 && w.card.textures.size > 0) {
          const texture = pick([...w.card.textures.keys()]);
          w.card.forget(texture);
          w.r.failedTexture(texture);
        } else if (what === 5) w.assets.pressure();
      }
      w.frame((z += speed / 60));
      did.shown += w.shown[0]!;
    }
    expect(w.r.stats.skipped).toBe(0);
    did.shrunk += w.r.stats.shrunk;
    did.dropped += w.dropped.textures;
    did.failed += w.r.stats.failed;
  }
  // The flights did draw with materials, remake textures smaller, let textures go and lose requests.
  expect(Object.values(did).every((times) => times > 0)).toBe(true);
});

test("low poly asks for no surface and no texture: its requests and uploads are those of a scene that never asked", () => {
  const things = [0, 1, 2, 3].map((i) => ({ mesh: i, x: 3 * i, z: 200 }));
  const net = { latencyMs: 80, bytesPerSecond: 1.2e6, loss: 0.1, seed: 4 };
  const flights = [true, false].map((asking) => {
    const w = assetWorld(SET, things, net, tierOf("lowpoly"), asking ? "bc" : undefined);
    const ups: string[] = [];
    for (let f = 0, z = 0; f < 600; f++) {
      w.frame((z += 0.4));
      for (const u of w.packet.assetUploads) ups.push(`${f} ${Object.entries(u).map(([k, v]) => (k === "data" ? u.data.length : v))}`);
      expect([w.packet.texUploads.length, w.packet.texDrops.length, w.shown.some((s) => s === 1)]).toEqual([0, 0, false]);
    }
    return [w.port.log, ups, w.r.stats, w.r.ledger];
  });
  expect(flights[0]).toEqual(flights[1]!);
  const log = flights[0]![0] as string[];
  // Every request was for one part, the flat one, of a level.
  expect([log.length > 4, log.some((line) => line.includes("x") || Number(line.split(" ")[2]) >= LEVELS * 4)]).toEqual([true, false]);
});

test("a bad picture keeps its lower BC mips and leaves other textures sharp", () => {
  const set = texturedSet(1, 256, ["bc"], 400);
  const w = world([{ mesh: 0, z: 0 }], {}, {}, set);
  const slot = texSlot(set, BASE), take = w.port.take.bind(w.port);
  w.port.take = out => {
    const count = take(out);
    for (let i = 0; i < count; i++) {
      const a = out[i]!;
      if (a.slot === slot && a.data && a.data.length > textureBytes("bc", "base", 128, 4)) out[i] = { ...a, fail: FAIL_PICTURE, data: null };
    }
    return count;
  };
  w.frame(-1);
  const bulk = w.r.download(256);
  w.run(5, -1);
  expect(w.r.stats.failPicture).toBe(1);
  expect([w.card.textures.get(BASE)?.top, w.card.textures.get(NORMAL)?.top]).toEqual([128, 256]);
  expect(w.r.download(256)).toBe(bulk);
});

test("an RGBA reply already posted when its slot is reissued for ASTC cannot replace the current reply or its retry", () => {
  const set = texturedSet(1, 256, ["rgba", "astc"], 400);
  const w = world([{ mesh: 0, z: 0 }], {}, {}, set, "rgba");
  const slot = texSlot(set, BASE);
  const take = w.port.take.bind(w.port);
  let stale: AssetArrival | undefined;
  let denied = false;
  w.port.take = (out) => {
    const batch: AssetArrival[] = [];
    take(batch);
    let n = 0;
    for (const a of batch) {
      if (a.slot === slot && !stale) {
        // The worker finished the RGBA request before the format changed, but the message is still in transit.
        stale = a;
      } else if (a.slot === slot && !denied) {
        denied = true;
        out[n++] = stale!;
        out[n++] = { ...a, data: null, fail: FAIL_NET, status: 503 };
      } else out[n++] = a;
    }
    return n;
  };
  for (let i = 0; !stale && i < 60; i++) w.frame(-1);
  expect(stale?.data).toBeInstanceOf(Uint8Array);
  w.assets.format = "astc";
  w.run(5, -1);
  expect(denied).toBe(true);
  expect([w.r.stats.failed, w.r.stats.failNet, w.r.stats.lastStatus]).toEqual([1, 1, 503]);
  expect([w.settled(), w.r.flying, w.card.textures.get(BASE)?.format]).toEqual([true, 0, "astc"]);
});

test("the variant is the one the device takes, the tier caps how wide, and a card that loses or refuses a texture is sent it again", () => {
  const set = texturedSet(1, 256, ["bc", "astc", "rgba"], 400);
  const wide = WIDE.map((top) => top >> 1);
  const w = world([{ mesh: 0, z: 0 }], {}, { uploadBytes: 8 * 1024 }, set, "rgba");
  w.run(3, -1);
  const formats = (): string[] => [...new Set([...w.card.textures.values()].map((copy) => copy.format))];
  expect([tops(w, 0), formats()]).toEqual([wide, ["rgba"]]);

  // The shell learns the device takes another variant: every texture goes at once, the body is flat, and they come in that one.
  w.assets.format = "bc";
  w.frame(-1);
  expect([w.packet.texDrops.length, w.shown[0], w.card.texBytes]).toEqual([MAPS, 0, 0]);
  w.run(3, -1);
  expect([tops(w, 0), formats(), w.shown[0]]).toEqual([wide, ["bc"], 1]);
  const held = w.card.texBytes;

  // And again to astc, whose blocks are larger for all but the masks: the same textures in fewer bytes, sent in rows of
  // whole blocks that the card checks against the file.
  w.assets.format = "astc";
  w.frame(-1);
  w.run(3, -1);
  const astc = set.manifest.textures!.reduce((sum, tex, t) => sum + textureBytes("astc", tex.role, tops(w, 0)[t]!, astcBlock(tex.role, false)), 0);
  expect([tops(w, 0), formats(), w.shown[0], w.card.texBytes, astc < held]).toEqual([wide, ["astc"], 1, astc, true]);
  w.assets.format = "bc";
  w.frame(-1);
  w.run(3, -1);

  // The card refuses a texture. Its body is flat for the frames it takes to send again, from what the port kept.
  const fetched = w.r.stats.fetched;
  w.card.forget(BASE);
  w.r.failedTexture(BASE);
  w.frame(-1);
  expect(w.shown[0]).toBe(0);
  w.run(2, -1);
  expect([w.shown[0], tops(w, 0), w.r.stats.fetched]).toEqual([1, wide, fetched]);

  // The context is lost while a copy is half made: everything is sent again, that copy from its first row.
  const lost = world([{ mesh: 0, z: 0 }], {}, { uploadBytes: 2 * 1024 }, set);
  let frames = 0;
  while (frames++ < 200 && (lost.card.making.size === 0 || lost.card.textures.size < 2)) lost.frame(-1);
  expect(lost.card.making.size).toBeGreaterThan(0);
  lost.card.clear();
  lost.r.reset();
  lost.run(8, -1);
  expect([tops(lost, 0), lost.shown[0], lost.card.making.size]).toEqual([wide, 1, 0]);

  // A tier that takes nothing wider than 128.
  const narrow = world([{ mesh: 0, z: 0 }], {}, { texture: 128 }, set);
  narrow.run(3, -1);
  expect(tops(narrow, 0)).toEqual([128, 128, 64, 64, 64, 128]);

  // Asked to keep everything, the library asks for each streamed level with its surface and skin, and each texture as far as the tier takes it.
  const parts = (cap: number): number[] => [
    ...set.manifest.meshes[0]!.levels.slice(0, 2).flatMap((level) => level.parts.map((p) => p.bytes)),
    ...set.manifest.textures!.flatMap((tex, t) => Array.from({ length: Math.min(stepOf(tex.top), cap - (t === MRO || t === MASK || t === MASK2 ? 1 : 0)) + 1 }, (_, k) => stepBytes("bc", tex.role, k, 4))),
  ];
  expect([narrow.r.download(), narrow.port.filled]).toEqual([parts(1).reduce((a, b) => a + b, 0), parts(1)]);
  lost.r.download();
  expect(lost.port.filled).toEqual(parts(4));
  const low = assetWorld(set, [{ mesh: 0, z: 0 }], {}, tierOf("lowpoly"), "bc");
  low.frame(-1);
  low.r.download();
  expect(low.port.filled).toEqual(set.manifest.meshes[0]!.levels.slice(0, 2).map((level) => level.parts[0]!.bytes));
});

test("Download all keeps the drawn finish maps and a body's hurt and decay steps", () => {
  const set = texturedSet(2, 512, ["bc"], 8);
  const { manifest } = set;
  manifest.meshes = [];
  const material = { ...manifest.materials![0]!, mask: -1, mask2: -1 };
  const road = { ...material, id: ROAD_MATERIAL, base: MAPS + BASE, normal: MAPS + NORMAL, mro: MAPS + MRO };
  const body = { ...material, id: "t:wounded", normal: -1, mro: -1, layer: HORN };
  manifest.textures![HORN]!.role = "layer";
  manifest.materials = [...SURFACE_NAMES.map((name) => ({ ...material, id: surfaceMaterial(name) })), road, body];
  const w = world([], {}, {}, set);
  w.frame(0);
  const named: string[] = [];
  w.port.fill = (parts) => { for (const p of parts) named.push(p.part.hash); };
  const hashes = (t: number, side: number): string[] => manifest.textures![t]!.in.bc!.hash.slice(0, stepOf(side) + 1);
  const tier = { ...tierOf("high"), texture: 256, finishes: 128 };
  w.r.download(tier);
  expect(named).toEqual([...hashes(BASE, 256), ...hashes(NORMAL, 128), ...hashes(MRO, 64), ...hashes(HORN, 256), ...hashes(road.mro, 64)]);
  named.length = 0;
  w.r.download(forTouch(tier, true));
  expect(named).toEqual([...hashes(BASE, 256), ...hashes(HORN, 256)]);
});

test("close rubble requests shared paint on a full tier and broad maps on touch", () => {
  const set = texturedSet(2, 256, ["bc"], 8);
  const { manifest } = set;
  const materials = manifest.materials!;
  materials[0] = { ...materials[0]!, id: "core:rocks/rubble_1" };
  manifest.meshes[1]!.id = "core:rock_grain";
  const paint = materials[2]!.mask;
  materials[2] = { ...materials[2]!, id: "core:rock_grain/9", base: -1, normal: -1, mro: -1, mask2: -1 };
  const w = world([], {}, {}, set);
  const wanted = (t: number) => w.r.textureState()[t]!.wanted;
  w.frame(0);
  w.r.material(0, 400, 30);
  expect(wanted(paint)).toBe(false);
  w.r.material(0, 400, 3);
  expect(wanted(paint)).toBe(true);
  expect(wanted(MASK)).toBe(true);
  const light = forTouch(tierOf("medium"), true);
  w.r.tier = light;
  w.r.begin(16);
  w.r.material(0, 400, 3);
  expect(wanted(BASE)).toBe(true);
  expect(wanted(paint)).toBe(false);
  expect(wanted(MASK)).toBe(false);
  const named = new Set<string>();
  w.port.fill = (parts) => { for (const { part } of parts) named.add(part.hash); };
  w.r.download(light);
  const hashes = (t: number) => manifest.textures![t]!.in.bc!.hash;
  expect(hashes(BASE).every((h) => named.has(h))).toBe(true);
  expect(hashes(paint).some((h) => named.has(h))).toBe(false);
  expect(hashes(MASK).some((h) => named.has(h))).toBe(false);
  w.r.download(tierOf("medium"));
  expect(hashes(paint).every((h) => named.has(h))).toBe(true);
});

test("a later page adds the finer step of a texture its material shares", () => {
  const set = texturedSet(2, 512, ["bc"], 8);
  const { manifest } = set;
  const shared = manifest.textures![NORMAL]!;
  shared.top = 256;
  const hashes = shared.in.bc!.hash;
  hashes.pop();
  const later = manifest.materials![2]!;
  later.base = HORN;
  later.normal = NORMAL;
  manifest.meshes[1]!.page = 0;
  const file = manifest.files.length;
  const name = "t.page.snpk";
  manifest.files.push({ name, role: "page", bytes: 0 });
  manifest.pages = [{ file, at: 0, part: { bytes: 0, hash: "" } }];
  set.files.push({ name, role: "page", bytes: writePages(manifest, [new Uint8Array(0)]) });
  set.manifest = parseManifest(JSON.stringify(bootManifest(manifest)));
  const w = world([], {}, { texture: 128 }, set);
  w.frame(0);
  const named: string[] = [];
  w.port.fill = (parts) => {
    for (const p of parts) if (hashes.includes(p.part.hash)) named.push(p.part.hash);
  };
  w.r.download();
  expect(named).toEqual(hashes.slice(0, 1));
  w.run(1, 0);
  expect([w.r.pagesLeft, named]).toEqual([0, hashes.slice(0, 2)]);
});

test("the tube as the splitter lays it out: a level in the boot file takes its surface from the mesh file, and a level in the mesh file comes with its own", () => {
  const set = splitPack(tubePack(), "tube");
  const rng = new Rng(8);
  const { bytes, placed } = writeTextureFile("rgba", set.manifest.textures!.map((tex) => ({ role: tex.role, block: 1, pictures: Array.from({ length: 7 }, (_, k) => noise(pictureBytes("rgba", tex.role, 1 << k, 1), rng)) })));
  set.files.push({ name: "tube.tex.rgba.sntx", role: "tex", bytes });
  set.manifest.files.push({ name: "tube.tex.rgba.sntx", bytes: bytes.length, role: "tex", format: "rgba" });
  set.manifest.textures!.forEach((tex, t) => (tex.in.rgba = { file: 2, ...placed[t]! }));
  parseManifest(JSON.stringify(set.manifest));
  expect(set.manifest.meshes[0]!.levels.map((level) => [level.file, level.surface?.file ?? -1, level.parts.length])).toEqual([[1, -1, 3], [0, 1, 3], [0, -1, 1]]);
  const w = world([{ mesh: 0, z: 0 }], { latencyMs: 50 }, {}, set, "rgba");
  // From far off the flat level is wanted, and nothing is asked for: no surface, and no texture either.
  w.run(1, -200);
  expect([w.drawn[0], w.shown[0], w.port.log]).toEqual([2, 0, []]);
  // The middle level is in the boot file and is drawn at once, flat. Its surface and skin are asked for by themselves,
  // from the mesh file. The card checks them against their hashes, so they were read from the right place.
  w.frame(-100);
  expect([w.drawn[0], w.shown[0]]).toEqual([1, 0]);
  w.run(1, -100);
  expect([w.shown[0], kinds(w, 3 + w.r.slot(0, 1)), w.card.surfaces.has(w.r.slot(0, 1))]).toEqual([1, ["x2"], true]);
  // The finest level comes with its surface and skin in one request, and until it does the tube is drawn as it was.
  w.run(1, -5);
  expect([w.drawn[0], w.shown[0], kinds(w, w.r.slot(0, 0)), w.lapsed[0], once(w)]).toEqual([0, 1, ["x3"], 0, true]);
  expect([...w.card.textures.values()].map((copy) => copy.top)).toEqual([64, 64, 64, 64, 64]);
  // Asked to keep everything: the finest level whole, the surface and skin of the middle one, whose first part the boot file has, and the textures.
  const [fine, middle] = set.manifest.meshes[0]!.levels;
  w.r.download();
  expect(w.port.filled).toEqual([...fine!.parts, ...middle!.parts.slice(1)].map((p) => p.bytes).concat(set.manifest.textures!.map((tex) => stepBytes("rgba", tex.role, 0, 1))));
});

test("a material whose every map it is not drawn without asks for each one's first step before another's base colour, its base colour first and its packed map last", () => {
  const order = (needed: boolean): number[] => {
    const w = world([], { latencyMs: 100 });
    w.assets.begin(0, 720, 1.2217);
    w.r.material(2, 512, 2);
    w.r.material(0, 512, 0.345, 3, needed);
    w.assets.end(new FramePacket(), 16);
    return w.port.log.filter((line) => line.split(" ")[1] === "ask").map((line) => Number(line.split(" ")[2]) - texSlot(SET, 0));
  };
  // The first body's hide is material 0, its textures 0 to 4; the second's, 2 m off, is material 2, its textures 6 to 10.
  expect(order(true).slice(0, 4)).toEqual([BASE, NORMAL, MRO, MAPS + BASE]);
  expect(order(false).slice(0, 2)).toEqual([BASE, MAPS + BASE]);
});

test("a texture asked for by itself climbs to the step it is shown at, and keeps every step it holds when shown smaller and then wider again: the eye moving lets nothing go and fetches nothing twice", () => {
  const w = world([]);
  let now = 0, drops = 0;
  const frame = (px: number): void => {
    now += 16;
    w.port.advance(now);
    w.packet.beginFrame();
    w.assets.begin(now, 720, 1.2217);
    w.r.shown(BASE, px, 1, true);
    w.assets.end(w.packet, now);
    w.card.take(w.packet);
    drops += w.packet.texDrops.length;
  };
  for (let f = 0; f < 600 && w.r.holds(BASE) < 2; f++) frame(256);
  expect([w.r.holds(BASE), w.card.textures.get(BASE)?.top]).toEqual([2, 256]);
  const { requests, fetched } = w.r.stats;
  for (let f = 0; f < 120; f++) frame(f < 60 ? 32 : 256);
  expect([w.r.holds(BASE), w.r.stats.requests - requests, w.r.stats.fetched - fetched, drops, w.r.wanting()]).toEqual([2, 0, 0, 0, 0]);
});

test("the inspector says what the card shows of a texture, what it was authored at, and what is wanted: a map authored a step under shows all it has", () => {
  const w = world([{ mesh: 0, z: 0 }]);
  w.run(8, -3.5);
  // At 3.5 m the hide's base colour wants its 512, which it was authored at; its packed map, authored at 256, shows 256.
  const base = inspectTexture(w.r, BASE), mro = inspectTexture(w.r, MRO);
  expect([base.showing, base.wanted, base.authored, base.most, base.lowered, base.why, base.state, base.onScreen]).toEqual([512, 512, 512, 512, false, "", "absent", true]);
  expect([mro.showing, mro.wanted, mro.authored, mro.variant, mro.tier]).toEqual([256, 256, 256, 256, 1024]);
  // Its bytes are those the card holds; more came over the network, as each copy brings the steps under it.
  expect([base.bytes, base.fetched >= base.bytes, base.coming, base.comingBytes]).toEqual([w.card.textures.get(BASE)!.bytes, true, 0, 0]);
  // The scene showed it 294 pixels across, and the first step as wide is the 512.
  expect(Math.round(base.asked)).toBe(294);
});

test("a texture whose step failed for good is told from one authored smaller: it shows less than it was authored at and is wanted at, and says it was lowered", () => {
  const set: Set = { files: SET.files, manifest: JSON.parse(JSON.stringify(SET.manifest)) as Manifest };
  set.manifest.textures![MAPS + BASE]!.in.bc!.hash[2] = "0000000000000000";
  const w = world([0, 1].map((i) => ({ mesh: i, x: 3 * i, z: 0 })), { latencyMs: 20 }, {}, set);
  w.run(8, -3.5);
  const failed = inspectTexture(w.r, MAPS + BASE), fine = inspectTexture(w.r, BASE);
  expect([failed.showing, failed.wanted, failed.most, failed.variant, failed.authored, failed.lowered, failed.why]).toEqual([128, 256, 128, 512, 512, true, ""]);
  expect([fine.lowered, fine.most]).toEqual([false, 512]);
});

test("the inspector says why a texture waits: for a lane, for its share of the card, and, once arrived, for the frame's bytes for the card", () => {
  // In the first frame six requests go and the rest wait for a lane.
  const busy = world([0, 1, 2].map((i) => ({ mesh: i, x: (i - 1) * 3, z: 0 })), { latencyMs: 200 });
  busy.frame(-3.5);
  const all = Array.from({ length: 3 * MAPS }, (_, t) => inspectTexture(busy.r, t));
  expect(all.filter((x) => x.state === "loading").length).toBeGreaterThan(0);
  expect([...new Set(all.filter((x) => x.state === "absent").map((x) => x.why))]).toEqual(["lanes"]);
  // With room for every first step and a little more, each texture shows 64 and waits for its share to climb. With less,
  // some first step does not come, and every climb waits for it.
  const firsts = SET.manifest.textures!.slice(0, 3 * MAPS).reduce((n, tex) => n + stepBytes("bc", tex.role, 0, blockOf("bc", tex.in.bc!)), 0);
  const climbing = (room: number): TextureInspection => {
    const w = world([0, 1, 2].map((i) => ({ mesh: i, x: (i - 1) * 3, z: 0 })), {}, { textureShare: room / tierOf("medium").gpuBytes });
    w.run(4, -3.5);
    return inspectTexture(w.r, MAPS + BASE);
  };
  const share = climbing(firsts + 1024), first = climbing(firsts - 1024);
  expect([share.showing, share.wanted, share.why, first.why]).toEqual([64, 512, "share", "firsts"]);
  // On a frame's bytes of 2 KB a copy that has arrived goes up a few rows a frame, and says so while it does.
  const slow = world([{ mesh: 0, z: 0 }], {}, { uploadBytes: 2 * 1024 });
  let seen: TextureInspection | null = null;
  for (let f = 0; f < 600 && !seen; f++) {
    slow.frame(-3.5);
    const x = inspectTexture(slow.r, BASE);
    if (x.state === "arrived" && x.sent > 0 && x.showing > 0) seen = x;
  }
  expect(seen).not.toBeNull();
  expect([seen!.why, seen!.coming > seen!.showing, seen!.sent < seen!.comingBytes]).toEqual(["allowance", true, true]);
});

test("the inspector says of a model each level's state, its surface, and its materials' textures, and why a level waits while it goes up in pieces", () => {
  const [level, surface, skin] = SET.manifest.meshes[0]!.levels[0]!.parts.map((p) => p.bytes);
  const w = world([{ mesh: 0, z: 0 }], {}, { uploadBytes: Math.floor(level! / 3) });
  let piece: LevelInspection | null = null;
  for (let f = 0; f < 600 && !piece; f++) {
    w.frame(-3.5);
    const l = inspectMesh(w.r, 0).levels[0]!;
    if (l.state === "arrived" && l.sent > 0) piece = l;
  }
  expect(piece).not.toBeNull();
  expect([piece!.why, piece!.bytes, piece!.sent < piece!.bytes]).toEqual(["allowance", level, true]);
  w.run(8, -3.5);
  const m = inspectMesh(w.r, 0);
  expect([m.id, m.known, m.page, m.pageState]).toEqual(["t:body_0", true, -1, null]);
  expect(m.levels.map((l) => [l.state, l.held, l.surface?.state ?? null, l.surface?.bytes ?? 0])).toEqual([["resident", false, "resident", surface! + skin!], ["absent", false, "absent", SET.manifest.meshes[0]!.levels[1]!.parts.slice(1).reduce((n, p) => n + p.bytes, 0)], ["resident", true, null, 0]]);
  expect(m.levels[0]!.materials).toEqual([{ material: 0, id: "t:hide_0", maps: [BASE, NORMAL, MRO, MASK, MASK2], layer: -1 }, { material: 1, id: "t:horn_0", maps: [HORN, -1, -1, -1, -1], layer: -1 }]);
});

test("a compressed texture climb takes a small lane at its stored size", () => {
  const set = { files: SET.files, manifest: structuredClone(SET.manifest) };
  const bc = set.manifest.textures![BASE]!.in.bc!;
  bc.stored = bc.hash.map((_, k) => k === 3 ? 4096 : stepBytes("bc", "base", k, 4));
  expect(stepBytes("bc", "base", 3, 4)).toBeGreaterThanOrEqual(SMALL_PART);
  const w = world([], { latencyMs: 10 }, {}, set);
  for (let frame = 1; frame <= 20; frame++) {
    const now = frame * 16;
    w.port.advance(now);
    w.packet.beginFrame();
    w.assets.begin(now, 720, 1.2217);
    w.r.shown(BASE, 512, 1, true);
    w.assets.end(w.packet, now);
    w.card.take(w.packet);
    if (w.r.holds(BASE) === 0 && w.r.flying) {
      expect(w.r.flyingLarge).toBe(0);
      expect(inspectTexture(w.r, BASE).comingBytes).toBeGreaterThan(SMALL_PART);
      return;
    }
  }
  throw new Error("the texture did not request its larger step");
});
