// Predicted moves (client/core/ui/moves.ts): a move shows in the shadows at once, stays while it is in flight, and goes
// back when the server refuses it.

import { expect, test } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import { MOVE_FALLBACK_MS, MOVES_IN_FLIGHT, PendingMoves } from "../../client/core/ui/moves.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { BOX_OPEN, BOX_SELF, MOVE_AUTO, RESULT_OK, RESULT_STALE } from "../../shared/net/protocol.ts";
import { moveSlot, placeAuto } from "../../shared/sim/item-moves.ts";
import { Inventory } from "../../shared/sim/items.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const stone = reg.index.get("core:stone")!;
const skin = reg.index.get("core:waterskin")!;

interface Sent {
  seq: number;
  fromBox: number;
  from: number;
  toBox: number;
  to: number;
  count: number;
  item: number;
}

/** A session whose bag and open box are the server's mirrors, and whose commands are kept to be run by hand. */
function session(takeOnly = false) {
  const bag = new Inventory(10);
  const box = new Inventory(10);
  const sent: Sent[] = [];
  let seq = 0;
  const s = {
    inventory: bag,
    open: { name: "box", inventory: box, takeOnly } as ClientSession["open"],
    registry: reg,
    tickClock: 100,
    command(_op: number, args?: (w: BitWriter) => void): number {
      const w = new BitWriter(64);
      args?.(w);
      const r = new BitReader(w.bytes().slice());
      sent.push({ seq: ++seq, fromBox: r.bits(1), from: r.varint(), toBox: r.bits(1), to: r.varint(), count: r.u16(), item: r.u16() });
      return seq;
    },
  };
  /** The server runs a move: its slots reach the mirrors. */
  const serve = (m: Sent): void => {
    const a = m.fromBox === BOX_SELF ? bag : box, b = m.toBox === BOX_SELF ? bag : box;
    if (m.to === MOVE_AUTO) placeAuto(a, m.from, b, m.count, reg);
    else moveSlot(a, m.from, b, m.to, m.count, reg);
  };
  return { s, as: s as unknown as ClientSession, bag, box, sent, serve };
}

const slots = (inv: Inventory | null): string[] => {
  const out: string[] = [];
  for (let s = 0; inv && s < inv.cap; s++) if (inv.item[s] !== 0) out.push(`${s}:${reg.ids[inv.item[s]!]}x${inv.count[s]}`);
  return out;
};

test("a move shows at once, and a STALE answer puts it back and says which slot", () => {
  const { as, bag, box, sent } = session();
  bag.set(0, stone, 30, 0, 0, 0);
  box.set(0, stone, 70, 0, 0, 0);
  const moves = new PendingMoves();
  const seq = moves.send(as, BOX_SELF, 0, BOX_OPEN, MOVE_AUTO, 0, 0);
  expect([seq, sent.length, sent[0]!.to, sent[0]!.item]).toEqual([1, 1, MOVE_AUTO, stone]);
  // The shadows show it; the mirrors wait for the server.
  expect([slots(moves.bag), slots(moves.box), slots(bag), slots(box)]).toEqual([[], ["0:core:stonex100"], ["0:core:stonex30"], ["0:core:stonex70"]]);
  moves.result(seq, RESULT_STALE, 50);
  expect([slots(moves.bag), slots(moves.box), moves.inFlight]).toEqual([["0:core:stonex30"], ["0:core:stonex70"], 0]);
  expect([moves.revertedAt, moves.revertCode, moves.revertBox, moves.revertSlot]).toEqual([50, RESULT_STALE, BOX_SELF, 0]);
  // An answer to a command that is none of its own changes nothing.
  moves.result(99, RESULT_STALE, 60);
  expect(moves.revertedAt).toBe(50);
});

test("after an OK the move stays shown until the server's slots arrive", () => {
  const { as, bag, box, sent, serve } = session();
  bag.set(0, stone, 30, 0, 0, 0);
  box.set(0, stone, 70, 0, 0, 0);
  const moves = new PendingMoves();
  const seq = moves.send(as, BOX_SELF, 0, BOX_OPEN, MOVE_AUTO, 0, 0);
  moves.result(seq, RESULT_OK, 40);
  moves.update(as, 50);
  expect([moves.inFlight, slots(moves.box), moves.revertedAt]).toEqual([1, ["0:core:stonex100"], -1]);
  serve(sent[0]!);
  const before = moves.version;
  moves.update(as, 60);
  expect([moves.inFlight, slots(moves.bag), slots(moves.box), moves.version > before]).toEqual([0, [], ["0:core:stonex100"], true]);
  // Nothing changed: no copy.
  const after = moves.version;
  moves.update(as, 70);
  expect(moves.version).toBe(after);
});

