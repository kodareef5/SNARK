// The sky eye after the grant (server/sky-eye.ts): every cause that drops it, a reconnect and a restart that never bring
// it back, the watched base's line in its tribe's log and its ten minutes' rest, a pan back and forth over strangers
// that never sends a hidden one, and a jump onto a base of thousands of pieces.
import { expect, test } from "bun:test";
import { eyeOf } from "../../client/core/uplink.ts";
import { FORTRESS_TRIBE, layFortress } from "../../server/commands/fortress.ts";
import { CHUNK_SIZE, TICK_RATE, chunkAt, chunkCx, chunkCz } from "../../shared/coords.ts";
import { EYE_CLOSED, EYE_LIVE } from "../../shared/net/eye.ts";
import { REJECT_KICKED, RESULT_OK } from "../../shared/net/protocol.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { EYE_NOTICE_TICKS, EYE_WATCHED_TICKS } from "../../server/sky-eye.ts";
import { house } from "../fixtures/house.ts";
import { HOME, deskAt, eyeCamp, held, holdsRow, lookAt, stand, type EyeCamp } from "../fixtures/sky-eye.ts";
import { record, restart, survivor, until } from "../kit/kit.ts";

/** Whether `c`'s founder has no eye: none held, none told, none counted. */
function shut(c: EyeCamp): boolean {
  return c.h.server.eyes.holder(c.me) === null && eyeOf(c.ada).state === EYE_CLOSED && c.h.host.skyEye.count === 0;
}

test("each cause drops the eye the tick it holds, and nothing brings it back", () => {
  const causes: [string, (c: EyeCamp) => void][] = [
    ["killed", (c) => c.h.host.survival.add(record(c.h, c.ada), V_HEALTH, -1e5)],
    ["knocked down", (c) => c.h.host.knock(c.h.ent(c.ada))],
    ["her seat gone", (c) => c.h.world.structs.damage(c.desk, 1e9, c.h.world.tick)],
    ["switched off", (c) => c.h.host.devices.at(c.dish) && c.h.world.structs.damage(c.dish, 1e9, c.h.world.tick)],
    ["kicked", (c) => c.h.server.sessions.reject(c.me, REJECT_KICKED)],
  ];
  for (const [what, cause] of causes) {
    const c = eyeCamp();
    try {
      lookAt(c, 700, 700);
      cause(c);
      c.h.run(100);
      expect([what, c.h.server.eyes.holder(c.me), c.h.host.skyEye.count]).toEqual([what, null, 0]);
      c.h.run(3000);
      expect([what, c.h.server.eyes.holder(c.me), c.h.host.skyEye.count]).toEqual([what, null, 0]);
    } finally {
      c.h.host.shutdown();
    }
  }
});

test("a member who leaves the tribe or joins another loses the eye", () => {
  for (const move of ["leave", "join"] as const) {
    const c = eyeCamp();
    try {
      const { h } = c;
      const cal = survivor(h, "cal", { tribe: "Reds", at: { x: HOME.x - 2, z: HOME.z } });
      const me = h.client(cal)!;
      me.admin = false;
      c.sit(me, deskAt(h, HOME.x - 4, HOME.z, c.team));
      expect(c.eye(cal, 700, 700, 200)).toBe(RESULT_OK);
      h.run(1500);
      expect(h.server.eyes.away(me)).toBe(true);
      if (move === "leave") h.say(cal, "tribe leave");
      else {
        me.admin = true;
        h.say(cal, "tribe leave");
        stand(h, h.ent(c.bob), HOME.x - 3, HOME.z + 1);
        h.run(300);
        h.say(c.bob, "tribe invite cal");
        h.say(cal, "tribe accept");
        me.admin = false;
      }
      h.run(200);
      expect([move, h.server.eyes.holder(me), eyeOf(cal).state]).toEqual([move, null, EYE_CLOSED]);
    } finally {
      c.h.host.shutdown();
    }
  }
});

test("a reconnect and a restart open no eye of their own", () => {
  const c = eyeCamp({ save: true });
  const { h } = c;
  lookAt(c, 700, 700);
  h.ends[0]!.close();
  h.run(300);
  expect(h.host.skyEye.count).toBe(0);
  const back = survivor(h, "ada");
  const me = h.client(back)!;
  c.sit(me, c.desk);
  h.run(2000);
  expect([h.server.eyes.holder(me), eyeOf(back).state, h.host.skyEye.count]).toEqual([null, EYE_CLOSED, 0]);
  expect(c.eye(back, 700, 700, 200)).toBe(RESULT_OK);
  h.run(1500);
  expect(eyeOf(back).state).toBe(EYE_LIVE);
  const next = restart(h);
  try {
    const again = survivor(next, "ada");
    next.run(2000);
    expect([next.server.eyes.holder(next.client(again)!), eyeOf(again).state, next.host.skyEye.count]).toEqual([null, EYE_CLOSED, 0]);
  } finally {
    next.host.shutdown();
  }
});

