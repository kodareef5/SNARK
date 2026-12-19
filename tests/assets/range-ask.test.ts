// The asset worker's ranges go past the browser's cache: Chrome sends the ranges of one file that go through its cache
// one at a time, and every texture is a range of one file and every mesh level of another (client/core/assets/port.ts).

import { expect, test } from "bun:test";
import { fetchRange, PartBatches } from "../../client/core/assets/part-batches.ts";
import { RANGE_BYTES } from "../../shared/pack/ranges.ts";
import { FAIL_NET, FAIL_RANGE, rangeAsk } from "../../client/core/assets/port.ts";

const X = "core.mesh.0123456789abcdef.snpt", Y = "core.tex.bc.9876543210abcdef.sntx";

test("a part is asked for by one range of its bytes, past the browser's cache", () => {
  const ask = rangeAsk(4096, 65536, new AbortController().signal);
  expect([ask.cache, ask.headers]).toEqual(["no-store", { range: "bytes=4096-69631" }]);
});

test("title ranges arrive in order and assemble before a part is decoded", async () => {
  for (const limit of [3, Infinity]) {
    const ranges: string[] = [];
    let next = 0;
    const result = await fetchRange(X, 20, 7, new AbortController().signal, limit, async (_, init) => {
      ranges.push(init.headers.range);
      return new Response(Uint8Array.from({ length: Math.min(7 - next, limit) }, () => next++), { status: 206 });
    });
    expect(ranges).toEqual(limit === 3 ? ["bytes=20-22", "bytes=23-25", "bytes=26-26"] : ["bytes=20-26"]);
    expect(result.data).toEqual(Uint8Array.of(0, 1, 2, 3, 4, 5, 6));
    expect(result.fetched).toBe(7);
  }
});

test("cancellation, a short reply or a whole file stops the next title range", async () => {
  for (const reason of ["abort", "short", "whole"]) {
    const stop = new AbortController();
    let calls = 0;
    const result = await fetchRange(Y, 20, 9, stop.signal, 3, async () => {
      calls++;
      if (reason === "abort") stop.abort();
      return new Response(new Uint8Array(reason === "short" ? 2 : 3), { status: reason === "whole" ? 200 : 206 });
    });
    expect([calls, result.data, result.fail]).toEqual([1, null, reason === "whole" ? FAIL_RANGE : FAIL_NET]);
  }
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
  expect(queue.ask(X, 1, 2, live)).toBeNull();
  queue.offer(X);
  const gone = new AbortController();
  const lost = queue.ask(X, 0, 2, gone.signal);
  const a = queue.ask(X, 3, 2, live), b = queue.ask(X, 100, 4, live);
  const other = queue.ask(Y, 10, 2, live);
  gone.abort();
  expect(await Promise.all([lost, a, b, other])).toEqual([null, bytes.slice(0, 2), bytes.slice(2), null]);
  expect(requests).toEqual([X + "?snark-parts=3:2,100:4"]);
  expect(changes).toEqual([true]);
  expect(queue.ask(X, 0, RANGE_BYTES + 1, live)).toBeNull();
});

test("a short or unsupported answer goes back to ordinary ranges", async () => {
  const signal = new AbortController().signal;
  for (const status of [200, 206, 404]) {
    const queue = new PartBatches<AbortSignal>({
      stop: () => new AbortController(), defer: queueMicrotask, changed() {},
      get: async () => new Response("short", { status, headers: { "snark-parts": "joined", "content-length": "8" } }),
    });
    queue.offer(X);
    expect(await Promise.all([queue.ask(X, 0, 4, signal), queue.ask(X, 9, 4, signal)])).toEqual([null, null]);
    queue.offer(X);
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
    queue.offer(X);
    const replies = await Promise.all([queue.ask(X, 0, 2, a.signal), queue.ask(X, 4, 2, b.signal)]);
    expect(replies).toEqual([null, both ? null : Uint8Array.of(99, 100)]);
    expect(queue.on).toBe(true);
  }
});

test("sound runs bypass the batcher and a refusal affects only its own file", async () => {
  const urls: string[] = [];
  const queue = new PartBatches<AbortSignal>({
    stop: () => new AbortController(), defer: queueMicrotask, changed() {},
    get: async (url) => {
      urls.push(url);
      if (url.startsWith(X)) return new Response(null, { status: 400 });
      return new Response("abcd", { headers: { "snark-parts": "joined", "content-length": "4" } });
    },
  });
  queue.offer(X);
  queue.offer(Y);
  const live = new AbortController().signal;
  const pair = (url: string) => Promise.all([queue.ask(url, 1, 2, live), queue.ask(url, 5, 2, live)]);
  expect(await pair("core.0123456789abcdef.snsd")).toEqual([null, null]);
  expect(urls.length).toBe(0);
  expect(await pair(X)).toEqual([null, null]);
  expect(queue.on).toBe(true);
  expect(await pair(X)).toEqual([null, null]);
  expect(await pair(Y)).toEqual([Uint8Array.of(97, 98), Uint8Array.of(99, 100)]);
  expect(urls.length).toBe(2);
});
