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
    w.bool(!!preview);
    if (preview) {
      w.uint53(preview.token);
      w.varint(preview.count);
      w.f32(preview.x);
      w.f32(preview.z);
      w.string(preview.error ?? "");
      w.bool(!!preview.interior);
    }
    w.bool(!!pilot.guide);
    if (pilot.guide) writeGuide(w, pilot.guide);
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
    if (r.bool()) {
      const token = r.uint53(), count = r.varint(), x = r.f32(), z = r.f32(), error = r.string(EE_WHY_BYTES);
      if (!token || !Number.isFinite(x) || !Number.isFinite(z) || !!count === !!error) return null;
      news.pilot.packup = { token, count, x, z, ...(error ? { error } : {}), ...(r.bool() ? { interior: true } : {}) };
    }
    if (r.bool()) {
      const guide = readGuide(r);
      if (!guide) return null;
      news.pilot.guide = guide;
    }
  }
  return r.overflow ? null : news;
}

export type CareMode = "off" | "critical" | "auto";
const SAVED_SWITCHES = [
  "inventory", "stores", "berries", "hunt", "gather", "stock", "tools", "mend", "process",
  "build", "expand", "upgrade", "repair", "suit", "car", "ride", "fly", "teleport",
] as const;

export const EE_SWITCHES = [...SAVED_SWITCHES, "drops", "collect"] as const;

