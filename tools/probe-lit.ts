// `bun run probe -- --lit`: the frames core builds at the lit tiers, drawn by the shell's renderer (client/shell/gl.ts)
// in headless Chrome and held to the software rasterizer and to what each check knows of them. A check is a file under
// tools/probe-lit/ and a line in CHECKS. It makes its shots in Bun (tools/probe-lit/shot.ts): frames as core built
// them, over a ground and from a pack of its own, some marked to be read back. The page takes the checks in turn: it
// draws every frame of each of a check's shots on a canvas of the shot's size, reads back the marked ones, and says what
// the device is. A check's shots are made when the page comes to it and judged once all of theirs is back, then let go
// with what came back, so the probe holds one check's at a time.
// `--checks words` runs only the checks whose names hold one of the words. `--probes a,b` draws with the renderer's
// probes (gl.ts GlRenderer.probes). `--keep dir` writes each picture read back to `dir`, for tools/snap/same-picture.ts.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Heightfield } from "../shared/world/heightfield.ts";
import { depthCheck } from "./probe-lit/depth.ts";
import { cityCheck } from "./probe-lit/city.ts";
import { piecesCheck } from "./probe-lit/pieces.ts";
import { detailsCheck } from "./probe-lit/details.ts";
import { damageCheck } from "./probe-lit/damage.ts";
import { rotorCheck } from "./probe-lit/rotor.ts";
import { farCheck } from "./probe-lit/far.ts";
import { farShadowCheck } from "./probe-lit/farshadow.ts";
import { layersCheck } from "./probe-lit/layers.ts";
import { litCheck } from "./probe-lit/lit.ts";
import { nodesCheck } from "./probe-lit/nodes.ts";
import { orbCheck } from "./probe-lit/orb.ts";
import { postCheck } from "./probe-lit/post.ts";
import { seamsCheck } from "./probe-lit/seams.ts";
import { shadowCheck } from "./probe-lit/shadow.ts";
import { RawShot, Shot, topFirst, type Device, type LitCheck, type Readback } from "./probe-lit/shot.ts";
import { facadeCheck } from "./probe-lit/facade.ts";
import { skyCheck } from "./probe-lit/sky.ts";
import { skyOpenCheck } from "./probe-lit/skyopen.ts";
import { standCheck } from "./probe-lit/stand.ts";
import { terrainCheck } from "./probe-lit/terrain.ts";
import { waterCheck } from "./probe-lit/water.ts";
import { streetFinishCheck } from "./probe-lit/street-finishes.ts";
import { skinCheck } from "./probe-lit/skin.ts";
import { printsCheck } from "./probe-lit/prints.ts";
import { CHROME_FLAGS } from "./chrome.ts";

const ROOT = resolve(import.meta.dir, "..");

/** Every check, in the order the page draws them. */
const CHECKS: readonly LitCheck[] = [depthCheck, litCheck, postCheck, terrainCheck, seamsCheck, farCheck, cityCheck, piecesCheck, skyCheck, shadowCheck, farShadowCheck, skyOpenCheck, nodesCheck, waterCheck, layersCheck, standCheck, detailsCheck, damageCheck, rotorCheck, facadeCheck, streetFinishCheck, orbCheck, skinCheck, printsCheck];

