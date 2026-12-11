// An ArkShop config.json made into a plan: the catalogue it would save, what it left out and why, and the settings its
// TimedPointsReward asks for. Nothing is written here. ARK's blueprints are read by their last name, which is matched
// against the game's item and creature ids and labels; one with no single match is named in the plan, never guessed.

import { createHash } from "node:crypto";
import type { Entry, ItemEntry, TameEntry } from "../../shared/loadout/book.ts";
import type { LoadoutCatalog, LoadoutItem } from "../../shared/loadout/catalog.ts";
import { readLooseJson } from "../../shared/permissions/chat.ts";
import { SHOP_ID, SHOP_MOST, type Kit, type Offer, type SellOffer, type ShopBook } from "../../shared/shop/book.ts";
import type { SettingAsked } from "../../shared/shop/page.ts";
import { POINTS_MOST } from "../../shared/shop/rules.ts";

/** The most characters an ArkShop config may be. */
export const ARKSHOP_TEXT_MOST = 2 * 1024 * 1024;
/** The most notes a plan carries; the rest are counted. */
const NOTES_MOST = 300;

export interface ShopImportPlan {
  /** The catalogue an apply saves over the revision it names. */
  readonly book: ShopBook;
  readonly notes: readonly string[];
  readonly settings: readonly SettingAsked[];
}

export type ShopPlanned = { readonly ok: true; readonly plan: ShopImportPlan } | { readonly ok: false; readonly reason: string };

export interface ShopImportOptions {
  /** The catalogue in force: its name and discounts stay, and its revision is the one an apply saves over. */
  readonly inForce: ShopBook;
  readonly catalog: LoadoutCatalog;
  /** Each engram and the item it teaches. */
  readonly engrams: readonly { id: string; item: string }[];
  /** This game's console command names. */
  readonly commands: Iterable<string>;
  /** Whether a permission group of the name exists. */
  readonly group: (name: string) => boolean;
  /** The drop book's tiers with ARK's crate level each stands for, and its classes. */
  readonly tiers: readonly { key: string; level: number }[];
  readonly classes: readonly string[];
}

/** A digest of what a plan would save and say: an apply goes ahead only if the plan is still the one shown. */
export const shopPlanDigest = (p: ShopImportPlan): string => createHash("sha256").update(JSON.stringify([p.book, p.notes, p.settings])).digest("hex");

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown, fallback: number): number => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const clamp = (v: number, least: number, most: number): number => Math.min(most, Math.max(least, Math.round(v)));
const GROUP = /^[A-Za-z0-9_.-]{1,64}$/;

/** ARK's class name in a blueprint path: PrimalItemResource_Wood of Blueprint'/Game/.../PrimalItemResource_Wood.PrimalItemResource_Wood'. */
export function arkName(blueprint: string): string {
  let s = blueprint.trim().replace(/^[A-Za-z]*'/, "").replace(/'$/, "");
  s = s.slice(s.lastIndexOf("/") + 1);
  if (s.includes(".")) s = s.slice(s.lastIndexOf(".") + 1);
  return s.replace(/_C$/, "");
}

/** The words a class name says of the thing, without ARK's prefixes and suffixes: CookedMeat is ["cooked", "meat"]. */
export function arkWords(name: string, creature: boolean): string[] {
  let s = creature
    ? name.replace(/_Character_BP.*$|_Character$|_BP$/i, "")
    : name.replace(/^PrimalItem(?:_Weapon|Resource_|Consumable_|Ammo_|Armor_|Structure_|Costume_|Skin_|Dye_|Trophy_|_)?/, "").replace(/_Child$|_BP$|_Base$/i, "");
  s = s.replace(/^_+/, "");
  return s.split(/_+|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/).map((w) => w.toLowerCase()).filter((w) => w !== "");
}

const squash = (words: readonly string[]): string => words.join("");
const sorted = (words: readonly string[]): string => [...words].sort().join(" ");
const wordsOf = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w !== "");
const short = (id: string): string => id.slice(id.indexOf(":") + 1);

/** The game's things by the words of their id and label, for ARK's names to be looked up in. */
class Lookup {
  private readonly exact = new Map<string, Set<string>>();
  private readonly loose = new Map<string, Set<string>>();
  readonly ids: readonly string[];

  constructor(things: readonly { id: string; label: string }[]) {
    this.ids = things.map((t) => t.id);
    for (const t of things) {
      for (const words of [wordsOf(short(t.id)), wordsOf(t.label)]) {
        this.add(this.exact, squash(words), t.id);
        this.add(this.loose, sorted(words), t.id);
      }
    }
  }

