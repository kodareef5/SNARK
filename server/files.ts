// The client's files over HTTP: whole, one range, or a bounded list of small ranges. A file named after its own hash never changes, so it is
// kept for good by whoever fetched it. Any other is checked again each time, and costs nothing if it is unchanged.
// "Checked again" is said as `private, no-cache`: a CDN that keeps a `no-cache` file also tells browsers how long to
// keep it (Cloudflare: four hours, in place of ours), and then a deploy leaves a browser with the old entry.js and
// main.js beside new late files for those hours. `private` keeps the file out of the CDN, and the header is left alone.
// A front serves a map's parts from their folder in the same way, its copies alone (server/front.ts fromDisk).

import { PART_HEADER, PART_QUERY, RANGE_ASSET, RANGE_BYTES, RANGES_PER_GET } from "../shared/pack/ranges.ts";
import { existsSync, readdirSync } from "node:fs";
import { join, normalize, sep } from "node:path";

const TYPES: Record<string, string> = { svg: "image/svg+xml", webp: "image/webp", webm: "video/webm", mp4: "video/mp4", jpg: "image/jpeg", html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript", snpk: "application/octet-stream", json: "application/json", png: "image/png", ttf: "font/ttf", woff2: "font/woff2", txt: "text/plain; charset=utf-8", opus: "audio/ogg" };
/** Sixteen hex digits in a name are the start of the SHA-256 of the file, or a map part's hash (shared/world/mapfile.ts). */
const HASHED = /\.[0-9a-f]{16}\./;
/** A late script's shared chunk, which the bundler names after its bytes (tools/page-script.ts). */
const CHUNK = /^chunk-[0-9a-z]{8}\.js$/;

/** What says a file is checked again each time it is asked for, by the browser alone. */
export const CHECKED = "private, no-cache";
/** Nothing is kept of an answer that there is no such file: a name that comes with the next build is found then. */
const NOT_FOUND = { status: 404, headers: { "cache-control": "no-store" } };

/** A larger checked file is tagged by its size and time: a clip or a song is not read whole to answer for it. */
const TAG_BYTES_MAX = 8 * 1024 * 1024;
const tags = new Map<string, { size: number; modified: number; tag: string }>();

/** A checked file's tag, from its bytes, so a build that writes the same bytes again leaves browsers their copy. */
async function tagOf(path: string, file: ReturnType<typeof Bun.file>): Promise<string> {
  const size = file.size, modified = file.lastModified;
  if (size > TAG_BYTES_MAX) return `"${size.toString(16)}-${Math.floor(modified).toString(16)}"`;
  const kept = tags.get(path);
  if (kept && kept.size === size && kept.modified === modified) return kept.tag;
  const tag = `"${new Bun.CryptoHasher("sha256").update(await file.arrayBuffer()).digest("hex").slice(0, 16)}"`;
  tags.set(path, { size, modified, tag });
  return tag;
}

/**
 * The client's scripts and styles in `dir` whose names stay the same from build to build (not a file's own hash, nor a
 * bundler's chunk). A page that the server refuses as of another build fetches these afresh (client/shell/main.ts).
 */
export function fixedFiles(dir: string): string[] {
  try {
    return readdirSync(dir).filter((n) => /\.(js|css)$/.test(n) && !HASHED.test(n) && !n.startsWith("chunk-")).sort();
  } catch {
    return [];
  }
}

/** Only the ordinary range advertises this. A list is checked in full before any file reads. */
async function partsOf(file: ReturnType<typeof Bun.file>, list: string): Promise<Response> {
  const bad = () => new Response(null, { status: 400, headers: { "cache-control": "no-store" } });
  if (list.length > RANGES_PER_GET * 24) return bad();
  const pieces = list.split(",");
  if (pieces.length < 2 || pieces.length > RANGES_PER_GET) return bad();
  const slices = [];
  let size = 0;
  for (const piece of pieces) {
    const match = /^(\d{1,15}):(\d{1,5})$/.exec(piece);
    if (!match) return bad();
    const from = Number(match[1]), length = Number(match[2]);
    if (!length || length > RANGE_BYTES || from + length > file.size) return bad();
    slices.push(file.slice(from, from + length));
    size += length;
  }
  const data = new Uint8Array(size);
  let at = 0;
  for (const bytes of await Promise.all(slices.map((s) => s.arrayBuffer()))) {
    data.set(new Uint8Array(bytes), at);
    at += bytes.byteLength;
  }
  if (at !== size) return bad();
  return new Response(data, { headers: { [PART_HEADER]: "joined", "cache-control": "no-store", "content-type": "application/octet-stream", "content-length": String(size) } });
}

/**
 * The file at `pathname` under `dir`: the request's own path, or for a server reached at a path of its host the part of it
 * under that path (server/site.ts placeOf).
 */
export async function serveFile(dir: string, req: Request, pathname = new URL(req.url).pathname): Promise<Response> {
  // A folder's address is its index.html, as the wiki's pages are written (tools/wiki.ts).
  const path = normalize(join(dir, pathname.endsWith("/") ? `${pathname}index.html` : pathname));
  if (!path.startsWith(dir + sep)) return new Response("not found", NOT_FOUND);
  const file = Bun.file(path);
  const accepts = req.headers.get("accept-encoding") ?? "";
  if (!(await file.exists())) {
    // A map's part keeps only its copies (tools/map/pack.ts): a client that takes neither, or a range, is the world's to answer.
    if (!req.headers.has("range") && HASHED.test(path.slice(path.lastIndexOf("/") + 1))) {
      for (const [encoding, end] of [["br", "br"], ["gzip", "gz"]] as const) {
        const packed = Bun.file(`${path}.${end}`);
        if (accepts.includes(encoding) && (await packed.exists())) {
          const type = TYPES[path.split(".").pop() ?? ""] ?? "application/octet-stream";
          return new Response(packed, { headers: { "content-type": type, "cache-control": "public, max-age=31536000, immutable", vary: "accept-encoding", "content-encoding": encoding } });
        }
      }
    }
    // A folder asked for without its slash goes on to its address with one, as /wiki to /wiki/, so that its page's
    // relative addresses fall inside it. The way on is relative too, so it holds under any path the server is reached at.
    if (!pathname.endsWith("/") && existsSync(join(path, "index.html"))) {
      return new Response(null, { status: 308, headers: { location: `${pathname.slice(pathname.lastIndexOf("/") + 1)}/${new URL(req.url).search}` } });
    }
    return new Response("not found", NOT_FOUND);
  }
  const size = file.size;
  const headers: Record<string, string> = { "content-type": TYPES[path.split(".").pop() ?? ""] ?? "application/octet-stream" };
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (HASHED.test(name) || CHUNK.test(name)) headers["cache-control"] = "public, max-age=31536000, immutable";
  else {
    headers["cache-control"] = CHECKED;
    headers.etag = await tagOf(path, file);
    if (req.headers.get("if-none-match") === headers.etag) return new Response(null, { status: 304, headers });
  }
  const asset = req.method === "GET" && RANGE_ASSET.test(path);
  if (asset) {
    const search = new URL(req.url).search;
    if (search.startsWith(PART_QUERY)) return partsOf(file, search.slice(PART_QUERY.length));
  }
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get("range") ?? "");
  if (range) {
    const from = Number(range[1]);
    const to = range[2] === "" ? size - 1 : Math.min(Number(range[2]), size - 1);
    if (from >= size || to < from) return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${size}` } });
    if (asset) headers[PART_HEADER] = "1";
    return new Response(file.slice(from, to + 1), { status: 206, headers: { ...headers, "accept-ranges": "bytes", "content-range": `bytes ${from}-${to}/${size}`, "content-length": String(to - from + 1) } });
  }
  // A whole file goes out compressed where a compressed copy was built beside it: Brotli to whoever takes it, else gzip,
  // which a browser takes over plain http. A range never does: its offsets are the file's own.
  for (const [encoding, end] of [["br", "br"], ["gzip", "gz"]] as const) {
    const packed = Bun.file(`${path}.${end}`);
    if (!(await packed.exists())) continue;
    headers.vary = "accept-encoding";
    if (accepts.includes(encoding)) return new Response(packed, { headers: { ...headers, "content-encoding": encoding } });
  }
  return new Response(file, { headers: { ...headers, "accept-ranges": "bytes" } });
}
