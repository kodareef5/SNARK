// The asset worker's ranges go past the browser's cache: Chrome sends the ranges of one file that go through its cache
// one at a time, and every texture is a range of one file and every mesh level of another (client/core/assets/port.ts).

import { expect, test } from "bun:test";
import { PartBatches } from "../../client/core/assets/part-batches.ts";
import { RANGE_BYTES } from "../../shared/pack/ranges.ts";
import { rangeAsk } from "../../client/core/assets/port.ts";

test("a part is asked for by one range of its bytes, past the browser's cache", () => {
  const ask = rangeAsk(4096, 65536, new AbortController().signal);
  expect([ask.cache, ask.headers]).toEqual(["no-store", { range: "bytes=4096-69631" }]);
});

test("small runs share one round trip per file only after an offer", async () => {
  const requests: string[] = [], changes: boolean[] = [];
  const bytes = Uint8Array.of(0, 1, 2, 3, 4, 5);
  const queue: PartBatches<AbortSignal> = new PartBatches({
    stop: () => new AbortController(),
    defer: queueMicrotask,
    changed: () => changes.push(queue.on),
    get: async (url, init) => {
      requests.push(url);
      expect(init.cache).toBe("no-store");
      expect(init.headers.range).toBe("bytes=3-4");
      return new Response(bytes, { headers: { "snark-parts": "joined", "content-length": "6" } });
    },
  });
  const live = new AbortController().signal;
  expect(queue.ask("x", 1, 2, live)).toBeNull();
  queue.offer();
  const gone = new AbortController();
  const lost = queue.ask("x", 0, 2, gone.signal);
  const a = queue.ask("x", 3, 2, live), b = queue.ask("x", 100, 4, live);
  const other = queue.ask("y", 10, 2, live);
  gone.abort();
  expect(await Promise.all([lost, a, b, other])).toEqual([null, bytes.slice(0, 2), bytes.slice(2), null]);
  expect(requests).toEqual(["x?snark-parts=3:2,100:4"]);
  expect(changes).toEqual([true]);
  expect(queue.ask("x", 0, RANGE_BYTES + 1, live)).toBeNull();
});

test("a short or unsupported answer goes back to ordinary ranges", async () => {
  const signal = new AbortController().signal;
  for (const status of [200, 206, 404]) {
    const queue = new PartBatches<AbortSignal>({
      stop: () => new AbortController(), defer: queueMicrotask, changed() {},
      get: async () => new Response("short", { status, headers: { "snark-parts": "joined", "content-length": "8" } }),
    });
    queue.offer();
    expect(await Promise.all([queue.ask("x", 0, 4, signal), queue.ask("x", 9, 4, signal)])).toEqual([null, null]);
    queue.offer();
    expect(queue.on).toBe(false);
  }
});

test("only the last cancellation stops a shared transfer", async () => {
  for (const both of [false, true]) {
    const a = new AbortController(), b = new AbortController();
    const queue = new PartBatches<AbortSignal>({
      stop: () => new AbortController(), defer: queueMicrotask, changed() {},
      get: async (_, init) => {
        a.abort();
        expect(init.signal.aborted).toBe(false);
        if (both) b.abort();
        expect(init.signal.aborted).toBe(both);
        if (init.signal.aborted) throw new Error("Cancelled");
        return new Response("abcd", { headers: { "snark-parts": "joined", "content-length": "4" } });
      },
    });
    queue.offer();
    const replies = await Promise.all([queue.ask("x", 0, 2, a.signal), queue.ask("x", 4, 2, b.signal)]);
    expect(replies).toEqual([null, both ? null : Uint8Array.of(99, 100)]);
    expect(queue.on).toBe(true);
  }
});
