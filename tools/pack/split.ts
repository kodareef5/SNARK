// Splits a whole pack into the file a client fetches at start, the file it fetches a level at a time, the file it
// fetches a creature skeleton's clips and a mesh's face table from and the file of pages, and writes the manifest that
// says where everything is.

import { CELL, mipOffset } from "../../shared/pack/details.ts";
import { EMOTE_GROUP } from "../../shared/anim/emotes.ts";
import { ACT_CLIPS, ACT_GROUP } from "../../shared/anim/pose.ts";
import type { StoredGrip } from "../../shared/pack/grips.ts";
import { MANIFEST_VERSION, type Manifest, type ManifestClips, type ManifestFaces, type ManifestGrips, type ManifestFile, type ManifestLevel, type ManifestMesh, type MeshStub, type PageRows } from "../../shared/pack/manifest.ts";
import { clipMotionBytes, GRIP_POSE_FLOATS, GRIP_POSE_UNITS, HIT_PLANE_UNITS, SKIN_BYTES, SURFACE_BYTES, VERTEX_BYTES, clipRotBytes, detailsAtlas, lodVertices, meshFaces, meshReach, parsePack, readIndices, setTexture, textureOf, type Pack, type PackClip, type PackRig, type PackHeader, type PackHitSurface, type PackLod, type PackMesh } from "../../shared/pack/pack.ts";
import { farMeshId } from "../../shared/pack/far.ts";
import { PARTS_HEADER_BYTES, PARTS_MAGIC, PARTS_VERSION } from "../../shared/pack/stored.ts";
import { TEXTURE_ROLES } from "../../shared/pack/texture.ts";
import { partHash, partsAt } from "./manifest.ts";
import { PackBlob } from "./write.ts";

/**
 * A level of no more bytes than this is held with the coarsest, in the boot file or its mesh's page, and a skeleton's
 * clips of no more stay in the boot file: asking for either alone would cost more than it weighs.
 */
export const HELD_LEVEL_BYTES = 4096;
/** A page takes meshes until the levels it holds come to this many bytes. */
export const PAGE_BYTES = 24 * 1024;

export interface SplitFile {
  name: string;
  role: ManifestFile["role"];
  bytes: Uint8Array;
}

export interface SplitOptions {
  /** Trees whose stumps the client draws from their standing meshes. */
  cutTrees?: ReadonlySet<string>;
  /** Keep the skin-fitted hit geometry in its own file for the server and device checks. */
  separateHits?: boolean;
  /** Whether the boot file holds a mesh's smallest levels. Each mesh it does not is in a page. Every mesh where not given. */
  boot?: (id: string) => boolean;
  /** Boot meshes whose held levels need their material surface at first draw. */
  bootSurfaces?: ReadonlySet<string>;
  /** Where a paged mesh goes: meshes of two groups share no page, and in a group they go by place, then as the pack has them. */
  place?: (id: string) => readonly [group: number, place: number];
}

const pad4 = (n: number): number => (n + 3) & ~3;

/** A hard clip below this height keeps only the first section. Measure the packed vertices, rounded down to centimetres. */
export function crownFloor(pack: Pack, mesh: PackMesh): number {
  let low = Infinity;
  for (const lod of mesh.lods) {
    const runs = lod.sections;
    if (!runs || runs.length < 6) continue;
    const indices = readIndices(pack, lod), bytes = lodVertices(pack, lod);
    const vertices = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    for (let k = 3; k < runs.length; k += 3) {
      const end = runs[k + 1]! + runs[k + 2]!;
      for (let j = runs[k + 1]!; j < end; j++) low = Math.min(low, vertices.getInt16(indices[j]! * VERTEX_BYTES + 2, true));
    }
  }
  if (low === Infinity) return 0;
  return Math.max(0, Math.floor((mesh.center[1] + mesh.half[1] * (Math.max(-32767, low) / 32767)) * 100) / 100);
}

