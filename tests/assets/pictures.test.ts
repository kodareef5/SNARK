import { expect, test } from "bun:test";
import { PictureError, PictureQueue, type PictureReply, type PictureWork } from "../../client/core/assets/pictures.ts";
import { joinPicture } from "../../shared/pack/picture.ts";

class Thread {
  work: PictureWork | null = null;
  ended = false;
  message: (event: { data: PictureReply }) => void = () => {};
  fail: () => void = () => {};

  addEventListener(type: "message", listener: (event: { data: PictureReply }) => void): void;
  addEventListener(type: "error" | "messageerror", listener: () => void): void;
  addEventListener(type: string, listener: (event: { data: PictureReply }) => void): void {
    if (type === "message") this.message = listener;
    if (type === "error") this.fail = listener as () => void;
  }
  postMessage(work: PictureWork, transfer: ArrayBuffer[]): void {
    this.work = structuredClone(work, { transfer });
  }
  finish(): void { this.message({ data: { blocks: new Uint8Array(this.work!.side ** 2) } }); }
  terminate(): void { this.ended = true; }
}
function setup(deadline?: (expire: () => void) => () => void) {
  const lanes: Thread[] = [];
  const queue = new PictureQueue(() => {
    const thread = new Thread();
    lanes.push(thread);
    return thread;
  }, deadline);
  const ask = (id: number, side = 4, priority = 0, signal = new AbortController().signal, normal = false) =>
    queue.decode(joinPicture(Uint8Array.of(id)), side, normal, priority, signal);
  return { queue, ask, lanes };
}

test("picture workers start on demand and take urgent jobs before older ones", async () => {
  const { ask, lanes } = setup();
  expect(lanes.length).toBe(0);
  const all = [ask(1), ask(2), ask(3), ask(4, 4, 9)];
  expect(lanes.length).toBe(2);
  lanes[0]!.finish();
  expect(lanes[0]!.work!.image[0]).toBe(4);
  lanes[1]!.finish();
  expect(lanes[1]!.work!.image[0]).toBe(3);
  lanes.forEach(l => l.finish());
  expect((await Promise.all(all)).map(b => b.length)).toEqual([16, 16, 16, 16]);
});

test("decoded normal and alpha planes count towards the workers' pixel budget", async () => {
  const { queue, ask, lanes } = setup();
  const normal = ask(1, 2048, 0, new AbortController().signal, true);
  const alpha = queue.decode(joinPicture(Uint8Array.of(2), Uint8Array.of(9)), 4096, false, 9, new AbortController().signal);
  const small = ask(3);
  expect(lanes.length).toBe(1);
  lanes[0]!.finish();
  expect(lanes[0]!.work!.alpha?.[0]).toBe(9);
  expect(lanes.length).toBe(1);
  lanes[0]!.finish();
  expect(lanes[0]!.work!.image[0]).toBe(3);
  lanes[0]!.finish();
  await Promise.all([normal, alpha, small]);
});

test("transferring a picture leaves its cached range and neighbours intact", async () => {
  const { queue, lanes } = setup();
  const stored = Uint8Array.of(17, 2, 0, 0, 0, 12, 19, 23, 42);
  const answer = queue.decode(stored.subarray(1, 8), 4, false, 1, new AbortController().signal);
  const { image, alpha } = lanes[0]!.work!;
  expect([...image]).toEqual([12, 19]);
  expect([...alpha!]).toEqual([23]);
  expect([...stored]).toEqual([17, 2, 0, 0, 0, 12, 19, 23, 42]);
  lanes[0]!.finish();
  await answer;
});

test("a cancelled decode keeps its worker and pixel reservation until it replies", async () => {
  const { ask, lanes } = setup();
  const first = new AbortController(), queued = new AbortController();
  const stopped = ask(1, 2048, 0, first.signal, true);
  const never = ask(2, 2048, 0, queued.signal);
  const next = ask(3);
  const cancelled = Promise.allSettled([stopped, never]);
  queued.abort();
  first.abort();
  expect(lanes[0]!.ended).toBe(false);
  expect(lanes).toHaveLength(1);
  expect(lanes[0]!.work!.image[0]).toBe(1);
  lanes[0]!.finish();
  expect(lanes[0]!.work!.image[0]).toBe(3);
  lanes[0]!.finish();
  for (const result of await cancelled) {
    expect(result.status).toBe("rejected");
    if (result.status === "rejected") expect(result.reason.message).toContain("cancelled");
  }
  expect((await next).length).toBe(16);
});

test("a failed worker retries the same bytes once on a fresh worker", async () => {
  const { ask, lanes } = setup();
  const retried = ask(1, 2048, 0, new AbortController().signal, true), next = ask(2);
  lanes[0]!.fail();
  expect(lanes[0]!.ended).toBe(true);
  expect(lanes[1]!.work).toMatchObject({ image: Uint8Array.of(1), retry: true });
  lanes[0]!.finish();
  lanes[1]!.finish();
  expect(lanes[1]!.work!.image[0]).toBe(2);
  lanes[1]!.finish();
  expect((await retried).length).toBe(2048 ** 2);
  expect((await next).length).toBe(16);
});

test("only an explicit negative codec probe on the fresh worker means fallback", async () => {
  for (const kind of ["part", "codec", "crash", "timeout"] as const) {
    const timers = new Set<() => void>();
    const { ask, lanes } = setup(expire => { timers.add(expire); return () => { timers.delete(expire); }; });
    const answer = ask(1).catch((e: Error) => e);
    lanes[0]!.message({ data: { error: "bad step", unsupported: true } });
    expect(lanes[1]!.work!.retry).toBe(true);
    if (kind === "crash") lanes[1]!.fail();
    else if (kind === "timeout") for (const expire of [...timers]) expire();
    else lanes[1]!.message({ data: { error: "bad step", unsupported: kind === "codec" } });
    const error = await answer;
    expect(error).toBeInstanceOf(Error);
    expect(error instanceof PictureError ? error.kind : "worker").toBe(kind === "part" || kind === "codec" ? kind : "worker");
    expect(lanes).toHaveLength(2);
    expect(timers.size).toBe(0);
  }
});

test("bad input and replies reject without occupying a worker", async () => {
  const { queue, ask, lanes } = setup();
  const signal = new AbortController().signal;
  await expect(queue.decode(new Uint8Array(4), 4, false, 0, signal)).rejects.toThrow();
  await expect(ask(1, 5)).rejects.toThrow("side");
  expect(lanes).toHaveLength(0);
  const failed = ask(2), next = ask(3, 2048, 0, signal, true);
  lanes[0]!.message({ data: { blocks: new Uint8Array(2) } });
  lanes[1]!.message({ data: { blocks: new Uint8Array(2) } });
  lanes[2]!.finish();
  await expect(failed).rejects.toThrow("block count");
  expect((await next).length).toBe(2048 ** 2);
});
