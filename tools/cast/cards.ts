// Cast's idea cards, for writers and for the person who picks (planning/workstreams/cast-cards.md).
//
//   bun tools/cast/cards.ts check [file…]            every card, or these, held to the format; non-zero on a fault
//   bun tools/cast/cards.ts kit                      the vocabulary a writer needs, as compact text
//   bun tools/cast/cards.ts dupes [threshold]        pairs of cards too much alike (default 0.35)
//   bun tools/cast/cards.ts tally [--keep file]      how often each need, tone, size and place comes up
//   bun tools/cast/cards.ts digest [--keep file] [--top n]   a Markdown digest, by ranking.json when there is one
//
// A keep file is card ids, one a line (# for a comment), or a JSON list of them.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { CAST_CATALOGUE } from "../../content/cast/index.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { EMOTES } from "../../shared/anim/emotes.ts";
import { CARD_PLACES, NEEDS, PLANNED_NEEDS, REPEATS, SIZES, TONES, cardDupes, checkCard, needWorks, tallyCards, type Card, type CardKnown } from "../../shared/cast/card.ts";
import { CAPABILITIES, SPOT_TAGS } from "../../shared/cast/catalogue.ts";
import { compileContent } from "../../shared/content/registry.ts";

const ROOT = join(import.meta.dir, "../..");
export const CARDS_DIR = join(ROOT, "content/cast/cards");
const RANKING = join(CARDS_DIR, "ranking.json");

/** Every card file under the folder, as paths from it (`street/sign_spinner.json`), in order. */
export function cardFiles(dir = CARDS_DIR): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const pack of readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort())
    for (const f of readdirSync(join(dir, pack)).filter((f) => f.endsWith(".json")).sort()) out.push(`${pack}/${f}`);
  return out;
}

export interface Loaded {
  file: string;
  card?: Card;
  faults: string[];
}

/** Each file read and checked; a card that does not parse has a fault and no card. */
export function loadCards(files = cardFiles(), dir = CARDS_DIR, known = worldKnown()): Loaded[] {
  return files.map((file) => {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(resolve(dir, file), "utf8"));
    } catch (e) {
      return { file, faults: [`does not parse as JSON: ${(e as Error).message}`] };
    }
    const faults = checkCard(raw, known, file);
    return { file, card: raw as Card, faults };
  });
}

function registry() {
  return compileContent(CORE_CONTENT).registry!.defs.filter((d) => d !== undefined && d !== null);
}

/** The game's items and Cast's archetypes, to check cards against. */
export function worldKnown(): CardKnown {
  return {
    items: new Set(registry().filter((d) => d.type === "item").map((d) => d.id)),
    archetypes: new Set(CAST_CATALOGUE.archetypes.map((a) => a.id)),
  };
}

const wrap = (label: string, words: readonly string[], width = 118): string => {
  const lines: string[] = [];
  let line = `${label}:`;
  for (const w of words) {
    if (line.length + w.length + 1 > width) {
      lines.push(line);
      line = "  ";
    }
    line += ` ${w}`;
  }
  return [...lines, line].join("\n");
};

const EXAMPLE = {
  id: "street:sign_spinner",
  name: "The sign spinner",
  pitch: "A man spins a GOING OUT OF BUSINESS sign for a store that has been closing for eleven years. He is about to be fired anyway.",
  roles: [{ role: "spinner", who: "a wiry man in a tee, cast:pedestrian" }, { role: "owner", who: "the store's owner, in a car worth more than the store" }],
  place: ["storefront", "corner"],
  player: ["Ask for a go with the sign", "Hand him water", "Kick the sign into the road"],
  escalates: "The sign hits the owner's windshield; the spinner is fired and follows the player as an unpaid hype man.",
  beats: ["He spins and points at the store", "He spins harder at the player, as a challenge", "The owner pulls up", "He is kept, fired or promoted"],
  tone: ["comic", "absurd"],
  size: "simple",
  repeat: "often",
  needs: ["walk", "emote", "speech", "drive", "give", "follow"],
  items: ["core:waterskin"],
  lines: ["Eleven years! Last days!", "You don't spin the sign. The sign spins you."],
  hours: [9, 19],
};

