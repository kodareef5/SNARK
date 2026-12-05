// The feed-cost page runs the ordinary fight and the detached satellite renderer in the same tab.
import "../../client/core/effects-late.ts";
import { NodeChanges } from "../../client/core/render/farnodes.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { Scene } from "../../client/core/render/scene.ts";
import { giveSky } from "../../client/core/render/sky.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { MapLoader, StagedMap } from "../../client/core/mapload.ts";
import { FarStore } from "../../client/core/farcells.ts";
import { fetchBytes, fetchContent, fetchText, withLandmarks } from "../../client/core/fetched.ts";
import { WorkerPort } from "../../client/assets/port.ts";
import { WorkerCityMaker } from "../../client/city/maker.ts";
import { GlRenderer } from "../../client/shell/gl.ts";
import { createFeedRenderer } from "../../client/shell/feed-renderer.ts";
import { createFeedStage } from "../../client/shell/feed-stage.ts";
import { parseManifest } from "../../shared/pack/manifest.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { nodeLayers } from "../../shared/world/mapfile.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { fillFight } from "../bench/fight.ts";

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const message = (text) => fetch("/progress", { method: "POST", body: text });
const stats = (xs) => {
  const sorted = [...xs].sort((a, b) => a - b);
  const at = (n) => (sorted.length ? sorted[Math.ceil(n * sorted.length) - 1] : null);
  return { n: sorted.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) };
};

