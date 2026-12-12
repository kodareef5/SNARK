import { expect, test } from "bun:test";
import { constrainedConnection, guessTime, startupBudget, StartupQueue, survivorPreview, warmBudget, type ConnectionHint } from "../../client/core/startup-budget.ts";

const file = (url: string, rank = 0, wireLimit = 24, decodedLimit = 64) => ({ url, rank, wireLimit, decodedLimit, keep: true });
const signal = () => new AbortController().signal;
const tick = () => new Promise<void>((done) => setTimeout(done, 0));
const small = () => new Response("cached", { headers: { "content-length": "6" } });
const makeQueue = (fetch: (url: string, stop: AbortSignal) => Promise<Response>, bytes = 100, lanes = 2) =>
  new StartupQueue({ fetch, stop: () => new AbortController() }, bytes, lanes);

test("a constrained connection spends no speculative startup bytes", () => {
  for (const hint of [{ saveData: true }, { effectiveType: "3g" }, { downlink: 0.8 }, { rtt: 400 }]) {
    expect(constrainedConnection(hint)).toBe(true);
    expect(startupBudget(hint)).toBe(0);
  }
  expect(startupBudget()).toBe(3 * 1024 * 1024);
  expect(startupBudget({ effectiveType: "4g", downlink: 10 })).toBe(4 * 1024 * 1024);
});

test("a survivor preview needs consent on a slow link and a visible tab", () => {
  const hints = [{ saveData: true }, { effectiveType: "3g" }];
  for (const hint of hints) {
    expect(survivorPreview(hint, false, false)).toBe(false);
    expect(survivorPreview(hint, false, true)).toBe(true);
    expect(survivorPreview(hint, true, true)).toBe(false);
  }
  expect(survivorPreview(undefined, false, false)).toBe(true);
  expect(survivorPreview(undefined, true, false)).toBe(false);
});

test("the creator waits for a preview request on every connection", () => {
  for (const hint of [undefined, { downlink: 10 }, { saveData: true }]) {
    expect(survivorPreview(hint, false, false, true)).toBe(false);
    expect(survivorPreview(hint, false, true, true)).toBe(true);
    expect(survivorPreview(hint, true, true, true)).toBe(false);
  }
});

test("a fast title can fetch scripts alongside the head and landmarks", async () => {
  const pending: string[] = [];
  const queue = new StartupQueue<AbortSignal>({
    fetch: (url, stop) => new Promise((_, reject) => {
      pending.push(url);
      stop.addEventListener("abort", () => reject(stop.reason), { once: true });
    }),
    stop: () => new AbortController(),
  }, startupBudget({ downlink: 10 }));
  const asks = ["/main", "/page", "/head", "/land", "/ground"].map((url) => queue.ask(file(url), signal()));
  await tick();
  expect(pending).toEqual(["/main", "/page", "/head", "/land"]);
  queue.close();
  await Promise.all(asks);
});

test("first-frame work takes priority and duplicate callers share one transfer", async () => {
  const pending: { url: string; done: (response: Response) => void }[] = [];
  const queue = makeQueue((url) => new Promise((done) => pending.push({ url, done })));
  const ground = queue.ask(file("/ground", 1), signal());
  const head = queue.ask(file("/head", 3), signal());
  const boot = queue.ask(file("/boot", 2), signal());
  const same = queue.ask(file("/head", 3), signal());
  await tick();
  expect(pending.map((p) => p.url)).toEqual(["/head", "/boot"]);
  pending[0]!.done(small());
  expect(await same).toEqual(await head);
  await tick();
  expect(pending.map((p) => p.url)).toEqual(["/head", "/boot", "/ground"]);
  pending[1]!.done(small());
  pending[2]!.done(small());
  expect((await boot)?.bytes).toBe(6);
  expect((await ground)?.bytes).toBe(6);
  expect(await queue.ask(file("/head"), signal())).toEqual(await head);
  expect(pending).toHaveLength(3);
});