test("a move left over is dropped after a second, answered or not", () => {
  const { as, bag } = session();
  bag.set(0, stone, 30, 0, 0, 0);
  const moves = new PendingMoves();
  moves.send(as, BOX_SELF, 0, BOX_SELF, 5, 10, 1000);
  expect(slots(moves.bag)).toEqual(["0:core:stonex20", "5:core:stonex10"]);
  moves.update(as, 1000 + MOVE_FALLBACK_MS - 1);
  expect(moves.inFlight).toBe(1);
  moves.update(as, 1000 + MOVE_FALLBACK_MS);
  expect([moves.inFlight, slots(moves.bag), moves.revertedAt]).toEqual([0, ["0:core:stonex30"], -1]);
});

test("eight moves wait at once, and a ninth is refused until one lands", () => {
  const { as, bag, box, sent, serve } = session();
  for (let k = 0; k < 9; k++) bag.set(k, skin, 1, 0, 0, 0);
  const moves = new PendingMoves();
  for (let k = 0; k < MOVES_IN_FLIGHT; k++) expect(moves.send(as, BOX_SELF, k, BOX_OPEN, MOVE_AUTO, 0, k)).toBe(k + 1);
  expect([MOVES_IN_FLIGHT, moves.inFlight, slots(moves.bag), slots(moves.box).length, slots(box).length]).toEqual([8, 8, ["8:core:waterskinx1"], 8, 0]);
  expect(moves.send(as, BOX_SELF, 8, BOX_OPEN, MOVE_AUTO, 0, 10)).toBe(0);
  expect(sent.length).toBe(8);
  // The first is done and its slots arrive: the rest are replayed on them, and there is room for the ninth.
  moves.result(1, RESULT_OK, 20);
  serve(sent[0]!);
  expect(moves.send(as, BOX_SELF, 8, BOX_OPEN, MOVE_AUTO, 0, 30)).toBe(9);
  expect([moves.inFlight, slots(moves.bag), slots(moves.box).length, slots(box).length]).toEqual([8, [], 9, 1]);
});

test("a change on the server replays the moves in flight on its new state", () => {
  const { as, bag, box } = session();
  bag.set(0, stone, 30, 0, 0, 0);
  box.set(0, stone, 70, 0, 0, 0);
  const moves = new PendingMoves();
  moves.send(as, BOX_SELF, 0, BOX_OPEN, MOVE_AUTO, 0, 0);
  // Somebody else takes 20 from the box before the move is run.
  box.remove(0, 20);
  moves.update(as, 10);
  expect([moves.inFlight, slots(moves.bag), slots(moves.box)]).toEqual([1, [], ["0:core:stonex80"]]);
  // Another box opened in its place: a move that touched the old one is dropped.
  as.open = { name: "other", inventory: new Inventory(4), takeOnly: false };
  moves.update(as, 20);
  expect([moves.inFlight, slots(moves.bag), slots(moves.box)]).toEqual([0, ["0:core:stonex30"], []]);
});

test("a move the client can tell is refused is never sent", () => {
  const { as, bag, box, sent } = session(true);
  bag.set(0, stone, 30, 0, 0, 0);
  box.set(0, stone, 50, 0, 0, 0);
  box.set(1, skin, 1, 0, 0, 0);
  const moves = new PendingMoves();
  // Nothing goes into a take-only box, and what leaves it never swaps.
  expect(moves.send(as, BOX_SELF, 0, BOX_OPEN, MOVE_AUTO, 0, 0)).toBe(0);
  expect(moves.send(as, BOX_OPEN, 1, BOX_SELF, 0, 0, 0)).toBe(0);
  // Onto its like, or wherever it fits, it goes.
  expect(moves.send(as, BOX_OPEN, 0, BOX_SELF, 0, 0, 0)).toBe(1);
  expect(moves.send(as, BOX_OPEN, 1, BOX_SELF, MOVE_AUTO, 0, 0)).toBe(2);
  expect([slots(moves.bag), slots(moves.box)]).toEqual([["0:core:stonex80", "1:core:waterskinx1"], []]);
  // Onto itself, or out of an empty slot, nothing moves.
  expect(moves.send(as, BOX_SELF, 0, BOX_SELF, 0, 0, 0)).toBe(0);
  expect(moves.send(as, BOX_SELF, 7, BOX_SELF, MOVE_AUTO, 0, 0)).toBe(0);
  expect(sent.length).toBe(2);
});
