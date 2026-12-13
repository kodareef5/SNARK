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
export const EE_PATROL_MAX = 12;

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
  pilot?: EePilot;
  work?: { queue: string[]; carrier: string; note: string; engram?: "ask" | "auto" | "never"; approval?: string };
  job: EeJob | null;
  home: { x: number; z: number } | null;
}

export function writeEeNews(w: BitWriter, job: EeJob | null, home: { x: number; z: number } | null, work?: EeNews["work"], pilot?: EePilot): void {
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
    w.bits(work.engram === "auto" ? 1 : work.engram === "never" ? 2 : work.engram === "ask" ? 3 : 0, 2);
    w.string(work.approval ?? "");
    w.bits(work.queue.length, 4);
    for (const line of work.queue) w.string(line);
  }
  w.bool(!!pilot);
  if (pilot) {
    w.bool(pilot.active);
    writePolicy(w, pilot.policy);
    w.string(pilot.stage);
    const failures = pilot.failures?.slice(0, 8) ?? [];
    w.bits(failures.length, 4);
    for (const line of failures) w.string(line);
    const pads = pilot.directory;
    w.bool(!!pads);
    if (pads) {
      w.varint(pads.page);
      w.varint(pads.pages);
      w.bits(pads.rows.length, 4);
      for (const d of pads.rows) {
        w.uint53(d.pid);
        w.string(d.name);
        w.bool(d.tribe);
        w.bool(d.ready);
        w.bool(d.here);
        w.bits(d.mark === "safe" ? 1 : d.mark === "avoid" ? 2 : 0, 2);
        w.varint(d.metres === undefined ? 0 : Math.round(d.metres) + 1);
      }
    }
    const preview = pilot.packup;
    if (preview) {
      w.uint53(preview.token);
      w.varint(preview.count);
      w.f32(preview.x);
      w.f32(preview.z);
      w.string(preview.error ?? "");
      w.bool(!!preview.interior);
    }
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
    if (policy) news.work.engram = policy === 1 ? "auto" : policy === 2 ? "never" : "ask";
    if (approval) news.work.approval = approval;
  }
  if (r.bool()) {
    const active = r.bool(), policy = readPolicy(r);
    if (!policy) return null;
    news.pilot = { active, policy, stage: r.string(EE_LABEL_BYTES) };
    const n = r.bits(4);
    if (n > 8) return null;
    if (n) news.pilot.failures = Array.from({ length: n }, () => r.string(EE_LABEL_BYTES));
    if (r.bool()) {
      const page = r.varint(), pages = r.varint(), count = r.bits(4), rows: EePad[] = [];
      if (page >= pages || count > EE_PAD_PAGE) return null;
      for (let i = 0; i < count; i++) {
        const pid = r.uint53(), name = r.string(EE_LABEL_BYTES), tribe = r.bool(), ready = r.bool(), here = r.bool();
        const rating = r.bits(2), metres = r.varint() - 1;
        if (rating > 2) return null;
        rows.push({ pid, name, tribe, ready, here, mark: rating === 1 ? "safe" : rating === 2 ? "avoid" : "unknown",
          ...(metres >= 0 ? { metres } : {}) });
      }
      news.pilot.directory = { page, pages, rows };
    }
    // Without a pack-up preview, at most seven padding bits remain.
    if (r.remainingBits >= 8) {
      const token = r.uint53(), count = r.varint(), x = r.f32(), z = r.f32(), error = r.string(EE_WHY_BYTES);
      if (!token || !Number.isFinite(x) || !Number.isFinite(z) || !!count === !!error) return null;
      news.pilot.packup = { token, count, x, z, ...(error ? { error } : {}), ...(r.bool() ? { interior: true } : {}) };
    }
  }
  return r.overflow ? null : news;
}

export type CareMode = "off" | "critical" | "auto";
const SAVED_SWITCHES = [
  "inventory", "stores", "berries", "hunt", "gather", "stock", "tools", "mend", "process",
  "build", "expand", "upgrade", "repair", "suit", "car", "ride", "fly", "teleport",
] as const;

export const EE_SWITCHES = [...SAVED_SWITCHES, "drops"] as const;

export type EeSwitch = typeof EE_SWITCHES[number];
export type EePolicy = Record<EeSwitch, boolean> & { food: CareMode; water: CareMode };
export const EE_DEFAULTS: Readonly<EePolicy> = {
  food: "auto", water: "auto", inventory: true, stores: true, berries: true, hunt: true,
  gather: true, stock: true, tools: true, mend: true, process: true, drops: true,
  build: true, expand: true, upgrade: true, repair: true, suit: true, car: false, ride: false, fly: false, teleport: true,
};

export const EE_PAD_PAGE = 6;
export interface EePad {
  pid: number;
  name: string;
  tribe: boolean;
  ready: boolean;
  here: boolean;
  mark: "safe" | "avoid" | "unknown";
  metres?: number;
}

export interface EePilot {
  packup?: { token: number; count: number; x: number; z: number; error?: string; interior?: boolean };
  directory?: { page: number; pages: number; rows: EePad[] };
  active: boolean;
  policy: EePolicy;
  stage: string;
  failures?: string[];
}

const CARE = ["off", "critical", "auto"] as const;

// A save keeps new switches after the pads and paused task so old saves still line up.
export function writePolicy(w: BitWriter, p: EePolicy, saved = false): void {
  for (const key of ["food", "water"] as const) w.bits(CARE.indexOf(p[key]), 2);
  for (const key of saved ? SAVED_SWITCHES : EE_SWITCHES) w.bool(p[key]);
}

export function readPolicy(r: BitReader, saved = false): EePolicy | null {
  const food = CARE[r.bits(2)], water = CARE[r.bits(2)];
  if (!food || !water) return null;
  const p: EePolicy = { ...EE_DEFAULTS, food, water, drops: false };
  for (const key of saved ? SAVED_SWITCHES : EE_SWITCHES) p[key] = r.bool();
  return r.overflow ? null : p;
}