  private add(map: Map<string, Set<string>>, key: string, id: string): void {
    if (key === "") return;
    const at = map.get(key) ?? new Set();
    at.add(id);
    map.set(key, at);
  }

  /** The one id the words name, else the ids they could name: none or several. */
  find(words: readonly string[]): string | string[] {
    for (const [map, key] of [[this.exact, squash(words)], [this.loose, sorted(words)]] as const) {
      const at = map.get(key);
      if (at && at.size === 1) return [...at][0]!;
      if (at && at.size > 1) return [...at];
    }
    return [];
  }
}

/** The plan as it is made: what goes in the book, and what the admin is told. */
class Draft {
  readonly notes: string[] = [];
  private unsaid = 0;
  private readonly told = new Set<string>();

  note(line: string): void {
    if (this.notes.length < NOTES_MOST) this.notes.push(line);
    else this.unsaid++;
  }

  /** A note said once however many entries call for it. */
  once(key: string, line: string): void {
    if (this.told.has(key)) return;
    this.told.add(key);
    this.note(line);
  }

  close(): string[] {
    return this.unsaid > 0 ? [...this.notes, `and ${this.unsaid} more notes`] : this.notes;
  }
}

/** ARK's item quality as a number, as this game names its qualities: by ARK's crafting thresholds. */
function qualityOf(q: number): number {
  const at = [1.25, 2.5, 4.5, 7, 10];
  let k = 0;
  while (k < at.length && q >= at[k]!) k++;
  return k;
}

/** A label of up to SHOP_MOST.label characters from ArkShop's description, and the rest as the about. */
function labelled(description: string, key: string): { label: string; about: string } {
  const d = description.replace(/\s+/g, " ").trim();
  if (d === "") return { label: key.slice(0, SHOP_MOST.label), about: "" };
  const chars = [...d];
  if (chars.length <= SHOP_MOST.label) return { label: d, about: "" };
  const cut = chars.slice(0, SHOP_MOST.label - 1).join("");
  const space = cut.lastIndexOf(" ");
  return { label: `${space > 10 ? cut.slice(0, space) : cut}…`, about: chars.slice(0, SHOP_MOST.about).join("") };
}

/** An id the book takes from ArkShop's key, not one `seen` has already. */
function idFrom(key: string, seen: Set<string>): string {
  const base = key.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[-_]+|-+$/g, "").slice(0, 28) || "imported";
  let id = base;
  for (let n = 2; seen.has(id) || !SHOP_ID.test(id); n++) id = `${base}-${n}`;
  seen.add(id);
  return id;
}

/**
 * Plans the catalogue an ArkShop config.json would make: its kits, offers and buy-backs in place of the book's, with its
 * name and discounts kept. What cannot be brought over is left out and named in the notes.
 */