export type EeSwitch = typeof EE_SWITCHES[number];
export type EePolicy = Record<EeSwitch, boolean> & { food: CareMode; water: CareMode };
export const EE_DEFAULTS: Readonly<EePolicy> = {
  food: "auto", water: "auto", inventory: true, stores: true, berries: true, hunt: true,
  gather: true, stock: true, tools: true, mend: true, process: true, drops: true,
  build: true, expand: true, upgrade: true, repair: true, suit: true, car: false, ride: false, fly: false, teleport: true, collect: false,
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

const modes = ["walking", "flying", "driving", "riding", "teleporting", "diving"] as const;
export const EE_VIEWS = ["all", "map", "off"] as const;
export interface EePoint { x: number; y: number; z: number }
export interface EeRoute {
  mode: typeof modes[number];
  path: EePoint[];
  destination: EePoint;
  /** Only the last gap, from the end of path to destination, is an estimate. */
  uncertain: boolean;
}
export interface EeProgress {
  now: string;
  waiting: string;
  minutes: number;
  recent: string[];
  // Index into this message's project list. At most six projects, three inputs each.
  details: {
    index: number;
    milestone: string;
    benefit: string;
    blocker: string;
    site?: { x: number; z: number };
    supplies: { name: string; required: number; available: number; reserved: number; incoming: number }[];
  }[];
}

export interface EeGuide {
  plan?: EeProgress;
  collection?: { page: number; pages: number; wish: string; rows: { kind: string; car: boolean; level: number; seen: boolean }[] };
  atlas?: { x: number; z: number; productive: boolean }[];
  camps?: { x: number; z: number; linked: boolean }[];
  view: typeof EE_VIEWS[number];
  route?: EeRoute;
  site?: { x: number; z: number };
  project: string;
  progress: string;
  next: string;
  reason: string;
  seconds: number;
  history: string[];
  projects: { key: string; title: string; priority: "first" | "paused" | "" }[];
}

function writeGuide(w: BitWriter, g: EeGuide): void {
  w.bits(EE_VIEWS.indexOf(g.view), 2);
  for (const s of [g.project, g.progress, g.next, g.reason]) w.string(s);
  w.varint(g.seconds);
  w.bits(Math.min(g.history.length, 3), 2);
  for (const s of g.history.slice(0, 3)) w.string(s);
  w.bits(Math.min(g.projects.length, 6), 3);
  for (const p of g.projects.slice(0, 6)) {
    w.string(p.key);
    w.string(p.title);
    w.bits(p.priority === "first" ? 1 : p.priority === "paused" ? 2 : 0, 2);
  }
  const book = g.collection;
  w.bool(!!book);
  if (book) {
    w.varint(book.page); w.varint(book.pages); w.string(book.wish);
    w.bits(Math.min(book.rows.length, 6), 3);
    for (const row of book.rows.slice(0, 6)) {
      w.string(row.kind); w.bool(row.car); w.varint(row.level); w.bool(row.seen);
    }
  }
  const atlas = g.view === "off" ? [] : g.atlas?.slice(0, 32) ?? [];
  w.bits(atlas.length, 6);
  for (const cell of atlas) { w.u8(cell.x); w.u8(cell.z); w.bool(cell.productive); }
  const camps = g.view === "off" ? [] : g.camps?.slice(0, 6) ?? [];
  w.bits(camps.length, 3);
  for (const camp of camps) { w.u16(Math.round(camp.x)); w.u16(Math.round(camp.z)); w.bool(camp.linked); }
  w.bool(!!g.site);
  if (g.site) { w.f32(g.site.x); w.f32(g.site.z); }
  const t = g.route;
  w.bool(!!t);
  if (t) {
    w.bits(modes.indexOf(t.mode), 3);
    w.bool(t.uncertain || t.path.length > 24);
    w.bits(Math.min(t.path.length, 24), 5);
    for (const p of [t.destination, ...t.path.slice(0, 24)]) { w.f32(p.x); w.f32(p.y); w.f32(p.z); }
  }
  const plan = g.plan;
  w.bool(!!plan);
  if (!plan) return;
  w.string(plan.now);
  w.string(plan.waiting);
  w.varint(plan.minutes);
  w.bits(Math.min(3, plan.recent.length), 2);
  for (const line of plan.recent.slice(0, 3)) w.string(line);
  w.bits(Math.min(6, plan.details.length), 3);
  for (const d of plan.details.slice(0, 6)) {
    w.bits(d.index, 3);
    w.string(d.milestone);
    w.string(d.benefit);
    w.string(d.blocker);
    const site = g.view !== "off" && d.site;
    w.bool(!!site);
    if (site) { w.f32(site.x); w.f32(site.z); }
    w.bits(Math.min(3, d.supplies.length), 2);
    for (const s of d.supplies.slice(0, 3)) {
      w.string(s.name);
      w.varint(s.required);
      w.varint(s.available);
      w.varint(s.reserved);
      w.varint(s.incoming);
    }
  }
}

function readGuide(r: BitReader): EeGuide | null {
  const view = EE_VIEWS[r.bits(2)], line = () => r.string(EE_LABEL_BYTES);
  if (!view) return null;
  const g: EeGuide = { view, project: line(), progress: line(), next: line(), reason: line(), seconds: r.varint(),
    history: Array.from({ length: r.bits(2) }, line), projects: [] };
  const count = r.bits(3);
  if (count > 6) return null;
  for (let i = 0; i < count; i++) {
    const key = line(), title = line(), p = r.bits(2);
    if (p > 2 || !/^[a-z0-9:_-]{1,64}$/.test(key)) return null;
    g.projects.push({ key, title, priority: p === 1 ? "first" : p === 2 ? "paused" : "" });
  }
  if (r.bool()) {
    const page = r.varint(), pages = r.varint(), wish = line(), n = r.bits(3);
    const id = /^[a-z0-9:_-]{1,64}$/;
    if (n > 6 || pages > 1024 || page >= pages || wish && !id.test(wish)) return null;
    const rows = Array.from({ length: n }, () => ({ kind: line(), car: r.bool(), level: r.varint(), seen: r.bool() }));
    if (rows.some(k => !id.test(k.kind))) return null;
    g.collection = { page, pages, wish, rows };
  }
  const cells = r.bits(6);
  if (cells > 32 || cells && view === "off") return null;
  if (cells) g.atlas = Array.from({ length: cells }, () => ({ x: r.u8(), z: r.u8(), productive: r.bool() }));
  const camps = r.bits(3);
  if (camps > 6 || camps && view === "off") return null;
  if (camps) g.camps = Array.from({ length: camps }, () => ({ x: r.u16(), z: r.u16(), linked: r.bool() }));
  if (r.bool()) {
    const x = r.f32(), z = r.f32();
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    g.site = { x, z };
  }
  if (r.bool()) {
    const mode = modes[r.bits(3)], uncertain = r.bool(), n = r.bits(5);
    if (!mode || n > 24 || view === "off") return null;
    const path: EePoint[] = [];
    for (let i = 0; i <= n; i++) {
      const x = r.f32(), y = r.f32(), z = r.f32();
      if (![x, y, z].every(Number.isFinite)) return null;
      path.push({ x, y, z });
    }
    g.route = { mode, uncertain, destination: path.shift()!, path };
  }
  // This is the final field of OWN_EE. Old messages end in byte padding.
  if (r.remainingBits && r.bool()) {
    const now = line(), waiting = line(), minutes = r.varint();
    const recent = Array.from({ length: r.bits(2) }, line), n = r.bits(3);
    if (minutes > 1440 || n > count) return null;
    const details: EeProgress["details"] = [];
    for (let i = 0; i < n; i++) {
      const index = r.bits(3), milestone = line(), benefit = line(), blocker = line();
      if (index >= count || details.some(row => row.index === index)) return null;
      const site = r.bool() ? { x: r.f32(), z: r.f32() } : undefined;
      if (site && (view === "off" || !Number.isFinite(site.x) || !Number.isFinite(site.z))) return null;
      const supplies = Array.from({ length: r.bits(2) }, () => ({
        name: line(), required: r.varint(), available: r.varint(), reserved: r.varint(), incoming: r.varint(),
      }));
      if (supplies.some(s => !s.name || s.reserved > s.available)) return null;
      details.push({ index, milestone, benefit, blocker, supplies, ...(site && { site }) });
    }
    g.plan = { now, waiting, minutes, recent, details };
  }
  return g;
}

export interface EePilot {
  guide?: EeGuide;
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
  // Until it had a switch of its own, the one for his tribe's cars let him collect them too.
  if (saved) p.collect = p.car;
  return r.overflow ? null : p;
}