test("small jobs wait behind higher priority work that needs a reservation", async () => {
  const pending: { url: string; done: (response: Response) => void }[] = [];
  const queue = makeQueue((url) => new Promise((done) => pending.push({ url, done })));
  const active = queue.ask(file("/boot", 3, 60), signal());
  await tick();
  const large = queue.ask(file("/land", 2, 64), signal());
  const smallJob = queue.ask(file("/ground", 1, 16), signal());
  await tick();
  expect(pending.map((p) => p.url)).toEqual(["/boot"]);
  pending[0]!.done(small());
  await active;
  await tick();
  expect(pending.map((p) => p.url)).toEqual(["/boot", "/land", "/ground"]);
  pending[1]!.done(small());
  pending[2]!.done(small());
  expect((await large)?.bytes).toBe(6);
  expect((await smallJob)?.bytes).toBe(6);
});

test("canceling one caller keeps a shared request until its last caller leaves", async () => {
  let network: AbortSignal | null = null;
  const queue = makeQueue((_url, passed) => {
    network = passed;
    return new Promise((_done, reject) => passed.addEventListener("abort", () => reject(passed.reason), { once: true }));
  });
  const a = new AbortController(), b = new AbortController();
  const first = queue.ask(file("/head"), a.signal);
  const second = queue.ask(file("/head"), b.signal);
  await tick();
  a.abort();
  expect(await first).toBeNull();
  expect(network).toMatchObject({ aborted: false });
  b.abort();
  expect(await second).toBeNull();
  expect(network).toMatchObject({ aborted: true });
  queue.close();
  expect(await queue.ask(file("/boot"), signal())).toBeNull();
});

test("the transfer budget uses encoded bytes and caps unknown-length bodies", async () => {
  const requests: string[] = [];
  const bytes = 20;
  const queue = makeQueue(async (url) => {
    requests.push(url);
    if (url === "/compressed") return new Response("ab".repeat(15), { headers: { "content-length": "8", "content-encoding": "br" } });
    if (url === "/unknown") return new Response("ab".repeat(20));
    return small();
  }, bytes, 1);
  expect((await queue.ask(file("/compressed", 1, 12), signal()))?.data?.length).toBe(30);
  expect(await queue.ask(file("/unknown", 1, 12), signal())).toBeNull();
  expect(await queue.ask(file("/unfunded", 1, 12), signal())).toBeNull();
  expect(requests).toEqual(["/compressed", "/unknown"]);
});

test("partial responses never populate whole-file warmups", async () => {
  const calls: string[] = [];
  const queue = makeQueue(async (url) => {
    calls.push(url);
    return calls.length === 1 ? new Response("partial", { status: 206 }) : small();
  });
  expect(await queue.ask(file("/whole"), signal())).toBeNull();
  expect((await queue.ask(file("/whole"), signal()))?.bytes).toBe(6);
  expect(calls).toEqual(["/whole", "/whole"]);
});

test("an owed file runs on a spent budget, costs it nothing and jumps a waiting guess", async () => {
  const pending: { url: string; owed: boolean; done: (response: Response) => void }[] = [];
  const queue = new StartupQueue({ fetch: (url, _stop, owed) => new Promise((done) => pending.push({ url, owed, done })), stop: () => new AbortController() }, 30, 2);
  const running = queue.ask(file("/boot", 9, 24), signal());
  await tick();
  const guess = queue.ask(file("/ground", 8, 24), signal());
  const owed = queue.ask({ ...file("/page", 1, 24), owed: true }, signal());
  await tick();
  expect(pending.map((p) => [p.url, p.owed])).toEqual([["/boot", false], ["/page", true]]);
  pending[1]!.done(small());
  expect((await owed)?.bytes).toBe(6);
  pending[0]!.done(small());
  await running;
  await tick();
  // The guess comes once the boot pack gives back what it did not spend; the owed file took none of it.
  expect(pending.map((p) => p.url)).toEqual(["/boot", "/page", "/ground"]);
  pending[2]!.done(small());
  expect((await guess)?.bytes).toBe(6);
});

test("a guess asked again as owed before it starts is fetched though nothing is left", async () => {
  const asked: [string, boolean][] = [];
  const queue = new StartupQueue({ fetch: async (url, _stop, owed) => (asked.push([url, owed]), small()), stop: () => new AbortController() }, 0, 2);
  const guess = queue.ask(file("/land"), signal());
  const chosen = queue.ask({ ...file("/land"), owed: true }, signal());
  expect((await guess)?.bytes).toBe(6);
  expect(await chosen).toEqual(await guess);
  expect(asked).toEqual([["/land", true]]);
  expect(await queue.ask(file("/ground"), signal())).toBeNull();
});

