// Predicted moves. A stack moved in a menu shows where it went at once, and goes back if the server refuses the move.
// Screens draw two shadows, the bag and the open box: the server's last word with the moves still in flight applied, by
// the same pure rules the server moves by (moveSlot, placeAuto). Late code: only the bag's late file imports it.

import { BOX_OPEN, BOX_SELF, CMD_MOVE, MOVE_AUTO, RESULT_OK } from "../../../shared/net/protocol.ts";
import { joins, moveSlot, placeAuto } from "../../../shared/sim/item-moves.ts";
import { Inventory, type ItemTable } from "../../../shared/sim/items.ts";
import type { ClientSession } from "../session.ts";

/** Moves in flight at the most: half the server's command queue, as Take all keeps (take-all.ts TAKE_WINDOW). */
export const MOVES_IN_FLIGHT = 8;
/** Milliseconds after which a move is dropped, answered or not. */
export const MOVE_FALLBACK_MS = 1000;

/** The session fields the module reads. */
type Session = Pick<ClientSession, "inventory" | "open" | "registry" | "tickClock" | "command">;

class Move {
  seq = 0;
  fromBox = 0;
  from = 0;
  toBox = 0;
  /** A slot, or MOVE_AUTO. */
  to = 0;
  /** 0 for the whole stack. */
  count = 0;
  sentAt = 0;
  ok = false;
  /** The server's bag and box, and their versions, when the OK came. The move drops once one of them changes. */
  okBag: Inventory | null = null;
  okBagVersion = 0;
  okBox: Inventory | null = null;
  okBoxVersion = 0;
}

export class PendingMoves {
  /** What a screen draws: the server's bag and open box with the moves in flight applied. Null when there is none. */
  bag: Inventory | null = null;
  box: Inventory | null = null;
  /** Changes whenever either shadow does, for a screen that redraws only then. */
  version = 0;
  /** The last move the server refused: when (ms), its code, and the slot it came from. A screen shakes that slot. */
  revertedAt = -1;
  revertCode = 0;
  revertBox = 0;
  revertSlot = -1;

  private readonly moves: Move[] = Array.from({ length: MOVES_IN_FLIGHT }, () => new Move());
  /** Moves in flight, in the order they were sent: moves[0] to moves[count - 1]. */
  private count = 0;
  private session: Session | null = null;
  /** What the shadows were last copied from. */
  private open: object | null = null;
  private bagFrom: Inventory | null = null;
  private bagVersion = -1;
  private boxFrom: Inventory | null = null;
  private boxVersion = -1;

  get inFlight(): number {
    return this.count;
  }

  /**
   * Sends a move of `count` (0 for all) from a slot of one box to a slot of another, or to MOVE_AUTO, and shows it at once.
   * Returns the command's sequence number, or 0 when the client can tell it would be refused, or too many are in flight.
   */
  send(session: Session, fromBox: number, from: number, toBox: number, to: number, count: number, now: number): number {
    this.update(session, now);
    const a = this.shadow(fromBox), b = this.shadow(toBox), open = session.open;
    if (!a || !b || this.count >= MOVES_IN_FLIGHT || from >= a.cap || a.item[from] === 0) return 0;
    const item = a.item[from]!;
    // Nothing goes into a take-only box, and what leaves one never swaps (server/items.ts takes).
    if (open?.takeOnly && fromBox !== toBox && (toBox === BOX_OPEN || (to !== MOVE_AUTO && to < b.cap && b.item[to] !== 0 && !joins(a, from, b, to, session.registry)))) return 0;
    if (!this.apply(session.registry, a, from, b, to, count, Math.floor(session.tickClock))) return 0;
    const seq = session.command(CMD_MOVE, (w) => (w.bits(fromBox, 1), w.varint(from), w.bits(toBox, 1), w.varint(to), w.u16(count), w.u16(item)));
    if (seq === 0) {
      this.resync(session);
      return 0;
    }
    const m = this.moves[this.count++]!;
    m.seq = seq;
    m.fromBox = fromBox;
    m.from = from;
    m.toBox = toBox;
    m.to = to;
    m.count = count;
    m.sentAt = now;
    m.ok = false;
    m.okBag = m.okBox = null;
    this.version++;
    return seq;
  }

  /** The server's answer to a command. A refusal drops its move and replays the rest; an OK waits for the slots that follow it. */
  result(seq: number, code: number, now: number): void {
    const i = this.find(seq);
    if (i < 0) return;
    const m = this.moves[i]!;
    if (code === RESULT_OK) {
      const s = this.session;
      m.ok = true;
      m.okBag = s?.inventory ?? null;
      m.okBagVersion = m.okBag?.version ?? 0;
      m.okBox = s?.open?.inventory ?? null;
      m.okBoxVersion = m.okBox?.version ?? 0;
      return;
    }
    this.revertedAt = now;
    this.revertCode = code;
    this.revertBox = m.fromBox;
    this.revertSlot = m.from;
    this.drop(i);
    if (this.session) this.resync(this.session);
  }

