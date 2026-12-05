// What the uplink's creature search told a session (OWN_FOUND, server/search.ts), and the commands that ask it
// (CMD_SEARCH). No screen: the view and the desk's terminal read `foundOf` and send `search`, `tameList` and `spotFound`.

import type { BitWriter } from "../../shared/net/codec.ts";
import { CMD_SEARCH, OWN_FOUND, RESULT_OK } from "../../shared/net/protocol.ts";
import { FOUND_SCAN, FOUND_STATE, NOT_WAITING, SEARCH_SPOT, SEARCH_TAMES, readFound, writeFind, type FindAsk, type FoundRow, type FoundTame } from "../../shared/net/found.ts";
import { ownKinds } from "./readers.ts";
import type { ClientSession } from "./session.ts";

export type { FindAsk, FoundRow, FoundTame } from "../../shared/net/found.ts";

/** Where the session's last search stands. */
export type FoundPhase = "idle" | "waiting" | "scanning" | "refused";

export interface Found {
  phase: FoundPhase;
  /** The RESULT_ code of the last word on it, and the server's reason for a refusal. */
  code: number;
  why: string;
  /** Searches ahead of it while it waits; 0 while it scans. */
  place: number;
  /** The tick from which its dish may search again, 0 for now (RESULT_COOLDOWN says it waits). */
  ready: number;
  /** The newest scan's finds, nearest first; its tick (0 before any) and the place it searched round. */
  creatures: FoundRow[];
  tick: number;
  x: number;
  z: number;
  /** The tribe's tames as last listed, nearest the survivor first, and the tick of that list (0 before any). */
  tames: FoundTame[];
  tamesTick: number;
}

const told = new WeakMap<ClientSession, Found>();
/** Pages of a tame list being read, until its last. */
const pages = new WeakMap<ClientSession, { tick: number; rows: FoundTame[] }>();

/** What the session was told of its searches: nothing before the first word. */
export function foundOf(s: ClientSession): Found {
  let f = told.get(s);
  if (!f) told.set(s, (f = { phase: "idle", code: RESULT_OK, why: "", place: NOT_WAITING, ready: 0, creatures: [], tick: 0, x: 0, z: 0, tames: [], tamesTick: 0 }));
  return f;
}

/** Whether the dish waits at `tick` after its last search. */
export function cooling(f: Found, tick: number): boolean {
  return f.ready > tick;
}

/** What sends a command: the session. */
export interface FoundSender {
  command(op: number, args?: (w: BitWriter) => void): number;
}

/** Asks for creatures round (x, z). Returns the command's sequence number, 0 if nothing was sent. */
export function search(s: FoundSender, ask: FindAsk): number {
  return s.command(CMD_SEARCH, (w) => writeFind(w, ask));
}

/** Asks for the tribe's tame list, which comes at once. */
export function tameList(s: FoundSender): number {
  return s.command(CMD_SEARCH, (w) => w.bits(SEARCH_TAMES, 2));
}

/** Spots for the tribe a creature the last search found, by its handle. */
export function spotFound(s: FoundSender, handle: number): number {
  return s.command(CMD_SEARCH, (w) => {
    w.bits(SEARCH_SPOT, 2);
    w.u32(handle);
  });
}

ownKinds.add({
  kind: OWN_FOUND,
  read: (s, r) => {
    const m = readFound(r);
    if (!m) return;
    const f = foundOf(s);
    if (m.form === FOUND_STATE) {
      [f.code, f.why, f.place, f.ready] = [m.code, m.why, m.place, m.ready];
      f.phase = m.code !== RESULT_OK ? "refused" : m.place === 0 ? "scanning" : "waiting";
      return;
    }
    if (m.form === FOUND_SCAN) {
      [f.phase, f.code, f.why, f.place, f.ready] = ["idle", RESULT_OK, "", NOT_WAITING, m.ready];
      [f.creatures, f.tick, f.x, f.z] = [m.rows, m.tick, m.x, m.z];
      return;
    }
    // A tame list's pages come in order, each in its own message; a page of another list starts it again.
    let p = pages.get(s);
    if (!p || p.tick !== m.tick || m.page === 0) pages.set(s, (p = { tick: m.tick, rows: [] }));
    for (const row of m.rows) p.rows.push(row);
    if (!m.last) return;
    [f.tames, f.tamesTick] = [p.rows, m.tick];
    pages.delete(s);
  },
});
