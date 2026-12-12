// The asset worker: fetches parts of asset files by range, inflates those stored deflated, checks each against its
// hash, and keeps them as stored, in memory and on disk, off the page's thread. What to fetch and when is decided in
// client/core/assets. This file joins those decisions to the browser.

import { FAIL_HASH, FAIL_NET, FAIL_PICTURE, FAIL_RANGE, rangeAsk, type AssetPart, type WorkerTotals } from "../core/assets/port.ts";
import { PART_HEADER } from "../../shared/pack/ranges.ts";
import { PartBatches } from "../core/assets/part-batches.ts";
import { PictureError } from "../core/assets/pictures.ts";
import { hashOf, picturePool } from "./picture-source.ts";
import { BulkFill, FILL_LANES, KEEP_ON, type KeepPart } from "../core/assets/bulk.ts";
import { unfilterPart } from "../../shared/pack/stored.ts";
import { DiskWrites, writePart, type PartFile } from "../core/assets/disk-io.ts";

interface Scope {
  onmessage: ((e: MessageEvent) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}
const scope = self as unknown as Scope;

/** One request: parts of one file, which follow one another in it, to be answered as one run of bytes. */
export interface Ask {
  slot: number;
  generation?: number;
  url: string;
  parts: AssetPart[];
  fresh: boolean;
  priority: number;
}

type Bytes = Uint8Array<ArrayBuffer>;

/** A fetch that has not answered in this long is given up. */
const TIMEOUT_MS = 20000;
const MB = 1024 * 1024;
/**
 * Bytes of parts kept in memory as stored, least lately used first: with a disk, the last few, which a texture's climb
 * asks for again; without one, all that is kept between what the card lets go and wants back, less on a phone.
 */
const KEEP_DISK = 8 * MB;
const KEEP_MEMORY = 64 * MB;
const KEEP_MEMORY_TOUCH = 16 * MB;
let keepMemory = KEEP_MEMORY;
const kept = new Map<string, Bytes>();
let keptBytes = 0;
let picturesFailed = false;
const under = new Map<number, AbortController>();

// The disk cache is a folder in the browser's private file system for this site: one file for each part, as stored, named by its hash.
interface FileEntry extends PartFile {
  kind: "file" | "directory";
  name: string;
  getFile(): Promise<File>;
}
interface Folder {
  getFileHandle(name: string, o?: { create: boolean }): Promise<FileEntry>;
  removeEntry(name: string): Promise<void>;
  values(): AsyncIterable<FileEntry>;
}
let disk: Folder | null = null;
/** The folder, kept after the disk goes off, so the player can resume or clear it. */
let home: Folder | null = null;
/** Bytes of each part on disk by hash, least lately used first. Whoever adds a part counts its bytes. */
const onDisk = new Map<string, number>();
let diskBytes = 0;
let diskLimit = 0;
/** The folder once it is open, null for none; and done when every file in it has been counted. Until then a part is looked for by its name, and nothing is written. */
let found: Promise<Folder | null> = Promise.resolve(null);
let opened: Promise<void> = Promise.resolve();
let counted = false;
/** Parts named to keep, and the bulk fill that fetches them (client/core/assets/bulk.ts); its runs under way, to stop them. */
const bulk = new BulkFill();
const runs = new Set<AbortController>();
let waking: ReturnType<typeof setTimeout> | 0 = 0;
const onDiskHas = (hash: string): boolean => onDisk.has(hash);
/** How the files come, as the browser names it (http/1.1, h2, h3), from the first fetch that says. */
let protocol = "";
/** What this worker has done (WorkerTotals), why the disk is not used where it is not, and the disk writes under way. */
const totals: WorkerTotals = { memoryParts: 0, memoryBytes: 0, diskParts: 0, diskReadBytes: 0, netParts: 0, netBytes: 0, timeouts: 0, fillAsked: 0, fillDone: 0, fillBytes: 0, fillFailed: 0, fillTimeouts: 0 };
let off: "" | "none" | "full" = "";
const diskWrites = new DiskWrites(report);
/** The page hears how things stand at most once a second, when it was last told, and whether a report waits to go. */
const REPORT_MS = 1000;
let reportedAt = -Infinity;
let toldWriting = 0;
let due = false;

const batches = new PartBatches<AbortSignal>({
  defer: (go) => setTimeout(go, 2),
  stop: () => new AbortController(),
  get: (url, init) => fetch(url, init),
  changed: post,
});

function post(): void {
  due = false;
  reportedAt = performance.now();
  const writing = (toldWriting = diskWrites.pending);
  const keep = bulk.report(onDiskHas);
  scope.postMessage({ cache: { used: diskBytes, limit: diskLimit, mode: disk ? "disk" : "memory", filling: keep.mode === KEEP_ON ? keep.missing : 0, off, writing, totals, protocol, keep, batches: batches.on } });
}

function report(): void {
  // The page hears at once that writes have begun, so that it never takes the disk for still while one is under way.
  if (diskWrites.pending > 0 && toldWriting === 0) return post();
  if (due) return;
  due = true;
  setTimeout(() => due && post(), Math.max(0, reportedAt + REPORT_MS - performance.now()));
}

new PerformanceObserver((list, watch) => {
  for (const e of list.getEntries() as PerformanceResourceTiming[]) {
    if (!e.nextHopProtocol) continue;
    protocol = e.nextHopProtocol;
    watch.disconnect();
    report();
    return;
  }
}).observe({ type: "resource", buffered: true });

/** Finds what earlier visits left. In a private window, or a browser without the file system, parts are kept in memory alone. */
function openDisk(limit: number, touch: boolean): void {
  diskLimit = limit;
  keepMemory = touch ? KEEP_MEMORY_TOUCH : KEEP_MEMORY;
  const storage = navigator.storage as unknown as { getDirectory(): Promise<{ getDirectoryHandle(name: string, o: { create: boolean }): Promise<Folder> }> };
  found = Promise.resolve()
    .then(() => storage.getDirectory())
    .then((root) => root.getDirectoryHandle("parts", { create: true }))
    .catch(() => null);
  opened = found.then(count);
}

/** Counts what is on disk, behind the requests. */
async function count(folder: Folder | null): Promise<void> {
  disk = home = folder;
  if (!folder) off = "none";
  if (folder) {
    trim();
    try {
      for await (const entry of folder.values()) {
        if (entry.kind !== "file" || onDisk.has(entry.name)) continue;
        const size = await entry.getFile().then((f) => f.size, () => -1);
        if (size < 0 || onDisk.has(entry.name)) continue;
        onDisk.set(entry.name, size);
        diskBytes += size;
      }
    } catch {
      // The folder went while it was read. Each part read or written finds out for itself.
    }
  }
  counted = true;
  report();
}

/** Removes parts, least lately used first, until `downTo` bytes are left: the parts the player asked to keep last. */
async function forget(downTo: number): Promise<void> {
  for (const pinned of [false, true]) {
    for (const [old, bytes] of onDisk) {
      if (diskBytes <= downTo || !disk) return;
      if (bulk.pinned(old) !== pinned) continue;
      await disk.removeEntry(old).catch(() => {});
      onDisk.delete(old);
      diskBytes -= bytes;
    }
  }
}

/** Removes every saved part, and turns the disk back on if it was full. */
function clear(): Promise<void> {
  for (const stop of runs) stop.abort();
  return diskWrites.remove(clearDisk);
}

async function clearDisk(): Promise<void> {
  const folder = await found;
  if (!folder) return;
  await opened;
  disk = null;
  try {
    for await (const entry of folder.values()) if (entry.kind === "file") await folder.removeEntry(entry.name).catch(() => {});
  } catch {
    // The folder went while it was read: what is left is found missing when it is read.
  }
  onDisk.clear();
  diskBytes = 0;
  disk = home = folder;
  off = "";
  report();
}

function dropFromDisk(hash: string): Promise<void> {
  return diskWrites.remove(async () => {
    if (!disk) return;
    await disk.removeEntry(hash).catch(() => {});
    diskBytes -= onDisk.get(hash) ?? 0;
    onDisk.delete(hash);
  }, hash);
}

/** A part as stored, from the disk, or null. Whether it is good is found when it is opened. */
async function fromDisk(hash: string): Promise<Bytes | null> {
  await found;
  if (!disk || (counted && !onDisk.has(hash))) return null;
  let entry: FileEntry;
  try {
    entry = await disk.getFileHandle(hash);
  } catch {
    // Not there, though it was: the browser or the player cleared the disk, and it is written again when it comes.
    diskBytes -= onDisk.get(hash) ?? 0;
    onDisk.delete(hash);
    return null;
  }
  try {
    const data = new Uint8Array(await (await entry.getFile()).arrayBuffer());
    const size = onDisk.get(hash);
    if (size !== undefined || !counted) {
      onDisk.delete(hash);
      onDisk.set(hash, data.length);
      diskBytes += data.length - (size ?? 0);
    }
    return data;
  } catch {
    // The file went while it was read. This request goes to the network.
    return null;
  }
}

/** Writes a part to disk where it is not there already. True where it is there after. */
function toDisk(hash: string, data: Bytes): Promise<boolean> {
  return diskWrites.save(hash, async () => {
    await write(hash, data, true);
    return onDisk.has(hash);
  });
}

async function write(hash: string, data: Bytes, again: boolean): Promise<void> {
  await opened;
  if (!disk || onDisk.has(hash) || data.length > diskLimit) return;
  await forget(diskLimit - data.length);
  try {
    await writePart(await disk.getFileHandle(hash, { create: true }), data);
    onDisk.set(hash, data.length);
    diskBytes += data.length;
  } catch {
    // The browser has less room than was hoped. A quarter of what is kept goes and it is tried once more, and then memory must do.
    if (again) {
      await forget(diskBytes * 0.75);
      await write(hash, data, false);
    } else {
      disk = null;
      off = "full";
    }
  }
}

/**
 * Fetches the parts the player asked to keep and are not on disk, two runs at a time, each of parts that follow one
 * another in a file. A run starts only while the game has asked for nothing for QUIET_MS, so play comes first. Without
 * a disk nothing is fetched, and the page hears why (`off`).
 */
async function fill(): Promise<void> {
  await opened;
  const wait = bulk.wait(performance.now(), under.size);
  if (bulk.running >= FILL_LANES || !disk || wait < 0) return;
  if (wait > 0) {
    if (!waking) waking = setTimeout(() => {
      waking = 0;
      void fill();
    }, wait);
    return;
  }
  const run = bulk.next(onDiskHas, diskLimit);
  if (!run) return report();
  // A run is given the time limit for each megabyte of it, so a slow link still brings it and a stalled one lets go.
  const stop = new AbortController();
  runs.add(stop);
  void fill();
  const parts = run.map((p) => p.part), began = performance.now();
  const timer = setTimeout(() => stop.abort(), TIMEOUT_MS * Math.max(1, parts.reduce((n, p) => n + p.length, 0) / MB));
  const got = await fetchRun(run[0]!.url, parts, stop.signal).catch(() => null), ms = performance.now() - began;
  clearTimeout(timer);
  runs.delete(stop);
  totals.netBytes += got?.fetched ?? 0;
  if (!got?.data && stop.signal.aborted) totals.fillTimeouts += run.length;
  if (parts.some(p => p.picture)) await picturePool().catch(() => {});
  const kept: boolean[] = [];
  for (let k = 0; k < run.length; k++) {
    const p = parts[k]!;
    const bytes = got?.data?.[k];
    const good = bytes && await open(bytes, p);
    kept.push(good ? await toDisk(p.hash, bytes!) : false);
    if (!kept[k]) continue;
    totals.netParts++;
    totals.fillDone++;
    totals.fillBytes += p.length;
  }
  // Where the disk went off, the parts were not at fault and lose no try.
  totals.fillFailed += bulk.ended(run, kept, ms, got?.fetched ?? 0, disk !== null);
  report();
  void fill();
}

/** The game's request has ended: once none is left, the bulk fill may go on. */
function quiet(): void {
  bulk.quiet(performance.now());
  if (under.size === 0) void fill();
}
/** A made-up link for trying things by hand: milliseconds of delay, kilobytes a second, and failures in a hundred. */
let net: number[] = [];

function keep(hash: string, data: Bytes): void {
  if (kept.has(hash)) return;
  kept.set(hash, data);
  keptBytes += data.length;
  trim();
}

function trim(): void {
  for (const old of kept.keys()) {
    if (keptBytes <= (disk ? KEEP_DISK : keepMemory)) break;
    unkeep(old);
  }
}

function unkeep(hash: string): void {
  keptBytes -= kept.get(hash)?.length ?? 0;
  kept.delete(hash);
}

/** A part kept in memory, which is then the latest used, or undefined. */
function fromMemory(hash: string): Bytes | undefined {
  const data = kept.get(hash);
  if (data) {
    kept.delete(hash);
    kept.set(hash, data);
  }
  return data;
}

const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** Writes a part's bytes into `into` from what is stored, inflated and its filter undone where it is stored deflated. False where they do not come back to its hash. */
async function open(stored: Bytes, part: AssetPart, target?: Bytes): Promise<boolean> {
  if (stored.length !== part.length) return false;
  if (part.picture) return await hashOf(stored) === part.hash;
  const into = target ?? (part.inflated === undefined ? stored : new Uint8Array(part.inflated));
  if (part.inflated === undefined) {
    if (target) into.set(stored);
  } else {
    try {
      const inflate = new DecompressionStream("deflate-raw");
      const writer = inflate.writable.getWriter();
      writer.write(stored).catch(() => {});
      writer.close().catch(() => {});
      if (!unfilterPart(new Uint8Array(await new Response(inflate.readable).arrayBuffer()), part.inflated, into)) return false;
    } catch {
      return false;
    }
  }
  return part.hash === "" || (await hashOf(into)) === part.hash;
}

type Run = { data: Bytes[] | null; fail: number; fetched: number; status: number };

/** Fetches parts that follow one another in a file with one range (rangeAsk). Each comes back as stored, a view of the one answer. */
async function fetchRun(url: string, parts: readonly AssetPart[], signal: AbortSignal, join = false): Promise<Run> {
  const [delay = 0, rate = 0, loss = 0] = net;
  if (delay > 0) await wait(delay);
  if (Math.random() * 100 < loss) return { data: null, fail: FAIL_NET, fetched: 0, status: 0 };
  const from = parts[0]!.offset;
  const length = parts.reduce((sum, p) => sum + p.length, 0);
  const grouped = join && batches.on ? await batches.ask(url, from, length, signal) : null;
  if (signal.aborted) return { data: null, fail: FAIL_NET, fetched: 0, status: 0 };
  let data = grouped, status = 200;
  if (!data) {
    const res = await fetch(url, rangeAsk(from, length, signal));
    status = res.status;
    // A server that does not do ranges would send the whole file for each part.
    if (status === 416 || status === 200) {
      void res.body?.cancel().catch(() => {});
      return { data: null, fail: FAIL_RANGE, fetched: 0, status };
    }
    if (!res.ok) return { data: null, fail: FAIL_NET, fetched: 0, status };
    data = new Uint8Array(await res.arrayBuffer());
    if (status === 206 && data.length === length && protocol === "http/1.1" && res.headers.get(PART_HEADER) === "1") batches.offer(url);
  }
  if (rate > 0) await wait(data.length / rate);
  if (data.length !== length) return { data: null, fail: FAIL_NET, fetched: data.length, status };
  return { data: parts.map((p) => data.subarray(p.offset - from, p.offset - from + p.length)), fail: 0, fetched: data.length, status };
}

/**
 * Answers a request: each part from memory, else from the disk, else from the network, the parts still wanted that
 * follow one another fetched with one range. The network is asked before what was kept is opened, and every part is
 * opened and checked into the one answer before it is handed over.
 */
async function answer(a: Ask): Promise<void> {
  const begun = performance.now(), stop = new AbortController();
  under.set(a.slot, stop);
  const n = a.parts.length;
  const at = new Array<number>(n + 1);
  at[0] = 0;
  for (let k = 0; k < n; k++) {
    const part = a.parts[k]!;
    at[k + 1] = at[k]! + (part.picture ? part.picture.side ** 2 : part.inflated ?? part.length);
  }
  const data = new Uint8Array(at[n]!);
  const into = (k: number): Bytes => data.subarray(at[k]!, at[k + 1]!);
  const memory = a.fresh ? [] : a.parts.map((p) => fromMemory(p.hash));
  const stored = a.fresh ? new Array<Bytes | null>(n).fill(null) : await Promise.all(a.parts.map((p, k) => memory[k] ?? fromDisk(p.hash)));
  const toDecode = new Map<number, Bytes>();
  let cached = 0;
  /** Of `cached`, the bytes memory held. */
  let remembered = 0;
  let fetched = 0;
  let fail = 0;
  let status = 0;
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    stop.abort();
  }, TIMEOUT_MS);
  /** Fetches the parts not yet had, each run of them with one range, and opens each into the answer. */
  const network = async (have: readonly boolean[]): Promise<void> => {
    const runs: { k: number; got: Promise<Run> }[] = [];
    for (let k = 0; k < n; ) {
      if (have[k]) {
        k++;
        continue;
      }
      let end = k + 1;
      while (end < n && !have[end] && a.parts[end]!.offset === a.parts[end - 1]!.offset + a.parts[end - 1]!.length) end++;
      runs.push({ k, got: fetchRun(a.url, a.parts.slice(k, end), stop.signal, !a.fresh).catch(() => ({ data: null, fail: FAIL_NET, fetched: 0, status: 0 })) });
      k = end;
    }
    for (const run of runs) {
      const got = await run.got;
      fetched += got.fetched;
      totals.netBytes += got.fetched;
      if (fail !== 0) continue;
      fail = got.fail;
      status = got.status;
      for (let j = 0; got.data && j < got.data.length && fail === 0; j++) {
        const k = run.k + j;
        if (!(await open(got.data[j]!, a.parts[k]!, into(k)))) fail = FAIL_HASH;
        else {
          if (a.parts[k]!.picture) toDecode.set(k, got.data[j]!);
          totals.netParts++;
          keep(a.parts[k]!.hash, got.data[j]!);
          void toDisk(a.parts[k]!.hash, got.data[j]!);
        }
      }
    }
  };
  try {
    const first = network(stored.map((s) => s !== null));
    const good = stored.map((s) => s === null);
    for (let k = 0; k < n; k++) {
      const s = stored[k];
      if (!s) continue;
      good[k] = await open(s, a.parts[k]!, into(k));
      if (good[k] && a.parts[k]!.picture) toDecode.set(k, s);
      if (good[k] && memory[k]) {
        cached += s.length;
        remembered += s.length;
        totals.memoryParts++;
        totals.memoryBytes += s.length;
      } else if (good[k]) {
        cached += s.length;
        totals.diskParts++;
        totals.diskReadBytes += s.length;
        keep(a.parts[k]!.hash, s);
      } else {
        // Bytes kept that do not come back are no use, and are fetched afresh.
        unkeep(a.parts[k]!.hash);
        void dropFromDisk(a.parts[k]!.hash);
      }
    }
    await first;
    if (fail === 0 && good.some((g) => !g)) await network(good);
    clearTimeout(timer);
    if (fail === 0 && toDecode.size) {
      try {
        const pictures = await picturePool();
        await Promise.all(Array.from(toDecode, async ([k, bytes]) => {
          const picture = a.parts[k]!.picture!;
          const blocks = await pictures.decode(bytes, picture.side, picture.normal, a.priority, stop.signal);
          into(k).set(blocks);
        }));
      } catch (e) {
        if (e instanceof PictureError && e.kind === "codec" && !stop.signal.aborted && !picturesFailed) {
          picturesFailed = true;
          scope.postMessage({ picturesFailed: true });
        }
        stop.abort();
        fail = e instanceof PictureError && e.kind === "part" ? FAIL_PICTURE : FAIL_NET;
      }
    }
  } catch {
    fail = FAIL_NET;
  }
  clearTimeout(timer);
  // Cancelled: the page no longer wants it and must not be told of it.
  if (under.get(a.slot) !== stop) return;
  under.delete(a.slot);
  quiet();
  if (fail !== 0 && late) totals.timeouts++;
  const read = cached - remembered, took = performance.now() - begun;
  if (fail !== 0) scope.postMessage({ slot: a.slot, generation: a.generation, data: null, fail, fetched, cached, memory: remembered, disk: read, status, took });
  else scope.postMessage({ slot: a.slot, generation: a.generation, data, fail: 0, fetched, cached, memory: remembered, disk: read, took }, [data.buffer]);
}

