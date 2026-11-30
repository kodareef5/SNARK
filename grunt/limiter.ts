// Limits how often the model is woken. Reports that arrive between wakes are merged into the next wake.
//
// - Normal wakes are at least `gapMs` apart. Urgent ones (speech, death, connection) need only `urgentGapMs`.
// - At most `perHour` wakes in any hour. Past that, reports wait until the hour allows another.
// - No wake while the model is still answering the last one.
// - Pending reports are deduplicated and capped, oldest dropped first.

import type { Report } from "./runtime.ts";

export interface LimiterOptions {
  gapMs?: number;
  urgentGapMs?: number;
  perHour?: number;
  /** Most reports kept for one wake. */
  maxPending?: number;
}

const URGENT = new Set<Report["kind"]>(["addressed", "critical", "connection"]);

export class WakeLimiter {
  private readonly gapMs: number;
  private readonly urgentGapMs: number;
  private readonly perHour: number;
  private readonly maxPending: number;
  private pending: Report[] = [];
  private sent: number[] = [];
  /** Reports merged or dropped instead of waking the model, for the trace. */
  held = 0;

  constructor(o: LimiterOptions = {}) {
    this.gapMs = o.gapMs ?? 30_000;
    this.urgentGapMs = o.urgentGapMs ?? 5_000;
    this.perHour = o.perHour ?? 40;
    this.maxPending = o.maxPending ?? 12;
  }

  /** Queues a report for the next wake. */
  offer(r: Report): void {
    if (this.pending.some((p) => p.kind === r.kind && p.text === r.text)) return void this.held++;
    this.pending.push(r);
    if (this.pending.length > this.maxPending) this.pending.shift(), this.held++;
  }

  /** The reports to send now, or null if the model should not be woken yet. */
  take(now: number, busy: boolean): Report[] | null {
    if (!this.pending.length || busy) return null;
    this.sent = this.sent.filter((t) => now - t < 3_600_000);
    if (this.sent.length >= this.perHour) return null;
    const last = this.sent.at(-1) ?? -Infinity;
    const gap = this.pending.some((p) => URGENT.has(p.kind)) ? this.urgentGapMs : this.gapMs;
    if (now - last < gap) return null;
    this.sent.push(now);
    const out = this.pending;
    this.pending = [];
    if (out.length > 1) this.held += out.length - 1;
    return out;
  }

  /** Wakes sent in the last hour. */
  lastHour(now: number): number {
    return this.sent.filter((t) => now - t < 3_600_000).length;
  }
}
