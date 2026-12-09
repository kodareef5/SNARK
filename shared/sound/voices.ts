// The voice bank (assets/source/core/sfx/voices): what a passer-by says, in thirty-six voices. A sound is
// `core:voices/<bark>/<voice>`. A voice is an accent and a sex, and four are elders. Cast's people and the city's are
// heard in them (client/core/sound/people.ts).

/** What a person says, as the bank's slots name it. */
export const BARKS = ["annoyed", "bye", "chatter", "cheer", "deal", "decline", "flee", "gibberish", "greet", "help", "hurt", "laugh", "no", "question", "scream", "sorry", "surprise", "thanks", "warn", "yes"] as const;
export type Bark = (typeof BARKS)[number];
/** The bank's lines an emote may say as it begins (shared/anim/emotes.ts `sound`). */
export const EMOTE_LINES: readonly Bark[] = ["greet", "yes", "no", "laugh", "cheer", "annoyed", "surprise", "warn", "chatter", "deal", "help"];

const ACCENTS = ["american", "australian", "british", "french", "german", "indian", "irish", "italian", "jamaican", "london", "newyork", "nigerian", "russian", "scottish", "southern", "spanish"];
export const MEN: readonly string[] = ACCENTS.map((a) => `${a}_man`);
export const WOMEN: readonly string[] = ACCENTS.map((a) => `${a}_woman`);
export const OLD_MEN: readonly string[] = ["american_old_man", "southern_old_man"];
export const OLD_WOMEN: readonly string[] = ["british_old_woman", "irish_old_woman"];
/** Every voice of the bank. */
export const VOICE_NAMES: readonly string[] = [...MEN, ...WOMEN, ...OLD_MEN, ...OLD_WOMEN];

/** A look's age (shared/anim/look.ts LOOK_AGE, -1 to 1) from which a person speaks in an elder's voice. */
export const ELDER_AGE = 0.6;

/**
 * The voice of a person: of its sex, an elder's from ELDER_AGE, and among those by `seed`, a stable number of its own.
 * The same seed, sex and age give the same voice on every client.
 */
export function voiceFor(seed: number, female: boolean, age = 0): string {
  const pool = age >= ELDER_AGE ? (female ? OLD_WOMEN : OLD_MEN) : female ? WOMEN : MEN;
  return pool[mix(seed) % pool.length]!;
}

/** A stable number from a name: FNV-1a over its UTF-16 code units. */
export function nameSeed(name: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

function mix(seed: number): number {
  let h = (seed ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
