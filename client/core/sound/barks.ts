// What a person's line or gesture says, as the voice bank's barks (shared/sound/voices.ts). A line Cast's catalogue
// holds is known by its kind (`flee`, `angry`, `menu`); any other, a card's or a planner's, by its words and how it
// ends. A gesture is known by its emote.

import { CAST_CATALOGUE } from "../../../content/cast/index.ts";
import { emoteOf } from "../../../shared/anim/emotes.ts";
import type { Bark } from "../../../shared/sound/voices.ts";

/** A line kind of the catalogue and its bark. `ask` is a question where the line asks one, else a decline. */
const BY_KIND: Readonly<Record<string, Bark | "ask">> = {
  greet: "greet", wave: "greet", hello: "greet", menu: "greet", sell: "greet", pitch: "greet", catch: "greet",
  near: "sorry", apology: "sorry", sorry: "sorry",
  stare: "question", lost: "question", search: "question", favour: "question", anyone_hurt: "question", no_show: "question",
  talk: "ask", refuse: "decline", wary: "no",
  flee: "flee", scram: "flee", scared: "flee", turned: "scream",
  attacked: "help", beg: "help", bargain: "help", surrender: "help",
  angry: "annoyed", taunt: "annoyed", robbed: "annoyed", no_tool: "annoyed",
  witness: "surprise", spotted: "surprise", seen: "surprise", view: "surprise",
  warn: "warn", eye: "warn", friend: "warn", call: "warn", clear: "warn", patrol: "warn", loudhailer: "warn", wild: "warn", tip: "warn",
  buy: "deal", more: "deal", handover: "deal", sold: "deal", offer: "deal", fare: "deal",
  thanks: "thanks", found: "cheer", takeoff: "cheer", approve: "yes", warned: "yes", film: "laugh", bye: "bye",
};

/** Words that say what a line no catalogue kind names is, tried in turn. */
const WORDS: readonly (readonly [RegExp, Bark])[] = [
  [/\bhelp\b/i, "help"],
  [/\b(run|get away|stay back)\b/i, "flee"],
  [/\b(sorry|excuse me|my bad)\b/i, "sorry"],
  [/\bthank/i, "thanks"],
  [/\b(watch out|look out|careful)\b/i, "warn"],
  [/\b(deal|sold)\b/i, "deal"],
  [/\b(bye|goodbye|see you)\b/i, "bye"],
  [/^(hello|hi|hey|morning|evening)\b/i, "greet"],
  [/^(no|nope)\b/i, "no"],
  [/^(yes|yeah|sure)\b/i, "yes"],
  [/\bha ?ha\b/i, "laugh"],
];

/** A gesture's bark, where it has one: an emote's own line (wave, nod, laugh), else one for what it shows. */
const GESTURES: Readonly<Record<string, Bark>> = {
  thumbs_up: "deal", salute: "greet", bow: "greet", cower: "scream", startle: "surprise", flinch: "surprise",
  stop: "warn", facepalm: "annoyed", thumbs_down: "annoyed", clap: "cheer", fist_pump: "cheer",
};
/** An emote's `sound` (shared/anim/emotes.ts) as a bark. */
const EMOTE_SOUNDS: Readonly<Record<string, Bark>> = { greet: "greet", yes: "yes", no: "no", laugh: "laugh", cheer: "cheer" };

let kinds: Map<string, string> | null = null;
let shaped: { re: RegExp; kind: string }[] = [];

/** The catalogue's lines by their words, made the first time a line is asked about. */
function catalogue(): Map<string, string> {
  if (kinds) return kinds;
  kinds = new Map();
  const add = (lines: Readonly<Record<string, readonly string[]>> | undefined): void => {
    for (const [kind, said] of Object.entries(lines ?? {})) {
      for (const text of said) {
        // A line with a slot ("Take my {item} and go!") is known by its words around the slot.
        if (text.includes("{")) shaped.push({ re: new RegExp(`^${text.split(/\{[^}]*\}/).map((s) => s.replace(/[.*+?^$()|[\]\\]/g, "\\$&")).join(".*")}$`), kind });
        else if (!kinds!.has(text)) kinds!.set(text, kind);
      }
    }
  };
  for (const a of CAST_CATALOGUE.archetypes) add(a.lines);
  for (const s of CAST_CATALOGUE.scenes) add(s.lines);
  for (const e of Object.values(CAST_CATALOGUE.exchanges ?? {})) add(e.lines);
  shaped = shaped.filter((s, i) => shaped.findIndex((t) => t.re.source === s.re.source) === i);
  return kinds;
}

/** The catalogue's kind of a line said, or "" for a line it does not hold. */
export function lineKind(text: string): string {
  const t = text.trim();
  const k = catalogue().get(t);
  if (k !== undefined) return k;
  for (const s of shaped) if (s.re.test(t)) return s.kind;
  return "";
}

/** The bark a person gives with a line it says aloud. */
export function barkOfLine(text: string): Bark {
  const t = text.trim();
  const by = BY_KIND[lineKind(t)];
  if (by === "ask") return t.endsWith("?") ? "question" : "decline";
  if (by) return by;
  for (const [re, bark] of WORDS) if (re.test(t)) return bark;
  return t.endsWith("?") ? "question" : t.endsWith("!") ? "surprise" : "chatter";
}

/** The bark a person gives as its emote `n` begins, or null for a gesture that says nothing. */
export function barkOfGesture(n: number): Bark | null {
  const e = emoteOf(n);
  if (!e) return null;
  return GESTURES[e.id] ?? (e.sound ? (EMOTE_SOUNDS[e.sound] ?? null) : null);
}