async function run() {
  const params = new URLSearchParams(location.search);
  const tier = tierOf(params.get("tier") || "medium"),
    frames = Number(params.get("frames")) || 360;
  const [media, core, map] = await Promise.all([
    fetch("entry-media.json").then((r) => r.json()),
    fetchText(fetch, "assets/manifest.json").then(parseManifest),
    fetch("map.json")
      .then((r) => r.json())
      .then((map) => MapLoader.start(fetch, map.head, { wait })),
  ]);
  const { hf, head } = map.staged;
  const [registry, boot, sky] = await Promise.all([fetchContent(fetch, media.content), fetchBytes(fetch, media.boot), fetchBytes(fetch, media.sky)]);
  const { reg, manifest, pack } = await withLandmarks(fetch, map.staged.content, registry, core, parsePack(new Uint8Array(boot)));
  giveSky(new Uint8Array(sky));
  const x = hf.sizeX / 2,
    z = hf.sizeZ / 2,
    ground = (x, z) => Math.max(hf.heightAt(x, z), hf.waterAt(x, z));
  const body = { x, z, vx: 0, vz: 0 };
  let centre = null;
  await map.follow(() => body, { want: () => ({ view: 1400, statics: 750, eye: centre }) });
  const end = performance.now() + 60000;
  while (!map.progress().settled && performance.now() < end) await wait(100);
  if (!map.progress().settled) throw Error("Starting map areas failed to settle");
  const maker = new WorkerCityMaker();
  const nodes = nodeLayers(head.dims, hf, reg, map.staged.nodes);
  const complete = () => false;
  const city = { statics: map.held.follow(reg), complete, maker };
  const far = new FarStore();
  const world = {
    dims: head.dims,
    mapId: head.id,
    hf,
    city,
    far: { cells: far, complete },
    tops: { tops: map.staged.tops, maker },
    landmarks: head.landmarks,
    farNodes: nodes && { nodes, held: complete, gone: () => undefined, changes: new NodeChanges(head.dims), city: () => city.statics, ground: hf },
    structs: new StructureStore(head.dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts),
  };
  const canvas = document.querySelector("canvas");
  const main = new GlRenderer(canvas, pack, hf, manifest);
  if (/swiftshader|llvmpipe/i.test(main.rendererName)) throw Error("Software renderer " + main.rendererName);
  const scene = new Scene(world, reg, pack, { manifest, port: new WorkerPort(manifest, "assets", tier.diskBytes, null) });
  scene.assets.tier = tier;
  scene.assets.format = main.format;
  scene.canvasWidth = canvas.width;
  scene.canvasHeight = scene.viewHeight = canvas.height;
  scene.hour = 14;
  const cam = new Camera(),
    actors = new RemoteSample();
  Object.assign(cam, { x, z, y: ground(x, z) + 1.7, aspect: canvas.width / canvas.height });
  fillFight(reg, actors, cam, ground, 40);
  await message("fight shader warmup on " + main.rendererName);
  await main.prewarm(tier);
  const held = document.createElement("canvas");
  held.width = 640;
  held.height = 360;
  const paint = held.getContext("2d");
  let stage,
    next,
    lastFeed = -Infinity,
    view = { x, z, ground: 560, look: 0 },
    changed = false,
    intervals = [],
    phase = "";
  const gpu = [],
    step = [],
    upload = [],
    cuts = [],
    frameSamples = new Map();
  const glDraw = GlRenderer.prototype.draw,
    queries = [];
  let feedMemory = 0,
    feedDraws = 0,
    feedTriangles = 0;
  GlRenderer.prototype.draw = function (packet) {
    if (this === main) return glDraw.call(this, packet);
    const gl = this.gl,
      ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
    if (!ext) throw Error("No GPU timer available");
    while (queries.length && gl.getQueryParameter(queries[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = queries.shift();
      if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) gpu.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(q);
    }
    const timer = gl.createQuery();
    gl.beginQuery(ext.TIME_ELAPSED_EXT, timer);
    try {
      glDraw.call(this, packet);
    } finally {
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      queries.push(timer);
    }
    feedMemory = Math.max(feedMemory, packet.gpuBytes);
    feedDraws = Math.max(feedDraws, packet.drawCount);
    feedTriangles = Math.max(feedTriangles, packet.triangles);
  };
  const pieces = StagedMap.prototype.steps;
  StagedMap.prototype.steps = function* (piece) {
    const build = pieces.call(this, piece);
    for (;;) {
      const since = performance.now(),
        result = build.next();
      if (phase.startsWith("cut")) cuts.push(performance.now() - since);
      if (result.done) return;
      yield;
    }
  };
  const pictures = main.facePictures.bind(main);
  main.facePictures = (packet) => {
    if (!packet.faceUploads) return pictures(packet);
    const start = performance.now();
    pictures(packet);
    upload.push(performance.now() - start);
  };
  let n = 0,
    last = 0,
    active = true,
    queued = false;
  function draw() {
    if (!active) return;
    try {
      const now = performance.now();
      if (last) intervals.push(now - last);
      last = now;
      scene.now = now;
      actors.tick = 3000 + now * 0.03;
      const packet = scene.build(cam, actors);
      packet.faceLayers = 2;
      if (next) {
        packet.faceUploads = 1;
        packet.faceSource[0] = next;
        packet.faceLayer[0] = 0;
        packet.faceWidth[0] = next.width;
        packet.faceHeight[0] = next.height;
        packet.faceVideo[0] = 0;
        packet.faceMade[0] = 3;
        next = null;
      }
      main.draw(packet);
      if (stage && phase !== "after" && !queued && now - lastFeed >= 1000 / (tier.name === "medium" ? 2 : 5)) {
        queued = true;
        requestIdleCallback(() => {
          queued = false;
          if (!active || phase === "after") return;
          const at = performance.now();
          lastFeed = at;
          if (changed) {
            centre = { x: view.x, z: view.z, reach: { overview: 700, tops: 700, ground: 0, statics: 0 }, passing: true };
            map.look();
            cuts.push(performance.now() - at);
            changed = false;
          }
          const ready = stage.step(view);
          step.push(performance.now() - at);
          if (ready) {
            paint.drawImage(stage.picture, 0, 0);
            next = held;
          }
        });
      }
      n++;
      requestAnimationFrame(draw);
    } catch (error) {
      active = false;
      globalThis.fault = String(error.stack || error);
    }
  }
  const take = async (name, count) => {
    intervals = [];
    phase = name;
    const until = n + count;
    const limit = performance.now() + Math.max(30000, count * 400);
    while (n < until && performance.now() < limit) {
      if (!active) throw Error(globalThis.fault);
      await wait(20);
    }
    if (n < until) throw Error(name + " failed to advance");
    frameSamples.set(name, stats(intervals));
  };
  draw();
  await take("settle", 150);
  await message("sampling " + tier.name + " fight without feed");
  await take("before", frames);
  await message("creating detached stage");
  const baseMiB = await fetch("/gpu-memory").then((r) => r.json());
  phase = "warm";
  intervals = [];
  last = performance.now();
  stage =
    params.get("page") === "1"
      ? await createFeedRenderer(document.createElement("canvas"), world, reg, pack, manifest, () => scene.hour)
      : await createFeedStage(world, () => scene.hour);
  const limit = performance.now() + 60000;
  while (!upload.length && performance.now() < limit) await wait(50);
  if (!upload.length) throw Error("Feed failed to settle, or there was no idle time: " + JSON.stringify(stats(step)));
  const warm = stats(intervals);
  await message("first feed frame in fight, sampling moving camera");
  const pan = setInterval(() => {
    view.x += 4;
  }, 200);
  await take("feed", frames);
  clearInterval(pan);
  const feedMiB = await fetch("/gpu-memory").then((r) => r.json());
  for (let i = 0; i < 4; i++) {
    view = { x: x + (i % 2 ? 1750 : -1750), z: z + 1200, ground: 560, look: i % 3 };
    changed = true;
    await take("cut" + i, 45);
  }
  phase = "after";
  await take("after", frames);
  active = false;
  const picture = document.createElement("canvas");
  picture.width = stage.picture.width;
  picture.height = stage.picture.height;
  // WebGL's default drawing buffer is cleared on presentation. Capture in the task that drew it.
  stage.step(view);
  picture.getContext("2d").drawImage(stage.picture, 0, 0);
  await fetch("/picture", { method: "POST", body: await new Promise((done) => picture.toBlob(done)) });
  const workerRows = await fetch("/worker-metrics").then((r) => r.json());
  for (const [time, bytes, draws, triangles] of workerRows) {
    if (time > 0) gpu.push(time);
    feedMemory = Math.max(feedMemory, bytes);
    feedDraws = Math.max(feedDraws, draws);
    feedTriangles = Math.max(feedTriangles, triangles);
  }
  stage.dispose();
  const baseline = frameSamples.get("before"),
    withFeed = frameSamples.get("feed");
  return {
    renderer: main.rendererName,
    map: head.id,
    worldMetres: [hf.sizeX, hf.sizeZ],
    tier: tier.name,
    before: baseline,
    after: frameSamples.get("after"),
    feed: withFeed,
    addedP95: withFeed.p95 - baseline.p95,
    addedP99: withFeed.p99 - baseline.p99,
    warm,
    step: stats(step),
    gpu: stats(gpu),
    upload: stats(upload),
    cutTasks: stats(cuts),
    driverDeltaMiB: baseMiB !== null && feedMiB !== null ? feedMiB - baseMiB : null,
    cardLedgerMiB: feedMemory / 1048576,
    feedDraws,
    feedTriangles,
  };
}

run()
  .then((result) => fetch("/result", { method: "POST", body: JSON.stringify(result) }))
  .catch((error) => fetch("/error", { method: "POST", body: String(error.stack || error) }));
