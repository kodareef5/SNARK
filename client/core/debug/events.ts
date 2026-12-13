// Lag events: the moments the debug bar marks on its timeline and keeps for three minutes. A frame is a hitch when it
// stands out from the frames around it, so a game that runs steadily at half the display's rate is not one long event.
// Events that follow each other within MERGE_MS join into one, which keeps its worst frame. A merged frame event also
// counts its frames by cause, so 160 frames merged over 17 s do not read as one cause.

import { LATE } from "./ring.ts";
import { ms } from "./words.ts";

export const EV_HITCH = 0, EV_LONG = 1, EV_STALL = 2, EV_TASK = 3, EV_UPLOAD = 4, EV_GAP = 5, EV_CORRECTION = 6, EV_JUMP = 7, EV_GOVERNOR = 8, EV_ASSET = 9, EV_ERROR = 10, EV_TICK = 11;
export const EVENT_NAMES = ["hitch", "long frame", "stall", "long task", "upload spike", "snapshot gap", "correction", "clock jump", "governor", "asset failed", "error", "server tick"] as const;

/** An event's size in words: ms for the kinds timed, else its count or level. */
export function eventSize(e: LagEvent): string {
  return e.kind <= EV_GAP || e.kind === EV_TICK ? ms(e.size) : String(e.size);
}

/** An event in a line: its kind, how many joined, its size and its cause. */
export function eventWords(e: LagEvent): string {
  return `${EVENT_NAMES[e.kind]}${e.count > 1 ? ` ×${e.count}` : ""}, ${eventSize(e)}${e.cause ? `: ${e.cause}` : ""}`;
}

/** Each kind's colour on the timeline, 0xRRGGBB. */
export const EVENT_COLOURS = [0xf2c46b, 0xf2a477, 0xe0605a, 0xc89be8, 0x7fd0e6, 0xe68ab4, 0xa6e3f4, 0xb4c8ff, 0x9fd39b, 0xe0605a, 0xff5a5a, 0xf2a477];
/** Frame kinds are the worst of these first three; ANY_FRAME asks for an event of any of them. */
const FRAME_KINDS = 3, ANY_FRAME = -1;

/** A frame past this is long, and past STALL_MS a stall, whatever the frames round it took. */
export const LONG_MS = 50;
export const STALL_MS = 250;
/** Events of a kind this close join. */
export const MERGE_MS = 500;
/** Uploads past this in one frame, and a gap between snapshots past this, are events. */
export const UPLOAD_MS = 8;
export const GAP_MS = 250;
/** Events kept: three minutes' worth at a busy rate. */
export const EVENTS_KEPT = 400;
/** The frames round a frame that say what is usual. */
const USUAL = 31;
/** A frame's cause is a span slot (0 or more) or one of these: no span row, most of the interval spent outside the page's code, or the row for all further causes. */
export const CAUSE_NONE = -1, CAUSE_OUTSIDE = -2, CAUSE_OTHER = -3;
/** A frame event counts this many causes one by one, and all further causes together. */
export const CAUSES = 6;
/** Numbers in one row of `LagEvent.causes`: the cause, its frames, the most ms it took by itself in one frame, and the longest of its frames in ms. */
const CAUSE_ROW = 4;
/** Fills `out` with the cause of the frame just drawn: the slot (or a CAUSE_) and the ms it took by itself. */
export type CauseSlot = (out: Float64Array) => void;

export interface LagEvent {
  /** When it began and its last part, on the page's clock in ms. */
  at: number;
  end: number;
  /** When a later interval in the group became the worst one. */
  worstAt?: number;
  kind: number;
  /** Its worst: ms for times, a count for counted things, the governor's level. */
  size: number;
  /** How many frames or things joined in it. */
  count: number;
  /** The frame its worst was in, as the span ring counts frames, or -1. */
  frame: number;
  /** What took longest in that frame, or what the event was. */
  cause: string;
  /** That frame's spans, copied so they outlive the ring, or null. */
  spans: Float32Array | null;
  /** A frame event's frames counted by cause, CAUSE_ROW numbers a row, CAUSES rows and one for the rest; null for other kinds. */
  causes: Float64Array | null;
}

