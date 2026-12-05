import type { BitReader, BitWriter } from "../net/codec.ts";

export const SOURCE_DEFAULT = 0;
export const SOURCE_OFF = 1;
export const SOURCE_CHANNEL = 2;

/** A JavaScript number holds the full unsigned key and its two mode bits. */
export const sourceWord = (mode: number, key = 0): number => (key >>> 0) * 4 + mode;
export const sourceMode = (word: number): number => word & 3;
export const sourceKey = (word: number): number => Math.floor(word / 4);

export { hashString as channelKey } from "../hash.ts";

export function writeSource(w: BitWriter, word: number): void {
  w.bool(word !== SOURCE_DEFAULT);
  if (word === SOURCE_DEFAULT) return;
  w.bool(word !== SOURCE_OFF);
  if (word !== SOURCE_OFF) w.u32(sourceKey(word));
}

export function readSource(r: BitReader): number {
  if (!r.bool()) return SOURCE_DEFAULT;
  return r.bool() ? sourceWord(SOURCE_CHANNEL, r.u32()) : SOURCE_OFF;
}