/** The vocabulary a writer needs, short enough to put in a prompt. */
export function kit(): string {
  const defs = registry();
  const out: string[] = ["# Cast idea cards: the kit", ""];
  out.push("A card is a pitch, not a script: a situation among the city's people that the player can push somewhere unplanned.");
  out.push("One card a file: content/cast/cards/<pack>/<name>.json, id <pack>:<name>, lower snake case. Check: bun tools/cast/cards.ts check", "");
  out.push(wrap("place (spot tags)", SPOT_TAGS));
  out.push(wrap("place (wished for, not on the map yet)", CARD_PLACES));
  out.push(wrap("needs (work today)", CAPABILITIES));
  out.push(wrap("needs (planned)", PLANNED_NEEDS));
  out.push(wrap("tone", TONES), `size: ${SIZES.join(" | ")}    repeat: ${REPEATS.join(" | ")}    hours: [from, to), wraps past midnight`, "");
  out.push("archetypes (name one in a role's who, or describe someone new):");
  for (const a of CAST_CATALOGUE.archetypes) out.push(`  ${a.id}: ${a.name.toLowerCase()}; wants ${a.wants.join(", ")}; struggles with ${a.struggles.join(", ")}`);
  out.push("", wrap("emotes", EMOTES.map((e) => e.id)));
  const species = (cls: string) => defs.filter((d) => d.type === "species" && (d as { class?: string }).class === cls).map((d) => d.id.replace(/^core:/, "")).filter((n) => !n.startsWith("zz"));
  out.push(wrap("creatures", species("creature")), wrap("vehicles", species("vehicle")), "");
  out.push("items (ids are core:<name>, by kind):");
  const groups = new Map<string, string[]>();
  const sets = new Set<string>();
  for (const d of defs) if (d.type === "item") {
    const name = d.id.replace(/^core:/, "");
    const cls = (d as { class?: string }).class ?? "other";
    if (name.startsWith("zz") || name.endsWith("_fertile") || cls === "structure" || cls === "saddle" || cls === "dye") continue;
    if (cls === "armor") sets.add(name.replace(/_[a-z]+$/, ""));
    else (groups.get(cls) ?? groups.set(cls, []).get(cls)!).push(name);
  }
  groups.set("armor (<set>_hat _shirt _pants _gloves _boots)", [...sets]);
  const CAP = 36;
  for (const [cls, names] of groups) out.push(wrap(`  ${cls}`, names.length > CAP ? [...names.slice(0, CAP), `(+${names.length - CAP})`] : names));
  out.push("", "fields: id name pitch(1-2 sentences, a turn, ≤320 chars) roles[{role,who}] place[] player[≥2 that change the outcome]");
  out.push("  escalates beats[2-6, ≤140 chars] tone[] size repeat needs[] items?[] lines?[≤6, ≤120 chars] hours?[from,to]", "");
  out.push("example:", `{\n${Object.entries(EXAMPLE).map(([k, v]) => ` "${k}": ${JSON.stringify(v)}`).join(",\n")}\n}`, "");
  out.push("guard rails:");
  out.push("  adults only in anything racy; no word that makes anyone under age (kid, teen, schoolgirl, 16-year-old) on a racy card.");
  out.push("  no real living public figure, brand, party or faith: invent a stand-in (the mayor, a coffee chain, the Sunrise Party).");
  out.push("  edgy aims at the powerful, the pompous and the player; never at a people for who they are.");
  return out.join("\n");
}

