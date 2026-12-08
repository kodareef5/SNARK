// Take all and Store all: many stacks moved between the bag and the open box at one press. A stack is a move, a move is a
// command, and the server takes sixteen commands from a session at a time and runs four a tick (server/game.ts
// COMMAND_QUEUE, COMMANDS_PER_TICK), answering BUSY to what it has no room for. So the moves go a few at a time, each
// waiting for its answer, and one answered BUSY is asked again.
//
// Each move asks the server to put the stack wherever it fits (MOVE_AUTO): onto its like, then into an empty slot. A stack
// with no room is answered FULL and passed over, and the job goes on, since the next may join a stack. A job holds nothing
// once it is done, and stops when the box shuts or another opens.

import { TICK_RATE } from "../../../shared/coords.ts";
import { BOX_OPEN, BOX_SELF, CMD_MOVE, MOVE_AUTO, RESULT_BUSY } from "../../../shared/net/protocol.ts";
import type { ClientSession } from "../session.ts";

/** Moves asked and not yet answered at the most: half the server's queue, so that the survivor's other commands fit. */
export const TAKE_WINDOW = 8;
/** Ticks to wait after a BUSY before asking again. */
export const TAKE_WAIT = 3;
/** Ticks a move waits for its answer before it is asked again. */
export const TAKE_PATIENCE = 4 * TICK_RATE;

interface Asked {
  readonly slot: number;
  readonly at: number;
}

export class Transfer {
  /** Where the stacks come from: BOX_OPEN for Take all, BOX_SELF for Store all. They go to the other. */
  private from = BOX_OPEN;
  /** Slots still to ask for, in order. */
  private todo: number[] = [];
  /** Moves asked and not answered, by their command's sequence number. */
  private readonly asked = new Map<number, Asked>();
  private waitUntil = 0;
  /** The box the job runs with, as the session holds it. */
  private box: object | null = null;

  get busy(): boolean {
    return this.todo.length > 0 || this.asked.size > 0;
  }

  /**
   * A press: moves the stacks of `from` in `slots` (all its filled slots where null) to the other side. Pressed again
   * while the same job runs, it takes up what has come since and asks nothing twice.
   */
  begin(session: ClientSession, from = BOX_OPEN, slots: ArrayLike<number> | null = null, count = -1): void {
    const box = session.open, own = session.inventory;
    const src = from === BOX_OPEN ? box?.inventory : own;
    if (!box || !src || (from === BOX_SELF && box.takeOnly)) return;
    if (!this.busy || box !== this.box || from !== this.from) this.stop();
    this.box = box;
    this.from = from;
    this.todo = [];
    const n = slots ? (count < 0 ? slots.length : count) : from === BOX_SELF ? src.bag : src.cap;
    for (let i = 0; i < n; i++) {
      const s = slots ? slots[i]! : i;
      if (src.item[s] !== 0 && !this.waiting(s)) this.todo.push(s);
    }
    this.update(session);
  }

  /** One stack of the open box into the bag, asked and answered as Take all's are. */
  one(session: ClientSession, slot: number): void {
    const box = session.open;
    if (!box || slot < 0 || slot >= box.inventory.cap || !box.inventory.item[slot]) return;
    if (box !== this.box || this.from !== BOX_OPEN) this.stop();
    this.box = box;
    this.from = BOX_OPEN;
    if (this.waiting(slot)) return;
    if (!this.todo.includes(slot)) this.todo.push(slot);
    this.update(session);
  }

  stop(): void {
    this.todo = [];
    this.asked.clear();
    this.waitUntil = 0;
    this.box = null;
  }

  /** The server's answer to a command at the session's `tick`: done, refused, or not run and to be asked again. */
  result(seq: number, code: number, tick: number): void {
    const move = this.asked.get(seq);
    if (!move) return;
    this.asked.delete(seq);
    // Anything but BUSY is done, or the server's no, and is not asked twice.
    if (code === RESULT_BUSY) {
      this.todo.unshift(move.slot);
      this.waitUntil = tick + TAKE_WAIT;
    }
    if (!this.busy) this.stop();
  }

  /** Call every frame: asks for as many of the rest as may wait at once. */
  update(session: ClientSession): void {
    if (!this.busy) return;
    const box = session.open, src = this.from === BOX_OPEN ? box?.inventory : session.inventory;
    if (!session.inventory || !box || !src || box !== this.box) return this.stop();
    const tick = session.tickClock;
    // An answer that has not come in seconds is not coming: the move is asked again, and passed over if its slot is empty.
    for (const [seq, m] of this.asked) {
      if (tick - m.at <= TAKE_PATIENCE) continue;
      this.asked.delete(seq);
      this.todo.unshift(m.slot);
    }
    if (tick < this.waitUntil) return;
    const from = this.from, to = from === BOX_OPEN ? BOX_SELF : BOX_OPEN;
    while (this.todo.length > 0 && this.asked.size < TAKE_WINDOW) {
      const slot = this.todo[0]!, item = src.item[slot]!;
      if (item === 0) {
        this.todo.shift();
        continue;
      }
      const seq = session.command(CMD_MOVE, (w) => (w.bits(from, 1), w.varint(slot), w.bits(to, 1), w.varint(MOVE_AUTO), w.u16(0), w.u16(item)));
      // Nothing can be sent now: the rest is hers to ask for again.
      if (seq === 0) return this.stop();
      this.todo.shift();
      this.asked.set(seq, { slot, at: tick });
    }
    if (!this.busy) this.stop();
  }

  private waiting(slot: number): boolean {
    for (const m of this.asked.values()) if (m.slot === slot) return true;
    return false;
  }
}
