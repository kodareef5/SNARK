// Take all and Store all (client/core/ui/inventory.ts): every stack of the open box into the bag at one press, or of the
// bag into the box. A stack is a move, a
// move is a command, and the server takes sixteen commands from a session at a time and runs four a tick
// (server/game.ts COMMAND_QUEUE, COMMANDS_PER_TICK), answering BUSY to what it has no room for and never running it.
// So the moves go a few at a time, each waiting for its answer, and one answered BUSY is asked again: a capsule of
// sixty stacks is emptied in half a second, and none is left behind for want of asking.
//
// Each move asks the server to put the stack wherever it fits (MOVE_AUTO): onto its like in the bag, then into an empty
// slot. A stack with no room is answered FULL and passed over, and the job goes on, since the next may join a stack.
//
// A press is a job, and a job holds nothing once it is done. While it runs it keeps the slots still to ask for, of the
// box or of the bag, and the moves asked and not answered. Both are let go when the last answer is in, when the box shuts or is
// another, and at a press that finds no job running.

import { TICK_RATE } from "../../../shared/coords.ts";
import { BOX_OPEN, BOX_SELF, CMD_MOVE, MOVE_AUTO, RESULT_BUSY } from "../../../shared/net/protocol.ts";
import type { ClientSession } from "../session.ts";

/** Moves asked and not yet answered at the most: half the server's queue, so that the survivor's other commands fit. */
export const TAKE_WINDOW = 8;
/** Ticks to wait after a BUSY before asking again, for the server to work through what it holds. */
export const TAKE_WAIT = 3;
/** Ticks a move waits for its answer before it is let go and asked again: answers come in a tick or two, so this is one that is lost. */
export const TAKE_PATIENCE = 4 * TICK_RATE;

interface Asked {
  /** The box's slot and the tick it was asked at. */
  readonly slot: number;
  readonly at: number;
}

export class TakeAll {
  /** Slots of the open box still to ask for, in order. */
  private todo: number[] = [];
  /** Moves asked and not answered, by their command's sequence number. */
  private readonly asked = new Map<number, Asked>();
  /** The tick before which nothing more is asked. */
  private waitUntil = 0;
  /** The box being emptied or filled, as the session holds it: another opened in its place is not this one. */
  private box: object | null = null;
  /** Where the stacks come from: BOX_OPEN takes into the bag, BOX_SELF stores into the box. */
  from = BOX_OPEN;

  /** Whether stacks are still being taken. */
  get busy(): boolean {
    return this.todo.length > 0 || this.asked.size > 0;
  }

  /**
   * A press: begins on everything the open box holds now, or what of it `only` keeps. With `from` BOX_SELF it stores the
   * bag's stacks that `only` keeps into the box instead. Pressed while a job runs the same way, it takes up what has come
   * since, and asks nothing twice.
   */
  begin(session: ClientSession, only: (slot: number) => boolean = () => true, from = BOX_OPEN): void {
    const other = session.open?.inventory, inv = from === BOX_SELF ? session.inventory : other;
    if (!other || !inv) return;
    if (!this.busy || session.open !== this.box || from !== this.from) this.stop();
    this.box = session.open;
    this.from = from;
    const waiting = new Set([...this.asked.values()].map((m) => m.slot));
    this.todo = [];
    for (let s = 0; s < inv.cap; s++) if (inv.item[s] !== 0 && !waiting.has(s) && only(s)) this.todo.push(s);
    this.update(session);
  }

  /** A single stack, asked and answered as Take all's are. */
  one(session: ClientSession, slot: number): void {
    const box = session.open;
    if (!box || slot < 0 || slot >= box.inventory.cap || !box.inventory.item[slot]) return;
    if (box !== this.box || this.from !== BOX_OPEN) this.stop();
    this.box = box;
    for (const pending of this.asked.values()) if (pending.slot === slot) return;
    if (!this.todo.includes(slot)) this.todo.push(slot);
    this.update(session);
  }

  stop(): void {
    this.todo = [];
    this.asked.clear();
    this.waitUntil = 0;
    this.box = null;
    this.from = BOX_OPEN;
  }

  /** The server's answer to a command, at the session's `tick`: one of these moves done, refused, or not run and to be asked again. */
  result(seq: number, code: number, tick: number): void {
    const move = this.asked.get(seq);
    if (!move) return;
    this.asked.delete(seq);
    // Not run for want of room in the queue: it goes back to the head of the line. Anything else is done, or the
    // server's no (no room, the stack is another's by now, or the box has shut), and is not asked twice.
    if (code === RESULT_BUSY) {
      this.todo.unshift(move.slot);
      this.waitUntil = tick + TAKE_WAIT;
    }
    // The last answer of the job: nothing of it is kept.
    if (!this.busy) this.stop();
  }

  /** Call every frame: asks for as many of the rest as may wait at once. */
  update(session: ClientSession): void {
    if (!this.busy) return;
    const other = session.open?.inventory, from = this.from, inv = from === BOX_SELF ? session.inventory : other;
    // The box shut (emptied, or she walked off), or another is open in its place: there is nothing more to move.
    if (!session.inventory || !other || !inv || session.open !== this.box) return this.stop();
    const tick = session.tickClock;
    // An answer that has not come in seconds is not coming. The move is asked again; if it was made after all, its slot
    // of the box is empty by then and is passed over.
    for (const [seq, m] of this.asked) {
      if (tick - m.at <= TAKE_PATIENCE) continue;
      this.asked.delete(seq);
      this.todo.unshift(m.slot);
    }
    if (tick < this.waitUntil) return;
    while (this.todo.length > 0 && this.asked.size < TAKE_WINDOW) {
      const slot = this.todo[0]!;
      const item = inv.item[slot]!;
      // Gone already: somebody else took it first.
      if (item === 0) {
        this.todo.shift();
        continue;
      }
      const seq = session.command(CMD_MOVE, (w) => (w.bits(from, 1), w.varint(slot), w.bits(1 - from, 1), w.varint(MOVE_AUTO), w.u16(0), w.u16(item)));
      // Nothing can be sent now (the session is not in the world): the rest is hers to ask for again.
      if (seq === 0) return this.stop();
      this.todo.shift();
      this.asked.set(seq, { slot, at: tick });
    }
    // Everything is asked and answered.
    if (!this.busy) this.stop();
  }
}
