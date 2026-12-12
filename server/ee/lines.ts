// What Sir. EE says (planning/workstreams/sir-ee.md): an occasion, and a few ways to say it. A butler's short, dry
// sentences. `{}` is where the occasion's word goes: the place he sets off for, or why he stopped.

export const SAY_CALLED = 0, SAY_DISMISSED = 1, SAY_OFF_TO = 2, SAY_ARRIVED = 3, SAY_BLOCKED = 4, SAY_SETTING = 5, SAY_YOURS = 6;

export const LINES: readonly (readonly string[])[] = [
  /* SAY_CALLED */ ["At your service.", "You called. I came.", "Present, and reasonably polished.", "Sir. EE, reporting. Do go on."],
  /* SAY_DISMISSED */ ["Very good. I shall be elsewhere.", "Then I withdraw. Call when it suits.", "Dismissed. I was nearly useful.", "As you like. I keep well in a drawer."],
  /* SAY_OFF_TO */ ["To {}. Do try to relax.", "Off to {}. I shall do the walking.", "Setting off for {}. Hands off, if you please.", "On our way to {}. Mind the scenery.", "Bound for {}. I have studied the ground."],
  /* SAY_ARRIVED */ ["Here we are.", "Arrived. No applause is needed.", "We are here. The legs are yours again.", "Journey's end. Do watch your step."],
  /* SAY_BLOCKED */ ["I must stop: {}.", "No further, I regret: {}.", "Stopped: {}. My apologies.", "This is as far as I go: {}."],
  /* SAY_SETTING */ ["The server has retired me. Good day.", "I am switched off here. Regrettable.", "My services are withdrawn on this server."],
  /* SAY_YOURS */ ["All yours.", "Very good.", "Of course.", "Quite so."],
];

/** Blocked, the setting off and dismissed are said whatever he said last; the rest wait their turn (EE_QUIET_TICKS). */
export const URGENT: readonly boolean[] = [false, true, false, false, true, true, false];

/** A whole number mixed with another, the same on every run: two players' drones start their lists at different lines. */
function mix(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return (h ^ (h >>> 13)) >>> 0;
}

/** Which of an occasion's lines the player `seed` (its pid) hears on its `turn`th line: each player goes down the list from a place of its own. */
export function pick(occasion: number, seed: number, turn: number): number {
  return (mix(seed, occasion) + turn) % LINES[occasion]!.length;
}

/** Line `at` of `occasion` with `word` in its place. */
export function lineOf(occasion: number, at: number, word = ""): string {
  return LINES[occasion]![at]!.replace("{}", word);
}

/** A reason as `server/led.ts` words it of him, as he says it of himself. */
export function inHisWords(why: string): string {
  return why.replace(/\bhe\b/g, "I");
}
