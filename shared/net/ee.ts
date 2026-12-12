// Sir. EE on the wire beyond his words (planning/workstreams/sir-ee.md). None of it is in the first frame: his own page
// keeps the bytes and reads them once its late code has come.
//
// CMD_EE sends a four-bit operation. Orders carry the same words as the console.
//
// OWN_EE after his words (server/ee/ee.ts): for a job, whose kind came before them, running 1 bit, trips varint, items
// stored varint, and for one that is over the seconds since varint and why as a string. Then the home box: set 1 bit,
// x f32, z f32. Optional work adds a carrier name, a report and up to eight order summaries.

import type { BitReader, BitWriter } from "./codec.ts";
import { EE_WHY_BYTES } from "./protocol.ts";

export const EE_OP_CALL = 0, EE_OP_DISMISS = 1, EE_OP_STOP = 2, EE_OP_ORDER = 3;
export const EE_ORDER_BYTES = 128, EE_QUEUE_MAX = 8, EE_LABEL_BYTES = 96;

/** A job's kind (server/ee/jobs.ts), in OWN_EE's four bits and in a save. */
export const EE_JOB_NONE = 0, EE_JOB_WOOD = 1, EE_JOB_THATCH = 2, EE_JOB_STONE = 3, EE_JOB_FLINT = 4, EE_JOB_FIBER = 5, EE_JOB_BERRIES = 6, EE_JOB_METAL = 7, EE_JOB_ALL = 8;

/** The job he has or last had: its kind, whether it runs, trips made, items stored, and for one over, the seconds since as it was sent and why. */
export interface EeJob {
  kind: number;
  runs: boolean;
  trips: number;
  stored: number;
  ago: number;
  why: string;
}

/** What OWN_EE says after his words: his job, where he has had one, and where his home box stands, where one is set. */
export interface EeNews {
  work?: { queue: string[]; carrier: string; note: string; engram?: "ask" | "auto" | "never"; approval?: string };
  job: EeJob | null;
  home: { x: number; z: number } | null;
}

export function writeEeNews(w: BitWriter, job: EeJob | null, home: { x: number; z: number } | null, work?: EeNews["work"]): void {
  if (job) {
    w.bool(job.runs);
    w.varint(job.trips);
    w.varint(job.stored);
    if (!job.runs) {
      w.varint(job.ago);
      w.string(job.why);
    }
  }
  w.bool(home !== null);
  if (home) {
    w.f32(home.x);
    w.f32(home.z);
  }
  w.bool(!!work);
  if (work) {
    w.string(work.carrier);
    w.string(work.note);
    w.bits(work.engram === "auto" ? 1 : work.engram === "never" ? 2 : 0, 2);
    w.string(work.approval ?? "");
    w.bits(work.queue.length, 4);
    for (const line of work.queue) w.string(line);
  }
}

/** `kind` is the job's, read before his words. Null for bytes cut short. */
export function readEeNews(r: BitReader, kind: number): EeNews | null {
  const runs = kind !== EE_JOB_NONE && r.bool();
  const job = kind !== EE_JOB_NONE ? { kind, runs, trips: r.varint(), stored: r.varint(), ago: runs ? 0 : r.varint(), why: runs ? "" : r.string(EE_WHY_BYTES) } : null;
  const home = r.bool() ? { x: r.f32(), z: r.f32() } : null;
  const news: EeNews = { job, home };
  if (r.bool()) {
    const carrier = r.string(EE_LABEL_BYTES), note = r.string(EE_WHY_BYTES);
    const policy = r.bits(2), approval = r.string(EE_WHY_BYTES), n = r.bits(4), queue: string[] = [];
    if (n > EE_QUEUE_MAX) return null;
    for (let i = 0; i < n; i++) queue.push(r.string(EE_LABEL_BYTES));
    news.work = { queue, carrier, note };
    if (policy) news.work.engram = policy === 1 ? "auto" : "never";
    if (approval) news.work.approval = approval;
  }
  return r.overflow ? null : news;
}