/** Where a level went. `surfaceAt` is where the mesh file's blob has its surface and skin when the boot file or a page has the rest of it, and -1 otherwise. */
interface Placed {
  /** 0 the boot file, 1 the mesh file, 2 a page. */
  file: number;
  lod: PackLod;
  sizes: number[];
  surfaceAt: number;
}

/**
 * The boot file holds the palette, the rigs, the survivor's clips but its acts', the details atlas and the smallest
 * levels of the meshes `boot` names: the coarsest and every one of HELD_LEVEL_BYTES or less, so a client that has it can draw those,
 * coarsely, and pose its own body. A landmark's far mesh has none held. Each other mesh's smallest levels are in its page,
 * with its row. Surfaces and skins go in the mesh file unless bootSurfaces keeps them with their levels. The boot and mesh
 * files are packs. The manifest locates a mesh file surface whose geometry lives elsewhere. Each creature
 * skeleton's clips are one part of the clip file, and so is each mesh's face table, which no pack holds. Neither the clip
 * file's parts nor the pages are yet deflated. The bytes of a part are what they were in the whole pack. So are the
 * rigs' grips (shared/pack/grips.ts), which the boot file leaves out. `blobs` are the pages' blobs.
 */
export function splitPack(whole: Uint8Array, name: string, opts: SplitOptions = {}): { files: SplitFile[]; manifest: Manifest; blobs: Uint8Array[]; rigHits?: Uint8Array } {
  const pack = parsePack(whole);
  const unresolved = pack.header.meshes.find(m => m.sharedRig);
  if (unresolved) throw new Error(`${unresolved.id}: assemble its shared rig ${unresolved.sharedRig!.id} before streaming`);
  const isBoot = opts.boot ?? (() => true);
  const place = opts.place ?? (() => [0, 0] as const);
  const blobs = [new PackBlob(), new PackBlob()];
  const headers: PackHeader[] = blobs.map((b) => ({ paletteOffset: b.append(pack.palette), meshes: [], rigs: [], clips: [] }));
  const hits: Record<string, PackHitSurface[]> = Object.create(null);
  // Only a rider reaches for a bar, so the grips are a part of the clip file.
  const grips = writeGrips(pack.header.rigs);
  headers[0]!.rigs = pack.header.rigs.map(({ grips: _, ...rig }) => {
    if (!opts.separateHits || !rig.hitSurfaces) return rig;
    const { hitSurfaces, ...drawing } = rig;
    hits[rig.id] = hitSurfaces;
    return drawing;
  });
  // The sections in the mesh file name materials, so it lists them.
  if (pack.header.materials) headers[1]!.materials = pack.header.materials;
  if (pack.header.textures) headers[1]!.textures = pack.header.textures;
  const details = pack.header.details;
  let finer: Uint8Array | undefined;
  if (details) {
    if (details.atlas.firstMip) throw new Error("splitPack needs the full details atlas");
    const side = details.atlas.side, firstMip = Math.max(0, Math.log2(side / CELL));
    const all = detailsAtlas(pack), at = mipOffset(side, firstMip);
    if (at > 0) finer = all.subarray(0, at);
    const rgba = all.subarray(at), pixels = rgba.length / 4;
    const planes = new Uint8Array(rgba.length);
    for (let c = 0; c < 4; c++) {
      for (let i = 0; i < pixels; i++) planes[c * pixels + i] = rgba[4 * i + c]!;
    }
    headers[0]!.details = { ...details, atlas: { side, ...(firstMip ? { firstMip } : {}), offset: blobs[0]!.append(planes), planar: true } };
  }
  // A landmark's far mesh is fetched a level at a time like the finer levels of any other.
  const far = new Set((pack.header.landmarks ?? []).map((row) => farMeshId(row.name)));
  const held = (m: (typeof pack.header.meshes)[number], level: number, bytes: number): boolean => !far.has(m.id) && (level === m.lods.length - 1 || bytes <= HELD_LEVEL_BYTES);
  const firstBytes = (lod: PackLod): number => pad4(lod.indexCount * lod.indexBytes) + lod.vertexCount * VERTEX_BYTES;
  // Paged meshes by group and place, each page as many as its bytes allow.
  const pageOf = new Int32Array(pack.header.meshes.length).fill(-1);
  const paged = pack.header.meshes.map((m, i) => i).filter((i) => !isBoot(pack.header.meshes[i]!.id));
  const at = paged.map((i) => place(pack.header.meshes[i]!.id));
  const order = paged.map((_, k) => k).sort((a, b) => at[a]![0] - at[b]![0] || at[a]![1] - at[b]![1] || paged[a]! - paged[b]!);
  const pages: PackBlob[] = [];
  let group = NaN;
  let size = 0;
  for (const k of order) {
    const m = pack.header.meshes[paged[k]!]!;
    const bytes = m.lods.reduce((sum, lod, l) => sum + (held(m, l, firstBytes(lod)) ? pad4(firstBytes(lod)) : 0), 0);
    if (pages.length === 0 || at[k]![0] !== group || (size > 0 && size + bytes > PAGE_BYTES)) {
      pages.push(new PackBlob());
      size = 0;
    }
    group = at[k]![0];
    size += bytes;
    pageOf[paged[k]!] = pages.length - 1;
  }
  const bootMaterial = (index: number): number => {
    const material = { ...pack.header.materials![index]! };
    const materials = headers[0]!.materials ??= [];
    const known = materials.findIndex((m) => m.id === material.id);
    if (known >= 0) return known;
    for (const role of TEXTURE_ROLES) {
      const t = textureOf(material, role);
      if (t < 0) continue;
      const texture = pack.header.textures![t]!;
      const textures = headers[0]!.textures ??= [];
      const local = textures.findIndex((row) => row.id === texture.id && row.role === texture.role);
      setTexture(material, role, local < 0 ? textures.push(texture) - 1 : local);
    }
    return materials.push(material) - 1;
  };
  const placed: Placed[][] = [];
  pack.header.meshes.forEach((m, i) => {
    const levels: Placed[] = [];
    m.lods.forEach((lod, level) => {
      const sizes = [firstBytes(lod)];
      if (lod.surfaceOffset !== undefined) sizes.push(lod.vertexCount * SURFACE_BYTES);
      if (lod.skinOffset !== undefined) sizes.push(lod.vertexCount * SKIN_BYTES);
      const bytes = sizes[0]!;
      const rest = (sizes[1] ?? 0) + (sizes[2] ?? 0);
      const file = !held(m, level, bytes) ? 1 : pageOf[i]! < 0 ? 0 : 2;
      const blob = file === 2 ? pages[pageOf[i]!]! : blobs[file]!;
      const keepSurface = file === 1 || (file === 0 && opts.bootSurfaces?.has(m.id));
      const at = blob.append(pack.blob.subarray(lod.indexOffset, lod.indexOffset + bytes + (keepSurface ? rest : 0)));
      const surfaceAt = !keepSurface && rest > 0 ? blobs[1]!.append(pack.blob.subarray(lod.indexOffset + bytes, lod.indexOffset + bytes + rest)) : -1;
      const { surfaceOffset, skinOffset, sections, ...flat } = lod;
      const moved: PackLod = { ...(keepSurface ? lod : flat), indexOffset: at, vertexOffset: at + pad4(lod.indexCount * lod.indexBytes) };
      if (file === 0 && keepSurface && sections) moved.sections = sections.map((n, k) => k % 3 === 0 ? bootMaterial(n) : n);
      if (keepSurface && surfaceOffset !== undefined) moved.surfaceOffset = at + bytes;
      if (keepSurface && skinOffset !== undefined) moved.skinOffset = at + bytes + sizes[1]!;
      levels.push({ file, lod: moved, sizes, surfaceAt });
    });
    placed.push(levels);
    const { flat: _, faces: __, ...mesh } = m;
    for (const file of [0, 1]) {
      const lods = levels.filter((l) => l.file === file).map((l) => l.lod);
      // A file's levels are the mesh's own in the same order, so those with a surface still come first.
      const surfaced = lods.filter((l) => l.surfaceOffset !== undefined).length;
      if (lods.length > 0) headers[file]!.meshes.push(surfaced > 0 ? { ...mesh, lods, flat: surfaced } : { ...mesh, lods });
    }
  });
  const rot = (c: PackClip): Uint8Array => pack.blob.subarray(c.rotOffset, c.rotOffset + c.frames * clipRotBytes(c.bones));
  const root = (c: PackClip): Uint8Array => pack.blob.subarray(c.rootOffset, c.rootOffset + clipMotionBytes(c));
  const rigOf = (c: PackClip): string => (ACT_CLIPS.has(c.id) ? ACT_GROUP : c.id.slice(0, c.id.lastIndexOf("/")));
  const skeletons = new Map<string, PackClip[]>();
  for (const r of pack.header.rigs) if (r.names) skeletons.set(r.id, []);
  // The survivors' emotes (shared/anim/emotes.ts) and acts come after the first frame too: a body plays one once they have come.
  skeletons.set(EMOTE_GROUP, []);
  skeletons.set(ACT_GROUP, []);
  skeletons.set("human/skate", []);
  for (const c of pack.header.clips) skeletons.get(rigOf(c))?.push(c);
  const parts: Uint8Array[] = [];
  const streamed: ManifestClips[] = [];
  let end = PARTS_HEADER_BYTES;
  for (const [rig, list] of skeletons) {
    const seen = new Map<string, number>();
    const clips: ManifestClips["clips"] = [];
    const samples: Uint8Array[] = [];
    let bytes = 0;
    for (const source of list) {
      const { rotOffset, rootOffset, ...c } = source;
      const key = [rotOffset, rootOffset, c.frames, c.bones, c.jointBytes ?? 0].join("/");
      const prior = seen.get(key);
      if (prior === undefined) {
        seen.set(key, clips.length);
        const r = rot(source), m = root(source);
        samples.push(r, m);
        bytes += r.length + m.length;
        clips.push(c);
      } else clips.push({ ...c, sameAs: prior });
    }
    if (!bytes || (bytes <= HELD_LEVEL_BYTES && rig !== "human/skate")) continue;
    const part = new Uint8Array(bytes);
    let at = 0;
    for (const run of samples) { part.set(run, at); at += run.length; }
    streamed.push({ rig, file: 2, at: end, part: { bytes, hash: "" }, clips });
    parts.push(part);
    end += bytes;
  }
  const faces: ManifestFaces[] = [];
  pack.header.meshes.forEach((m, i) => {
    const bytes = meshFaces(pack, m);
    if (!bytes) return;
    faces.push({ mesh: i, file: 2, at: end, part: { bytes: bytes.length, hash: "" } });
    parts.push(bytes);
    end += bytes.length;
  });
  let gripPart: ManifestGrips | undefined;
  if (grips) {
    gripPart = { file: 2, at: end, part: { bytes: grips.length, hash: "" } };
    parts.push(grips);
    end += grips.length;
  }
  const away = new Set(streamed.map((e) => e.rig));
  for (const c of pack.header.clips) if (!away.has(rigOf(c))) headers[0]!.clips.push({ ...c, ...blobs[0]!.appendClip(rot(c), root(c)) });

  // Skin-fitted hulls use four decimal places. Other authored precision stays in the header.
  const boot = headers[0]!, blob = blobs[0]!;
  for (const rig of boot.rigs) for (const surface of rig.hitSurfaces ?? []) for (const bone of surface.bones) for (const piece of bone.pieces) {
    const values = piece.planes;
    if (!values.length || values.length % 4) continue;
    const bytes = new Uint8Array(values.length * 2), plane = new DataView(bytes.buffer);
    const exact = values.every((value, k) => {
      plane.setInt16(k * 2, Math.round(value * HIT_PLANE_UNITS), true);
      return Object.is(plane.getInt16(k * 2, true) / HIT_PLANE_UNITS, value);
    });
    if (!exact) continue;
    boot.hitPlaneOffset ??= blob.size;
    blob.append(bytes);
    piece.planes = [values.length];
  }

  const files: SplitFile[] = [
    { name: `${name}.boot.snpk`, role: "boot", bytes: blobs[0]!.file(headers[0]!) },
    { name: `${name}.mesh.snpk`, role: "mesh", bytes: blobs[1]!.file(headers[1]!) },
  ];
  if (parts.length > 0) {
    const bytes = new Uint8Array(end);
    new DataView(bytes.buffer).setUint32(0, PARTS_MAGIC, true);
    new DataView(bytes.buffer).setUint16(4, PARTS_VERSION, true);
    const owners = [...streamed, ...faces, ...(gripPart ? [gripPart] : [])];
    parts.forEach((p, k) => bytes.set(p, owners[k]!.at));
    for (const e of owners) e.part.hash = partsAt(bytes, e.at, [e.part.bytes])[0]!.hash;
    files.push({ name: `${name}.clip.snpt`, role: "clip", bytes });
  }
  const pageFile = files.length;
  const pageBlobs = pages.map(joined);
  if (pages.length > 0) files.push({ name: `${name}.page.snpt`, role: "page", bytes: new Uint8Array(PARTS_HEADER_BYTES) });
  if (finer) files.push({ name: `${name}.details.bin`, role: "details", bytes: finer });
  const blobAt = files.slice(0, 2).map((f) => parsePack(f.bytes).blobAt);
  const meshes = pack.header.meshes.map((m, i): ManifestMesh => {
    const out: ManifestMesh = { id: m.id, center: m.center, half: m.half, reach: meshReach(pack, m), levels: [] };
    if (opts.cutTrees?.has(m.id)) {
      const floor = crownFloor(pack, m);
      if (floor > 0) out.crownY = floor;
    }
    if (m.skeleton !== undefined) out.skeleton = m.skeleton;
    if (m.rig !== undefined) out.rig = m.rig;
    if (m.skeleton !== undefined && m.lods[0]!.vertexCount > 0) out.bone = lodVertices(pack, m.lods[0]!)[7]!;
    if (m.flat !== undefined) out.flat = m.flat;
    if (m.uv !== undefined) out.uv = m.uv;
    if (m.seeThrough) out.seeThrough = true;
    if (pageOf[i]! >= 0) out.page = pageOf[i]!;
    out.levels = placed[i]!.map((l, k): ManifestLevel => {
      const inPage = l.file === 2;
      const at = inPage ? l.lod.indexOffset : blobAt[l.file]! + l.lod.indexOffset;
      const first = inPage ? partsAt(pageBlobs[pageOf[i]!]!, at, l.sizes.slice(0, 1)) : partsAt(files[l.file]!.bytes, at, l.surfaceAt < 0 ? l.sizes : l.sizes.slice(0, 1));
      const level: ManifestLevel = { file: inPage ? pageFile : l.file, at, verts: l.lod.vertexCount, tris: l.lod.indexCount / 3, index: l.lod.indexBytes, error: l.lod.error, parts: first };
      if (l.surfaceAt >= 0) {
        level.surface = { file: 1, at: blobAt[1]! + l.surfaceAt };
        level.parts.push(...partsAt(files[1]!.bytes, level.surface.at, l.sizes.slice(1)));
      }
      const sections = m.lods[k]!.sections;
      if (sections) level.sections = sections;
      const zones = m.lods[k]!.zones;
      if (zones) level.zones = zones;
      return level;
    });
    return out;
  });
  const manifest: Manifest = { version: MANIFEST_VERSION, files: files.map((f) => ({ name: f.name, bytes: f.bytes.length, role: f.role })), boot: 0, clipHash: pack.clips.hash, meshes };
  if (streamed.length > 0) manifest.clips = streamed;
  if (faces.length > 0) manifest.faces = faces;
  if (gripPart) manifest.grips = gripPart;
  if (pack.header.materials) manifest.materials = pack.header.materials;
  if (pack.header.textures) manifest.textures = pack.header.textures.map((t) => ({ ...t, in: {} }));
  if (pack.header.landmarks) manifest.landmarks = pack.header.landmarks;
  if (pages.length > 0) {
    manifest.pages = pages.map(() => ({ file: pageFile, at: 0, part: { bytes: 0, hash: "" } }));
    files[pageFile]!.bytes = writePages(manifest, pageBlobs);
  }
  const rigHits = Object.keys(hits).length ? new TextEncoder().encode(JSON.stringify(hits)) : undefined;
  if (rigHits) manifest.rigHits = `rig-hits.${partHash(rigHits)}.json`;
  return { files, manifest, blobs: pageBlobs, rigHits };
}

