// The client's files over HTTP: whole, or one range of one. A file named after its own hash never changes, so it is
// kept for good by whoever fetched it. Any other is checked again each time, and costs nothing if it is unchanged.
// "Checked again" is said as `private, no-cache`: a CDN that keeps a `no-cache` file also tells browsers how long to
// keep it (Cloudflare: four hours, in place of ours), and then a deploy leaves a browser with the old entry.js and
// main.js beside new late files for those hours. `private` keeps the file out of the CDN, and the header is left alone.
// A front serves a map's parts from their folder in the same way, its copies alone (server/front.ts fromDisk).

import { existsSync, readdirSync } from "node:fs";
import { join, normalize, sep } from "node:path";

const TYPES: Record<string, string> = { svg: "image/svg+xml", webp: "image/webp", webm: "video/webm", mp4: "video/mp4", jpg: "image/jpeg", html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript", snpk: "application/octet-stream", json: "application/json", png: "image/png", ttf: "font/ttf", woff2: "font/woff2", txt: "text/plain; charset=utf-8", opus: "audio/ogg" };
/** Sixteen hex digits in a name are the start of the SHA-256 of the file, or a map part's hash (shared/world/mapfile.ts). */
const HASHED = /\.[0-9a-f]{16}\./;

/** What says a file is checked again each time it is asked for, by the browser alone. */
export const CHECKED = "private, no-cache";
/** Nothing is kept of an answer that there is no such file: a name that comes with the next build is found then. */
const NOT_FOUND = { status: 404, headers: { "cache-control": "no-store" } };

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
  if (HASHED.test(path.slice(path.lastIndexOf("/") + 1))) headers["cache-control"] = "public, max-age=31536000, immutable";
  else {
    headers["cache-control"] = CHECKED;
    headers.etag = `"${size.toString(16)}-${Math.floor(file.lastModified).toString(16)}"`;
    if (req.headers.get("if-none-match") === headers.etag) return new Response(null, { status: 304, headers });
  }
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get("range") ?? "");
  if (range) {
    const from = Number(range[1]);
    const to = range[2] === "" ? size - 1 : Math.min(Number(range[2]), size - 1);
    if (from >= size || to < from) return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${size}` } });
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
