// Eyes away from their bodies (server/remote-eye.ts): one source holds a session at a time, a source that keeps its body
// keeps the body's chunks current and sends none of them again on the way home, the feeds that skip sight are held to the
// far rule, and the far feed and field rows follow an eye that leads them.
import { expect, test } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import { layFortress } from "../../server/commands/fortress.ts";
import { CHUNK_SIZE, chunkAt } from "../../shared/coords.ts";
import { CMD_MARK, RESULT_INVALID, RESULT_OK } from "../../shared/net/protocol.ts";
import { TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { skyEye } from "../fixtures/eye.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";
import { house } from "../fixtures/house.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";
import { camp, creature, record, send } from "../kit/kit.ts";

/** Sets entity `e` with its feet at (x, z) on the ground, or at `y`, as a teleport does. */
function stand(h: Harness, e: number, x: number, z: number, y = h.world.hf.heightAt(x, z)): void {
  h.world.ents.setPosition(e, x, y, z);
  h.world.history.discontinuity(e);
}

test("a second source is refused while the first holds a session, and the hooks answer the holder", () => {
  const { h, ada } = camp();
  const me = h.client(ada)!, eyes = h.server.eyes;
  const sky = skyEye(h, { x: 40, y: 90, z: 200 });
  const drone = skyEye(h, { x: 200, y: 20, z: 40 }, { name: "drone", sky: false, feeds: false, keepBody: false, input: () => true });
  expect([eyes.away(me), eyes.focusChunk(me)]).toEqual([false, me.chunk]);
  expect(eyes.claim(me, sky)).toBeNull();
  expect(eyes.claim(me, drone)).toBe("sky");
  expect(eyes.claim(me, sky)).toBeNull();
  // The hooks the tick reads answer the holder.
  expect(h.server.replication.cameraChunk!(me)).toBe(chunkAt(h.world.dims, 40, 200));
  expect(h.server.players.remoteEye!(me)!.y).toBe(90);
  expect(h.server.players.remoteInput!(me, h.world.tick)).toBe(false);
  expect(eyes.focusChunk(me)).toBe(chunkAt(h.world.dims, 40, 200));
  expect(eyes.feedAt(me).x).toBe(40);
  // One that does not hold it lets nothing go.
  eyes.release(me, drone);
  expect(eyes.holder(me)).toBe(sky);
  eyes.release(me, sky);
  expect([eyes.away(me), h.server.replication.cameraChunk!(me), h.server.players.remoteEye!(me)]).toEqual([false, undefined, null]);
  expect(eyes.claim(me, drone)).toBeNull();
  expect([h.server.players.remoteInput!(me, h.world.tick), eyes.feedAt(me) === me.body]).toEqual([true, true]);
  expect(eyes.claim(me, sky)).toBe("drone");
  eyes.release(me, drone);
});

test("an eye away and back over a base of thousands of pieces sends none of the body's chunks again", () => {
  const h = new Harness({ entityRadius: 1, structRadius: 1 }, 7, 60, { dev: true, map: writeMap(flatMap(12)) });
  try {
    const ada = h.join("ada");
    h.run(800);
    const me = h.client(ada)!, dims = h.world.dims, structs = h.world.structs;
    stand(h, me.ent, 160, 150);
    const fort = layFortress(h.host, 160, 200, 24, 8, 0);
    expect(fort.pieces).toBeGreaterThan(2000);
    const square: number[] = [];
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) square.push(chunkAt(dims, 160 + dx * CHUNK_SIZE, 150 + dz * CHUNK_SIZE));
    const current = (): boolean => square.every((k) => (structs.chunks[k]?.version ?? 0) === me.known[k]);
    h.run(8000);
    expect(current()).toBe(true);
    // Away six chunks east, the body's chunks stay held, and a piece set there meanwhile is sent.
    const away = (keepBody: boolean): number => {
      const eye = skyEye(h, { x: 160 + 6 * CHUNK_SIZE, y: 120, z: 150 }, { keepBody });
      expect(h.server.eyes.claim(me, eye)).toBeNull();
      let dropped = false;
      for (let t = 0; t < 30; t++) {
        h.run(100);
        dropped ||= square.some((k) => structs.chunks[k] && me.known[k] === 0);
      }
      if (keepBody) {
        structs.add(h.reg.index.get("core:storage_box")!, 150, 0.4, 150, 0, 0, 100);
        h.run(1000);
        expect(current()).toBe(true);
      }
      h.server.eyes.release(me, eye);
      const before = h.server.stats.chunkBytes;
      h.run(5000);
      expect(current()).toBe(true);
      expect(dropped).toBe(!keepBody);
      return h.server.stats.chunkBytes - before;
    };
    expect(away(true)).toBe(0);
    // The drone's way, letting the body's chunks go, has them sent again.
    expect(away(false)).toBeGreaterThan(0);
  } finally {
    h.host.shutdown();
  }
});

