// The map trip's page (client/core/trip.ts, tools/map/trip.ts). What the trip changes is on its own server: where the page
// joins, where the body goes and which request fails. The page is told only ?trip, and with it the page watches: it fetches,
// draws and sends what a page without it does, so a link to the game with ?trip does nothing to a player.

import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { READ_READY, READ_REVEAL, STEP_PROBE, acrossEnter, byFile, cameIn, median, waitedUntil, writtenAgain } from "../../tools/first-wait.ts";
import { WAIT_BODY, WAIT_BUILDINGS, WAIT_FIRSTS, WAIT_MAP } from "../../client/core/after-draw.ts";
import { PASSES, PASS_CHECK, PASS_NEAR } from "../../client/core/passes.ts";
import { App } from "../../client/core/app.ts";
import { ARRIVED, LOADING } from "../../client/core/assets/copied.ts";
import { DRAW_PULLED, DRAW_TEXTURED, FramePacket, TILE_CASTS, TILE_QUADS } from "../../client/core/render/packet.ts";
import { surfaceMaterial } from "../../content/surfaces.ts";
import { READ_FRAME, groupCosts } from "../../tools/map/composition.ts";
import { ARRIVAL_PROFILE, arrivalStats } from "../../tools/map/arrival.ts";
import { debugPort, streetWait } from "../../tools/map/trip.ts";
import { TripProbe } from "../../client/core/trip.ts";
import { chunkCount } from "../../shared/coords.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { corePackBytes } from "../fixtures/pack.ts";
import { Harness } from "../fixtures/net.ts";

const pack = parsePack(corePackBytes());

/** A client walking on the harness for 3 s, watched or not: each frame's draws, triangles and the body as the server has it. */
function walk(watched: boolean): { frames: number[]; probe: TripProbe | null } {
  const h = new Harness();
  const app = new App(h.join("trip", { latencyMs: 20 }, { manual: true }), h.reg, pack);
  app.fromEye = true; // as the shell sets it for a ?trip page
  const probe = watched ? new TripProbe(app, new Uint16Array(chunkCount(h.world.dims))) : null;
  const frames: number[] = [];
  app.key("KeyW", true);
  h.run(3000, (now) => {
    // Both walks finish the same nearby chunks even when one worker loses its time slice.
    if (app.scene) app.scene.layOutMs = Infinity;
    const packet = app.frame(now, 1280, 720);
    probe?.look();
    if (!packet) return;
    const e = h.ent(app.session);
    frames.push(packet.drawCount, packet.triangles, h.world.ents.x[e]!, h.world.ents.z[e]!, app.session.stats.bytesIn);
  });
  return { frames, probe };
}

test("a page told ?trip draws and sends what one not told does, and marks its first frame, its colours, its body predicted and its ground exact", () => {
  const plain = walk(false);
  const watched = walk(true);
  expect(watched.frames.length).toBeGreaterThan(500);
  expect(watched.frames).toEqual(plain.frames);
  const marks = watched.probe!.marks;
  // The harness serves no textures: no texture shown lacks a step it could have, and the world's finishes never come.
  expect([marks[0]!.what, ...["predicting", "exact", "soft", "colour"].map((what) => marks.some((m) => m.what === what))]).toEqual(["frame", true, true, true, false]);
  expect(watched.probe!.whole().ground).toBe(true);
});

test("the first textured draw can precede a complete street and an empty queue", () => {
  let wants = 2, complete = false;
  const residency = {
    flying: 1, waiting: 128, wanting: () => wants, bare: () => 1, stats: { fetched: 256, uploaded: 64, cached: 32 },
    textureState: () => [{ id: surfaceMaterial("asphalt"), fetched: 16, state: LOADING }, { id: "core:facade", fetched: 64, state: ARRIVED }],
  };
  const scene = {
    now: 100, assets: { residency }, finishNear: { through: false },
    packet: { drawCount: 1, drawFlags: [0], worldSide: [0] },
  };
  const world = { dims: { chunksX: 1, chunksZ: 1 }, hf: { exactIn: () => true }, far: { complete: () => complete } };
  const probe = new TripProbe({ scene, session: { world, own: { x: 1, z: 1 } } } as unknown as App, new Uint16Array([1]));
  probe.look();
  scene.packet.drawFlags[0] = DRAW_TEXTURED;
  scene.now = 120;
  probe.look();
  expect(probe.state()).toMatchObject({
    at: 120, flying: 1, waiting: 128, wanting: 2, bare: 1, apart: 1, fetched: 256, uploaded: 64, cached: 32,
    loading: { finishes: 1 }, arrived: { facades: 1 }, art: { finishes: 16, facades: 64, meshes: 176 },
  });
  complete = true;
  wants = residency.waiting = 0;
  scene.now = 140;
  probe.look();
  scene.finishNear.through = true;
  residency.flying = 0;
  residency.waiting = 64;
  scene.now = 160;
  probe.look();
  residency.waiting = 0;
  scene.now = 180;
  probe.look();
  expect(probe.marks.filter((m) => ["textured", "near", "finish", "street"].includes(m.what)).map((m) => [m.what, m.at]))
    .toEqual([["textured", 120], ["near", 140], ["finish", 160], ["street", 180]]);
  expect(streetWait(probe.marks, 100, 160)).toContain("upload queue pending");
  expect(streetWait(probe.marks, 100, 180)).toContain("upload queue 80 ms");
  expect(streetWait(probe.marks, 150, 180)).toContain("near chunks 0 ms");
});