/** The grip part of `rigs` (shared/pack/grips.ts), or null where none has a grip. */
export function writeGrips(rigs: readonly PackRig[]): Uint8Array | null {
  const rows: Record<string, StoredGrip[]> = {};
  const runs: Uint8Array[] = [];
  let end = 0;
  for (const rig of rigs) {
    if (!rig.grips?.length) continue;
    rows[rig.id] = rig.grips.map((grip): StoredGrip => {
      const { poses } = grip;
      const words = poses.map((n) => Math.round(n * GRIP_POSE_UNITS));
      if (poses.length === 0 || !words.every((n) => Number.isInteger(n) && n >= -0x80000000 && n <= 0x7fffffff)) return grip;
      const bytes = new Uint8Array(poses.length * 4);
      for (let k = 0; k < words.length; k++) {
        const delta = (words[k]! - (words[k - GRIP_POSE_FLOATS] ?? 0)) | 0;
        const zigzag = (delta << 1) ^ (delta >> 31);
        for (let byte = 0; byte < 4; byte++) bytes[byte * words.length + k] = zigzag >>> (byte * 8);
      }
      runs.push(bytes);
      end += bytes.length;
      return { ...grip, poses: [poses.length], at: end - bytes.length };
    });
  }
  if (Object.keys(rows).length === 0) return null;
  const json = new TextEncoder().encode(JSON.stringify(rows));
  const head = (json.length + 3) & ~3;
  const out = new Uint8Array(4 + head + end).fill(0x20, 4 + json.length, 4 + head);
  new DataView(out.buffer).setUint32(0, head, true);
  out.set(json, 4);
  let at = 4 + head;
  for (const run of runs) {
    out.set(run, at);
    at += run.length;
  }
  return out;
}