test("a file not kept is drained whole while the page would read its stream slowly", async () => {
  // A busy title reads a stream slowly and the browser holds the transfer meanwhile; its clock then cancelled land.
  const stalled = { cancel: async () => {}, getReader: () => ({ read: () => new Promise<never>(() => {}), cancel: async () => {} }) };
  const reply = { status: 200, headers: new Headers({ "content-length": "40" }), body: stalled, blob: async () => ({ size: 900 }) };
  const queue = new StartupQueue({ fetch: async () => reply, stop: () => new AbortController() }, 100, 1);
  const land = queue.ask({ url: "/land", rank: 1, wireLimit: 64, decodedLimit: 900 }, signal());
  expect(await Promise.race([land, new Promise((done) => setTimeout(() => done("stalled"), 50))])).toEqual({ bytes: 40, data: null });
  expect(await queue.ask({ url: "/big", rank: 1, wireLimit: 64, decodedLimit: 899 }, signal())).toBeNull();
});

test("a running file's length frees what it reserved past it for the files behind", async () => {
  const pending: string[] = [];
  let send: ((bytes: Uint8Array) => void) | null = null;
  const queue = makeQueue(async (url) => {
    pending.push(url);
    if (url !== "/land") return small();
    return new Response(new ReadableStream({ start: (c) => void (send = (bytes) => (c.enqueue(bytes), c.close())) }), { headers: { "content-length": "40" } });
  });
  const land = queue.ask(file("/land", 2, 90), signal());
  const content = queue.ask(file("/content", 1, 30), signal());
  await tick();
  // Land's body is still coming; the content fits in what land's head gave back.
  expect(pending).toEqual(["/land", "/content"]);
  expect((await content)?.bytes).toBe(6);
  send!(new Uint8Array(40));
  expect((await land)?.bytes).toBe(40);
});

test("a guess has time for its body at the slowest link it runs on", () => {
  expect(guessTime(0)).toBe(8000);
  const land = 1_542_856;
  expect(guessTime(land)).toBeGreaterThan(8000 + land / 187.5);
});

const BASE = "http://world.test/miami/";

/**
 * A world's files as its server answers them, and a warm-up for it with the budget a link gives: what it fetched, and
 * whether each would outlive the page. Null where the link warms nothing.
 */
async function warmupFor(hint: ConnectionHint, chosen: boolean) {
  const { flatMap } = await import("../fixtures/map.ts");
  const { partsOf, writeMap } = await import("../../shared/world/mapfile.ts");
  const { WorldWarmup } = await import("../../client/core/world-warmup.ts");
  const defs = [{ type: "structure", class: "static", id: "hut:wall", mesh: "box", color: 5, half: [2, 2, 0.2], hp: 50 }] as never;
  const parts = partsOf(writeMap(flatMap(4, { content: { landmarks: [{ name: "hut", x: 64, y: 40, z: 64, yaw: 0 }], defs } })));
  const text = (o: unknown) => new TextEncoder().encode(JSON.stringify(o));
  const game = ["main.js", "page.js", "assets/manifest.json", "reaction-late.js", "assets-worker.js", "assets/hud.0123456789abcdef.webp", "assets/hud-font-latin.0123456789abcdef.woff2", "../outside.js", ".hidden"];
  const files = new Map<string, Uint8Array>([
    ["map.json", text({ head: `map/${parts[0]!.name}` })],
    ["entry-media.json", text({ boot: "assets/core.boot.0123456789abcdef.snpk", content: "assets/content.0123456789abcdef.json", sky: "assets/sky.0123456789abcdef.bin", game })],
    ["assets/landmarks/hut.json", text({ boot: 0, files: [{ name: "hut.boot.0123456789abcdef.snpk" }] })],
    ...parts.map((p) => [`map/${p.name}`, p.bytes] as [string, Uint8Array]),
  ]);
  const fetched: [string, boolean][] = [];
  const budget = warmBudget(hint, chosen, false);
  const queue = budget === null ? null : new StartupQueue({
    fetch: async (url: string, _stop: AbortSignal, owed: boolean) => {
      const path = url.slice(BASE.length);
      fetched.push([path, owed]);
      const bytes = files.get(path) ?? new Uint8Array(100);
      return new Response(bytes, { headers: { "content-length": String(bytes.length) } });
    },
    stop: () => new AbortController(),
  }, budget);
  const warmup = queue ? new WorldWarmup(BASE, queue) : null;
  if (warmup) warmup.chosen = chosen;
  return { warmup, fetched, parts };
}

