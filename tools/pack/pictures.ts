// The build measures each candidate after the same block encoder that the player runs.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { MASK_MATERIALS } from "../../content/surfaces.ts";
import { fastBlocks } from "../../shared/pack/fastblocks.ts";
import { joinPicture, splitPicture } from "../../shared/pack/picture.ts";
import type { TextureRole } from "../../shared/pack/texture.ts";
import { decodeBc5, decodeBc7 } from "./bc.ts";
import { decodePng } from "./image.ts";

const codec = join(import.meta.dir, "pictures.py");
const localPython = resolve(import.meta.dir, "../mapdata/.venv/bin/python");
export const picturePython = existsSync(localPython) ? localPython : "python3";

export function pictureEligible(id: string, role: TextureRole): boolean {
  return role !== "mask" && role !== "mask2" && !MASK_MATERIALS.some(m => id === m + "/" + role);
}

export function hasPillow(python: string): boolean {
  try {
    return Bun.spawnSync([python, "-c", "from PIL import features; raise SystemExit(not features.check('avif'))"]).exitCode === 0;
  } catch {
    return false;
  }
}

const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest();
const pictureCode = createHash("sha256");
for (const path of [import.meta.path, codec, resolve(import.meta.dir, "../../shared/pack/fastblocks.ts"), resolve(import.meta.dir, "../../shared/pack/picture.ts"), join(import.meta.dir, "bc.ts")]) pictureCode.update(readFileSync(path));
export const pictureVersion = pictureCode.digest("hex");

function meets(want: Uint8Array, rgba: Uint8Array, side: number, role: TextureRole, alpha: boolean): boolean {
  const normal = role === "normal";
  const blocks = fastBlocks(rgba, side, side, normal ? "bc5" : "bc7");
  const got = normal ? decodeBc5(blocks, side, side) : decodeBc7(blocks, side, side);
  const count = side * side;
  if (normal) {
    let sum = 0, above = 0;
    const radians = Math.PI / 180;
    for (let at = 0; at < got.length; at += 4) {
      const x = want[at]! / 127.5 - 1, y = want[at + 1]! / 127.5 - 1;
      const u = got[at]! / 127.5 - 1, v = got[at + 1]! / 127.5 - 1;
      const z = Math.sqrt(Math.max(0, 1 - x*x - y*y)), w = Math.sqrt(Math.max(0, 1 - u*u - v*v));
      const dot = (x*u + y*v + z*w) / Math.sqrt((x*x + y*y + z*z) * (u*u + v*v + w*w));
      const angle = Math.acos(Math.min(1, Math.max(-1, dot)));
      sum += angle;
      if (angle > 5 * radians && ++above > count / 100) return false;
    }
    return sum <= 1.5 * radians * count;
  }
  const limit = 255 ** 2 * count / 1e4;
  let rgb = 0, grey = 0;
  for (let at = 0; at < got.length; at += 4) {
    for (let c = 0; c < 3; c++) rgb += (got[at + c]! - want[at + c]!) ** 2;
    if (alpha) grey += (got[at + 3]! - want[at + 3]!) ** 2;
  }
  return rgb <= 3 * limit && grey <= limit;
}

/** Cache misses search the quality ladder from the smallest setting. An empty entry remembers a quality miss. */
export class PictureCook {
  private readonly cache: string | null;
  private readonly python: string;
  readonly available: boolean;

  constructor(cache: string | null, python: string) {
    this.cache = cache;
    this.python = python;
    this.available = hasPillow(python);
  }

