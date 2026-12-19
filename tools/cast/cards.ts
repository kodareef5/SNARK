// Cast's idea cards, for writers and for the person who picks (planning/workstreams/cast-cards.md).
//
//   bun tools/cast/cards.ts check [--strict] [file or folder…]   every card, or these, held to the format (format 2
//                                                    with --strict); non-zero on a fault
//   bun tools/cast/cards.ts kit                      the vocabulary a writer needs, as compact text
//   bun tools/cast/cards.ts items                    the items the cards wish for, with why and which cards, as Markdown
//   bun tools/cast/cards.ts dupes [threshold]        pairs of cards too much alike (default 0.35)
//   bun tools/cast/cards.ts tally [--keep file]      how often each need, tone, size and place comes up
//   bun tools/cast/cards.ts digest [--keep file] [--top n]   a Markdown digest, by ranking.json when there is one
//
// A keep file is card ids, one a line (# for a comment), or a JSON list of them.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { CAST_CATALOGUE } from "../../content/cast/index.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { TURRET_GUNS } from "../../content/items/turrets.ts";
import { EMOTES } from "../../shared/anim/emotes.ts";
import { CARD_PLACES, ITEM_KINDS, MECHANISMS, NEEDS, PLANNED_NEEDS, REPEATS, SIZES, SIZES_2, TONES, cardDupes, checkCard, needWorks, tallyCards, wishedItems, type Card, type CardKnown } from "../../shared/cast/card.ts";
import { BEAST_TEMPLATE, CAPABILITIES, SPOT_TAGS } from "../../shared/cast/catalogue.ts";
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
export function loadCards(files = cardFiles(), dir = CARDS_DIR, known = worldKnown(), strict = false): Loaded[] {
  return files.map((file) => {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(resolve(dir, file), "utf8"));
    } catch (e) {
      return { file, faults: [`does not parse as JSON: ${(e as Error).message}`] };
    }
    const faults = checkCard(raw, known, file, strict);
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

export const EXAMPLE_2 = {
  format: 2,
  id: "street:sign_spinner",
  name: "The sign spinner",
  pitch: "A man spins a GOING OUT OF BUSINESS sign for a store that has been closing for eleven years. The owner is about to replace him with a trike that cannot drop it.",
  roles: [{ role: "spinner", who: "a wiry man who is very good at this, cast:pedestrian" }, { role: "owner", who: "the store's owner, in a car worth more than the store" }],
  place: ["storefront", "corner"],
  player: ["Ask for a go with the sign", "Bring the owner customers, so the spinner keeps his job", "Kick the sign into the road", "Sell the owner a better trike"],
  could_go: "The trike knocks over the display; the spinner is hired back at double pay and teaches the player three tricks.",
  beats: ["He spins and points at the store", "He spins harder at the player, as a challenge", "The owner pulls up with the trike", "One of them keeps the corner"],
  tone: ["comic", "wholesome"],
  size: "local",
  repeat: "sometimes",
  mechanisms: ["competent-npc", "role-substitution", "competing-services"],
  npc_objectives: [{ role: "spinner", wants: "to keep the only job he is great at" }, { role: "owner", wants: "a sign that spins for free" }],
  without_player: "The trike spins the sign for an hour, wanders off after a dodo, and the spinner gets his corner back.",
  interruptions: ["Rain: both stand under the awning and argue about whose fault the weather is"],
  transferable_roles: ["any shopkeeper can be the owner", "a tamed dilo can replace the trike"],
  persistent_effects: ["the store's corner has a spinner or a trike from then on", "a spinner who was helped waves and shouts the player's name"],
  natural_variations: ["a mattress store", "a raid insurance office", "a sign that says CLOSED FOREVER, OPEN TODAY"],
  failure_conditions: ["the sign is destroyed", "the owner leaves"],
  reusable_mechanics: ["a person and a tame competing for one job", "a street worker who remembers who helped"],
  if_hostile: {
    harassed: "He spins the sign closer and closer to the player's face, smiling",
    attacked: "He blocks with the sign, then uses it as a club",
    killed: "The owner puts the sign on the trike and calls it a promotion",
    after: "A new spinner on that corner spins a sign that says the player's name and BANNED",
  },
  worth: ["the spinner's spare sign, a light melee weapon", "a 10% discount at the store while he works there", "bad luck: kicking the sign gives a small chance it lands on your own car"],
  needs: ["walk", "emote", "speech", "drive", "give", "follow", "memory"],
  new_items: [{ name: "spinner sign", kind: "weapon", why: "the spinner's tool, given or taken; a light, silly club" }],
  lines: ["Eleven years! Last days!", "You don't spin the sign. The sign spins you."],
};

/** The vocabulary a writer needs, short enough to put in a prompt. */
export function kit(): string {
  const defs = registry();
  const out: string[] = ["# Cast idea cards: the kit", ""];
  out.push("Pitch a city encounter the player can change.");
  out.push("One card a file: content/cast/cards/<pack>/<name>.json, id <pack>:<name>, lower snake case. Check: bun tools/cast/cards.ts check", "");
  out.push(wrap("place (spot tags)", SPOT_TAGS));
  const spots = new Set<string>(SPOT_TAGS);
  out.push(wrap("place (planned)", CARD_PLACES.filter((p) => !spots.has(p))));
  out.push(wrap("needs (work today)", CAPABILITIES));
  out.push(wrap("needs (planned)", PLANNED_NEEDS.filter((n) => !needWorks(n))));
  out.push(wrap("tone", TONES), `size: ${SIZES.join(" | ")}    repeat: ${REPEATS.join(" | ")}    hours: [from, to), wraps past midnight`, "");
  out.push("Archetypes for who (or describe someone new)\n  id | name | wants | struggles");
  for (const a of CAST_CATALOGUE.archetypes.filter((x) => x.id !== BEAST_TEMPLATE)) out.push(`  ${a.id} | ${a.name.toLowerCase()} | ${a.wants.join(", ")} | ${a.struggles.join(", ")}`);
  // An emote with no name is one the game plays by itself (a teleport's), not one a person chooses.
  out.push("", wrap("emotes", EMOTES.filter((e) => e.name !== "").map((e) => e.id)));
  const species = (cls: string) => defs.filter((d) => d.type === "species" && (d as { class?: string }).class === cls).map((d) => d.id.replace(/^core:/, "")).filter((n) => !n.startsWith("zz"));
  out.push(wrap("creatures", species("creature")), wrap("vehicles", species("vehicle")), "");
  out.push("items (ids are core:<name>, by kind):");
  const groups = new Map<string, string[]>();
  const sets = new Set<string>();
  // A turret's own gun is held by no hand, and neither is a round only such a gun fires.
  const rounds = (ids: (id: string) => boolean): string[] => defs.flatMap((d) => (d.type === "item" && ids(d.id) ? ((d as { weapon?: { ammo?: string[] } }).weapon?.ammo ?? []) : []));
  const handRounds = new Set(rounds((id) => !TURRET_GUNS.includes(id)));
  const fitted = new Set([...TURRET_GUNS, ...rounds((id) => TURRET_GUNS.includes(id)).filter((a) => !handRounds.has(a))]);
  for (const d of defs) if (d.type === "item") {
    const name = d.id.replace(/^core:/, "");
    // A sports ball is thrown as a weapon is, but a writer looks for it as a ball.
    const cls = (d as { sportBall?: unknown }).sportBall ? "sport" : (d as { class?: string }).class ?? "other";
    if (name.startsWith("zz") || name.endsWith("_fertile") || cls === "dye" || fitted.has(d.id)) continue;
    if (cls === "armor") sets.add(name.replace(/_[a-z]+$/, ""));
    else (groups.get(cls) ?? groups.set(cls, []).get(cls)!).push(name);
  }
  groups.set("armor (<set>_hat _shirt _pants _gloves _boots)", [...sets]);
  // The creature list above names every species. Sample the long item families that repeat their names.
  for (const [cls, names] of groups) {
    const cap = cls === "egg" || cls === "saddle" || cls === "structure" ? 12 : 36;
    out.push(wrap(`  ${cls}`, names.length > cap ? [...names.slice(0, cap), `(+${names.length - cap})`] : names));
  }
  out.push("", "FORMAT 2 (write every new card in it; bun tools/cast/cards.ts check --strict holds you to it):");
  out.push("  format:2 id name pitch(1-2 sentences, a turn, ≤320 chars) roles[{role,who}] place[] player[≥2 that change the outcome]");
  out.push("  could_go (one way it could go, not a set ending) beats[2-6, ≤140 chars] tone[] size repeat needs[] items?[] lines?[≤6, ≤120 chars] hours?[from,to]");
  out.push(`  size: ${SIZES_2.join(" | ")}  (micro: two people, seconds; local: a few people, minutes; group: an event; spectacle: rare and huge)`);
  out.push(wrap("  mechanisms[≥1]", MECHANISMS));
  out.push("  npc_objectives[{role,wants}] one per role: what each wants for itself");
  out.push("  without_player: how it resolves when nobody touches it    interruptions[≥1]: what an unrelated event nearby does");
  out.push("  transferable_roles?[]: who else could play a role    persistent_effects[≥1]: what changes in the world afterwards");
  out.push("  natural_variations[≥2]    failure_conditions[≥1]: when it just ends    reusable_mechanics[≥1]: what else gains from building it");
  out.push("  if_hostile{harassed,attacked,killed,after?}: what its people do when the player is a menace, and what follows later");
  out.push("  worth[≥1]: what taking part can gain, cost, or bring by luck (an item, money, a favour, information, access, an ally, bad luck)");
  out.push(wrap("  new_items?[{name,kind,why}]: items it needs that the game lacks; kind", ITEM_KINDS));
  out.push("", "example (format 2):", `{\n${Object.entries(EXAMPLE_2).map(([k, v]) => ` "${k}": ${JSON.stringify(v)}`).join(",\n")}\n}`, "");
  out.push("round one's format (older cards only): escalates in place of could_go, size simple | medium | big, none of format 2's fields.", "");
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
    out.push("", `${c.format === 2 ? "Could go" : "Goes wrong"}: ${c.could_go ?? c.escalates}`);
    if (c.worth?.length) out.push("", `Worth: ${c.worth.join("; ")}`);
    if (c.if_hostile) out.push("", `If the player is a menace: ${c.if_hostile.attacked}; killed, ${c.if_hostile.killed}${c.if_hostile.after ? `; later, ${c.if_hostile.after}` : ""}`);
    out.push("", `Needs: ${c.needs.map((n) => (needWorks(n) ? n : `*${n}*`)).join(", ")}`, "");
  }
  return out.join("\n");
}

