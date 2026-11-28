// The teleports a client has been told of, as the show keeps them (teleport-late.ts): each begin, its lock and its go, and
// a cancel's tick. Everything drawn and heard is worked out from these and the tick: nothing else comes. The curves the
// bodies take are here too, so the pass and the tests read the same ones.

import { TP_BEGIN, TP_CANCEL, TP_END_FROM, TP_END_TO, TP_GO, TP_LOCK, TP_LOOK_ARRIVE, TP_LOOK_LEAVE, TP_LOOK_PAD, TP_LOOK_PLAIN, TP_MOST, type TeleportEnd, type TeleportMessage } from "../../../shared/net/teleport.ts";

/** Teleports kept at once, and the ticks one is kept past its move, or past a cancel. */
export const SHOWS_KEPT = 8;
export const KEPT_AFTER = 40;
export const CANCEL_TICKS = 8;
/** The arriving field reaches the deck this many ticks after the move. */
export const ARRIVAL_TICKS = 14;
/** The ticks of the beats, from the move: the squash, the streak's top, the arrivals' spread and each one's flash. */
export const SQUASH_FROM = -6;
export const STREAK_AT = 0;
export const SETTLED = 16;
export const OPEN_SPREAD = 2;
export const OPEN_TICKS = 3;
/** How much taller than at rest a body's streak is at its top: twice its height, which still reads as a spring. */
export const STREAK = 1;

export class Show {
  live = false;
  id = 0;
  look = 0;
  /** The tick of the move, the ticks of the charge, the bodies on the pad at begin, the pad's radius. */
  at = 0;
  charge = 0;
  count = 0;
  radius = 0;
  /** The ends this session was told, TP_END_* bits: it is shown only those. */
  ends = 0;
  readonly from: TeleportEnd = { x: 0, y: 0, z: 0, yaw: 0 };
  readonly to: TeleportEnd = { x: 0, y: 0, z: 0, yaw: 0 };
  name = "";
  /** The bodies locked, ascending, and whether each went once the go has come. */
  readonly ids = new Int32Array(TP_MOST);
  listed = 0;
  readonly went = new Uint8Array(TP_MOST);
  gone = false;
  /** The tick it was told it was called off, or -1; and why. */
  cancelAt = -1;
  why = 0;
  /** What of it has been heard (teleport/hearing.ts HEARD_). */
  heard = 0;

  /** Where body `id` is in the lock's list, or -1. */
  find(id: number): number {
    let lo = 0, hi = this.listed - 1;
    const ids = this.ids;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, v = ids[mid]!;
      if (v === id) return mid;
      if (v < id) lo = mid + 1;
      else hi = mid - 1;
    }
    return -1;
  }

  /** Whether listed body `k` goes: as the go says once it has come, and every one before. */
  goes(k: number): boolean {
    return !this.gone || this.went[k] === 1;
  }

  /** Whether the near pad's half plays, and the far pad's. */
  get leaves(): boolean {
    return (this.ends & TP_END_FROM) !== 0 && (this.look === TP_LOOK_PAD || this.look === TP_LOOK_LEAVE || this.look === TP_LOOK_PLAIN);
  }

  get arrives(): boolean {
    return (this.ends & TP_END_TO) !== 0 && (this.look === TP_LOOK_PAD || this.look === TP_LOOK_ARRIVE || this.look === TP_LOOK_PLAIN);
  }

  /** How much of it shows at `tick`: all of it, or less as a cancel winds it down. */
  shows(tick: number): number {
    return this.cancelAt < 0 ? 1 : Math.max(0, 1 - (tick - this.cancelAt) / CANCEL_TICKS);
  }
}

export class Shows {
  readonly list: Show[] = Array.from({ length: SHOWS_KEPT }, () => new Show());

