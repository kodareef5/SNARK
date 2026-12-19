// The client's files over HTTP: a range of one, the whole of one, and one that has not changed.
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { brotliCompressSync, brotliDecompressSync } from "node:zlib";
import { PartBatches } from "../../client/core/assets/part-batches.ts";
import { RANGES_PER_GET } from "../../shared/pack/ranges.ts";
import { fixedFiles, serveFile } from "../../server/files.ts";

const dir = mkdtempSync(join(tmpdir(), "snark-files-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const bytes = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);
writeFileSync(join(dir, "core.mesh.0123456789abcdef.snpk"), bytes);
writeFileSync(join(dir, "manifest.json"), '{"version":1}');
writeFileSync(join(dir, "manifest.json.br"), brotliCompressSync('{"version":1}'));
writeFileSync(join(dir, "index.html"), "<p>hello</p>");

const get = (path: string, headers: Record<string, string> = {}): Promise<Response> => serveFile(dir, new Request(`http://localhost${path}`, { headers }));
const body = async (r: Response): Promise<Uint8Array> => new Uint8Array(await r.arrayBuffer());

test("the browser receives the touch sheet as an SVG image", async () => {
  writeFileSync(join(dir, "touch.svg"), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const result = await get("/touch.svg");
  expect(result.headers.get("content-type")).toBe("image/svg+xml");
});

test("a range of a file is answered with those bytes, and a range the file does not have is refused", async () => {
  const part = await get("/core.mesh.0123456789abcdef.snpk", { range: "bytes=100-299" });
  expect([part.status, part.headers.get("content-range"), part.headers.get("content-length"), part.headers.get("content-encoding")]).toEqual([206, "bytes 100-299/1000", "200", null]);
  expect(await body(part)).toEqual(bytes.subarray(100, 300));
  // A range that runs off the end is cut to what there is. One to the end has no second number.
  const tail = await get("/core.mesh.0123456789abcdef.snpk", { range: "bytes=900-1500" });
  expect([tail.status, tail.headers.get("content-range"), (await body(tail)).length]).toEqual([206, "bytes 900-999/1000", 100]);
  expect((await get("/core.mesh.0123456789abcdef.snpk", { range: "bytes=990-" })).headers.get("content-range")).toBe("bytes 990-999/1000");
  const past = await get("/core.mesh.0123456789abcdef.snpk", { range: "bytes=1000-1099" });
  expect([past.status, past.headers.get("content-range")]).toEqual([416, "bytes */1000"]);
  // Several ranges at once are not done: the whole file comes.
  const several = await get("/core.mesh.0123456789abcdef.snpk", { range: "bytes=0-1,5-6" });
  expect([several.status, (await body(several)).length]).toEqual([200, 1000]);
});

test("an asset offers bounded small ranges in request order without caching", async () => {
  const path = "/core.tex.bc.0123456789abcdef.sntx", headers = { range: "bytes=40-42" };
  writeFileSync(join(dir, path), bytes);
  const ordinary = await get(path, headers);
  expect([ordinary.status, ordinary.headers.get("snark-parts"), await body(ordinary)]).toEqual([206, "1", bytes.slice(40, 43)]);
  const together = await get(path + "?snark-parts=40:3,1:2,999:1", headers);
  expect([together.status, together.headers.get("snark-parts"), together.headers.get("cache-control"), together.headers.get("content-length")])
    .toEqual([200, "joined", "no-store", "6"]);
  expect(await body(together)).toEqual(Uint8Array.of(40, 41, 42, 1, 2, bytes[999]!));
  const other = await get("/manifest.json?snark-parts=0:1,2:1", { range: "bytes=0-0" });
  expect([other.status, other.headers.get("snark-parts"), await other.text()]).toEqual([206, null, "{"]);
  for (const list of ["", "1:10", "-1:2,3:1", "0:1,7:0", "0:1,999:2", "0:1,2:1x", "1:1,".repeat(8) + "2:2", "1:1,".repeat(100)]) {
    expect((await get(path + "?snark-parts=" + list, headers)).status).toBe(400);
  }
});

test("the worker splits a busy file into bounded requests the server answers", async () => {
  const path = "/core.mesh.0123456789abcdef.snpt";
  writeFileSync(join(dir, path), bytes);
  const lengths: number[] = [];
  const queue = new PartBatches<AbortSignal>({
    stop: () => new AbortController(), defer: queueMicrotask, changed() {},
    get: async (url, init) => {
      const reply = await serveFile(dir, new Request("http://localhost" + url, init));
      lengths.push(Number(reply.headers.get("content-length")));
      return reply;
    },
  });
  queue.offer(path);
  const starts = Array.from({ length: RANGES_PER_GET + 2 }, (_, i) => (i * 37) % 990);
  const signal = new AbortController().signal;
  const parts = await Promise.all(starts.map((from) => queue.ask(path, from, 4, signal)));
  expect(parts).toEqual(starts.map((from) => bytes.slice(from, from + 4)));
  expect(lengths.sort((a, b) => a - b)).toEqual([8, 4 * RANGES_PER_GET]);
});

test("a file named after its hash is kept for good, and any other is checked again and not sent twice", async () => {
  const hashed = await get("/core.mesh.0123456789abcdef.snpk");
  expect([hashed.status, hashed.headers.get("cache-control"), hashed.headers.get("etag"), hashed.headers.get("accept-ranges")]).toEqual([200, "public, max-age=31536000, immutable", null, "bytes"]);
  const first = await get("/manifest.json");
  const tag = first.headers.get("etag")!;
  expect([first.status, first.headers.get("cache-control"), tag.length > 4]).toEqual([200, "private, no-cache", true]);
  const again = await get("/manifest.json", { "if-none-match": tag });
  expect([again.status, (await body(again)).length]).toEqual([304, 0]);
  expect((await get("/manifest.json", { "if-none-match": '"other"' })).status).toBe(200);
  // A build that writes the same bytes again leaves the browser its copy; other bytes of the same length do not.
  writeFileSync(join(dir, "manifest.json"), '{"version":1}');
  utimesSync(join(dir, "manifest.json"), new Date(2030, 0, 1), new Date(2030, 0, 1));
  expect((await get("/manifest.json", { "if-none-match": tag })).status).toBe(304);
  writeFileSync(join(dir, "manifest.json"), '{"version":2}');
  const changed = await get("/manifest.json", { "if-none-match": tag });
  expect([changed.status, changed.headers.get("etag") === tag]).toEqual([200, false]);
  writeFileSync(join(dir, "manifest.json"), '{"version":1}');
  // The page itself is the answer to "/".
  expect(await (await get("/")).text()).toBe("<p>hello</p>");
});

test("a whole file goes out compressed where a copy was built for it and the browser takes it, and a range never does", async () => {
  const packed = await get("/manifest.json", { "accept-encoding": "gzip, br" });
  expect([packed.status, packed.headers.get("content-encoding"), packed.headers.get("vary")]).toEqual([200, "br", "accept-encoding"]);
  expect(new TextDecoder().decode(brotliDecompressSync(await body(packed)))).toBe('{"version":1}');
  // Sent as it is to a browser that takes no Brotli, it still says it varies, so no shared cache hands it to one that does.
  const plain = await get("/manifest.json", { "accept-encoding": "gzip" });
  expect([plain.headers.get("content-encoding"), plain.headers.get("vary")]).toEqual([null, "accept-encoding"]);
  const part = await get("/manifest.json", { "accept-encoding": "br", range: "bytes=0-3" });
  expect([part.status, part.headers.get("content-encoding"), await part.text()]).toEqual([206, null, '{"ve']);
  expect((await get("/index.html", { "accept-encoding": "br" })).headers.get("content-encoding")).toBeNull();
});

test("nothing outside the folder is served, and nothing that is not there", async () => {
  expect((await get("/nothing.js")).status).toBe(404);
  expect((await get("/..%2f..%2fetc/passwd")).status).toBe(404);
  expect((await serveFile(dir, new Request("http://localhost/../../etc/passwd"))).status).toBe(404);
  // A folder beside it whose name begins with the folder's is outside it too.
  mkdirSync(`${dir}-beside`);
  writeFileSync(`${dir}-beside/kept.txt`, "kept");
  try {
    expect((await serveFile(dir, new Request("http://localhost/"), `/../${basename(dir)}-beside/kept.txt`)).status).toBe(404);
  } finally {
    rmSync(`${dir}-beside`, { recursive: true, force: true });
  }
});

test("HUD images and the locally hosted font use typed immutable responses and compressed font delivery",async()=>{
  for (const [suffix,type] of [["png","image/png"],["ttf","font/ttf"],["txt","text/plain"]]) {
    const name=`hud.0123456789abcdef.${suffix}`;
    writeFileSync(join(dir,name),bytes);
    const response=await get(`/${name}`);
    expect(response.headers.get("content-type")).toContain(type!);
    expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  }
  const name="hud.0123456789abcdef.ttf";
  writeFileSync(join(dir,`${name}.br`),brotliCompressSync(bytes));
  const response=await get(`/${name}`,{"accept-encoding":"br"});
  expect(response.headers.get("content-encoding")).toBe("br");
  expect(brotliDecompressSync(await body(response))).toEqual(Buffer.from(bytes));
});

test("a missing file's answer is not kept, a chunk's is, fixed scripts list neither", async () => {
  const missing = await get("/chunk-0a1b2c3d.js");
  expect([missing.status, missing.headers.get("cache-control")]).toEqual([404, "no-store"]);
  for (const name of ["entry.js", "main.js", "person-stage.js", "page.css", "chunk-0a1b2c3d.js", "core.page.0123456789abcdef.js", "build.json"]) writeFileSync(join(dir, name), "x");
  expect(fixedFiles(dir)).toEqual(["entry.js", "main.js", "page.css", "person-stage.js"]);
  // A chunk is named after its bytes (tests/tools/page-script.test.ts), so it is kept as a hashed file is.
  const chunk = await get("/chunk-0a1b2c3d.js");
  expect([chunk.status, chunk.headers.get("cache-control"), chunk.headers.get("etag")]).toEqual([200, "public, max-age=31536000, immutable", null]);
  expect(fixedFiles(join(dir, "none"))).toEqual([]);
});