test("a far eye's mark, looked-at details and turret targets are held to what it may see", () => {
  const { h, ada } = camp();
  const me = h.client(ada)!;
  me.admin = false;
  const team = record(h, ada).team;
  // A roof on three walls at (40, 40), open to the south, and a raptor under it.
  house(h.world.structs, 0, 40, 40, 999_005).room(0, 0, 2, { s: () => "-" });
  const floor = 2 * h.reg.halfY[h.reg.index.get("core:foundation_stone")!]!;
  const raptor = creature(h, "raptor", { x: 43, z: 43, y: floor });
  const e = raptor.e, gen = h.world.ents.gen[e]!;
  const mark = (): number => send(h, ada, CMD_MARK, (w) => (w.u32(e), w.u16(gen)));
  const eye = skyEye(h, { x: 43, y: 40, z: 43 });
  h.server.eyes.claim(me, eye);
  h.run(500);
  expect(mark()).toBe(RESULT_INVALID);
  expect(h.host.tactical.spotted(team)).not.toContain(e);
  expect(h.host.mounts.targetHidden!(me, e)).toBe(true);
  // In the open beside it, it is marked; walked back under the roof, the mark ends.
  stand(h, e, 43, 30);
  eye.at.z = 30;
  h.run(500);
  expect(h.host.mounts.targetHidden!(me, e)).toBe(false);
  expect(mark()).toBe(RESULT_OK);
  expect(h.host.tactical.spotted(team)).toContain(e);
  stand(h, e, 43, 43, floor);
  h.run(500);
  expect(h.host.tactical.spotted(team)).not.toContain(e);
  // Straight over it in the open, an eye that tells no details tells none; the drone's kind still does.
  stand(h, e, 43, 30);
  h.run(300);
  expect(h.host.overhead.lookedAt(me)).toBe(-1);
  h.server.eyes.release(me, eye);
  const drone = skyEye(h, eye.at, { name: "drone", sky: false, details: true });
  h.server.eyes.claim(me, drone);
  expect(h.host.overhead.lookedAt(me)).toBe(e);
  h.server.eyes.release(me, drone);
  // At home, a turret's target is told as before.
  stand(h, e, 43, 43, floor);
  h.run(300);
  expect(h.host.mounts.targetHidden!(me, e)).toBe(false);
});

/** A flat map 8,192 m by 256 m, its ground at 0, a survivor joining at its west end. */
function wide(mod: ReturnType<typeof fieldsModule>) {
  const dims = { chunksX: 128, chunksZ: 4 };
  const samples = ((dims.chunksX * 64) / TERRAIN_CELL + 1) * ((dims.chunksZ * 64) / TERRAIN_CELL + 1);
  const map = writeMap({ id: "test:wide", dims, minY: -32, stepY: 1 / 256, seaLevel: -Infinity, heights: new Uint16Array(samples).fill(32 * 256), tint: new Uint8Array(samples).fill(1), statics: [], nodes: [], spawns: [{ name: "West", x: 100, z: 100, yaw: 0 }] });
  return new Harness({}, 1, 60, { map, modules: [mod.def] });
}

test("the far feed and field rows follow an eye that leads them, and not the drone's", () => {
  const mod = fieldsModule();
  const h = wide(mod);
  try {
    const k = (id: string): number => h.reg.index.get(`core:${id}`)!;
    // A hut and a shell 3.9 km east of where she joins: past her far reach and past the rows she is told.
    for (const [dx, dz] of [[1.5, 1.5], [4.5, 1.5], [1.5, 4.5], [4.5, 4.5]] as const) h.world.structs.add(k("foundation_wood"), 4000 + dx, 0.19, 70 + dz, 0, 999, 100);
    mod.heard.m!.fields.raise(strangerShell(4100, 0, 70, 10, { flags: 0 }));
    const ada: ClientSession = h.join("ada");
    const hut = chunkAt(h.world.dims, 4003, 73);
    const run = (ms: number): void => {
      for (let t = 0; t < ms; t += 100) h.run(100, () => ada.askFar(2048));
    };
    run(3000);
    const me = h.client(ada)!;
    const told = (): number => h.host.fieldEngine.toldBytes(me);
    const quiet = told();
    expect(ada.far.chunks.has(hut)).toBe(false);
    const drone = skyEye(h, { x: 4050, y: 60, z: 70 }, { name: "drone", sky: false, feeds: false, keepBody: false });
    h.server.eyes.claim(me, drone);
    run(3000);
    h.server.eyes.release(me, drone);
    expect([ada.far.chunks.has(hut), told()]).toEqual([false, quiet]);
    const sky = skyEye(h, { x: 4050, y: 300, z: 70 });
    h.server.eyes.claim(me, sky);
    run(3000);
    expect(ada.far.chunks.has(hut)).toBe(true);
    expect(told()).toBeGreaterThan(quiet);
  } finally {
    h.host.shutdown();
  }
});