scope.onmessage = (e) => {
  const m = e.data as { ask?: Ask; cancel?: number; net?: number[]; open?: { keep: number; touch: boolean }; fill?: KeepPart[]; keep?: { mode: number; reset: boolean }; clear?: boolean; limit?: number };
  if (m.net) net = m.net;
  if (m.open) openDisk(m.open.keep, m.open.touch);
  // The disk's limit follows the tier: parts past it go as the next ones are written, and a fill it stopped goes on.
  if (m.limit !== undefined) {
    diskLimit = m.limit;
    bulk.capped = false;
  }
  if (m.keep) {
    if (m.keep.reset) bulk.reset();
    bulk.setMode(m.keep.mode);
    // Resumed after the disk filled: it is tried again.
    if (m.keep.mode === KEEP_ON && off === "full" && home) {
      disk = home;
      off = "";
    }
  }
  if (m.fill) {
    totals.fillAsked += m.fill.length;
    bulk.name(m.fill);
    if (bulk.mode === KEEP_ON && m.fill.some(p => p.part.picture)) void picturePool().catch(() => {});
  }
  if (m.keep || m.fill || m.limit !== undefined) {
    void fill();
    report();
  }
  if (m.clear) void clear();
  if (m.cancel !== undefined) {
    under.get(m.cancel)?.abort();
    under.delete(m.cancel);
    quiet();
  }
  if (m.ask) void answer(m.ask);
};
