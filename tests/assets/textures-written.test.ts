// The texture build as `bun run build` runs it (tools/pack/encode.ts writeTextures): each texture stored as soon as it
// is encoded and written once those before it are, to the files and manifest that encoding every texture and storing
// the files whole make. What it holds is counted here in textures; the build's measured footprint is the proof at scale.
import { expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { REPAIRS_MATERIAL, ROAD_MATERIAL } from "../../content/surfaces.ts";
import { MANIFEST_VERSION, storedStep, type Manifest } from "../../shared/pack/manifest.ts";
import { joinPicture } from "../../shared/pack/picture.ts";
import { textureParts } from "../../client/core/assets/port.ts";
import { unfilterPart } from "../../shared/pack/stored.ts";
import { MAP_ROLES, TEXTURE_FORMATS, pictureBytes, type TextureRole } from "../../shared/pack/texture.ts";
import { Rng } from "../../shared/rng.ts";
import { buildTextures, eachTexture, writeTextures, type TextureSource } from "../../tools/pack/encode.ts";
import { pictureEligible, pictureVersion } from "../../tools/pack/pictures.ts";
import { partHash } from "../../tools/pack/manifest.ts";
import { splitPack } from "../../tools/pack/split.ts";
import { storeParts } from "../../tools/pack/store.ts";
import { materialMips, writeTextureFile } from "../../tools/pack/texture.ts";
import { textureRanges } from "../../tools/sizes.ts";
import { TUBE, TUBE_PIXELS, tubePack, tubePictures } from "../fixtures/textured.ts";

const mips = materialMips(tubePictures()) as Record<TextureRole, Uint8Array[]>;

/** Pictures 1 to `top` pixels across of a smooth pattern that `seed` varies, which deflates, or with `seed` 0 of noise, which does not. */
function pattern(top: number, seed: number): Uint8Array[] {
  const rng = new Rng(7);
  return Array.from({ length: Math.log2(top) + 1 }, (_, i) => {
    const n = 1 << i;
    return Uint8Array.from({ length: n * n * 4 }, (_, k) => {
      const [x, y] = [(k >> 2) % n, Math.floor((k >> 2) / n)];
      if ((k & 3) === 3) return 255;
      return seed === 0 ? rng.int(256) : (((x * 255) / n + (y * 97) / n + seed * (k & 3) * 31 + ((x ^ y) & seed)) | 0) & 255;
    });
  });
}

/** The tube's five textures, which its pack names, and four of 128 pixels it does not, which have a second step. */
function sources(): TextureSource[] {
  return [
    ...MAP_ROLES.map((role) => ({ id: `${TUBE}/${role}`, role, top: TUBE_PIXELS, mips: () => mips[role] })),
    ...(["base", "normal", "mro", "mask"] as const).map((role, k) => ({ id: `test:large_${role}`, role, top: 128, mips: () => pattern(128, (k + 1) % 4) })),
  ];
}

test("written a texture at a time, the texture files and the manifest are those of every texture encoded and each file stored whole", async () => {
  const dir = mkdtempSync(join(tmpdir(), "snark-written-"));
  try {
    const capped = { id: "test:small_base", top: 64, role: "base" as const, mips: () => pattern(64, 1) };
    const secondMask = { id: "test:small_mask2", top: 64, role: "mask2" as const, mips: () => pattern(64, 0) };
    const all = [capped, secondMask, ...sources()];
    const whole = splitPack(tubePack(), "tube");
    for (const s of [capped, all.find((s) => s.id === "test:large_base")!]) {
      const base = whole.manifest.textures!.length;
      whole.manifest.textures!.push({ id: s.id, role: s.role, top: s.top, in: {} });
      whole.manifest.materials!.push({ ...whole.manifest.materials![0]!, id: s.id + "_mat", base });
    }
    const manifest = structuredClone(whole.manifest);
    const raw = await buildTextures(whole.manifest, all, "tube", { workers: 2, cache: null });
    const files = [...whole.files, ...raw.files];
    const stored = await storeParts(files, whole.manifest, { workers: 2, cache: null, only: files.flatMap((f, i) => (f.role === "tex" ? [i] : [])) });
    const tex = whole.manifest.files.flatMap((f, i) => (f.role === "tex" ? [{ entry: f, bytes: stored.files[i]!.bytes }] : []));
    for (const { entry, bytes } of tex) entry.name = entry.name.replace(/\.(\w+)$/, `.${partHash(bytes)}.$1`);

    const written = await writeTextures(manifest, all, "tube", dir, { workers: 2, cache: null, parts: null });
    expect(JSON.stringify(manifest)).toBe(JSON.stringify(whole.manifest));
    expect(readdirSync(dir).sort()).toEqual(tex.map((t) => t.entry.name).sort());
    for (const { entry, bytes } of tex) expect([entry.name, Buffer.compare(readFileSync(join(dir, entry.name)), bytes)]).toEqual([entry.name, 0]);
    // Megapixels are summed in the order the threads finish, so in their last digits they differ from run to run.
    const counted = (r: { pictures: number; encoded: number; megapixels: number }) => ({ ...r, megapixels: r.megapixels.toFixed(6) });
    expect([written.raw, counted(written.report), written.stored]).toEqual([raw.files.reduce((sum, f) => sum + f.bytes.length, 0), counted(raw.report), stored.report]);
    // Some steps are stored deflated and some as they are, so the manifest says of some textures what each step is stored in.
    expect(stored.report.deflated).toBeGreaterThan(0);
    expect(stored.report.deflated).toBeLessThan(stored.report.parts);
    const small = manifest.textures![manifest.materials!.find((m) => m.id === capped.id + "_mat")!.base]!;
    const large = manifest.textures![manifest.materials!.find((m) => m.id === "test:large_base_mat")!.base]!;
    expect([small.id, small.top, large.id, large.top]).toEqual([capped.id, 64, "test:large_base", 128]);
    const mask = manifest.textures!.find((t) => t.id === "test:large_mask")!;
    const mask2 = manifest.textures!.find((t) => t.id === secondMask.id)!;
    expect([mask.role, mask2.role]).toEqual(["mask", "mask2"]);
    for (const format of TEXTURE_FORMATS) {
      expect(textureParts(mask2, format, 0)).toEqual(textureParts(mask, format, 1).slice(0, 1));
      const first = textureParts(small, format, 0);
      const chain = textureParts(large, format, 1);
      expect(first).toEqual(chain.slice(0, 1));
      const bytes = readFileSync(join(dir, manifest.files[large.in[format]!.file]!.name));
      for (const p of chain) {
        const stored = bytes.subarray(p.offset, p.offset + p.length);
        const raw = p.inflated ? unfilterPart(inflateRawSync(stored), p.inflated)! : stored;
        expect(partHash(raw)).toBe(p.hash);
      }
    }
    const variant = small.in.astc!;
    const shared = textureRanges(manifest, "astc", Infinity);
    expect(new Set(shared.map((r) => r.hash)).size).toBe(shared.length);
    // An independent copy of the smaller texture still counts against the duplicate budget.
    variant.file = manifest.files.push({ ...manifest.files[variant.file]!, name: "separate_copy.sntx" }) - 1;
    const copies = textureRanges(manifest, "astc", Infinity);
    expect(copies.filter((r) => r.hash === variant.hash[0]).length).toBe(2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the textures are handed on in order, and a texture's pictures are asked for only once those before it are handed on and all but the last taken", async () => {
  let [asked, handed, taken] = [0, 0, 0];
  const seen: number[][] = [];
  const counted = sources().map((s) => ({ ...s, mips: () => (seen.push([asked++, handed, taken]), s.mips()) }));
  const { places } = await eachTexture(counted, { workers: 2, cache: null }, async () => {
    // One texture is taken at a time.
    expect(taken).toBe(handed);
    handed++;
    await new Promise((next) => setImmediate(next));
    taken++;
  });
  expect(places).toEqual(counted.map((_, k) => k));
  expect(seen).toEqual(counted.map((_, k) => [k, k, Math.max(0, k - 1)]));
  expect([handed, taken]).toEqual([counted.length, counted.length]);
});

test("with nothing left to be stored, every texture is in its file by the time the one after the next is encoded", async () => {
  const dir = mkdtempSync(join(tmpdir(), "snark-written-"));
  try {
    const sizes: number[][] = [];
    const order: string[] = [];
    const counted = sources().map((s) => ({ ...s, mips: () => {
      order.push(s.id);
      sizes.push(TEXTURE_FORMATS.map((format) => statSync(join(dir, `tube.tex.${format}.sntx`)).size));
      return s.mips();
    } }));
    const manifest = splitPack(tubePack(), "tube").manifest;
    await writeTextures(manifest, counted, "tube", dir, { workers: 2, cache: null, parts: null, storing: 0 });
    // A file is opened empty and its header written last: when texture k is asked for, it ends where texture k - 1 starts.
    const starts = order.map((id) => TEXTURE_FORMATS.map((format) => manifest.textures!.find((t) => t.id === id)!.in[format]!.at));
    expect(sizes).toEqual(counted.map((_, k) => (k < 2 ? [0, 0, 0] : starts[k - 1]!)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a build whose textures are all made from what the last one's were takes its files and asks for no pictures", async () => {
  const root = mkdtempSync(join(tmpdir(), "snark-built-"));
  try {
    const built = join(root, "built");
    let asked = 0;
    /** The sources with what each is made from; `changed` names one whose pictures are others now. */
    const keyed = (changed = ""): TextureSource[] => sources().map((s) => ({ ...s, mips: () => (asked++, s.mips()), key: () => `${s.id} ${s.id === changed ? "painted again" : "as painted"}` }));
    const build = async (to: string, list: TextureSource[], opts: { built?: string | null } = { built }) => {
      const dir = join(root, to);
      mkdirSync(dir);
      const manifest = structuredClone(splitPack(tubePack(), "tube").manifest);
      const out = await writeTextures(manifest, list, "tube", dir, { workers: 2, cache: null, parts: null, ...opts });
      const files = readdirSync(dir).sort().map((f) => [f, partHash(new Uint8Array(readFileSync(join(dir, f))))]);
      return { manifest, files, out, dir };
    };
    const first = await build("first", keyed());
    expect(asked).toBe(sources().length);
    expect(first.out.report.taken).toBeUndefined();
    // The same again: its files and its manifest are the first's, and no picture was decoded.
    const second = await build("second", keyed());
    expect(asked).toBe(sources().length);
    expect([second.out.report.taken, second.out.report.encoded, second.out.report.pictures]).toEqual([true, 0, first.out.report.pictures]);
    expect(second.files).toEqual(first.files);
    expect(second.manifest).toEqual(first.manifest);
    expect(second.out.raw).toBe(first.out.raw);
    // They are the kept files themselves where the disk allows, not copies.
    expect(statSync(join(second.dir, second.files[0]![0]!)).nlink).toBeGreaterThan(1);
    // One texture painted again: every picture is asked for, and the files are made anew.
    const third = await build("third", keyed(`${TUBE}/base`));
    expect(asked).toBe(sources().length * 2);
    expect(third.out.report.taken).toBeUndefined();
    expect(third.manifest).toEqual(first.manifest);
    // A texture that cannot say what it is made from keeps the build from being taken, and from being kept.
    const plain = await build("plain", sources());
    expect(plain.out.report.taken).toBeUndefined();
    expect(plain.files).toEqual(first.files);
    // With nowhere to keep them, nothing is taken.
    const none = await build("none", keyed(), { built: null });
    expect(none.out.report.taken).toBeUndefined();
    // Two builds of a name are kept, the two used last.
    await build("fourth", keyed("test:large_base"));
    await build("fifth", keyed("test:large_normal"));
    expect(readdirSync(built).filter((e) => e.startsWith("tube.")).length).toBe(2);
    asked = 0;
    await build("again", keyed("test:large_normal"));
    expect(asked).toBe(0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("picture steps keep their wire hashes between ordinary BC steps", async () => {
  for (const role of ["mask", "mask2"] as const) expect(pictureEligible("test:cloth", role)).toBe(false);
  for (const material of [ROAD_MATERIAL, REPAIRS_MATERIAL]) expect(pictureEligible(material + "/mro", "mro")).toBe(false);
  const wire = joinPicture(new Uint8Array(480).fill(31));
  const pictures = Array.from({ length: 10 }, (_, k) => k === 8 ? wire : new Uint8Array(pictureBytes("bc", "base", 1 << k, 4)).fill(k));
  const entries = [pictures, pictures.slice(0, 9)].map(p => ({ role: "base" as const, block: 4, pictures: p, pictureSteps: 4 }));
  const { bytes, placed } = writeTextureFile("bc", entries, true);
  const manifest = splitPack(tubePack(), "tube").manifest;
  manifest.meshes = [];
  delete manifest.clips;
  delete manifest.faces;
  manifest.files = [{ name: "mixed.sntx", bytes: bytes.length, role: "tex", format: "bc" }];
  manifest.textures = placed.map((p, i) => ({ id: "test:mixed" + i, role: "base", top: i ? 256 : 512, in: { bc: { file: 0, ...p } } }));
  const result = await storeParts([{ name: "mixed.sntx", role: "tex", bytes }], manifest, { workers: 1, cache: null });
  const [long, short] = manifest.textures.map(t => t.in.bc!);
  expect(long!.at).toBe(short!.at);
  expect(short!.stored).toEqual(long!.stored!.slice(0, 3));
  expect(short!.hash).toEqual(long!.hash.slice(0, 3));
  const before = storedStep(long!, "bc", "base", 0) + storedStep(long!, "bc", "base", 1);
  expect(storedStep(long!, "bc", "base", 2)).toBe(wire.length);
  expect(result.files[0]!.bytes.subarray(long!.at + before, long!.at + before + wire.length)).toEqual(wire);
  expect(long!.hash[2]).toBe(partHash(wire));
  expect(long!.stored![3]).toBeLessThan(pictures[9]!.length);
  expect(long!.pictures).toBe(4);
});

test("a host reuses its texture build until missing cooked pictures arrive", async () => {
  const dir = mkdtempSync(join(tmpdir(), "snark-cooked-"));
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  try {
    const opts = { built: join(dir, "built"), cache: join(dir, "cache"), parts: null, python: join(dir, "absent"), pictures: true, workers: 1 };
    let reads = 0;
    const digest = (data: string | Uint8Array) => createHash("sha256").update(data).digest();
    const paint = (value: number) => {
      const mips = Array.from({ length: 9 }, (_, i) => {
        const rgba = new Uint8Array(4 ** i * 4).fill(value);
        for (let a = 3; a < rgba.length; a += 4) rgba[a] = 255;
        return rgba;
      });
      const pixels = digest(mips[8]!).toString("hex");
      const source = { id: "paint" + value, role: "mro" as const, top: 256, mips: () => { reads++; return mips; }, key: () => pixels };
      return { source, key: digest(JSON.stringify([pictureVersion, pixels, 256, "mro", false])).toString("hex") };
    };
    const one = paint(120), two = paint(80);
    const put = (key: string, part: Uint8Array) => {
      const shard = join(opts.cache, "pictures", key.slice(0, 2));
      mkdirSync(shard, { recursive: true });
      writeFileSync(join(shard, key), Buffer.concat([digest(part), part]));
    };
    const make = async () => {
      const manifest: Manifest = { files: [], meshes: [], clipHash: 0, boot: 0, version: MANIFEST_VERSION };
      const { report } = await writeTextures(manifest, [one.source, two.source], "mixed", dir, opts);
      return { taken: !!report.taken, formats: manifest.textures!.map(t => t.in.bc!.pictures ?? 0) };
    };
    put(two.key, new Uint8Array());
    expect(await make()).toEqual({ taken: false, formats: [0, 0] });
    const first = readdirSync(opts.built)[0]!;
    const partial = JSON.parse(readFileSync(join(opts.built, first, "built.json"), "utf8"));
    expect(partial.pictureKeys).toEqual([one.key, two.key].sort());
    expect(partial.missingPictureKeys).toEqual([one.key]);
    const shard = join(opts.cache, "pictures", one.key.slice(0, 2));
    mkdirSync(shard, { recursive: true });
    writeFileSync(join(shard, one.key), new Uint8Array(32));
    expect(await make()).toEqual({ taken: true, formats: [0, 0] });
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[0]![0]).toContain("Pillow");
    expect(reads).toBe(2);

    put(one.key, joinPicture(Uint8Array.of(1, 2, 3)));
    expect(await make()).toEqual({ taken: false, formats: [4, 0] });
    rmSync(join(opts.cache, "pictures"), { recursive: true });
    expect(await make()).toEqual({ taken: true, formats: [4, 0] });
    expect(warn).toHaveBeenCalledTimes(2);
    expect(reads).toBe(4);
  } finally {
    warn.mockRestore();
    rmSync(dir, { recursive: true, force: true });
  }
});