  /** Takes in a message, told at `tick`. */
  read(m: TeleportMessage, tick: number): void {
    let s = this.byId(m.id);
    if (m.op === TP_BEGIN) {
      // A begin again tells more of one under way: its ends and name, not a new start.
      if (s && s.at === m.at) {
        s.ends = m.ends;
        copyEnd(m.from, s.from);
        copyEnd(m.to, s.to);
        s.name = m.name;
        return;
      }
      s ??= this.free();
      s.live = true;
      s.id = m.id;
      s.look = m.look;
      s.at = m.at;
      s.charge = m.charge;
      s.count = m.count;
      s.radius = Math.max(1, m.radius);
      s.ends = m.ends;
      copyEnd(m.from, s.from);
      copyEnd(m.to, s.to);
      s.name = m.name;
      s.listed = 0;
      s.gone = false;
      s.cancelAt = -1;
      s.why = 0;
      s.heard = 0;
      return;
    }
    if (!s) return;
    if (m.op === TP_LOCK) {
      const n = Math.min(m.ids.length, TP_MOST);
      for (let k = 0; k < n; k++) s.ids[k] = m.ids[k]!;
      s.listed = n;
    } else if (m.op === TP_GO) {
      for (let k = 0; k < s.listed; k++) s.went[k] = m.went[k] ? 1 : 0;
      s.gone = true;
    } else if (m.op === TP_CANCEL) {
      s.cancelAt = tick;
      s.why = m.why;
    }
  }

  /** Lets go of each teleport done by `tick`. */
  expire(tick: number): void {
    for (const s of this.list) {
      if (!s.live) continue;
      if (tick > s.at + KEPT_AFTER || (s.cancelAt >= 0 && tick > s.cancelAt + CANCEL_TICKS)) s.live = false;
    }
  }

  byId(id: number): Show | undefined {
    for (const s of this.list) if (s.live && s.id === id) return s;
    return undefined;
  }

  /** A slot not in use, or the one whose move is soonest past. */
  private free(): Show {
    let best = this.list[0]!;
    for (const s of this.list) {
      if (!s.live) return s;
      if (s.at < best.at) best = s;
    }
    return best;
  }
}

function copyEnd(a: TeleportEnd, b: TeleportEnd): void {
  b.x = a.x;
  b.y = a.y;
  b.z = a.z;
  b.yaw = a.yaw;
}

/** 0 to 1 eased both ways, and eased out. */
export const ease = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
export const easeOut = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - (1 - t) * (1 - t));

/** A body's own number from 0 to 1, so a crowd does not move in step. */
export function bodyJitter(id: number): number {
  let h = Math.imul(id ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * A body's height over its own `u` ticks from the move, `j` its jitter: down into a squash, up into a streak by the move,
 * then down from the streak at the far end, past rest into a squash, and rung out. Its width keeps about its volume.
 * Writes height then width into `out`; false where it is at rest.
 */
export function stretchAt(u: number, j: number, leaving: boolean, arriving: boolean, out: Float32Array): boolean {
  let a: number;
  if (u < 0) {
    if (!leaving || u < SQUASH_FROM) return false;
    // The squash's depth and its deepest tick are the body's own; the streak always tops at the move.
    const deep = 0.16 + 0.1 * j, low = -4 + 0.8 * (j - 0.5);
    if (u < low) a = -deep * ease((u - SQUASH_FROM) / (low - SQUASH_FROM));
    else {
      const k = (u - low) / (STREAK_AT - low);
      a = -deep + (deep + STREAK) * k * k * k;
    }
  } else {
    if (!arriving || u > SETTLED) return false;
    const over = 0.26 * (0.8 + 0.4 * j), down = 1.6;
    if (u < down) {
      const e = easeOut(u / down);
      a = STREAK * (1 - e) - over * e;
    } else {
      const w = 0.75 * (0.9 + 0.2 * j), t = u - down;
      a = -over * Math.exp(-t / 3.2) * Math.cos(w * t) * (1 - ease((u - SETTLED + 3) / 3));
    }
  }
  const h = 1 + a;
  out[0] = h;
  out[1] = Math.pow(h, a > 0 ? -0.9 : -0.6);
  return true;
}