test("a slow link spends nothing on the title's guess and fetches a chosen world's first frame", async () => {
  expect((await warmupFor({ effectiveType: "3g" }, false)).warmup).toBeNull();
  const { warmup, fetched, parts } = await warmupFor({ effectiveType: "3g" }, true);
  await Promise.all([warmup!.launch(signal()), warmup!.spawn(64, 64, signal())]);
  const got = new Map(fetched);
  for (const path of ["map.json", "entry-media.json", "main.js", "page.js", "assets/manifest.json", "reaction-late.js", "assets-worker.js",
    "assets/hud.0123456789abcdef.webp", "assets/hud-font-latin.0123456789abcdef.woff2", "assets/core.boot.0123456789abcdef.snpk",
    "assets/content.0123456789abcdef.json", "assets/sky.0123456789abcdef.bin", `map/${parts[0]!.name}`,
    `map/${parts.find((p) => p.part?.kind === "land")!.name}`, "assets/landmarks/hut.json",
    "assets/landmarks/hut.boot.0123456789abcdef.snpk"]) expect([path, got.get(path)]).toEqual([path, true]);
  expect(fetched.filter(([p]) => /^map\/(?:ground|overview)/.test(p))).toEqual([]);
  expect(fetched.filter(([p]) => p.includes(".."))).toEqual([]);
  expect(got.has(".hidden")).toBe(false);
});

test("data saver warms nothing, chosen or not", () => {
  expect(warmBudget({ saveData: true }, true, false)).toBeNull();
  expect(warmBudget({ saveData: true }, false, false)).toBeNull();
  expect(warmBudget(undefined, false, true)).toBeNull();
  expect(warmBudget({ effectiveType: "3g" }, true, true)).toBe(0);
});

test("the title's guess asks for the game page's script before the boot pack and owes nothing", async () => {
  const { warmup, fetched } = await warmupFor({ effectiveType: "4g", downlink: 10 }, false);
  await warmup!.launch(signal());
  const order = fetched.map(([p]) => p);
  expect(order.indexOf("page.js")).toBeGreaterThan(-1);
  expect(order.indexOf("page.js")).toBeLessThan(order.indexOf("assets/core.boot.0123456789abcdef.snpk"));
  expect(fetched.every(([, owed]) => !owed)).toBe(true);
});

test("the build lists the game page's script, curves, worker and HUD files for the title to warm", async () => {
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { gameFiles } = await import("../../tools/build-entry.ts");
  const dir = mkdtempSync(join(tmpdir(), "snark-game-files-"));
  try {
    mkdirSync(join(dir, "assets"));
    const html = '<link rel="modulepreload" href="main.js">\n<link rel="modulepreload" href="page.js">\n<link rel="preload" href="assets/hud-font-latin.0123456789abcdef.woff2" as="font" type="font/woff2" crossorigin>\n<link rel="preload" href="assets/hud.0123456789abcdef.webp" as="image">';
    const files: Record<string, string> = { "index.html": html, "main.js": "", "page.js": "", "assets/manifest.json": "{}", "assets-worker.js": "",
      "reaction-late.js": 'import{$a as a}from"./page.js";import{b}from"./chunk-b.js";', "chunk-b.js": 'import"./chunk-c.js";', "chunk-c.js": "",
      "assets/hud.0123456789abcdef.webp": "", "assets/hud-font-latin.0123456789abcdef.woff2": "" };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    expect(gameFiles(dir)).toEqual(["main.js", "page.js", "assets/manifest.json", "reaction-late.js", "chunk-b.js", "chunk-c.js", "assets-worker.js",
      "assets/hud-font-latin.0123456789abcdef.woff2", "assets/hud.0123456789abcdef.webp"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