test("the longest interval reports the work of the preceding frame", () => {
  const slow = { at: 20, interval: 16, submit: 114 };
  const delayed = { at: 153, interval: 133, submit: 4 };
  expect(arrivalStats([slow, delayed])).toMatchObject({ worst: 133, preceding: slow });
  expect(arrivalStats([delayed], slow).preceding).toBe(slow);
  expect(() => arrivalStats([])).toThrow("No frames");
});

test("a new Chrome profile must finish its port line before the trip connects", () => {
  expect(["", "43", "0\n", "65536\n"].map(debugPort)).toEqual([0, 0, 0, 0]);
  expect(debugPort("43321\n/devtools/browser/id")).toBe(43321);
  expect(debugPort("4321\r\n")).toBe(4321);
});

test("arrival profiling keeps pass times and existing GL waits with their draw", async () => {
  let now = 102, checks = 0;
  const cpu = { began: 100, ended: 136, start: new Float64Array(PASSES.length).fill(NaN), ms: new Float64Array(PASSES.length) };
  cpu.start[PASS_CHECK] = 2;
  cpu.ms[PASS_CHECK] = 30;
  cpu.start[PASS_NEAR] = 32;
  cpu.ms[PASS_NEAR] = 4;
  const cold = ["old"], port = { passCpu: () => cpu, page: () => ({ cold }) };
  const arrival: { cpu?: unknown }[] = [];
  const app = { debugPort: async () => port, drawn: () => { arrival.push({}); } };
  const gl = {
    getError() { checks++; now += 30; return 42; },
    linkProgram(id: number) { now += 0.1; return id; },
  };
  await runInNewContext(ARRIVAL_PROFILE, {
    arrival, snarkTrip: { app }, performance: { now: () => now },
    document: { querySelector: () => ({ getContext: () => gl }) },
  });
  expect(gl.getError()).toBe(42);
  expect(gl.linkProgram(6)).toBe(6);
  cold.push("new");
  app.drawn();
  cpu.ms.fill(0);
  app.drawn();
  expect(checks).toBe(1);
  expect(arrival[0]!.cpu).toEqual({
    began: 100, draw: 36, setup: 2, starts: { "memory check": 2, near: 32 },
    passes: { "memory check": 30, near: 4 }, slowGl: [{ name: "getError", at: 102, ms: 30 }], cold: ["new"],
  });
  expect(arrival[1]!.cpu).toMatchObject({ slowGl: [], cold: [] });
});

test("frame costs count pulled atlas rows, visible tiles and shadow cascades", () => {
  const p = new FramePacket();
  p.tileCount = 2;
  p.tilePass.set([TILE_CASTS * 2 + 1, TILE_CASTS]);
  p.drawCount = 1;
  p.drawFlags[0] = DRAW_PULLED;
  p.drawIndexCount[0] = 48;
  p.drawInstances[0] = 10;
  p.casterCount = 1;
  p.casterInstances[0] = 3;
  p.casterCascades[0] = 3;
  p.triangles = TILE_QUADS ** 2 * 2 + 160;
  p.castTriangles = TILE_QUADS ** 2 * 4 + 6 * 100;
  const table = { tris: [[100]], manifest: { meshes: [{ id: "tree" }] } };
  const scene = { packet: p, assets: { table }, treeOf: [1] };
  const bill = groupCosts(runInNewContext(READ_FRAME, { snarkTrip: { app: { scene } } }));
  expect(bill.groups["far nodes"]).toBe(160);
  expect(bill.missing).toEqual({ colour: 0, shadow: 0 });
});

test("the reveal report keeps the texture count and bytes from the mark", () => {
  const detail = { bare: 12, bytesLeft: 4102, timedOut: true };
  const mark = { startTime: 12_300, detail, toJSON: () => ({ startTime: 12_300 }) };
  const marks: typeof mark[] = [];
  const read = () => runInNewContext(READ_REVEAL, {
    performance: { getEntriesByName: (name: string) => name === "snark-world-shown" ? marks : [] },
  });
  expect(read()).toBeNull();
  marks.push(mark);
  expect(read()).toEqual({ startTime: mark.startTime, detail });
});