test("a tribe is told once when a far eye holds its base half a minute, and not again for ten minutes", () => {
  const c = eyeCamp();
  const { h } = c;
  try {
    const b = house(h.world.structs, 0, 700, 300, c.blues);
    b.room(0, 0, 2);
    const lines = (): string[] => h.host.tribes.logOf(c.blues).map((l) => l.text).filter((t) => t.startsWith("A far eye"));
    lookAt(c, 703, 303);
    h.run(((EYE_WATCHED_TICKS - 60) / TICK_RATE) * 1000);
    expect(lines()).toEqual([]);
    h.run(3000);
    expect(lines()).toEqual(["A far eye watched your base at 700, 300 from the sky."]);
    // Looked away and back within ten minutes: nothing more.
    lookAt(c, 400, 600);
    h.run(2500);
    lookAt(c, 703, 303);
    h.run(((EYE_WATCHED_TICKS + 60) / TICK_RATE) * 1000);
    expect(lines().length).toBe(1);
    h.run(((EYE_NOTICE_TICKS - 2 * EYE_WATCHED_TICKS) / TICK_RATE) * 1000);
    lookAt(c, 400, 600);
    h.run(2500);
    lookAt(c, 703, 303);
    h.run(((EYE_WATCHED_TICKS + 60) / TICK_RATE) * 1000);
    expect(lines().length).toBe(2);
    // Its own tribe's base is no news.
    expect(h.host.tribes.logOf(c.team).some((l) => l.text.startsWith("A far eye"))).toBe(false);
  } finally {
    h.host.shutdown();
  }
});

test("panning back and forth over strangers indoors and out never sends a hidden one", () => {
  const c = eyeCamp();
  const { h, ada, bob } = c;
  try {
    const k = (name: string): number => h.reg.index.get(`core:${name}`)!;
    const b = house(h.world.structs, 0, 600, 600, c.blues);
    b.room(0, 0, 2);
    const floor = 2 * h.reg.halfY[k("foundation_stone")]!;
    const inside = h.world.structs.add(k("storage_box"), 601.5, floor + h.reg.halfY[k("storage_box")]!, 601.5, 0, c.blues, 100);
    const e = h.ent(bob);
    stand(h, e, 601.5, 603.5, floor);
    const dan = survivor(h, "dan", { tribe: "Greens", at: { x: 900, z: 300 } });
    const d = h.ent(dan);
    let seenDan = 0;
    lookAt(c, 400, 400);
    for (let step = 0; step < 60; step++) {
      const t = step / 60;
      const x = 400 + 400 * Math.abs(Math.sin(t * Math.PI * 3)), z = 400 + 400 * t;
      c.eye(ada, x, z, step % 10 === 9 ? 600 : 200);
      stand(h, d, x + 10, z);
      for (let f = 0; f < 5; f++) {
        h.run(100);
        expect(held(ada, e)).toBeNull();
        expect(holdsRow(h, ada, inside)).toBe(false);
        const named = held(ada, d);
        if (named) {
          expect(named).toEqual({ name: "", level: 0 });
          seenDan++;
        }
      }
    }
    expect(seenDan).toBeGreaterThan(50);
  } finally {
    h.host.shutdown();
  }
});

test("a jump onto a base of 20,000 pieces completes its chunks and keeps its rooms shut", () => {
  const c = eyeCamp();
  const { h, ada, me } = c;
  try {
    const fort = layFortress(h.host, 700, 700, 80, 8, 0);
    expect(fort.pieces).toBeGreaterThan(20000);
    expect(FORTRESS_TRIBE).not.toBe(c.team);
    h.run(500);
    const before = h.server.stats.chunkBytes, t0 = h.now;
    lookAt(c, 700, 700);
    const dims = h.world.dims, centre = chunkAt(dims, 700, 700), r = h.server.opts.structRadius;
    const square: number[] = [];
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      const cx = chunkCx(dims, centre) + dx, cz = chunkCz(dims, centre) + dz;
      if (cx >= 0 && cz >= 0 && cx < dims.chunksX && cz < dims.chunksZ) square.push(cz * dims.chunksX + cx);
    }
    const whole = (): boolean => square.every((k) => (h.world.structs.chunks[k]?.version ?? 0) === me.known[k]);
    expect(until(h, whole, 30)).toBe(true);
    const bytes = h.server.stats.chunkBytes - before, seconds = (h.now - t0) / 1000;
    console.log(`jump onto ${fort.pieces} pieces: ${(bytes / 1024).toFixed(1)} KB of rows, whole in ${seconds.toFixed(2)} s`);
    // The keep's rooms stay shut: a piece of a room no eye sees is not on her client.
    let room = 0, withheld = 0;
    for (const k of square) {
      const t = h.world.structs.chunks[k];
      for (let s = 0; t && s < t.high; s++) {
        if (t.kind[s] === 0 || t.owner[s] !== FORTRESS_TRIBE) continue;
        const at = h.host.baseRooms.pieceIn(k * 65536 + s, { base: null, rooms: [] });
        if (at.rooms.length === 0) continue;
        room++;
        if (ada.world!.structs.chunks[k]?.kind[s] !== t.kind[s]) withheld++;
      }
    }
    expect(room).toBeGreaterThan(100);
    expect(withheld).toBe(room);
    expect(CHUNK_SIZE).toBe(64);
  } finally {
    h.host.shutdown();
  }
});