const PAGE = `<!doctype html><meta charset="utf-8"><title>lit probe</title><body><script type="module">
const load = (name) => import("/m/" + name + ".js");
const { GlRenderer } = await load("gl");
GlRenderer.probes = new Set(/*PROBES*/[]);
const { FramePacket } = await load("packet");
const { parsePack } = await load("pack");
const { describePack } = await load("manifest");
const { Heightfield } = await load("heightfield");
const { tierOf } = await load("tiers");
// The orb's program comes late in the game (orb-late.ts), as the splash meshes' and cards' do (splash-late.ts); here they are loaded up front.
await load("orb-late");
await load("splash-late");
// A caller's own late files (litProbe's \`late\`), each a program a check draws.
for (const name of /*LATE*/[]) await load(name);

const get = async (path) => (await fetch(path)).json();
const bytes = async (path) => new Uint8Array(await (await fetch(path)).arrayBuffer());
const post = (path, body) => fetch(path, { method: "POST", body });
const errors = [];
const packs = new Map();
const grounds = new Map();

async function packOf(id) {
  if (!packs.has(id)) packs.set(id, parsePack(await bytes("/pack/" + id)));
  return packs.get(id);
}

async function groundOf(id) {
  if (!grounds.has(id)) {
    const g = await get("/ground/" + id);
    const b = await bytes("/ground/" + id + ".bin");
    grounds.set(id, new Heightfield(g.dims, g.cell, g.minY, g.stepY, new Uint16Array(b.buffer, 0, g.n), new Uint8Array(b.buffer, g.n * 2, g.n)));
  }
  return grounds.get(id);
}

const reflectionTiers = new Map();
function unpack(p, f, blob) {
  const previous = [p.street, p.previousStreet];
  const roof = p.roofCurrent;
  p.beginFrame();
  for (const [name, value] of Object.entries(f.scalars)) if (name === "tier") p.tier = tierOf(value); else p[name] = value;
  // Replays retain the shot's reflection rate, orb lighting and car light limit.
  if (p.tier.reflectionHz !== f.reflectionHz || p.tier.orb.light !== f.orbLight || p.tier.roadLightCars !== f.roadLightCars) {
    const key = p.tier.name + "/" + f.reflectionHz + "/" + f.orbLight + "/" + f.roadLightCars;
    if (!reflectionTiers.has(key)) reflectionTiers.set(key, { ...p.tier, reflectionHz: f.reflectionHz, roadLightCars: f.roadLightCars, orb: { ...p.tier.orb, light: f.orbLight } });
    p.tier = reflectionTiers.get(key);
  }
  // An array longer than the packet's own, as the far shadow's rows are, is taken as it comes.
  for (const [name, at, n] of f.arrays) if (n > p[name].length) p[name] = new p[name].constructor(blob.buffer, at, n); else p[name].set(new p[name].constructor(blob.buffer, at, n));
  // Rebuild the roof revision from the full bake or the relit bottom layer.
  const rows = p.roofMap;
  if (f.savedRoof) p.roofCurrent = f.savedRoof;
  else if (rows.length) {
    const partial = rows.length === 4 * p.roofSide * p.roofSide;
    const map = partial ? roof.map : rows.slice();
    if (partial) map.set(rows, rows.length);
    p.roofCurrent = { map, rows };
  } else if (p.roofSide) p.roofCurrent = roof;
  const data = ([at, n]) => blob.subarray(at, at + n);
  for (const key of ["street", "previousStreet"]) if (f[key]) {
    const pixels = data(f[key].pixels);
    p[key] = previous.find(img => img && img.pixels.buffer === pixels.buffer && img.pixels.byteOffset === pixels.byteOffset) ?? { revision: f[key].revision, pixels };
  }
  for (const [buffer, at, n] of f.uploads) p.uploads.push({ buffer, data: data([at, n]), slots: new Uint16Array(0) });
  for (const u of f.assetUploads) p.assetUploads.push({ ...u, data: data(u.data), ...(u.piece ? { piece: data(u.piece) } : {}) });
  p.pieceRowOf.clear();
  for (const [chunk, row] of f.pieceRowOf) p.pieceRowOf.set(chunk, row);
  p.frameTables.clear();
  for (const [buffer, stamp, axes] of f.frameTables) p.frameTables.set(buffer, { axes: Float32Array.from(axes), stamp });
  for (const u of f.texUploads) p.texUploads.push({ ...u, data: data(u.data) });
  if (f.print) p.printSource = data([f.print[1], f.print[2]]);
  p.drops.push(...f.drops);
  p.assetDrops.push(...f.assetDrops);
  p.texDrops.push(...f.texDrops);
}

function lose(r) {
  return new Promise((resolve) => {
    const canvas = r.gl.canvas;
    const lost = r.gl.getExtension("WEBGL_lose_context");
    canvas.addEventListener("webglcontextlost", (e) => (e.preventDefault(), setTimeout(() => lost.restoreContext(), 0)), { once: true });
    canvas.addEventListener("webglcontextrestored", () => (r.init(), resolve()), { once: true });
    lost.loseContext();
  });
}

try {
  let told = false;
  for (let c = 0, check; (check = await get("/check/" + c)); c++) {
    for (const s of check.shots) {
      const pack = await packOf(s.pack);
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [s.width, s.height];
      const manifest = s.manifest ? await get("/manifest/" + s.key) : describePack(pack, { name: "", bytes: pack.blobAt + pack.blob.length });
      const r = new GlRenderer(canvas, pack, await groundOf(s.ground), manifest);
      const gl = r.gl;
      if (!told) {
        told = true;
        const size = gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, gl.DEPTH, gl.FRAMEBUFFER_ATTACHMENT_DEPTH_SIZE);
        await post("/device", JSON.stringify({ renderer: r.rendererName, depthBits: gl.getParameter(gl.DEPTH_BITS), depthSize: size, antialias: gl.getContextAttributes().antialias, samples: gl.getParameter(gl.SAMPLES), shadowLookup: r.shadowLookup }));
      }
      // A shot may have the renderer take compared lookups as another device gives them: its programs are made again.
      if (s.lookup) {
        r.shadowLookup = s.lookup;
        r.programs.clear();
        r.current = r.warmed = null;
      }
      const frames = await get("/shot/" + s.key);
      const blob = await bytes("/shot/" + s.key + ".bin");
      const p = new FramePacket();
      const savedRoofs = new WeakMap();
      for (let k = 0; k < frames.length; k++) {
        if (k === s.loseAt) await lose(r);
        unpack(p, frames[k], blob);
        r.draw(p);
        if (!s.read.includes(k)) continue;
        // Timing replays marked frames out of order, after later frames may have relit their map.
        if (s.repeats && s.together && p.roofCurrent) {
          if (!savedRoofs.has(p.roofCurrent)) {
            const map = p.roofCurrent.map.slice();
            savedRoofs.set(p.roofCurrent, { map, rows: map });
          }
          frames[k].savedRoof = savedRoofs.get(p.roofCurrent);
        }
        if (s.repeats && !s.together) {
          const pixel = new Uint8Array(4);
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
          const start = performance.now();
          for (let n = 0; n < s.repeats; n++) r.draw(p);
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
          await post("/time/" + s.key + "/" + k, JSON.stringify((performance.now()-start)/s.repeats));
        }
        const px = new Uint8Array(s.width * s.height * 4);
        gl.readPixels(0, 0, s.width, s.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
        await post("/pixels/" + s.key + "/" + k, px);
      }
      // Read frames timed together: each round draws every one in turn, from a frame further on each round, \`together\`
      // times between two waits for the card, timed on the card where it has a timer, else by the wall.
      if (s.repeats && s.together) {
        const ps = s.read.map((k) => { const q = new FramePacket(); unpack(q, frames[k], blob); return q; });
        const tq = gl.getExtension("EXT_disjoint_timer_query_webgl2");
        const times = ps.map(() => []), pixel = new Uint8Array(4);
        if (s.settleTiming) {
          for (const frame of ps) {
            r.draw(frame);
            while (r.warming.length) {
              r.warmStep(24);
              gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
              await new Promise((done) => setTimeout(done, 1));
            }
            for (let j = 0; j < 10; j++) r.draw(frame);
            gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
          }
        }
        if (s.pairTiming && tq) {
          // Each pair gets both orders before the GPU stops so scheduling and clock drift affect both frames.
          const pairs = ps.length / 2;
          if (!Number.isInteger(pairs)) throw new Error("Paired timing needs an even number of frames");
          for (let n = 0; n < s.repeats; n++) {
            for (let j = 0; j < pairs; j++) {
              const first = 2 * ((j + n) % pairs), sums = [0, 0], queries = [];
              for (const side of (n & 1 ? [1, 0, 0, 1] : [0, 1, 1, 0])) {
                const query = gl.createQuery();
                gl.beginQuery(tq.TIME_ELAPSED_EXT, query);
                for (let m = 0; m < s.together; m++) r.draw(ps[first + side]);
                gl.endQuery(tq.TIME_ELAPSED_EXT);
                queries.push([side, query]);
              }
              gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
              for (const [side, query] of queries) {
                while (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) await new Promise(done => setTimeout(done, 1));
                sums[side] += gl.getParameter(tq.GPU_DISJOINT_EXT) ? NaN : gl.getQueryParameter(query, gl.QUERY_RESULT);
                gl.deleteQuery(query);
              }
              for (let side = 0; side < 2; side++) times[first + side].push(sums[side] / (2e6 * s.together));
            }
          }
        } else for (let n = 0; n < s.repeats; n++) {
          for (let j = 0; j < ps.length; j++) {
            const i = (j + n) % ps.length;
            if (s.settleTiming && r.warmed !== ps[i].tier) r.draw(ps[i]);
            gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
            const q = tq ? gl.createQuery() : null, start = performance.now();
            if (q) gl.beginQuery(tq.TIME_ELAPSED_EXT, q);
            for (let m = 0; m < s.together; m++) r.draw(ps[i]);
            if (q) gl.endQuery(tq.TIME_ELAPSED_EXT);
            gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
            const wall = (performance.now() - start) / s.together;
            if (!q) times[i].push(wall);
            else {
              while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) await new Promise((done) => setTimeout(done, 1));
              times[i].push(gl.getParameter(tq.GPU_DISJOINT_EXT) ? NaN : gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6 / s.together);
              gl.deleteQuery(q);
            }
          }
        }
        const detailMs = ps.map(() => []);
        if (tq && s.timeDetails) {
          const plain = r.details.bind(r);
          let queries;
          r.details = (p, d) => {
            const q = gl.createQuery();
            gl.beginQuery(tq.TIME_ELAPSED_EXT, q);
            plain(p, d);
            gl.endQuery(tq.TIME_ELAPSED_EXT);
            queries.push(q);
          };
          for (let n = 0; n < s.repeats; n++) for (let j = 0; j < ps.length; j++) {
            const i = (j + n) % ps.length;
            if (!ps[i].detailCount) continue;
            queries = [];
            r.draw(ps[i]);
            gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
            if (queries.length !== 1) throw new Error("Expected one batched detail draw");
            const q = queries[0];
            while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) await new Promise((done) => setTimeout(done, 1));
            if (!gl.getParameter(tq.GPU_DISJOINT_EXT)) detailMs[i].push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
            gl.deleteQuery(q);
          }
          r.details = plain;
        }
        for (let i = 0; i < ps.length; i++) await post("/time/" + s.key + "/" + s.read[i], JSON.stringify({ card: !!tq, ms: times[i], detailMs: detailMs[i] }));
      }
      const error = gl.getError();
      if (r.errors > 0 || r.failed.length > 0 || error !== 0) errors.push(s.key + ": " + r.errors + " frames the GL refused, " + r.failed.length + " levels it had no room for, error " + error);
      gl.getExtension("WEBGL_lose_context").loseContext();
    }
    // A check's own programs, each a list of triangles drawn once with its attributes, uniforms and textures, and read back.
    for (const s of check.raws) {
      const spec = await get("/raw/" + s.key);
      const blob = await bytes("/raw/" + s.key + ".bin");
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [spec.width, spec.height];
      const gl = canvas.getContext("webgl2", { antialias: false });
      if (!told) {
        told = true;
        await post("/device", JSON.stringify({ renderer: gl.getParameter(gl.RENDERER), depthBits: gl.getParameter(gl.DEPTH_BITS), depthSize: 0, antialias: false, samples: 0, shadowLookup: "" }));
      }
      const program = gl.createProgram();
      for (const [type, source] of [[gl.VERTEX_SHADER, spec.vertex], [gl.FRAGMENT_SHADER, spec.fragment]]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) errors.push(s.key + ": " + gl.getShaderInfoLog(shader));
        gl.attachShader(program, shader);
      }
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) errors.push(s.key + ": " + gl.getProgramInfoLog(program));
      gl.useProgram(program);
      const view = (at, n) => new Float32Array(blob.buffer, at, n / 4);
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, view(spec.vertices[0], spec.vertices[1]), gl.STATIC_DRAW);
      const stride = spec.attributes.reduce((n, a) => n + a[1], 0) * 4;
      let offset = 0;
      for (const [name, size] of spec.attributes) {
        const at = gl.getAttribLocation(program, name);
        if (at >= 0) {
          gl.enableVertexAttribArray(at);
          gl.vertexAttribPointer(at, size, gl.FLOAT, false, stride, offset);
        }
        offset += size * 4;
      }
      for (const [name, values] of Object.entries(spec.uniforms)) {
        const at = gl.getUniformLocation(program, name);
        if (values.length === 16) gl.uniformMatrix4fv(at, false, values);
        else gl["uniform" + values.length + "fv"](at, values);
      }
      spec.textures.forEach((t, unit) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
        const [inner, format] = t.channels === 2 ? [gl.RG8, gl.RG] : t.srgb ? [gl.SRGB8_ALPHA8, gl.RGBA] : [gl.RGBA8, gl.RGBA];
        t.levels.forEach(([at, n], level) => {
          const side = t.size >> level;
          gl.texImage2D(gl.TEXTURE_2D, level, inner, side, side, 0, format, gl.UNSIGNED_BYTE, blob.subarray(at, at + n));
        });
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.uniform1i(gl.getUniformLocation(program, t.name), unit);
      });
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.drawArrays(gl.TRIANGLES, 0, spec.vertices[1] / stride);
      const px = new Uint8Array(spec.width * spec.height * 4);
      gl.readPixels(0, 0, spec.width, spec.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
      await post("/pixels/" + s.key + "/0", px);
      // A shot that asks to be timed is drawn that many times more, and the time until a pixel of the last can be read is told.
      if (spec.repeat > 0) {
        // Without depth, so no draw is passed over as hidden by the one before.
        gl.disable(gl.DEPTH_TEST);
        const t0 = performance.now();
        for (let k = 0; k < spec.repeat; k++) gl.drawArrays(gl.TRIANGLES, 0, spec.vertices[1] / stride);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
        await post("/time/" + s.key, JSON.stringify(performance.now() - t0));
      }
      if (gl.getError() !== 0) errors.push(s.key + ": error " + gl.getError());
      gl.getExtension("WEBGL_lose_context").loseContext();
    }
  }
} catch (e) {
  errors.push(String((e && e.stack) || e));
}
await post("/report", JSON.stringify({ errors }));
</script>`;

