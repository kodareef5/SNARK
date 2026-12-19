// A few small runs of one file may share an HTTP/1 round trip. A null result falls back to the ordinary range.
import { PART_HEADER, PART_QUERY, RANGE_ASSET, RANGE_BYTES, RANGES_PER_GET } from "../../../shared/pack/ranges.ts";
import { FAIL_NET, FAIL_RANGE, rangeAsk } from "./port.ts";

type Bytes = Uint8Array<ArrayBuffer>;
interface Stop {
  readonly aborted: boolean;
  addEventListener(event: "abort", listener: () => void): void;
  removeEventListener(event: "abort", listener: () => void): void;
}
interface Job {
  from: number;
  length: number;
  signal: Stop;
  done: (bytes: Bytes | null) => void;
}
interface Port<Signal extends Stop> {
  defer(go: () => void): void;
  stop(): { signal: Signal; abort(): void };
  get(url: string, init: ReturnType<typeof rangeAsk<Signal>>): Promise<{
    status: number;
    headers: { get(name: string): string | null };
    body: { cancel(): Promise<void> } | null;
    arrayBuffer(): Promise<ArrayBuffer>;
  }>;
  changed(): void;
}

export class PartBatches<Signal extends Stop> {
  private readonly port: Port<Signal>;
  private readonly waiting = new Map<string, Job[]>();
  private readonly supported = new Set<string>();
  private readonly refused = new Set<string>();

  constructor(port: Port<Signal>) {
    this.port = port;
  }

  get on(): boolean {
    return this.supported.size > 0;
  }

  offer(url: string): void {
    if (!RANGE_ASSET.test(url) || this.refused.has(url)) return;
    const active = this.on;
    this.supported.add(url);
    if (!active) this.port.changed();
  }

  ask(url: string, from: number, length: number, signal: Signal): Promise<Bytes | null> | null {
    // Sounds share the worker but their file has no small-range route.
    if (!this.on || !RANGE_ASSET.test(url) || this.refused.has(url) || length > RANGE_BYTES || length <= 0 || signal.aborted) return null;
    const jobs = this.waiting.get(url) ?? [];
    if (!jobs.length) {
      this.waiting.set(url, jobs);
      this.port.defer(() => {
        this.waiting.delete(url);
        const live = jobs.filter((j) => {
          if (j.signal.aborted) j.done(null);
          return !j.signal.aborted;
        });
        for (let k = 0; k < live.length; k += RANGES_PER_GET) void this.send(url, live.slice(k, k + RANGES_PER_GET));
      });
    }
    return new Promise((done) => jobs.push({ from, length, signal, done }));
  }

  private async send(url: string, jobs: Job[]): Promise<void> {
    if (!this.on || this.refused.has(url) || jobs.length < 2) return jobs.forEach((j) => j.done(null));
    const stop = this.port.stop();
    const cancel = () => { if (jobs.every((j) => j.signal.aborted)) stop.abort(); };
    for (const j of jobs) j.signal.addEventListener("abort", cancel);
    let data: Bytes | null = null;
    try {
      const list = jobs.map((j) => `${j.from}:${j.length}`).join(",");
      const size = jobs.reduce((sum, j) => sum + j.length, 0);
      // A proxy that drops the query must send at most the first range.
      const res = await this.port.get(url + PART_QUERY + list, rangeAsk(jobs[0]!.from, jobs[0]!.length, stop.signal));
      if (res.status === 200 && res.headers.get(PART_HEADER) === "joined" && Number(res.headers.get("content-length")) === size) {
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (bytes.length === size) data = bytes;
      } else void res.body?.cancel().catch(() => {});
    } catch {
      // Fall back to single ranges, which have their own retries.
    } finally {
      if (data) this.offer(url);
      else if (!stop.signal.aborted) {
        this.refused.add(url);
        if (this.supported.delete(url) && !this.on) this.port.changed();
      }
      let at = 0;
      for (const j of jobs) {
        j.signal.removeEventListener("abort", cancel);
        j.done(data && !j.signal.aborted ? data.slice(at, at + j.length) : null);
        at += j.length;
      }
    }
  }
}

// A title texture can exceed the transfer allowance. Fetch its ranges in order so leaving stops the next range.
export async function fetchRange<Signal extends Stop>(url: string, from: number, length: number, signal: Signal, limit: number, get: Port<Signal>["get"]) {
  const joined = length > limit ? new Uint8Array(length) : null;
  let fetched = 0;
  for (;;) {
    const size = Math.min(limit, length - fetched);
    if (signal.aborted || size <= 0) return { data: null, fail: FAIL_NET, fetched, status: 0 };
    const res = await get(url, rangeAsk(from + fetched, size, signal));
    const { status } = res;
    if (status !== 206) {
      void res.body?.cancel().catch(() => {});
      return { data: null, fail: status === 416 || status === 200 ? FAIL_RANGE : FAIL_NET, fetched, status };
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length !== size) return { data: null, fail: FAIL_NET, fetched: fetched + bytes.length, status };
    joined?.set(bytes, fetched);
    fetched += size;
    if (fetched === length) return { data: joined ?? bytes, fail: 0, fetched, status, offer: res.headers.get(PART_HEADER) === "1" };
  }
}