/**
 * A landmark's pack split as the build writes it: every mesh in a page but its far mesh, whose row the manifest holds
 * and whose levels stream from the mesh file, so its boot file holds the palette alone and a client waits for none of
 * its pieces before its first frame.
 */
export function splitLandmark(whole: Uint8Array, name: string): { files: SplitFile[]; manifest: Manifest; blobs: Uint8Array[] } {
  return splitPack(whole, name, { boot: (id) => id === farMeshId(name) });
}

/** A blob's bytes as one array. */
function joined(b: PackBlob): Uint8Array {
  const out = new Uint8Array(b.size);
  let at = 0;
  for (const p of b.parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** The rows page `p` holds: its meshes', the materials their sections name and the textures those name. */
function pageRows(m: Manifest, p: number): PageRows {
  const meshes = m.meshes.flatMap((mesh, i): [number, ManifestMesh][] => (mesh.page === p ? [[i, mesh]] : []));
  const materials = [...new Set(meshes.flatMap(([, mesh]) => mesh.levels.flatMap((l) => (l.sections ?? []).filter((_, k) => k % 3 === 0))))].sort((a, b) => a - b);
  const textures = [...new Set(materials.flatMap((k) => TEXTURE_ROLES.map((role) => textureOf(m.materials![k]!, role)).filter((t) => t >= 0)))].sort((a, b) => a - b);
  return { meshes, materials: materials.map((k) => [k, m.materials![k]!]), textures: textures.map((t) => [t, m.textures![t]!]) };
}

/**
 * The page file as the manifest's rows now stand: each page its rows as JSON and its blob, one after another behind a
 * parts header, with `pages` saying where each is and its hash. Rows say where everything else is, so this is written
 * again once the other files are stored.
 */
export function writePages(m: Manifest, blobs: readonly Uint8Array[]): Uint8Array {
  const pages = blobs.map((blob, p) => {
    const json = new TextEncoder().encode(JSON.stringify(pageRows(m, p)));
    const bytes = new Uint8Array(4 + pad4(json.length) + blob.length).fill(0x20, 4 + json.length, 4 + pad4(json.length));
    new DataView(bytes.buffer).setUint32(0, json.length, true);
    bytes.set(json, 4);
    bytes.set(blob, 4 + pad4(json.length));
    return bytes;
  });
  const out = new Uint8Array(pages.reduce((sum, p) => sum + p.length, PARTS_HEADER_BYTES));
  new DataView(out.buffer).setUint32(0, PARTS_MAGIC, true);
  new DataView(out.buffer).setUint16(4, PARTS_VERSION, true);
  let at = PARTS_HEADER_BYTES;
  pages.forEach((bytes, p) => {
    out.set(bytes, at);
    const file = m.pages![p]!.file;
    m.pages![p] = { file, at, part: { bytes: bytes.length, hash: partHash(bytes) } };
    at += bytes.length;
  });
  m.files[m.pages![0]!.file]!.bytes = out.length;
  return out;
}

/**
 * The manifest as a client first reads it: in full, the rows of the meshes the boot file holds and of the materials and
 * textures one of those, or none of the paged, is drawn with, or that `named` says the client finds by name; every
 * other mesh a stub and every other material and texture null, its row in a page.
 */
export function bootManifest(m: Manifest, named: (material: string) => boolean = () => false): unknown {
  const paged = new Set<number>();
  const kept = new Set<number>();
  for (const mesh of m.meshes) for (const l of mesh.levels) for (let k = 0; k < (l.sections?.length ?? 0); k += 3) (mesh.page === undefined ? kept : paged).add(l.sections![k]!);
  const away = (k: number): boolean => paged.has(k) && !kept.has(k) && !named(m.materials![k]!.id);
  const textures = new Set<number>();
  const used = new Set<number>();
  (m.materials ?? []).forEach((mat, k) => {
    for (const role of TEXTURE_ROLES) {
      const t = textureOf(mat, role);
      if (t < 0) continue;
      used.add(t);
      if (!away(k)) textures.add(t);
    }
  });
  const meshes = m.meshes.map((mesh): ManifestMesh | MeshStub => {
    if (mesh.page === undefined) return mesh;
    const stub: MeshStub = { id: mesh.id, page: mesh.page, count: mesh.levels.length };
    if (mesh.skeleton !== undefined) stub.skeleton = mesh.skeleton;
    if (mesh.rig !== undefined) stub.rig = mesh.rig;
    if (mesh.bone !== undefined) stub.bone = mesh.bone;
    if (mesh.seeThrough) stub.seeThrough = true;
    return stub;
  });
  const out: Record<string, unknown> = { ...m, meshes };
  if (m.materials) out.materials = m.materials.map((mat, k) => (away(k) ? null : mat));
  if (m.textures) out.textures = m.textures.map((t, k) => (used.has(k) && !textures.has(k) ? null : t));
  delete out.sounds;
  return out;
}
