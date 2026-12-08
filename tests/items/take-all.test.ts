// Take all and Store all (client/core/ui/transfer.ts): stacks asked for a few at a time, each to wherever it fits on
// the other side, and asked again when the server had no room for a command.

import { expect, test } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import { TAKE_PATIENCE, TAKE_WAIT, TAKE_WINDOW, Transfer } from "../../client/core/ui/transfer.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { BOX_OPEN, BOX_SELF, MOVE_AUTO, RESULT_BUSY, RESULT_FULL, RESULT_INVALID, RESULT_OK } from "../../shared/net/protocol.ts";
import { Inventory } from "../../shared/sim/items.ts";

/**
 * A session with a bag and an open box, whose commands are kept to be answered by hand: [sequence, from slot, to slot].
 * `boxes` keeps each command's [from box, to box].
 */
function session(inBox: number, takeOnly = true) {
  const own = new Inventory(40);
  const other = new Inventory(60);
  for (let s = 0; s < inBox; s++) [other.item[s * 2], other.count[s * 2]] = [7, 1];
  const sent: [number, number, number][] = [];
  const boxes: [number, number][] = [];
  let seq = 0;
  const s = {
    inventory: own,
    open: { name: "box", inventory: other, takeOnly } as ClientSession["open"],
    tickClock: 100,
    active: true,
    command(_op: number, args?: (w: BitWriter) => void): number {
      if (!s.active) return 0;
      const w = new BitWriter(64);
      args?.(w);
      const r = new BitReader(w.bytes().slice());
      const fromBox = r.bits(1);
      const from = r.varint();
      const toBox = r.bits(1);
      sent.push([++seq, from, r.varint()]);
      boxes.push([fromBox, toBox]);
      return seq;
    },
  };
  /** The server runs a move: the stack is out of the box. */
  const done = (m: readonly [number, number, number]): void => void ([other.item[m[1]], other.count[m[1]]] = [0, 0]);
  return { s, as: s as unknown as ClientSession, own, other, sent, boxes, done };
}

test("take all asks a few stacks at a time to wherever they fit, more as answers come", () => {
  const { s, as, other, sent, boxes, done } = session(20);
  const t = new Transfer();
  t.begin(as);
  // Eight wait at once: half of what the server queues from a session.
  expect([TAKE_WINDOW, sent.length, t.busy, sent.map((m) => m[1])]).toEqual([8, 8, true, [0, 2, 4, 6, 8, 10, 12, 14]]);
  expect(sent.every((m) => m[2] === MOVE_AUTO)).toBe(true);
  expect(boxes.every(([from, to]) => from === BOX_OPEN && to === BOX_SELF)).toBe(true);
  t.update(as);
  expect(sent.length).toBe(8);
  // Four answered, as the server runs four a tick: four more are asked.
  for (const m of sent.slice(0, 4)) (done(m), t.result(m[0], RESULT_OK, s.tickClock));
  t.update(as);
  expect([sent.length, sent.slice(8).map((m) => m[1])]).toEqual([12, [16, 18, 20, 22]]);
  // To the end: every stack asked for once, and it is done when the last is answered.
  for (let at = 4; at < sent.length; at++) {
    done(sent[at]!);
    t.result(sent[at]![0], RESULT_OK, s.tickClock);
    t.update(as);
  }
  expect([sent.length, new Set(sent.map((m) => m[1])).size, t.busy, other.used()]).toEqual([20, 20, false, 0]);
});

test("a move the server had no room for is asked again after a few ticks, and one it refuses is not", () => {
  const { s, as, sent } = session(3);
  const t = new Transfer();
  t.begin(as);
  expect(sent.map((m) => m[1])).toEqual([0, 2, 4]);
  // The second was not run; the third was refused (somebody else's by now).
  t.result(1, RESULT_OK, s.tickClock);
  t.result(2, RESULT_BUSY, s.tickClock);
  t.result(3, RESULT_INVALID, s.tickClock);
  t.update(as);
  expect([sent.length, t.busy]).toEqual([3, true]);
  s.tickClock += TAKE_WAIT;
  t.update(as);
  // Asked again; an answer to a command that is none of its own changes nothing.
  expect(sent.slice(3)).toEqual([[4, 2, MOVE_AUTO]]);
  t.result(99, RESULT_BUSY, s.tickClock);
  t.result(4, RESULT_OK, s.tickClock);
  t.update(as);
  expect([sent.length, t.busy]).toEqual([4, false]);
});

