// S_TELEPORT on the wire: what each message costs, that it reads back as written, who is told, and that a watcher never
// draws a traveller between the two pads.

import { expect, test } from "bun:test";
import { takeTeleports } from "../../client/core/teleport/told.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import {
  TP_BEGIN, TP_CANCEL, TP_END_FROM, TP_END_TO, TP_GO, TP_LOCK, TP_LOOK_PAD, TP_WHY_LEFT, readTeleport, teleportMessage,
  writeTeleportBegin, writeTeleportCancel, writeTeleportGo, writeTeleportLock,
} from "../../shared/net/teleport.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { pos, record, seen, survivor } from "../kit/kit.ts";
import { flatMap } from "../fixtures/map.ts";
import { goTo, onPad, pad, padCamp, stand } from "../fixtures/teleport.ts";

/** Bytes of one message, its kind's byte included. */
function bytes(write: (w: BitWriter) => void): Uint8Array {
  const w = new BitWriter(2048);
  w.u8(0);
  write(w);
  return w.bytes();
}

const A = { x: 1234.5, y: 31.25, z: 8765.25, yaw: 1.5 };
const B = { x: 15123.75, y: 2.5, z: 40.125, yaw: 4 };

test("a begin is 36 bytes and a short name with its length, and reads back as written", () => {
  const b = bytes((w) => writeTeleportBegin(w, 7, TP_LOOK_PAD, 123456, 120, 5, 12, A, B, ""));
  expect(b.length).toBeLessThanOrEqual(36);
  const named = bytes((w) => writeTeleportBegin(w, 7, TP_LOOK_PAD, 123456, 120, 5, 12, A, B, "North gate"));
  expect(named.length - b.length).toBe(11);
  const r = new BitReader(named);
  r.u8();
  const m = teleportMessage();
  expect(readTeleport(r, m)).toBe(true);
  expect([m.op, m.id, m.look, m.at, m.charge, m.count, m.radius, m.name]).toEqual([TP_BEGIN, 7, TP_LOOK_PAD, 123456, 120, 5, 12, "North gate"]);
  expect([m.to.x, m.to.y, m.to.z]).toEqual([B.x, B.y, B.z]);
  expect(m.from.yaw).toBeCloseTo(A.yaw, 1);
});

test("a begin of one end is 23 bytes and reads the other end as zeros", () => {
  for (const [from, to, ends] of [[A, null, TP_END_FROM], [null, B, TP_END_TO]] as const) {
    const b = bytes((w) => writeTeleportBegin(w, 7, TP_LOOK_PAD, 123456, 120, 5, 12, from, to, ""));
    expect(b.length).toBeLessThanOrEqual(23);
    const r = new BitReader(b);
    r.u8();
    const m = teleportMessage();
    expect(readTeleport(r, m)).toBe(true);
    expect([m.ends, m.name, m.at, m.charge]).toEqual([ends, "", 123456, 120]);
    const [told, not] = ends === TP_END_FROM ? [m.from, m.to] : [m.to, m.from];
    expect([told.x, not.x, not.y, not.z, not.yaw]).toEqual([Math.fround((from ?? to)!.x), 0, 0, 0, 0]);
  }
});

test("a lock of twenty bodies is at most 3 bytes and 2.5 a body; a go 3 and a bit each", () => {
  const ids = Array.from({ length: 20 }, (_, k) => 900 + k * 37);
  const lock = bytes((w) => writeTeleportLock(w, 7, ids));
  expect(lock.length).toBeLessThanOrEqual(3 + 1 + 2.5 * 20);
  const go = bytes((w) => writeTeleportGo(w, 7, ids.map((_, k) => k % 3 !== 0)));
  expect(go.length).toBeLessThanOrEqual(1 + 3 + Math.ceil(20 / 8));
  const cancel = bytes((w) => writeTeleportCancel(w, 7, TP_WHY_LEFT));
  expect(cancel.length).toBeLessThanOrEqual(1 + 4);
  for (const [b, op] of [[lock, TP_LOCK], [go, TP_GO], [cancel, TP_CANCEL]] as const) {
    const r = new BitReader(b);
    r.u8();
    const m = teleportMessage();
    expect(readTeleport(r, m)).toBe(true);
    expect(m.op).toBe(op);
    if (op === TP_LOCK) expect(m.ids).toEqual(ids);
    if (op === TP_GO) expect(m.went).toEqual(ids.map((_, k) => k % 3 !== 0));
    if (op === TP_CANCEL) expect(m.why).toBe(TP_WHY_LEFT);
  }
});

test("a message cut short reads as nothing", () => {
  const b = bytes((w) => writeTeleportLock(w, 7, [1, 2, 3]));
  const r = new BitReader(b.subarray(0, b.length - 1));
  r.u8();
  expect(readTeleport(r, teleportMessage())).toBe(false);
});

test("one who comes near in the charge is told the begin and the lock", () => {
  const { h, ada, at } = padCamp({ place: { map: writeMap(flatMap(16)), at: () => ({ x: 128, z: 128 }) } });
  const a = pad(h, ada, at);
  pad(h, ada, { x: at.x + 60, z: at.z });
  stand(h, ada, a);
  const far = survivor(h, "carl", { at: { x: 900, z: 900 } });
  takeTeleports(far);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  h.run(2400);
  const early = takeTeleports(far);
  const late = survivor(h, "dan", { at: { x: at.x - 30, z: at.z } });
  h.run(1500);
  // Whenever it came in the charge, it hears the whole of it in order: the begin first.
  const heard = takeTeleports(late);
  const trip = heard.find((m) => m.op === TP_BEGIN && m.look === TP_LOOK_PAD)!.id;
  expect(heard.filter((m) => m.id === trip).map((m) => m.op)).toEqual([TP_BEGIN, TP_LOCK, TP_GO]);
  expect([...early, ...takeTeleports(far)].some((m) => m.id === trip)).toBe(false);
});

test("a watcher draws the traveller at one pad or the other, never between", () => {
  const { h, ada, at } = padCamp();
  const a = pad(h, ada, at);
  const b = pad(h, ada, { x: at.x + 60, z: at.z });
  stand(h, ada, a);
  const bob = survivor(h, "bob", { at: { x: at.x + 30, z: at.z - 20 } });
  const e = h.ent(ada);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  const [from, to] = [onPad(h, a).x, onPad(h, b).x];
  let between = 0, after = 0;
  for (let k = 0; k < 400; k++) {
    h.run(1000 / 60);
    const p = seen(bob, e);
    if (!p) continue;
    if (p.x > from + 1 && p.x < to - 1) between++;
    if (p.x >= to - 1) after++;
  }
  expect(record(h, ada).pid).toBeGreaterThan(0);
  expect(pos(h, ada).x).toBeCloseTo(to, 1);
  expect(after).toBeGreaterThan(30);
  expect(between).toBe(0);
});
