// Each worker for this build can start from the same local script, even after the link goes away.
import { PictureQueue } from "../core/assets/pictures.ts";
declare const __PICTURE_HASH__: string;

const hash = typeof __PICTURE_HASH__ === "string" ? __PICTURE_HASH__ : "";
let pool: Promise<PictureQueue> | undefined;

export async function hashOf(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(sum.subarray(0, 8), b => b.toString(16).padStart(2, "0")).join("");
}

async function load(): Promise<PictureQueue> {
  const key = new URL("pictures-worker.js", self.location.href).href;
  const url = hash ? new URL(`assets/pictures-worker.${hash}.js`, self.location.href).href : key;
  const cache = await globalThis.caches?.open("snark-picture-worker").catch(() => undefined);
  const saved = await cache?.match(key).catch(() => undefined);
  const stored = saved?.headers.get("x-snark-hash") === hash ? await saved.arrayBuffer().catch(() => undefined) : undefined;
  let script: Blob;
  if (stored && (!hash || await hashOf(new Uint8Array(stored)) === hash)) script = new Blob([stored], { type: "text/javascript" });
  else {
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error("Picture worker script unavailable");
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (hash && await hashOf(bytes) !== hash) throw new Error("Picture worker script hash mismatch");
    script = new Blob([bytes], { type: "text/javascript" });
    await cache?.put(key, new Response(script, { headers: { "x-snark-hash": hash } })).catch(() => {});
  }
  const blob = URL.createObjectURL(script);
  return new PictureQueue(() => new Worker(blob, { type: "module" }), expire => {
    const timer = setTimeout(expire, 20000);
    return () => clearTimeout(timer);
  });
}

export function picturePool(): Promise<PictureQueue> {
  return pool ??= load().catch(e => { pool = undefined; throw e; });
}