/** Ids in a keep file: one a line, or a JSON list. */
export function readKeep(path: string): Set<string> {
  const text = readFileSync(path, "utf8").trim();
  if (text.startsWith("[")) return new Set(JSON.parse(text) as string[]);
  return new Set(text.split("\n").map((l) => l.replace(/#.*/, "").trim()).filter(Boolean));
}

const flag = (args: string[], name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

/** The cards that check clean, kept to the keep file's when one is given. */
function soundCards(args: string[]): Card[] {
  const keepPath = flag(args, "--keep");
  const keep = keepPath ? readKeep(keepPath) : undefined;
  return loadCards().filter((l) => l.card && !l.faults.length && (!keep || keep.has(l.card.id))).map((l) => l.card!);
}

/** A digest a person can scan: best first by the ranking, else by pack. */
export function digest(cards: readonly Card[], ranking: Record<string, number> = {}, top = Infinity): string {
  const ranked = [...cards].sort((a, b) => (ranking[b.id] ?? -Infinity) - (ranking[a.id] ?? -Infinity) || a.id.localeCompare(b.id)).slice(0, top);
  const out = [`# Cast idea cards: ${ranked.length} of ${cards.length}`, "", "Needs in italics are not built yet.", ""];
  for (const c of ranked) {
    const score = ranking[c.id] !== undefined ? ` · ${ranking[c.id]}` : "";
    out.push(`## ${c.name}`, "", `\`${c.id}\` · ${c.tone.join(", ")} · ${c.size}${score}`, "", c.pitch, "");
    for (const p of c.player) out.push(`- ${p}`);
    out.push("", `Goes wrong: ${c.escalates}`, "", `Needs: ${c.needs.map((n) => (needWorks(n) ? n : `*${n}*`)).join(", ")}`, "");
  }
  return out.join("\n");
}

function main(args: string[]): number {
  const [verb, ...rest] = args;
  switch (verb) {
    case "check": {
      const files = rest.length ? rest.map((p) => relative(CARDS_DIR, resolve(p))) : cardFiles();
      const loaded = loadCards(files);
      let bad = 0;
      for (const l of loaded) if (l.faults.length) {
        bad++;
        console.log(`content/cast/cards/${l.file}`);
        for (const f of l.faults) console.log(`  ${f}`);
      }
      console.log(`${loaded.length} cards, ${bad} with faults`);
      return bad ? 1 : 0;
    }
    case "kit":
      console.log(kit());
      return 0;
    case "dupes": {
      const threshold = rest[0] !== undefined ? Number(rest[0]) : 0.35;
      const pairs = cardDupes(loadCards().filter((l) => l.card && typeof l.card.pitch === "string" && Array.isArray(l.card.beats)).map((l) => l.card!), threshold);
      for (const p of pairs) console.log(`${p.score.toFixed(2)}  ${p.a}  ${p.b}`);
      console.log(`${pairs.length} pairs at ${threshold} or more`);
      return 0;
    }
    case "tally": {
      const t = tallyCards(soundCards(rest));
      console.log(`${t.cards} cards`);
      const show = (label: string, m: Map<string, number>, mark = false) =>
        console.log(`${label}:\n${[...m].map(([k, n]) => `  ${String(n).padStart(4)}  ${k}${mark && !needWorks(k as (typeof NEEDS)[number]) ? "  (planned)" : ""}`).join("\n")}`);
      show("needs", t.needs, true);
      show("tones", t.tones);
      show("sizes", t.sizes);
      show("places", t.places);
      return 0;
    }
    case "digest": {
      const top = flag(rest, "--top");
      const ranking = existsSync(RANKING) ? (JSON.parse(readFileSync(RANKING, "utf8")) as Record<string, number>) : {};
      console.log(digest(soundCards(rest), ranking, top ? Number(top) : Infinity));
      return 0;
    }
    default:
      console.log("usage: bun tools/cast/cards.ts check [file…] | kit | dupes [threshold] | tally [--keep file] | digest [--keep file] [--top n]");
      return verb ? 1 : 0;
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