/** The items the cards wish for, as Markdown for whoever makes items: most wanted first, each with every card's reason. */
export function itemsList(cards: readonly Card[]): string {
  const items = wishedItems(cards);
  const out = [`# Items the city's people need: ${items.length}`, "", "Wished for by Cast's idea cards and not in the game yet. Each lists its kinds, and why each card wants it.", ""];
  for (const i of items) {
    out.push(`## ${i.name} (${i.kinds.join(", ")}) · ${i.uses.length} card${i.uses.length === 1 ? "" : "s"}`, "");
    for (const u of i.uses) out.push(`- \`${u.card}\`: ${u.why}`);
    out.push("");
  }
  return out.join("\n");
}

function main(args: string[]): number {
  const [verb, ...rest] = args;
  switch (verb) {
    case "check": {
      const strict = rest.includes("--strict");
      const paths = rest.filter((a) => a !== "--strict");
      // A folder names every card in it.
      const files = paths.length ? paths.flatMap((p) => {
        const at = relative(CARDS_DIR, resolve(p));
        return existsSync(resolve(p)) && statSync(resolve(p)).isDirectory() ? cardFiles().filter((f) => f.startsWith(`${at}/`) || at === "") : [at];
      }) : cardFiles();
      const loaded = loadCards(files, CARDS_DIR, worldKnown(), strict);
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
      show("mechanisms", t.mechanisms);
      return 0;
    }
    case "items":
      console.log(itemsList(soundCards(rest)));
      return 0;
    case "digest": {
      const top = flag(rest, "--top");
      const ranking = existsSync(RANKING) ? (JSON.parse(readFileSync(RANKING, "utf8")) as Record<string, number>) : {};
      console.log(digest(soundCards(rest), ranking, top ? Number(top) : Infinity));
      return 0;
    }
    default:
      console.log("usage: bun tools/cast/cards.ts check [--strict] [file or folder…] | kit | items | dupes [threshold] | tally [--keep file] | digest [--keep file] [--top n]");
      return verb ? 1 : 0;
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