export function planArkShop(raw: string, opts: ShopImportOptions): ShopPlanned {
  if (raw.length > ARKSHOP_TEXT_MOST) return { ok: false, reason: `That is too long: an ArkShop config is read up to ${ARKSHOP_TEXT_MOST / 1024 / 1024} MB.` };
  const json = readLooseJson(raw);
  if (!json.ok) return { ok: false, reason: `That is not JSON: ${json.reason}` };
  if (!isObject(json.value)) return { ok: false, reason: "An ArkShop config is a JSON object." };
  const doc = json.value;
  if (!isObject(doc.Kits) && !isObject(doc.ShopItems) && !isObject(doc.SellItems) && !isObject(doc.General)) {
    return { ok: false, reason: "That is not an ArkShop config: it has no Kits, ShopItems, SellItems or General." };
  }
  const d = new Draft();
  const items = new Lookup(opts.catalog.items);
  const species = new Lookup(opts.catalog.species);
  const itemById = new Map<string, LoadoutItem>(opts.catalog.items.map((i) => [i.id, i]));
  const commands = new Set([...opts.commands].map((c) => c.toLowerCase()));

  /** The item a blueprint names, or null with the reason told. */
  const itemOf = (blueprint: unknown, at: string): string | null => {
    const name = arkName(text(blueprint));
    if (name === "") return d.note(`${at}: an item has no Blueprint, so it is left out.`), null;
    const found = items.find(arkWords(name, false));
    if (typeof found === "string") return found;
    d.note(found.length === 0 ? `${at}: the game has no item for ${name}, so it is left out.` : `${at}: ${name} could be ${found.join(" or ")}, so it is left out.`);
    return null;
  };

  /** The creature a blueprint names: by its words, else as the one species whose id begins with ARK's short name. */
  const speciesOf = (blueprint: unknown, at: string): string | null => {
    const name = arkName(text(blueprint));
    if (name === "") return d.note(`${at}: a creature has no Blueprint, so it is left out.`), null;
    const words = arkWords(name, true);
    const found = species.find(words);
    if (typeof found === "string") return found;
    const stem = squash(words);
    const begins = found.length === 0 && stem.length >= 3 ? species.ids.filter((id) => squash(wordsOf(short(id))).startsWith(stem)) : [];
    if (begins.length === 1) {
      d.once(`species:${name}`, `${name} is read as ${begins[0]}.`);
      return begins[0]!;
    }
    const could = found.length > 0 ? found : begins;
    d.note(could.length === 0 ? `${at}: the game has no creature for ${name}, so it is left out.` : `${at}: ${name} could be ${could.join(" or ")}, so it is left out.`);
    return null;
  };

  const itemEntry = (e: unknown, at: string): ItemEntry | null => {
    if (!isObject(e)) return null;
    const id = itemOf(e.Blueprint, at);
    if (id === null) return null;
    const out: ItemEntry = { item: id, count: clamp(num(e.Amount, 1), 1, 10_000), place: "bag" };
    const known = itemById.get(id);
    const q = num(e.Quality, 0);
    if (q > 0 && known?.quality) {
      out.quality = qualityOf(q);
      d.once("quality", `ARK's item quality numbers are read by its crafting thresholds: below 1.25 is ${opts.catalog.quality[0] ?? "the lowest"}, 10 and up ${opts.catalog.quality.at(-1) ?? "the highest"}.`);
    }
    if (e.ForceBlueprint === true) {
      if (known?.blueprint) out.blueprint = true;
      else d.note(`${at}: ${id} is never a blueprint here, so the item itself is given.`);
    }
    return out;
  };

  const tameEntry = (e: unknown, at: string): TameEntry | null => {
    if (!isObject(e)) return null;
    const id = speciesOf(e.Blueprint, at);
    if (id === null) return null;
    const saddle = text(e.SaddleBlueprint) !== "";
    const fits = opts.catalog.species.find((s) => s.id === id)?.saddle ?? false;
    if (saddle && !fits) d.note(`${at}: no saddle fits ${id}, so it comes without one.`);
    for (const key of ["Neutered", "Gender", "StryderHead", "StryderChest", "StyderChest", "GachaResources", "PreventCryo"]) {
      if (e[key] !== undefined && e[key] !== false && e[key] !== -1 && e[key] !== "random") d.once(`dino:${key}`, `A creature's ${key} has no match here and is not read.`);
    }
    return { tame: id, level: clamp(num(e.Level, 1), 1, 1000), saddled: saddle && fits, place: "bag" };
  };

  /** A console line of ArkShop's, with its words for the survivor as this game writes them. */
  const lineOf = (e: unknown, at: string): string | null => {
    const raw = isObject(e) ? text(e.Command) : text(e);
    if (raw === "" || /[\r\n]/.test(raw)) return null;
    const line = raw.replace(/\{steamid\}|\{playerid\}|\{eosid\}/gi, "{id}").replace(/\{tribeid\}/gi, "{team}").replace(/\{playername\}|\{charactername\}/gi, "{name}").slice(0, 200);
    if (line !== raw) d.once("placeholders", "ArkShop's {steamid} and {playerid} are written {id} here, {tribeid} {team}, and a name {name}.");
    const word = line.split(/\s+/)[0]!.toLowerCase();
    if (!commands.has(word)) d.note(`${at}: the console here has no command ${word}. The line is kept as it is: change it before anyone buys it.`);
    if (isObject(e) && e.ExecuteAsAdmin === false) d.once("as-admin", "Every console line of a kit or offer runs with an admin's rights here, as ArkShop's ExecuteAsAdmin does.");
    return line;
  };

  const groupsOf = (v: unknown, at: string): string[] => {
    const out: string[] = [];
    for (const word of text(v).split(",").map((w) => w.trim()).filter((w) => w !== "")) {
      if (!GROUP.test(word)) d.note(`${at}: ${JSON.stringify(word)} is not a group's name, so it is left out.`);
      else if (!out.some((g) => g.toLowerCase() === word.toLowerCase())) out.push(word);
      if (GROUP.test(word) && !opts.group(word)) d.once(`group:${word.toLowerCase()}`, `There is no group ${word} here yet: make it on the permissions page, or nobody may take what names it.`);
    }
    if (out.length > SHOP_MOST.groups) d.note(`${at}: only the first ${SHOP_MOST.groups} groups are kept.`);
    return out.slice(0, SHOP_MOST.groups);
  };

  const terms = (e: Record<string, unknown>, at: string) => {
    const minLevel = clamp(num(e.MinLevel, 0), 0, 1000);
    let maxLevel = clamp(num(e.MaxLevel, 0), 0, 1000);
    if (maxLevel > 0 && maxLevel < minLevel) {
      d.note(`${at}: its MaxLevel is below its MinLevel, so it has no most.`);
      maxLevel = 0;
    }
    return { price: clamp(num(e.Price, 0), 0, POINTS_MOST), groups: groupsOf(e.Permissions, at), minLevel: minLevel <= 1 ? 0 : minLevel, maxLevel };
  };

  /** At most `most` of `entries`, the rest named. */
  const capped = <T>(all: T[], most: number, at: string, what: string): T[] => {
    if (all.length > most) d.note(`${at}: only the first ${most} ${what} are kept, of ${all.length}.`);
    return all.slice(0, most);
  };

  // Kits.
  const kitIds = new Set<string>();
  const kits: Kit[] = [];
  const kitKeys = isObject(doc.Kits) ? Object.entries(doc.Kits) : [];
  for (const [key, k] of kitKeys) {
    const at = `kit ${key}`;
    if (!isObject(k)) {
      d.note(`${at} is not an object, so it is left out.`);
      continue;
    }
    if (kits.length >= SHOP_MOST.kits) {
      d.note(`${at}: the book holds ${SHOP_MOST.kits} kits at most, so it and those after it are left out.`);
      break;
    }
    const id = idFrom(key, kitIds);
    if (id !== key) d.note(`kit ${key} is called ${id} here.`);
    const entries: Entry[] = [
      ...list(k.Items).map((e, i) => itemEntry(e, `${at}, item ${i + 1}`)),
      ...list(k.Dinos).map((e, i) => tameEntry(e, `${at}, creature ${i + 1}`)),
    ].filter((e): e is ItemEntry | TameEntry => e !== null);
    const lines = list(k.Commands).map((e, i) => lineOf(e, `${at}, command ${i + 1}`)).filter((l): l is string => l !== null);
    if (entries.length === 0 && lines.length === 0 && (list(k.Items).length > 0 || list(k.Dinos).length > 0 || list(k.Commands).length > 0)) d.note(`${at} gives nothing here: none of what it held is in the game.`);
    kits.push({
      id,
      ...labelled(text(k.Description), key),
      ...terms(k, at),
      uses: clamp(num(k.DefaultAmount, 1), 0, 10_000),
      cooldownMinutes: 0,
      onlyAtSpawn: k.OnlyFromSpawn === true,
      entries: capped(entries, SHOP_MOST.entries, at, "items and creatures"),
      commands: capped(lines, SHOP_MOST.commands, at, "console lines"),
    });
  }

  // Offers.
  const offerIds = new Set<string>();
  const offers: Offer[] = [];
  const shopKeys = isObject(doc.ShopItems) ? Object.entries(doc.ShopItems) : [];
  for (const [key, o] of shopKeys) {
    const at = `offer ${key}`;
    if (!isObject(o)) {
      d.note(`${at} is not an object, so it is left out.`);
      continue;
    }
    if (offers.length >= SHOP_MOST.offers) {
      d.note(`${at}: the book holds ${SHOP_MOST.offers} offers at most, so it and those after it are left out.`);
      break;
    }
    const type = text(o.Type).toLowerCase();
    const head = { ...labelled(text(o.Description), key), ...terms(o, at), dayLimit: 0 };
    let made: Omit<Offer, "id" | "label" | "about" | "price" | "groups" | "minLevel" | "maxLevel" | "dayLimit"> | null = null;
    if (type === "item") {
      const entries = list(o.Items).map((e, i) => itemEntry(e, `${at}, item ${i + 1}`)).filter((e): e is ItemEntry => e !== null);
      if (entries.length > 0) made = { kind: "items", category: "Items", entries: capped(entries, SHOP_MOST.entries, at, "items") };
      else d.note(`${at} is left out: none of its items is in the game.`);
    } else if (type === "dino") {
      const tame = tameEntry(o, at);
      if (tame) made = { kind: "items", category: "Creatures", entries: [tame] };
    } else if (type === "experience") {
      if (o.GiveToDino === true) d.note(`${at}: experience goes to the survivor here, not to a creature it rides.`);
      const xp = clamp(num(o.Amount, 0), 0, 100_000_000);
      if (xp >= 1) made = { kind: "xp", category: "Experience", xp };
      else d.note(`${at} is left out: it gives no experience.`);
    } else if (type === "unlockengram") {
      const engrams: string[] = [];
      list(o.Items).forEach((e, i) => {
        const item = isObject(e) ? itemOf(e.Blueprint, `${at}, engram ${i + 1}`) : null;
        if (item === null) return;
        const engram = opts.engrams.find((g) => g.item === item);
        if (engram) engrams.push(engram.id);
        else d.note(`${at}, engram ${i + 1}: no engram here teaches ${item}, so it is left out.`);
      });
      if (engrams.length > 0) made = { kind: "engram", category: "Engrams", engrams: capped(engrams, 64, at, "engrams") };
      else d.note(`${at} is left out: none of its engrams is in the game.`);
    } else if (type === "command") {
      const lines = list(o.Items).map((e, i) => lineOf(e, `${at}, command ${i + 1}`)).filter((l): l is string => l !== null);
      if (lines.length > 0) made = { kind: "command", category: "Commands", commands: capped(lines, SHOP_MOST.commands, at, "console lines") };
      else d.note(`${at} is left out: it has no console line.`);
    } else if (type === "beacon") {
      const crate = text(o.ClassName);
      const level = Number(/Level(\d+)/i.exec(crate)?.[1] ?? NaN);
      const tier = opts.tiers.find((t) => t.level === level);
      const cls = opts.classes[0];
      if (tier && cls) {
        made = { kind: "command", category: "Drops", commands: [`supply call here ${tier.key} ${cls}`] };
        d.note(`${at}: ${crate} is a ${tier.key} drop of the class ${cls}, called where the buyer stands. ARK's crates have no class: choose one on this page.`);
      } else d.note(`${at} is left out: the drop book has no tier for ${crate || "its crate"}.`);
    } else d.note(`${at} is left out: ArkShop's type ${JSON.stringify(type)} has no match here.`);
    if (!made) continue;
    const id = idFrom(key, offerIds);
    if (id !== key) d.note(`offer ${key} is called ${id} here.`);
    offers.push({ id, ...head, ...made } as Offer);
  }

  // What the shop buys.
  const sellIds = new Set<string>();
  const sell: SellOffer[] = [];
  const sellKeys = isObject(doc.SellItems) ? Object.entries(doc.SellItems) : [];
  for (const [key, s] of sellKeys) {
    const at = `buy-back ${key}`;
    if (!isObject(s)) continue;
    if (sell.length >= SHOP_MOST.sell) {
      d.note(`${at}: the book buys ${SHOP_MOST.sell} things at most, so it and those after it are left out.`);
      break;
    }
    if (text(s.Type).toLowerCase() !== "item") {
      d.note(`${at} is left out: the shop buys only items.`);
      continue;
    }
    const item = itemOf(s.Blueprint, at);
    if (item === null) continue;
    const price = clamp(num(s.Price, 0), 0, POINTS_MOST);
    if (price < 1) {
      d.note(`${at} is left out: it pays nothing.`);
      continue;
    }
    const id = idFrom(key, sellIds);
    if (id !== key) d.note(`buy-back ${key} is called ${id} here.`);
    sell.push({ id, item, count: clamp(num(s.Amount, 1), 1, 10_000), price });
  }

  // Points for time played: settings, which the admin sets.
  const settings: SettingAsked[] = [];
  const timed = isObject(doc.General) && isObject(doc.General.TimedPointsReward) ? doc.General.TimedPointsReward : null;
  if (timed) {
    const on = timed.Enabled !== false;
    settings.push({ name: "ShopRewardMinutes", value: String(on ? clamp(num(timed.Interval, 15), 0, 1440) : 0) });
    if (!on) d.note("TimedPointsReward is off in the file: ShopRewardMinutes=0 pays nothing for time.");
    const amounts = isObject(timed.Groups)
      ? Object.entries(timed.Groups).flatMap(([g, v]) => (GROUP.test(g) && isObject(v) ? [`${g}=${clamp(num(v.Amount, 0), 0, POINTS_MOST)}`] : []))
      : [];
    if (amounts.length > 0) settings.push({ name: "ShopRewardGroups", value: amounts.join(", ") });
    if (typeof timed.StackRewards === "boolean") settings.push({ name: "ShopRewardStack", value: timed.StackRewards ? "True" : "False" });
  }

  const book: ShopBook = { ...opts.inForce, kits, offers, sell };
  return { ok: true, plan: { book, notes: d.close(), settings } };
}
