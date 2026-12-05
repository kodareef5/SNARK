import type { BitReader, BitWriter } from "../net/codec.ts";

export const SOURCE_DEFAULT = 0;
export const SOURCE_OFF = 1;
export const SOURCE_CHANNEL = 2;
export const SOURCE_FEED = 3;

/** A JavaScript number holds the full unsigned key and its two mode bits. */
export const sourceWord = (mode: number, key = 0): number => (key >>> 0) * 4 + mode;
export const sourceMode = (word: number): number => word & 3;
export const sourceKey = (word: number): number => Math.floor(word / 4);

/** FNV-1a of the channel name's UTF-8 bytes. */
export function channelKey(name: string): number {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(name)) hash = Math.imul(hash ^ byte, 0x01000193);
  return hash >>> 0;
}

export function writeSource(w: BitWriter, word: number): void {
  w.bool(word !== 0);
  if (word !== 0) {
    w.bits(sourceMode(word), 2);
    w.u32(sourceKey(word));
  }
}

export function readSource(r: BitReader): number {
  return r.bool() ? sourceWord(r.bits(2), r.u32()) : SOURCE_DEFAULT;
}
