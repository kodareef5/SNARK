import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { FAIL_HASH } from "../../client/core/assets/port.ts";
import { CHROME_FLAGS, findChrome } from "../../tools/chrome.ts";
import { MANIFEST_VERSION, storedStep, type Manifest } from "../../shared/pack/manifest.ts";
import { writeTextures } from "../../tools/pack/encode.ts";
import { partHash } from "../../tools/pack/manifest.ts";
import { splitPicture } from "../../shared/pack/picture.ts";
import { decodeBc5, decodeBc7 } from "../../tools/pack/bc.ts";
import { PictureCook, pictureBlocks, picturePython } from "../../tools/pack/pictures.ts";

const side = 256;
const hash = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

test("AVIF carries material alpha and remains usable from the cache without Pillow", async () => {
  const dir = mkdtempSync(join(tmpdir(), "snark-picture-"));
  try {
    const source = new Uint8Array(side * side * 4);
    for (let i = 0; i < side * side; i++) {
      const x = i % side, y = Math.floor(i / side);
      source.set([x, x, x, y < 128 ? 255 : 0], 4 * i);
    }
    const cook = new PictureCook(dir, picturePython);
    expect(cook.available).toBe(true);
    const part = await cook.part(source, hash(source), side, "layer", true);
    expect(part).not.toBeNull();
    const { image, alpha } = splitPicture(part!);
    expect(Buffer.from(image.subarray(4, 12)).toString()).toBe("ftypavif");
    expect(Buffer.from(alpha!.subarray(4, 12)).toString()).toBe("ftypavif");
    const host = new PictureCook(dir, join(dir, "missing-python"));
    expect(host.available).toBe(false);
    expect(await host.part(source, hash(source), side, "layer", true)).toEqual(part);
    const blocks = pictureBlocks(part!, side, "layer");
    const back = decodeBc7(blocks, side, side);
    const native = decodeBc7(pictureBlocks(part!, side, "layer", join(dir, "missing-python")), side, side);
    for (const rgba of [back, native]) {
      expect(rgba[3]).toBeGreaterThanOrEqual(254);
      expect(rgba[rgba.length - 1]).toBeLessThanOrEqual(1);
      let squares = 0;
      for (let at = 0; at < rgba.length; at++) squares += (rgba[at]! - source[at]!) ** 2;
      expect(10 * Math.log10(255 ** 2 * rgba.length / squares)).toBeGreaterThanOrEqual(40);
    }
    source[3] = 128;
    expect(await host.part(source, hash(source), side, "layer", true)).toBeNull();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a normal AVIF carries its two components in grey planes", async () => {
  const source = new Uint8Array(side * side * 4);
  for (let i = 0; i < side * side; i++) source.set([100 + ((i % side) >> 2), 80 + (i >> 10), 240, 255], i * 4);
  const part = await new PictureCook(null, picturePython).part(source, hash(source), side, "normal", false);
  expect(part).not.toBeNull();
  expect(splitPicture(part!).alpha).toBeUndefined();
  const back = decodeBc5(pictureBlocks(part!, side, "normal"), side, side);
  for (const i of [32, side * 121 + 103, side * side - 1]) {
    expect(Math.abs(back[4 * i]! - source[4 * i]!)).toBeLessThanOrEqual(3);
    expect(Math.abs(back[4 * i + 1]! - source[4 * i + 1]!)).toBeLessThanOrEqual(3);
  }
});

test("the build selects a smaller picture and serves cached blocks on a codec miss", async () => {
  const dir = mkdtempSync(join(tmpdir(), "snark-picture-build-"));
  try {
    const opts = { cache: join(dir, "cache"), parts: join(dir, "parts"), built: join(dir, "built"), workers: 2, pictures: true };
    const mips = Array.from({ length: 9 }, (_, k) => {
      const n = 1 << k;
      const rgba = new Uint8Array(n * n * 4);
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const value = Math.round(125 + 60 * Math.sin(x / 8 + y / 13) + 53 * Math.cos(y / 5 - x / 19));
        rgba.set([value, value, value, 255], (y * n + x) * 4);
      }
      return rgba;
    });
    const source = { id: "test:paint", role: "mro" as const, top: 256, mips: () => mips, key: () => hash(mips[8]!) };
    const make = async (options = opts) => {
      const manifest: Manifest = { files: [], meshes: [], clipHash: 0, boot: 0, version: MANIFEST_VERSION };
      await writeTextures(manifest, [source], "mixed", dir, options);
      const variant = manifest.textures![0]!.in.bc!;
      const file = readFileSync(join(dir, manifest.files[variant.file]!.name));
      const start = variant.at + storedStep(variant, "bc", "mro", 0) + storedStep(variant, "bc", "mro", 1);
      const wire = file.subarray(start, start + storedStep(variant, "bc", "mro", 2));
      return { variant, wire, files: manifest.files };
    };
    const blocks = await make({ ...opts, pictures: false });
    const made = await make();
    expect(made.variant.pictures).toBe(1 << 2);
    expect(made.wire.length).toBeLessThan(blocks.wire.length);
    expect(partHash(made.wire)).toBe(made.variant.hash[2]);
    expect(made.variant.hash.slice(0, 2)).toEqual(blocks.variant.hash.slice(0, 2));
    expect(made.files.slice(1)).toEqual(blocks.files.slice(1));
    const noCodec = { ...opts, python: join(dir, "missing-python") };
    expect((await make(noCodec)).wire).toEqual(made.wire);
    rmSync(join(opts.cache, "pictures"), { recursive: true, force: true });
    const fallback = await make(noCodec);
    expect(fallback.variant.pictures).toBeUndefined();
    expect(fallback.wire).toEqual(blocks.wire);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Chrome fills OPFS with the AVIF and checks it before decoding on play", async () => {
  const chrome = findChrome();
  if (!chrome) throw new Error("The picture worker test needs Chrome");
  const source = new Uint8Array(side * side * 4).fill(255);
  const wire = (await new PictureCook(null, picturePython).part(source, hash(source), side, "base", false))!;
  const part = { offset: 24, length: wire.length, hash: partHash(wire), picture: { side, normal: false } };
  const built = await Bun.build({ entrypoints: ["client/assets/assets-worker.ts", "client/assets/pictures-worker.ts"], target: "browser" });
  if (!built.success) throw new Error(built.logs.join("\n"));
  const scripts = new Map(built.outputs.map(file => ["/" + basename(file.path), file]));
  const done = Promise.withResolvers<Record<string, unknown>>();
  let ranges = 0, decoders = 0, mode = "online";
  const profile = mkdtempSync(join(tmpdir(), "snark-opfs-picture-"));
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/") return new Response('<script type="module" src="/test.js"></script>', { headers: { "content-type": "text/html" } });
    if (path === "/test.js") return new Response(Bun.file(join(import.meta.dir, "../fixtures/picture-cache-page.js")));
    if (path === "/part") return Response.json(part);
    if (path.startsWith("/mode/")) {
      mode = path.slice(6);
      return Response.json({ ranges, decoders });
    }
    if (path === "/art") {
      ranges++;
      if (mode === "offline") return new Response(null, { status: 503 });
      if (request.headers.get("range") !== `bytes=${part.offset}-${part.offset + part.length - 1}`) return new Response(null, { status: 416 });
      return new Response(mode === "corrupt" ? new Uint8Array(part.length) : wire, { status: 206 });
    }
    if (path === "/result") {
      done.resolve(await request.json() as Record<string, unknown>);
      return new Response();
    }
    if (path === "/pictures-worker.js") decoders++;
    return scripts.has(path) ? new Response(scripts.get(path), { headers: { "content-type": "text/javascript", "cache-control": "no-store" } }) : new Response(null, { status: 404 });
  } });
  const browser = Bun.spawn([chrome, "--headless=new", ...CHROME_FLAGS, "--disable-gpu", "--disable-background-networking", "--no-first-run",
    "--mute-audio", "--user-data-dir=" + profile, server.url.href], { stderr: "ignore", stdout: "ignore" });
  const timeout = setTimeout(() => done.reject(new Error("Chrome did not finish the picture OPFS test")), 60000);
  try {
    const result = await done.promise;
    if (result.error) throw new Error(String(result.error));
    expect(result.afterFill).toEqual({ ranges: 1, decoders: 0 });
    expect(result.afterPlay).toEqual({ ranges: 1, decoders: 1 });
    expect(result.afterRepair).toEqual({ ranges: 2, decoders: 2 });
    expect(result.stored).toBe(hash(wire));
    expect(result.length).toBe(wire.length);
    expect(result.repairedFile).toBe(hash(wire));
    expect(result.shown).toBe(hash(pictureBlocks(wire, side, "base")));
    expect(result.play).toEqual({ length: side * side, disk: wire.length, fetched: 0 });
    expect(result.same).toBe(true);
    expect(result.repairedBytes).toBe(wire.length);
    expect([result.failed, result.noData, result.fallback]).toEqual([FAIL_HASH, true, false]);
  } finally {
    clearTimeout(timeout);
    browser.kill();
    await browser.exited;
    await server.stop(true);
    rmSync(profile, { recursive: true, force: true });
  }
});
