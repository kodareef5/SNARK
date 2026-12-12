// Lines said aloud in local chat, kept by the body that said them, so the HUD shows each over its speaker's head for a while.

import { handleGen, handleIndex } from "../../shared/ids.ts";

/** Seconds a line shows: SPEECH_BASE and SPEECH_PER_WORD for each word, at most SPEECH_MOST, its last SPEECH_FADE fading. Chosen. */
export const SPEECH_BASE = 2.5;
export const SPEECH_PER_WORD = 0.3;
export const SPEECH_MOST = 9;
export const SPEECH_FADE = 0.6;

/** A body's newest line: the generation of the body that said it, its words, the session tick it came on and its seconds. */
export interface Speech {
  gen: number;
  text: string;
  at: number;
  seconds: number;
}

/** A line's words without the name before them: what follows the first ": ", as the chat formats put it. */
export function spokenWords(line: string): string {
  const cut = line.indexOf(": ");
  return (cut < 0 ? line : line.slice(cut + 2)).trim();
}

/** Seconds `words` stay over a head. */
export function speechSeconds(words: string): number {
  const count = words.split(" ").filter((w) => w !== "").length;
  return Math.min(SPEECH_MOST, SPEECH_BASE + SPEECH_PER_WORD * count);
}

/** A companion's line is kept at its survivor's index and this, past every index: both may speak at once (ee-drones.ts shows it over him). */
export const COMPANION = 1 << 20;

/** Keeps `line` as the newest said by the body of handle `speaker`, or by its companion, at session tick `tick`. A body's new line replaces its old. */
export function hear(speech: Map<number, Speech>, speaker: number, line: string, tick: number, companion = false): void {
  const text = spokenWords(line);
  if (text === "") return;
  speech.set(handleIndex(speaker) + (companion ? COMPANION : 0), { gen: handleGen(speaker), text, at: tick, seconds: speechSeconds(text) });
}
