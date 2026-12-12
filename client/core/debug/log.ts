// The debug bar keeps page, game and server lines in arrival order and folds consecutive repeats.

import { LEVEL_ERROR, LEVEL_NAMES } from "../../../shared/debug.ts";

export const SOURCE_PAGE = 0, SOURCE_GAME = 1, SOURCE_SERVER = 2;
export const SOURCE_NAMES = ["page", "game", "server"] as const;
/** Every source, as `read` and `since` take them: a bit for each SOURCE_. */
export const ALL_SOURCES = 0b111;
export const CLIENT_SOURCES = ALL_SOURCES & ~(1 << SOURCE_SERVER);
/** Lines kept, and the most characters of one. */
export const LOG_MOST = 2000;
export const LOG_CHARS = 2000;
const LEVELS = LEVEL_ERROR + 1;
// Very long bursts continue in another row to bound the timestamps a line holds.
const BURST = 64;

export interface LogLine {
  /** A new row gets a new id even when it reuses the same record. */
  id: number;
  /** When it first came, in ms since 1970. */
  at: number;
  source: number;
  /** Its LEVEL_ (shared/debug.ts). */
  level: number;
  text: string;
  /** How many times it came one after another. */
  count: number;
  /** The server's tick, or -1 where the line has none. */
  tick: number;
}

interface KeptLine extends LogLine {
  times?: number[];
}

export class LogRing {
  readonly most: number;
  private readonly lines: KeptLine[] = [];
  private readonly lost = new Float64Array(SOURCE_NAMES.length).fill(-Infinity);
  /** The visible rows need refiltering only when one enters or leaves. */
  revision = 0;
  /** Where the oldest line is once the ring is full; 0 until then. */
  private oldest = 0;
  /** Lines of each source and level ever given, repeats too, and as they stood at the mark. */
  private readonly counts = new Float64Array(SOURCE_NAMES.length * LEVELS);
  private readonly marked = new Float64Array(SOURCE_NAMES.length * LEVELS);

  constructor(most = LOG_MOST) {
    this.most = most;
  }

  /** Lines kept. */
  get length(): number {
    return this.lines.length;
  }

  /** The line `i` from the oldest kept. */
  line(i: number): LogLine {
    return this.lines[(this.oldest + i) % this.lines.length]!;
  }

  /** A line of `source` at `level`, `at` ms since 1970, with the server's `tick` where it has one. */
  add(at: number, source: number, level: number, text: string, tick = -1): void {
    const lv = Math.max(0, Math.min(LEVELS - 1, Math.trunc(level) || 0));
    this.counts[source * LEVELS + lv]!++;
    const words = text.length > LOG_CHARS ? text.slice(0, LOG_CHARS) : text;
    const n = this.lines.length;
    const last = n > 0 ? this.lines[(this.oldest + n - 1) % n] : null;
    if (last && last.count < BURST && last.source === source && last.level === lv && last.text === words && (source !== SOURCE_SERVER || last.tick === tick)) {
      (last.times ??= []).push(at);
      last.count++;
      return;
    }
    this.revision++;
    if (n < this.most) return void this.lines.push({ id: this.revision, at, source, level: lv, text: words, count: 1, tick });
    const line = this.lines[this.oldest]!;
    let through = Math.max(this.lost[line.source]!, line.at);
    if (line.times) {
      for (const at of line.times) through = Math.max(through, at);
      line.times.length = 0;
    }
    this.lost[line.source] = through;
    line.id = this.revision;
    line.at = at;
    line.source = source;
    line.level = lv;
    line.text = words;
    line.count = 1;
    line.tick = tick;
    this.oldest = (this.oldest + 1) % n;
  }

  /** The server's lines and unread counts leave with the admin role. */
  dropServer(): void {
    const keep: LogLine[] = [];
    this.read(keep, CLIENT_SOURCES, 0, this.most);
    this.lines.length = 0;
    this.lines.push(...keep);
    this.oldest = 0;
    this.lost[SOURCE_SERVER] = -Infinity;
    this.counts.fill(0, SOURCE_SERVER * LEVELS, (SOURCE_SERVER + 1) * LEVELS);
    this.marked.fill(0, SOURCE_SERVER * LEVELS, (SOURCE_SERVER + 1) * LEVELS);
    this.revision++;
  }

  /** A capture counts just the occurrences inside its window, even when a burst crosses the edge. */
  record(sources: number, from: number, to: number) {
    const lines: { at: number; source: string; level: string; text: string; count: number; tick: number }[] = [];
    let cut = -Infinity;
    for (let s = 0; s < SOURCE_NAMES.length; s++) if (sources & (1 << s)) cut = Math.max(cut, this.lost[s]!);
    for (let row = 0; row < this.lines.length; row++) {
      const l = this.lines[(this.oldest + row) % this.lines.length]!;
      if (!(sources & (1 << l.source))) continue;
      let at = Infinity, count = 0;
      for (let i = 0; i < l.count; i++) {
        const t = i === 0 ? l.at : l.times![i - 1]!;
        if (t < from || t > to) continue;
        at = Math.min(at, t);
        count++;
      }
      if (count) lines.push({ at, source: SOURCE_NAMES[l.source]!, level: LEVEL_NAMES[l.level]!, text: l.text, count, tick: l.tick });
    }
    // Server polls bring older lines after newer page lines.
    lines.sort((a, b) => a.at - b.at);
    const start = cut >= from ? lines[0]?.at ?? to : from;
    return { window: { from: Math.round(start - from), to: Math.round(to - from) }, lines };
  }

  /**
   * Writes into `out` the lines of `sources` (a bit for each SOURCE_) at `least` level or worse, oldest first: the
   * newest `n` of them, or with `back` the `n` before the newest `back`. Returns how many lines match in all. The lines
   * are the ring's own records, good until the next `add`.
   */
  read(out: LogLine[], sources: number, least: number, n: number, back = 0): number {
    out.length = 0;
    let matched = 0;
    for (let i = this.lines.length - 1; i >= 0; i--) {
      const line = this.line(i);
      if ((sources & (1 << line.source)) === 0 || line.level < least) continue;
      if (matched >= back && out.length < n) out.push(line);
      matched++;
    }
    out.reverse();
    return matched;
  }

  /** Lines of `sources` at `level` given since the mark, each repeat counted. */
  since(sources: number, level: number): number {
    let n = 0;
    for (let s = 0; s < SOURCE_NAMES.length; s++) if (sources & (1 << s)) n += this.counts[s * LEVELS + level]! - this.marked[s * LEVELS + level]!;
    return n;
  }

  /** `since` counts from now: the bar marks when its log is looked at. */
  mark(sources = ALL_SOURCES, least = 0): void {
    for (let s = 0; s < SOURCE_NAMES.length; s++) if (sources & (1 << s)) {
      for (let lv = least; lv < LEVELS; lv++) this.marked[s * LEVELS + lv] = this.counts[s * LEVELS + lv]!;
    }
  }
}