/** One cause of a merged frame event, as `causesOf` returns it. */
export interface EventCause {
  /** A span slot, or a CAUSE_. */
  cause: number;
  /** Frames with this cause, the most ms the cause took by itself in one of them, and the longest of them in ms. */
  count: number;
  ms: number;
  frame: number;
}

/** A frame event's causes, most frames first. It builds a list, so call it from a save or a layout, not every frame. */
export function causesOf(e: LagEvent): EventCause[] {
  const c = e.causes, out: EventCause[] = [];
  if (!c) return out;
  for (let r = 0; r < c.length; r += CAUSE_ROW) if (c[r + 1]! > 0) out.push({ cause: c[r]!, count: c[r + 1]!, ms: c[r + 2]!, frame: c[r + 3]! });
  return out.sort((a, b) => b.count - a.count || b.frame - a.frame);
}

/** A merged frame event's causes in one line, as "120× app › build 12.3 ms, 30× outside the page's code 22.0 ms". */
export function causeWords(e: LagEvent, name: (cause: number) => string): string {
  return causesOf(e).map((c) => `${c.count}× ${name(c.cause)}${c.cause === CAUSE_OTHER || c.cause === CAUSE_NONE ? "" : ` ${ms(c.ms)}`}`).join(", ");
}

/** What the bar knows of a frame just drawn. Times are the page's clock, in ms. */
export interface FrameFacts {
  at: number;
  interval: number;
  /** The display's interval. */
  target: number;
  upload: number;
  /** The frame's number in the span ring. */
  frame: number;
  /** A picture was being taken: its frames are slow for that, and not an event. */
  shot: boolean;
}

export class LagEvents {
  /** Oldest first. */
  readonly list: LagEvent[] = [];
  private readonly usual = new Float64Array(USUAL);
  private readonly sorted = new Float64Array(USUAL);
  private seen = 0;
  /** Where a CauseSlot writes: the cause and its ms. */
  private readonly cause = new Float64Array(2);
  /** Events since the list was last looked at, for the bar's count. */
  fresh = 0;

  /** The usual frame of late: the middle of the last USUAL intervals, or 0 before there are that many. */
  usualMs(): number {
    if (this.seen < USUAL) return 0;
    this.sorted.set(this.usual);
    this.sorted.sort();
    return this.sorted[USUAL >> 1]!;
  }

  /** The longest a frame may take before it is a hitch, against the display and against the frames round it. */
  hitchMs(target: number): number {
    const usual = this.usualMs();
    return Math.max(LATE * target, 1.25 * usual, usual + 4);
  }

  /**
   * A frame just drawn. Returns the event it made or made worse, so the caller can copy its spans and ask for a picture,
   * or null. `cause` names what took longest in it, asked only for an event. `slot` gives the same cause as a number and
   * is called for every frame that joins an event; without it the event keeps no count by cause.
   */
  frame(f: FrameFacts, cause: () => string, slot: CauseSlot | null = null): LagEvent | null {
    // The first frame's interval runs from before anything began.
    if (f.interval <= 0) return null;
    // Until the usual frame is known, only a stall stands out.
    const limit = this.seen < USUAL ? STALL_MS : this.hitchMs(f.target);
    this.usual[this.seen++ % USUAL] = f.interval;
    let made: LagEvent | null = null;
    if (!f.shot && f.interval > limit) {
      const kind = f.interval > STALL_MS ? EV_STALL : f.interval > LONG_MS ? EV_LONG : EV_HITCH;
      made = this.frameEvent(f, kind, cause, slot);
    }
    if (f.upload > UPLOAD_MS) {
      const e = this.note(f.at, EV_UPLOAD, f.upload, "");
      if (e.frame < 0 || f.upload >= e.size) e.frame = f.frame;
    }
    return made;
  }