test("a stack with no room is passed over, and the rest are still asked", () => {
  const { s, as, sent, done } = session(12);
  const t = new Transfer();
  t.begin(as);
  for (const m of sent.slice(0, 8)) t.result(m[0], RESULT_FULL, s.tickClock);
  t.update(as);
  expect([sent.length, t.busy]).toEqual([12, true]);
  done(sent[8]!);
  for (const m of sent.slice(8)) t.result(m[0], m === sent[8] ? RESULT_OK : RESULT_FULL, s.tickClock);
  t.update(as);
  expect([sent.length, new Set(sent.map((m) => m[1])).size, t.busy]).toEqual([12, 12, false]);
});

test("it stops when the box shuts or nothing can be sent, and asks nothing twice", () => {
  const t = new Transfer();
  // The box shuts under it, or another is opened in its place: nothing of the first is asked of the second.
  const shut = session(12);
  t.begin(shut.as);
  shut.s.open = null;
  t.update(shut.as);
  expect([shut.sent.length, t.busy]).toEqual([8, false]);
  const swap = session(12);
  t.begin(swap.as);
  swap.s.open = { ...swap.s.open! };
  for (const m of swap.sent) t.result(m[0], RESULT_OK, 100);
  t.update(swap.as);
  expect([swap.sent.length, t.busy]).toEqual([8, false]);
  // A session that is not in the world sends nothing.
  const out = session(4);
  out.s.active = false;
  t.begin(out.as);
  expect([out.sent.length, t.busy]).toEqual([0, false]);
  // Pressed again while it runs, it takes up what has come since and asks for nothing twice.
  const again = session(10);
  t.begin(again.as);
  [again.other.item[41], again.other.count[41]] = [7, 1];
  t.begin(again.as);
  for (let at = 0; at < again.sent.length; at++) (again.done(again.sent[at]!), t.result(again.sent[at]![0], RESULT_OK, 100), t.update(again.as));
  expect([again.sent.length, new Set(again.sent.map((m) => m[1])).size, again.sent.at(-1)![1], t.busy]).toEqual([11, 11, 41, false]);
  // A press after one that is done starts clean: a stack that came to the box since is taken.
  [again.other.item[5], again.other.count[5]] = [7, 1];
  t.begin(again.as);
  expect([again.sent.length, again.sent.at(-1)![1], t.busy]).toEqual([12, 5, true]);
});

test("a move whose answer never comes is asked again after a few seconds", () => {
  const lost = session(10);
  const t = new Transfer();
  t.begin(lost.as);
  expect(lost.sent.length).toBe(TAKE_WINDOW);
  lost.s.tickClock += TAKE_PATIENCE + 1;
  t.update(lost.as);
  expect([lost.sent.length, lost.sent.slice(TAKE_WINDOW).map((m) => m[1]).sort((a, b) => a - b), t.busy]).toEqual([2 * TAKE_WINDOW, [0, 2, 4, 6, 8, 10, 12, 14], true]);
});

test("store all moves the bag into the box, a slot list moves only its slots, and a take-only box takes nothing", () => {
  const store = session(0, false);
  for (const k of [0, 1, 3, 5]) [store.own.item[k], store.own.count[k]] = [7, 1];
  const t = new Transfer();
  t.begin(store.as, BOX_SELF);
  expect([store.sent.map((m) => m[1]), store.sent.every((m) => m[2] === MOVE_AUTO), t.busy]).toEqual([[0, 1, 3, 5], true, true]);
  expect(store.boxes.every(([from, to]) => from === BOX_SELF && to === BOX_OPEN)).toBe(true);
  for (const m of store.sent) t.result(m[0], RESULT_OK, 100);
  expect(t.busy).toBe(false);
  // A list asks for its first `count` slots in its order, and passes over an empty one.
  t.begin(store.as, BOX_SELF, [5, 2, 0, 1], 3);
  expect(store.sent.slice(4).map((m) => m[1])).toEqual([5, 0]);
  const take = session(4);
  t.begin(take.as, BOX_OPEN, [6, 1, 2]);
  expect([take.sent.map((m) => m[1]), take.boxes.every(([from]) => from === BOX_OPEN)]).toEqual([[6, 2], true]);
  // Nothing is stored in a box that only gives.
  const capsule = session(4);
  [capsule.own.item[0], capsule.own.count[0]] = [7, 1];
  const u = new Transfer();
  u.begin(capsule.as, BOX_SELF);
  expect([capsule.sent.length, u.busy]).toEqual([0, false]);
});
