import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

/** The actor's original JSON bytes, shared by training, reviews and the host. */
export function weightBytes(path: string): Buffer {
  const bytes = readFileSync(path);
  return path.endsWith(".gz") ? gunzipSync(bytes) : bytes;
}
