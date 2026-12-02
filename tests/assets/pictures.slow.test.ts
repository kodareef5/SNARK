import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FAIL_HASH, FAIL_NET, FAIL_PICTURE } from "../../client/core/assets/port.ts";
import { devtools } from "../../tools/map/trip.ts";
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
    expect((await make(noCodec)).wire).toEqual(made.wire);
    rmSync(opts.built, { recursive: true, force: true });
    const fallback = await make(noCodec);
    expect(fallback.variant.pictures).toBeUndefined();
    expect(fallback.wire).toEqual(blocks.wire);
    expect((await make()).wire).toEqual(made.wire);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The harness only pauses a real decode, observes the probe, or injects the failure named by the route.
const hooks = `
const channel = new BroadcastChannel("picture-cache-test");
channel.postMessage("boot");
let resume, hold = false, fail = false;
channel.onmessage = ({data}) => {
  if (data === "resume") { resume?.(); return; }
  if (data === "hold") hold = true;
  if (data === "fail") fail = true;
  channel.postMessage(data + "-ready");
};
if (globalThis.ImageDecoder) {
  const decode = ImageDecoder.prototype.decode;
  ImageDecoder.prototype.decode = async function(...args) {
    const result = await decode.apply(this, args);
    if (result.image.codedWidth === 4) channel.postMessage("probe");
    if (hold) {
      hold = false;
      channel.postMessage("decoding");
      await new Promise(done => { resume = done; });
      channel.postMessage("resumed");
    }
    return result;
  };
}
self.addEventListener("message", e => {
  if (fail) { fail = false; e.stopImmediatePropagation(); self.postMessage({error: "transient"}); }
});
`;
const noDecoder = `
globalThis.ImageDecoder = undefined;
globalThis.createImageBitmap = async blob => {
  const bytes = await blob.arrayBuffer();
  const field = new TextDecoder("latin1").decode(bytes).indexOf("ispe");
  if (new DataView(bytes).getUint32(field + 8) === 4) channel.postMessage("probe");
  throw new Error("No AVIF");
};`;
const crash = `
self.addEventListener("message", e => {
  if (e.data.retry) { e.stopImmediatePropagation(); throw new Error("Worker crashed"); }
});`;