/** Its heights and then its tints, as the page makes a heightfield of them. */
function groundBytes(hf: Heightfield): Uint8Array {
  const out = new Uint8Array(hf.heights.byteLength + hf.tint.byteLength);
  out.set(new Uint8Array(hf.heights.buffer, hf.heights.byteOffset, hf.heights.byteLength));
  out.set(hf.tint, hf.heights.byteLength);
  return out;
}

/** With `--checks words`, only the checks whose names hold one of the comma-separated words. */
function chosen(): readonly LitCheck[] {
  const at = process.argv.indexOf("--checks");
  if (at < 0) return CHECKS;
  const words = (process.argv[at + 1] ?? "").toLowerCase().split(",").map((word) => word.trim()).filter(Boolean);
  return CHECKS.filter((c) => words.some((w) => c.name.toLowerCase().includes(w)));
}

/** The value after `--name` on the command line, if there is one. */
function option(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? undefined : process.argv[at + 1];
}

/** Runs the checks' shots in Chrome, every check's unless `checks` says which, and judges them. True if everything passed. */
export async function litProbe(chrome: string, checks: readonly LitCheck[] = chosen(), late: readonly string[] = []): Promise<boolean> {
  if (!checks.length) throw new Error("No lighting checks selected");
  /** The shots and raws of the checks not yet judged, and the check each is of, by key. */
  const live = new Map<string, Shot | RawShot>();
  const owner = new Map<string, number>();
  /** How many pictures and times each check waits for. */
  const awaited = checks.map(() => 0);
  /** Each pack until it is sent; the page keeps it. */
  const packs: (Uint8Array | null)[] = [];
  const packIds = new WeakMap<Uint8Array, number>();
  const grounds: Heightfield[] = [];
  let thrown: unknown = null;
  /** Check `c`'s shots made, and listed for the page; null past the last. */
  const open = async (c: number): Promise<object | null> => {
    const check = checks[c];
    if (!check) return null;
    const t0 = performance.now();
    const shots = await check.shots();
    const raws = (await check.raws?.()) ?? [];
    console.log(`  ${check.name}: ${shots.length} shots, ${shots.reduce((n, s) => n + s.frames.length, 0)} frames, built in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    for (const s of [...shots, ...raws]) {
      live.set(s.key, s);
      owner.set(s.key, c);
      awaited[c]! += s.read.length * (s instanceof Shot && s.repeats ? 2 : 1) + (s instanceof RawShot && s.timed ? 1 : 0);
    }
    const listed = shots.map((s) => {
      let pack = packIds.get(s.pack!);
      if (pack === undefined) packIds.set(s.pack!, (pack = packs.push(s.pack) - 1));
      if (!grounds.includes(s.ground)) grounds.push(s.ground);
      s.pack = null;
      return { key: s.key, width: s.width, height: s.height, read: s.read, loseAt: s.loseAt, repeats: s.repeats, together: s.together, pairTiming: s.pairTiming, settleTiming: s.settleTiming, timeDetails: s.timeDetails, lookup: s.lookup, manifest: s.manifest !== null, pack, ground: grounds.indexOf(s.ground) };
    });
    return { shots: listed, raws: raws.map((s) => ({ key: s.key })) };
  };
  const modules = await Bun.build({ entrypoints: ["client/shell/gl.ts", "client/core/render/packet.ts", "shared/pack/pack.ts", "shared/pack/manifest.ts", "shared/world/heightfield.ts", "client/core/assets/tiers.ts", "client/core/render/orb-late.ts", "client/core/render/splash-late.ts", ...late].map((f) => join(ROOT, f)), target: "browser", splitting: true, format: "esm", naming: "[name].[ext]" });
  if (!modules.success) throw new Error(modules.logs.map(String).join("\n"));
  const served = new Map<string, Blob>(modules.outputs.map((o) => [`/m/${o.path.slice(2)}`, o]));
  const pixels = new Map<string, Uint8Array>();
  const probes = option("probes")?.split(",") ?? [];
  const keep = option("keep");
  if (keep) mkdirSync(keep, { recursive: true });
  const times = new Map<string, number>();
  const rounds = new Map<string, { card: boolean; ms: number[] }>();
  let device: Device | null = null;
  const back: Readback = { pixels: (key, frame) => pixels.get(`${key}/${frame}`) ?? null, time: (key) => times.get(key) ?? null, rounds: (key) => rounds.get(key) ?? null, get device() { return device!; } };
  const judged: ({ ok: boolean; lines: string[] } | null)[] = checks.map(() => null);
  /** Check `c` judged, and its shots and what came back of them let go. */
  const judge = (c: number): void => {
    judged[c] = checks[c]!.judge(back);
    for (const key of live.keys()) if (owner.get(key) === c) live.delete(key);
    for (const key of pixels.keys()) if (owner.get(key.slice(0, key.lastIndexOf("/"))) === c) pixels.delete(key);
    Bun.gc(true);
  };
  /** One more of what a check waits for has come: it is judged once it has all, the device known. */
  const came = (key: string): void => {
    const c = owner.get(key)!;
    if (--awaited[c]! > 0 || !device) return;
    try {
      judge(c);
    } catch (e) {
      thrown ??= e;
    }
  };
  let heard = performance.now();
  let finish: (r: { errors: string[] }) => void = () => {};
  const finished = new Promise<{ errors: string[] }>((r) => (finish = r));
  const server = Bun.serve({
    port: 0,
    // A check's shots may take longer to make than Bun waits on a request by default.
    idleTimeout: 255,
    async fetch(req) {
      heard = performance.now();
      const path = new URL(req.url).pathname;
      const body = req.method === "POST" ? new Uint8Array(await req.arrayBuffer()) : null;
      const [, kind, name = "", frame] = path.split("/");
      const id = name.replace(".bin", "");
      const shot = live.get(id);
      const raw = shot instanceof RawShot ? shot : null;
      if (kind === "check") {
        try {
          return Response.json(await open(Number(name)));
        } catch (e) {
          thrown ??= e;
          return Response.json(null);
        }
      }
      if (kind === "raw" && raw) return name.endsWith(".bin") ? raw.send() : Response.json(raw.spec());
      if (path === "/") return new Response(PAGE.replace("/*LATE*/[]", JSON.stringify(late.map((f) => f.replace(/^.*\//, "").replace(/\.ts$/, "")))).replace("/*PROBES*/[]", JSON.stringify(probes)), { headers: { "content-type": "text/html" } });
      if (served.has(path)) return new Response(served.get(path)!, { headers: { "content-type": "text/javascript" } });
      if (kind === "pack") {
        const pack = packs[Number(id)];
        packs[Number(id)] = null;
        return pack ? new Response(pack) : new Response("sent", { status: 410 });
      }
      if (kind === "ground") {
        const hf = grounds[Number(id)]!;
        return name.endsWith(".bin") ? new Response(groundBytes(hf)) : Response.json({ dims: hf.dims, cell: hf.cell, minY: hf.minY, stepY: hf.stepY, n: hf.nx * hf.nz });
      }
      if (kind === "shot" && shot instanceof Shot) return name.endsWith(".bin") ? shot.send() : Response.json(shot.frames);
      if (kind === "manifest" && shot instanceof Shot) return Response.json(shot.manifest);
      if (kind === "pixels" && shot) {
        pixels.set(`${shot.key}/${frame}`, topFirst(body!, shot.width, shot.height));
        if (keep) writeFileSync(join(keep, `${shot.key}-${frame}-${shot.width}x${shot.height}.rgba`), body!);
        came(shot.key);
      } else if (kind === "time" && shot) {
        const told = JSON.parse(new TextDecoder().decode(body!)) as number | { card: boolean; ms: number[] };
        if (typeof told === "number") times.set(frame === undefined ? shot.key : `${shot.key}/${frame}`, told);
        else {
          rounds.set(`${shot.key}/${frame}`, told);
          if (keep) writeFileSync(join(keep, `${shot.key}-${frame}-timings.json`), JSON.stringify(told));
        }
        came(shot.key);
      } else if (kind === "device") device = JSON.parse(new TextDecoder().decode(body!)) as Device;
      else if (kind === "report") finish(JSON.parse(new TextDecoder().decode(body!)) as { errors: string[] });
      else return new Response("not found", { status: 404 });
      return new Response("ok");
    },
  });

  const profile = mkdtempSync(join(tmpdir(), "snark-probe-"));
  const browser = Bun.spawn([chrome, "--headless=new", ...CHROME_FLAGS, "--mute-audio", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--window-size=1280,720", `--user-data-dir=${profile}`, `http://localhost:${server.port}/`], { stdout: "ignore", stderr: "ignore" });
  // The page is given up on after ten minutes without a word from it.
  let quiet: Timer | undefined;
  const report = await Promise.race([finished, new Promise<null>((r) => (quiet = setInterval(() => performance.now() - heard > 600000 && r(null), 1000)))]);
  clearInterval(quiet);
  browser.kill();
  await browser.exited;
  server.stop(true);
  rmSync(profile, { recursive: true, force: true });
  if (thrown) throw thrown;
  if (!report || !device) {
    if (report) for (const e of report.errors) console.error(`page error: ${e}`);
    console.error(report ? "probe: the lit page reported before it drew anything" : "probe: the lit page went ten minutes without a word and sent no report");
    return false;
  }
  const d = device as Device;
  console.log(`renderer: ${d.renderer}; a depth buffer of ${d.depthBits} bits (its attachment says ${d.depthSize}); antialias ${d.antialias}, ${d.samples} samples; compared lookups ${d.shadowLookup}`);
  for (const e of report.errors) console.log(`page error: ${e}`);
  let ok = report.errors.length === 0;
  for (const [c, check] of checks.entries()) {
    // A check not all of whose pictures came is judged on what did.
    if (!judged[c]) judge(c);
    const j = judged[c]!;
    console.log(`\n${check.name}: ${j.ok ? "ok" : "FAIL"}`);
    for (const line of j.lines) console.log(`  ${line}`);
    ok &&= j.ok;
  }
  return ok;
}