  private frameEvent(f: FrameFacts, kind: number, cause: () => string, slot: CauseSlot | null): LagEvent | null {
    const last = this.lastOf(ANY_FRAME, f.at);
    if (last) {
      last.end = f.at;
      last.count++;
      if (slot) this.count(last, slot, f.interval);
      if (kind > last.kind) last.kind = kind;
      if (f.interval <= last.size) return null;
      last.size = f.interval;
      last.worstAt = f.at;
      last.frame = f.frame;
      last.cause = cause();
      return last;
    }
    const made = this.push({ at: f.at, end: f.at, kind, size: f.interval, count: 1, frame: f.frame, cause: cause(), spans: null, causes: slot ? new Float64Array((CAUSES + 1) * CAUSE_ROW) : null });
    if (slot) this.count(made, slot, f.interval);
    return made;
  }

  /** Adds a frame of `interval` ms to `e`'s count for its cause. It writes into the event's own rows and makes nothing. */
  private count(e: LagEvent, slot: CauseSlot, interval: number): void {
    const c = e.causes, out = this.cause;
    if (!c) return;
    slot(out);
    // The cause's own row, the first free row, or the last row, which counts every further cause.
    let r = 0;
    while (r < CAUSES * CAUSE_ROW && c[r + 1]! > 0 && c[r] !== out[0]) r += CAUSE_ROW;
    c[r] = r < CAUSES * CAUSE_ROW ? out[0]! : CAUSE_OTHER;
    c[r + 1]!++;
    if (out[1]! > c[r + 2]!) c[r + 2] = out[1]!;
    if (interval > c[r + 3]!) c[r + 3] = interval;
  }

  /**
   * Anything else that happened at `at`: a kind, its size, and what it was. One of the same kind within MERGE_MS joins it,
   * keeping the larger size. Returns the event.
   */
  note(at: number, kind: number, size: number, cause: string): LagEvent {
    const last = this.lastOf(kind, at);
    if (last) {
      last.end = at;
      last.count++;
      if (size > last.size) {
        last.size = size;
        if (cause) last.cause = cause;
      }
      return last;
    }
    return this.push({ at, end: at, kind, size, count: 1, frame: -1, cause, spans: null, causes: null });
  }

  /** The newest event of `kind` (or of any frame kind, for ANY_FRAME) that ended within MERGE_MS of `at`. */
  private lastOf(kind: number, at: number): LagEvent | null {
    // An event that began earlier may have ended later than one after it in the list, so each is looked at.
    for (let i = this.list.length - 1; i >= 0; i--) {
      const e = this.list[i]!;
      if (at - e.end <= MERGE_MS && (kind === ANY_FRAME ? e.kind < FRAME_KINDS : e.kind === kind)) return e;
    }
    return null;
  }

  private push(e: LagEvent): LagEvent {
    this.list.push(e);
    if (this.list.length > EVENTS_KEPT) this.list.shift();
    this.fresh++;
    return e;
  }

  /** The events that touch the page's clock from `from` to `to`, oldest first, into `out`. */
  between(from: number, to: number, out: LagEvent[]): LagEvent[] {
    out.length = 0;
    for (const e of this.list) if (e.end >= from && e.at <= to) out.push(e);
    return out;
  }
}

/** Counters the bar watches between frames, and the event each one's rise makes. */
export class Rises {
  private readonly last = new Float64Array(8);
  private readonly known = new Uint8Array(8);

  /** How much counter `k` rose since it was last read; 0 the first time. */
  rise(k: number, now: number): number {
    const was = this.last[k]!, first = this.known[k] === 0;
    this.last[k] = now;
    this.known[k] = 1;
    return first ? 0 : Math.max(0, now - was);
  }
}