test("Chrome reloads and decodes OPFS pictures after the art server goes offline", async () => {
  const chrome = findChrome();
  if (!chrome) throw new Error("The picture worker test needs Chrome");
  const source = new Uint8Array(side * side * 4).fill(255);
  const wire = (await new PictureCook(null, picturePython).part(source, hash(source), side, "base", false))!;
  const shown = hash(pictureBlocks(wire, side, "base"));
  const part = { offset: 24, length: wire.length, hash: partHash(wire), picture: { side, normal: false } };
  async function bundle(entry: string, define?: Record<string, string>): Promise<string> {
    const built = await Bun.build({ entrypoints: ["client/assets/" + entry + ".ts"], target: "browser", define });
    if (!built.success) throw new Error(built.logs.join("\n"));
    return built.outputs[0]!.text();
  }
  const decoder = await bundle("pictures-worker");
  const scripts = new Map<string, string>();
  for (const [scope, setup] of [["game", ""], ["missing", ""], ["wrong", ""], ["unsupported", noDecoder], ["crash", crash]] as const) {
    const bytes = hooks + setup + decoder, stamp = hash(new TextEncoder().encode(bytes)).slice(0, 16);
    scripts.set(`/${scope}/assets-worker.js`, await bundle("assets-worker", { __PICTURE_HASH__: JSON.stringify(stamp) }));
    if (scope !== "missing") scripts.set(`/${scope}/assets/pictures-worker.${stamp}.js`, scope === "wrong" ? bytes + "\n" : bytes);
  }
  let ranges = 0, scriptsFetched = 0, corrupt = false;
  const profile = mkdtempSync(join(tmpdir(), "snark-opfs-picture-"));
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/") return new Response('<script type="module" src="/test.js"></script>', { headers: { "content-type": "text/html" } });
    if (path === "/test.js") return new Response(Bun.file(join(import.meta.dir, "../fixtures/picture-cache-page.js")));
    if (path === "/part") return Response.json(part);
    if (path === "/art") {
      ranges++;
      if (request.headers.get("range") !== `bytes=${part.offset}-${part.offset + part.length - 1}`) return new Response(null, { status: 416 });
      return new Response(corrupt ? new Uint8Array(part.length) : wire, { status: 206 });
    }
    const script = scripts.get(path);
    if (!script) return new Response(null, { status: 404 });
    if (path.startsWith("/game/assets/pictures-worker.")) scriptsFetched++;
    return new Response(script, { headers: { "content-type": "text/javascript", "cache-control": "no-store" } });
  } });
  const browser = Bun.spawn([chrome, "--headless=new", ...CHROME_FLAGS, "--disable-gpu", "--disable-background-networking", "--no-first-run",
    "--remote-debugging-port=0", "--mute-audio", "--user-data-dir=" + profile, server.url.href], { stderr: "ignore", stdout: "ignore" });
  const page = await devtools(profile);
  const evaluate = async (expression: string) => {
    const reply = await page.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    return reply.result.value;
  };
  const ready = async (search = "") => {
    for (let k = 0; k < 1000; k++) {
      if (await page.value(`globalThis.pictureTest?.search === ${JSON.stringify(search)}`).catch(() => false)) return;
      await Bun.sleep(10);
    }
    throw new Error("Chrome did not load the OPFS fixture");
  };
  const run = (expression: string) => evaluate("pictureTest." + expression);
  try {
    await ready();
    await run('open("missing")');
    expect(await run("fill()")).toEqual({ hash: hash(wire), length: wire.length, starts: 0 });
    expect(await run("play()")).toMatchObject({ fail: FAIL_NET, shown: null, fallback: false, disk: wire.length });
    await run('open("wrong")');
    expect(await run("play()")).toMatchObject({ fail: FAIL_NET, shown: null, fallback: false });
    await run('open("unsupported")');
    expect(await run("play()")).toMatchObject({ fail: FAIL_NET, shown: null, fallback: true });
    expect(await run('events.filter(e => e === "probe")')).toHaveLength(1);
    await run('open("crash")');
    expect(await run("play(false, 512)")).toMatchObject({ fail: FAIL_NET, shown: null, fallback: false });
    await run("clear()");
    ranges = 0;
    await run("open()");
    expect(await run("fill()")).toEqual({ hash: hash(wire), length: wire.length, starts: 0 });
    expect([ranges, scriptsFetched]).toEqual([1, 1]);
    await run("corrupt()");
    await run("open()");
    expect(await run("play()")).toMatchObject({ fail: 0, shown, fetched: wire.length });
    expect(await run("repaired()")).toBe(hash(wire));
    corrupt = true;
    expect(await run("play(true)")).toMatchObject({ fail: FAIL_HASH, shown: null, fallback: false });
    expect([ranges, scriptsFetched]).toEqual([3, 1]);

    await page.send("Page.navigate", { url: server.url.href + "?reloaded" });
    await ready("?reloaded");
    await run("open()");
    await server.stop(true);
    expect(await evaluate('fetch("/art").then(() => false, () => true)')).toBe(true);
    expect(await run("play()")).toMatchObject({ fail: 0, shown, fetched: 0, disk: wire.length });
    expect(await run("cancelled()")).toMatchObject({ next: { fail: 0, shown, fallback: false }, started: 1, stale: false });
    await run('command("fail")');
    expect(await run("play()")).toMatchObject({ fail: 0, shown, fallback: false });
    expect(await run('events.filter(e => e === "boot")')).toHaveLength(2);
    expect(await run("play(false, 512)")).toMatchObject({ fail: FAIL_PICTURE, shown: null, fallback: false });
    expect(await run('events.filter(e => e === "probe")')).toHaveLength(1);
    expect(await run("play()")).toMatchObject({ fail: 0, shown, fallback: false });
  } finally {
    page.close();
    browser.kill();
    await browser.exited;
    await server.stop(true);
    rmSync(profile, { recursive: true, force: true });
  }
});