  /** Call each frame before drawing. Copies the server's state only when it has changed, or a move has been dropped. */
  update(session: Session, now: number): void {
    this.session = session;
    const bag = session.inventory, open = session.open, box = open?.inventory ?? null;
    let dirty = false;
    // Another box, or none: the moves that touched the old one mean nothing now.
    if (open !== this.open) {
      for (let i = this.count - 1; i >= 0; i--) if (this.moves[i]!.fromBox === BOX_OPEN || this.moves[i]!.toBox === BOX_OPEN) this.drop(i);
      this.open = open;
      dirty = true;
    }
    if (bag !== this.bagFrom || (bag && bag.version !== this.bagVersion) || box !== this.boxFrom || (box && box.version !== this.boxVersion)) dirty = true;
    for (let i = this.count - 1; i >= 0; i--) {
      const m = this.moves[i]!;
      const landed = m.ok && (bag !== m.okBag || box !== m.okBox || (bag && bag.version !== m.okBagVersion) || (box && box.version !== m.okBoxVersion));
      if (landed || now - m.sentAt >= MOVE_FALLBACK_MS) {
        this.drop(i);
        dirty = true;
      }
    }
    if (dirty) this.resync(session);
  }

  /** Forgets every move and both shadows, as when the menu shuts. */
  clear(): void {
    this.count = 0;
    this.open = this.bagFrom = this.boxFrom = null;
    this.bag = this.box = null;
    this.bagVersion = this.boxVersion = -1;
    this.version++;
  }

  private shadow(box: number): Inventory | null {
    return box === BOX_SELF ? this.bag : this.box;
  }

  private apply(t: ItemTable, a: Inventory, from: number, b: Inventory, to: number, count: number, now: number): number {
    return to === MOVE_AUTO ? placeAuto(a, from, b, count, t, now) : moveSlot(a, from, b, to, count, t, now);
  }

  /** Copies the server's bag and box into the shadows, then replays the moves in flight in order. */
  private resync(session: Session): void {
    const bag = session.inventory, box = session.open?.inventory ?? null;
    this.bag = bag ? copy(this.bag, bag) : null;
    this.box = box ? copy(this.box, box) : null;
    this.bagFrom = bag;
    this.bagVersion = bag?.version ?? -1;
    this.boxFrom = box;
    this.boxVersion = box?.version ?? -1;
    const now = Math.floor(session.tickClock);
    for (let i = 0; i < this.count; i++) {
      const m = this.moves[i]!, a = this.shadow(m.fromBox), b = this.shadow(m.toBox);
      // One that no longer applies stays until its answer comes.
      if (a && b) this.apply(session.registry, a, m.from, b, m.to, m.count, now);
    }
    this.version++;
  }

  private find(seq: number): number {
    for (let i = 0; i < this.count; i++) if (this.moves[i]!.seq === seq) return i;
    return -1;
  }

  /** Removes move `i`, keeping the order of the rest and reusing its object. */
  private drop(i: number): void {
    const m = this.moves[i]!;
    for (let k = i; k + 1 < this.count; k++) this.moves[k] = this.moves[k + 1]!;
    this.moves[--this.count] = m;
    m.okBag = m.okBox = null;
  }
}

/** `src` copied into `into`, which is reused when it has the same shape. */
function copy(into: Inventory | null, src: Inventory): Inventory {
  const dst = into && into.cap === src.cap && into.bag === src.bag ? into : new Inventory(src.cap, src.bag);
  dst.item.set(src.item);
  dst.count.set(src.count);
  dst.quality.set(src.quality);
  dst.dur.set(src.dur);
  dst.flags.set(src.flags);
  dst.spoilAt.set(src.spoilAt);
  dst.ammo.set(src.ammo);
  dst.loaded.set(src.loaded);
  dst.attach.set(src.attach);
  dst.keep = src.keep;
  dst.charges = src.charges;
  dst.dedicated = src.dedicated;
  if (src.ref) (dst.ref ??= new Float64Array(src.cap)).set(src.ref);
  else dst.ref?.fill(0);
  if (src.edition) (dst.edition ??= new Uint32Array(src.cap)).set(src.edition);
  else dst.edition?.fill(0);
  if (src.dye) (dst.dye ??= new Uint8Array(src.cap * 3)).set(src.dye);
  else dst.dye?.fill(0);
  return dst;
}