  async part(rgba: Uint8Array, pixels: string, side: number, role: TextureRole, readAlpha: boolean): Promise<Uint8Array | null> {
    const key = createHash("sha256").update(JSON.stringify([pictureVersion, pixels, side, role, readAlpha])).digest("hex");
    const path = this.cache && join(this.cache, "pictures", key.slice(0, 2), key);
    if (path && existsSync(path)) {
      const file = readFileSync(path), part = file.subarray(32);
      if (file.subarray(0, 32).equals(digest(part))) return part.length ? part : null;
    }
    if (!this.available) return null;
    const alpha = readAlpha && rgba.some((v, i) => (i & 3) === 3 && v !== 255);
    let result: Uint8Array | null = null;
    for (const q of [60, 75, 85, 95]) {
      const process = Bun.spawn([this.python, codec, "write", role, String(side), String(q), alpha ? "alpha" : "opaque"],
        { stdin: rgba, stdout: "pipe", stderr: "pipe" });
      const [buffer, error, exit] = await Promise.all([new Response(process.stdout).arrayBuffer(), new Response(process.stderr).text(), process.exited]);
      if (exit !== 0) throw new Error("Pillow failed to write a picture: " + error.trim());
      const header = new DataView(buffer), size = header.getUint32(0, true), grey = header.getUint32(4, true);
      const decoded = new Uint8Array(buffer, 8 + size + grey);
      if (meets(rgba, decoded, side, role, alpha)) {
        result = joinPicture(new Uint8Array(buffer, 8, size), grey ? new Uint8Array(buffer, 8 + size, grey) : undefined);
        break;
      }
    }
    if (path) {
      const bytes = result ?? new Uint8Array();
      mkdirSync(dirname(path), { recursive: true });
      const temp = path + "." + randomUUID() + ".tmp";
      writeFileSync(temp, Buffer.concat([digest(bytes), bytes]));
      renameSync(temp, path);
    }
    return result;
  }
}

/** Offline review decodes one stored range at a time with the host's AVIF reader. */
export function pictureBlocks(stored: Uint8Array, side: number, role: TextureRole, python = picturePython): Uint8Array {
  const { image, alpha } = splitPicture(stored);
  if (hasPillow(python)) {
    const decoder = Bun.spawnSync([python, codec, "read", role, String(side)], { stdin: stored, maxBuffer: side * side * 4 + 65536 });
    if (decoder.exitCode !== 0) throw new Error("Pillow could not read the built AVIF: " + decoder.stderr.toString().trim());
    return fastBlocks(decoder.stdout, side, side, role === "normal" ? "bc5" : "bc7");
  }
  // Bun exposes its host AVIF reader asynchronously. Keep the review tools' synchronous entry point.
  const read = (avif: Uint8Array, width: number) => {
    const script = "await Bun.write(Bun.stdout, await new Bun.Image(await Bun.stdin.bytes()).png().bytes())";
    const result = Bun.spawnSync([process.execPath, "-e", script], { stdin: avif, maxBuffer: width * side * 5 + 65536 });
    if (result.exitCode !== 0) throw new Error("The host could not decode the built AVIF: " + result.stderr.toString().trim());
    const pixels = decodePng(result.stdout);
    if (pixels.width !== width || pixels.height !== side || pixels.depth !== 8) throw new Error("Invalid built AVIF dimensions or depth");
    return pixels;
  };
  const normal = role === "normal";
  const colour = read(image, normal ? 2 * side : side);
  const grey = alpha && read(alpha, side);
  const rgba = new Uint8Array(side * side * 4);
  for (let i = 0; i < side * side; i++) {
    if (normal) {
      const at = (i + Math.floor(i / side) * side) * colour.channels;
      rgba[i * 4] = colour.data[at]!;
      rgba[i * 4 + 1] = colour.data[at + side * colour.channels]!;
    } else {
      const at = i * colour.channels;
      rgba[i * 4] = colour.data[at]!;
      rgba[i * 4 + 1] = colour.data[at + (colour.channels >= 3 ? 1 : 0)]!;
      rgba[i * 4 + 2] = colour.data[at + (colour.channels >= 3 ? 2 : 0)]!;
      rgba[i * 4 + 3] = grey ? grey.data[i * grey.channels]! : 255;
    }
  }
  return fastBlocks(rgba, side, side, normal ? "bc5" : "bc7");
}