test("the movement clock starts on the first draw without late imports", () => {
  const probe = runInNewContext(STEP_PROBE.replace("export ", "") + ";TripProbe", { performance: { now: () => 120 } });
  const app = { count: 0, drawn(inc: number) { return this.count += inc; } };
  const global: { snarkTrip?: { app: typeof app; marks: { at: number }[] } } = {};
  const original = app.drawn;
  probe.watch(app, null, global);
  expect(global.snarkTrip).toBeUndefined();
  expect(app.drawn(2)).toBe(2);
  expect(app.drawn).toBe(original);
  expect(global.snarkTrip?.app).toBe(app);
  expect(global.snarkTrip?.marks[0]?.at).toBe(120);
  expect(app.drawn(3)).toBe(5);
});

test("a build's second writing changes the time of files with fixed names and of no hashed file", () => {
  const dir = mkdtempSync(join(tmpdir(), "snark-written-again-"));
  try {
    mkdirSync(join(dir, "assets"));
    for (const name of ["page.js", "assets/manifest.json", "assets/core.boot.e12d7aac5b77c4a9.snpk"]) writeFileSync(join(dir, name), name);
    const then = statSync(join(dir, "assets/core.boot.e12d7aac5b77c4a9.snpk")).mtimeMs;
    const at = new Date(Date.UTC(2030, 0, 1));
    expect(writtenAgain(dir, at)).toBe(2);
    expect(["page.js", "assets/manifest.json", "assets/core.boot.e12d7aac5b77c4a9.snpk"].map((name) => statSync(join(dir, name)).mtimeMs)).toEqual([at.getTime(), at.getTime(), then]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a worker's requests are summed by file, the largest first", () => {
  const rows = [{ file: "assets/a.sntx", wire: 100, how: "206" }, { file: "assets/b.snpt", wire: 500, how: "cache" }, { file: "assets/a.sntx", wire: 700, how: "206" }];
  expect(byFile(rows)).toEqual([{ file: "assets/a.sntx", requests: 2, wire: 800, cached: 0 }, { file: "assets/b.snpt", requests: 1, wire: 500, cached: 1 }]);
});

test("the splash's notes say until when it waited for each thing, the last to come last", () => {
  // The body came at 900 ms, the first steps at 1,500, the map at 4,000; the buildings went missing again and came at 4,200.
  const waits = [100, WAIT_BODY | WAIT_MAP | WAIT_FIRSTS, 900, WAIT_MAP | WAIT_FIRSTS, 1500, WAIT_MAP, 4000, WAIT_BUILDINGS, 4200, 0];
  expect(waitedUntil(waits)).toEqual([
    { what: "the body", until: 900 }, { what: "first steps of the wide textures", until: 1500 }, { what: "the map round the body", until: 4000 }, { what: "the near buildings", until: 4200 },
  ]);
  // What never came is named as such: a splash that lifted at its time limit, read before the world was ready.
  expect(waitedUntil([100, WAIT_MAP]).map((w) => w.until)).toEqual([Infinity]);
  expect(waitedUntil([])).toEqual([]);
  const mark = { startTime: 4200, detail: { waits } };
  const read = (marks: unknown[]) => runInNewContext(READ_READY, { performance: { getEntriesByName: (name: string) => (name === "snark-world-ready" ? marks : []) } });
  expect([read([]), read([mark])]).toEqual([null, { startTime: 4200, waits }]);
});

test("a request's bytes are counted when they came, and an open one counts what it has brought", () => {
  // 300 bytes at 1.0 s and 500 at 2.0 s of a request that ended at 2.5 s having taken 1,000 with its head.
  const done = { wire: 1000, end: 2.5, got: [1.0, 300, 2.0, 500] };
  expect([cameIn(done, 0, 1.5), cameIn(done, 1.5, 3), cameIn(done, 0, 3), cameIn(done, 3, 9)]).toEqual([300, 700, 1000, 0]);
  const open = { wire: 0, got: [1.0, 300, 2.0, 500] };
  expect([cameIn(open, 0, 1.5), cameIn(open, 0, 9)]).toEqual([300, 800]);
  expect([median([3, 1, 2]), median([4, 1, 2, 3]), Number.isNaN(median([]))]).toEqual([2, 2.5, true]);
});

test("Enter divides finished and cancelled title requests at navigation", () => {
  const worker = { got: [1, 100, 2, 200, 3, 400], wire: 0 };
  expect(acrossEnter(worker, 2)).toEqual({ wire: 300, afterEnter: 400 });
  expect(acrossEnter({ ...worker, wire: 740, end: 4 }, 2)).toEqual({ wire: 300, afterEnter: 440 });
});
