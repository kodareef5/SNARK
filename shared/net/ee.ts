// Sir. EE on the wire beyond his words (planning/workstreams/sir-ee.md). None of it is in the first frame: his own page
// keeps the bytes and reads them once its late code has come.
//
// CMD_EE, an order to him (server/ee/orders.ts): an op 4 bits (EE_OP_); for the three go ops walk 1 bit, never to fly;
// for the two ops at a pin its id varint.
//
// OWN_EE after his words (server/ee/ee.ts): for a job, whose kind came before them, running 1 bit, trips varint, items
// stored varint, and for one that is over the seconds since varint and why as a string. Then the home box: set 1 bit,
// x f32, z f32.

import type { BitReader, BitWriter } from "./codec.ts";
import { EE_WHY_BYTES } from "./protocol.ts";

export const EE_OP_CALL = 0, EE_OP_DISMISS = 1, EE_OP_STOP = 2, EE_OP_GO_LOOK = 3, EE_OP_GO_PIN = 4, EE_OP_GO_HOME = 5, EE_OP_WOOD = 6, EE_OP_WOOD_PIN = 7, EE_OP_BOX = 8;

/** A job's kind (server/ee/jobs.ts), in OWN_EE's four bits and in a save. */
export const EE_JOB_NONE = 0, EE_JOB_WOOD = 1;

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
  job: EeJob | null;
  home: { x: number; z: number } | null;
}

export function writeEeNews(w: BitWriter, job: EeJob | null, home: { x: number; z: number } | null): void {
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
}

/** `kind` is the job's, read before his words. Null for bytes cut short. */
export function readEeNews(r: BitReader, kind: number): EeNews | null {
  const runs = kind !== EE_JOB_NONE && r.bool();
  const job = kind !== EE_JOB_NONE ? { kind, runs, trips: r.varint(), stored: r.varint(), ago: runs ? 0 : r.varint(), why: runs ? "" : r.string(EE_WHY_BYTES) } : null;
  const home = r.bool() ? { x: r.f32(), z: r.f32() } : null;
  return r.overflow ? null : { job, home };
}
