// What a struck thing is made of, as a blast (shared/net/rockets.ts) and a shot's strike tell it. Kept out of rockets.ts,
// which the first frame waits for: only the server and late files (strikes, tracers, sound) read it.

import { MADE_METAL, MADE_STONE, MADE_THATCH, MADE_UNKNOWN, MADE_WOOD } from "./rockets.ts";

/** The MADE_ a structure's material or a node's says, by the word in its name. */
export function madeBy(name: string | undefined): number {
  if (name === undefined) return MADE_UNKNOWN;
  if (/thatch/.test(name)) return MADE_THATCH;
  if (/wood|timber/.test(name)) return MADE_WOOD;
  if (/stone|concrete|block|tile|plaster/.test(name)) return MADE_STONE;
  if (/metal|steel|sheet/.test(name)) return MADE_METAL;
  return MADE_UNKNOWN;
}
