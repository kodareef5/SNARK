// The shop's admin page, its parts that are not the page's wiring (client/admin/shop.ts): the catalogue's draft and each
// change to it, what the draft changes of the catalogue in force, and the page's sections as HTML. Kit and offer contents
// are edited with the loadouts page's entry rows (loadouts.ts).

import type { LoadoutFault } from "../../../shared/loadout/book.ts";
import { OFFER_KINDS, SHOP_ID, SHOP_MOST, shopFaults, type Kit, type Offer, type OfferKind, type SellOffer, type ShopBook } from "../../../shared/shop/book.ts";
import type { BalanceRow, LedgerLine, ShopCatalog } from "../../../shared/shop/page.ts";
import { pointsText } from "../../../shared/shop/rules.ts";
import { esc } from "./format.ts";
import { entriesHtml, entryWarnings, faultAt, markHtml, option, savable, wrong, type Known } from "./loadouts.ts";

export const KIND_WORDS: Readonly<Record<OfferKind, string>> = { items: "Items and tames", xp: "Experience", engram: "Engrams", command: "Console lines", group: "A rank (group)", kit: "A kit's use" };

/** A copy of the book to change, none of it the book in force. */
export const draftOf = (book: ShopBook): ShopBook => JSON.parse(JSON.stringify(book)) as ShopBook;

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const open = { price: 0, groups: [] as string[], minLevel: 0, maxLevel: 0 };

/** `want`, or `want` with the first number after it that `taken` does not hold. */
function freeId(taken: (id: string) => boolean, want: string): string {
  const base = want.slice(0, 28);
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    if (!taken(id)) return id;
  }
}

export const kitOf = (book: ShopBook, id: string): Kit | undefined => book.kits.find((k) => k.id === id);
export const offerOf = (book: ShopBook, id: string): Offer | undefined => book.offers.find((o) => o.id === id);

/** Adds an empty kit and returns its id, or null where the book is full. */
export function addKit(book: ShopBook): string | null {
  if (book.kits.length >= SHOP_MOST.kits) return null;
  const id = freeId((x) => !!kitOf(book, x), "new-kit");
  book.kits.push({ id, label: "New kit", about: "", ...open, groups: [], uses: 1, cooldownMinutes: 0, onlyAtSpawn: false, entries: [], commands: [] });
  return id;
}

/** Adds an offer of `kind` and returns its id, or null where the book is full. */
export function addOffer(book: ShopBook, kind: OfferKind = "items"): string | null {
  if (book.offers.length >= SHOP_MOST.offers) return null;
  const id = freeId((x) => !!offerOf(book, x), "new-offer");
  const o: Offer = { id, label: "New offer", about: "", category: "", kind: "items", ...open, groups: [], price: 100, dayLimit: 0 };
  book.offers.push(o);
  setKind(book, id, kind);
  return id;
}

/** Adds a copy of kit or offer `id` after it, and returns the copy's id, or null. */
export function copyOne(book: ShopBook, list: "kits" | "offers", id: string): string | null {
  const all = book[list] as (Kit | Offer)[];
  const at = all.findIndex((x) => x.id === id);
  if (at < 0 || all.length >= (list === "kits" ? SHOP_MOST.kits : SHOP_MOST.offers)) return null;
  const copy = { ...(JSON.parse(JSON.stringify(all[at])) as Kit | Offer), id: freeId((x) => all.some((y) => y.id === x), `${id.slice(0, 23)}-copy`) };
  copy.label = [...`${copy.label} copy`].slice(0, SHOP_MOST.label).join("");
  all.splice(at + 1, 0, copy);
  return copy.id;
}

/** Removes kit `id`. Returns why not, having changed nothing, or "": one an offer sells is not removed. */
export function removeKit(book: ShopBook, id: string): string {
  const at = book.kits.findIndex((k) => k.id === id);
  if (at < 0) return "There is no such kit.";
  const sold = book.offers.find((o) => o.kind === "kit" && o.kit === id);
  if (sold) return `The offer ${sold.id} sells uses of this kit. Remove it or change it first.`;
  book.kits.splice(at, 1);
  return "";
}

export function removeOffer(book: ShopBook, id: string): boolean {
  const at = book.offers.findIndex((o) => o.id === id);
  if (at < 0) return false;
  book.offers.splice(at, 1);
  return true;
}

/** Gives kit or offer `id` the id `next`; a kit's offers follow it. Returns why not, or "". */
export function renameOne(book: ShopBook, list: "kits" | "offers", id: string, next: string): string {
  const all = book[list] as (Kit | Offer)[];
  const one = all.find((x) => x.id === id);
  if (!one) return "There is no such thing.";
  if (next === id) return "";
  if (!SHOP_ID.test(next)) return "An id is 1 to 32 of a to z, 0 to 9, - and _, and begins with a letter or digit.";
  if (all.some((x) => x.id === next)) return `Another is ${next} already.`;
  one.id = next;
  if (list === "kits") for (const o of book.offers) if (o.kind === "kit" && o.kit === id) o.kit = next;
  return "";
}

/** A change to a kit's or an offer's own fields. */
export type HeadChange = Partial<Omit<Kit, "id" | "entries"> & Omit<Offer, "id" | "entries" | "kind">>;

/** What a field of a kit or an offer holds, as a change to it, or null for what the field does not take. */
export function headChange(field: string, raw: string | boolean): HeadChange | null {
  if (typeof raw === "boolean") return field === "onlyAtSpawn" ? { onlyAtSpawn: raw } : null;
  const t = raw.trim();
  const whole = (most: number): number | null => (/^\d+$/.test(t.replace(/,/g, "")) ? Math.min(most, Number(t.replace(/,/g, ""))) : null);
  const n = ((): number | null => {
    switch (field) {
      case "price": return whole(1_000_000_000);
      case "uses": case "dayLimit": return whole(10_000);
      case "minLevel": case "maxLevel": return whole(1000);
      case "xp": return whole(100_000_000);
      case "cooldownMinutes": return /^\d+(\.\d+)?$/.test(t) ? Math.min(525_600, Number(t)) : null;
      case "hours": return /^\d+(\.\d+)?$/.test(t) ? Math.min(87_600, Number(t)) : null;
      default: return null;
    }
  })();
  if (n !== null) return { [field]: n };
  if (field === "label" || field === "about" || field === "category" || field === "group" || field === "kit") return { [field]: t };
  if (field === "groups") return { groups: t.split(/[\s,]+/).filter((g) => g !== "") };
  if (field === "commands") return { commands: raw.split("\n").map((l) => l.trim()).filter((l) => l !== "") };
  if (field === "engrams") return { engrams: t.split(/[\s,]+/).filter((g) => g !== "") };
  return null;
}

export function setKit(book: ShopBook, id: string, change: HeadChange): boolean {
  const k = kitOf(book, id);
  if (!k) return false;
  for (const key of ["label", "about", "price", "groups", "minLevel", "maxLevel", "uses", "cooldownMinutes", "onlyAtSpawn", "commands"] as const) {
    if (change[key] !== undefined) (k as unknown as Record<string, unknown>)[key] = change[key];
  }
  return true;
}

export function setOffer(book: ShopBook, id: string, change: HeadChange): boolean {
  const o = offerOf(book, id);
  if (!o) return false;
  for (const key of ["label", "about", "category", "price", "groups", "minLevel", "maxLevel", "dayLimit", "xp", "engrams", "commands", "group", "hours", "kit"] as const) {
    if (change[key] !== undefined) (o as unknown as Record<string, unknown>)[key] = change[key];
  }
  return true;
}

/** Makes offer `id` one of `kind`: the fields of its old kind go, and the new kind's come with a start. */
export function setKind(book: ShopBook, id: string, kind: OfferKind): boolean {
  const o = offerOf(book, id);
  if (!o || !OFFER_KINDS.includes(kind)) return false;
  if (o.kind === kind) {
    const has = { items: o.entries, xp: o.xp, engram: o.engrams, command: o.commands, group: o.group, kit: o.kit }[kind];
    if (has !== undefined) return true;
  }
  for (const key of ["entries", "xp", "engrams", "commands", "group", "hours", "kit"] as const) delete o[key];
  o.kind = kind;
  if (kind === "items") o.entries = [];
  if (kind === "xp") o.xp = 1000;
  if (kind === "engram") o.engrams = [];
  if (kind === "command") o.commands = [];
  if (kind === "group") Object.assign(o, { group: "", hours: 0 });
  if (kind === "kit") o.kit = book.kits[0]?.id ?? "";
  return true;
}

/** Adds a thing the shop buys, and returns its index, or -1 where the list is full. */
export function addSell(book: ShopBook): number {
  if (book.sell.length >= SHOP_MOST.sell) return -1;
  book.sell.push({ id: freeId((x) => book.sell.some((s) => s.id === x), "new"), item: "", count: 1, price: 1 });
  return book.sell.length - 1;
}

/** What a buy-back's field holds, as a change, or null for what it does not take. */
export function sellChange(field: string, raw: string): Partial<SellOffer> | null {
  const t = raw.trim();
  if (field === "id" || field === "item") return { [field]: t };
  if ((field === "count" || field === "price") && /^\d+$/.test(t.replace(/,/g, ""))) return { [field]: Number(t.replace(/,/g, "")) };
  return null;
}

export function setSell(book: ShopBook, index: number, change: Partial<SellOffer>): boolean {
  const s = book.sell[index];
  if (!s) return false;
  Object.assign(s, change);
  return true;
}

/** Sets a group's discount, as a share from 0 to 1; a share of 0 or less takes it away. False for no group's name. */
export function setDiscount(book: ShopBook, group: string, share: number): boolean {
  const g = group.trim();
  if (!/^[A-Za-z0-9_.-]{1,64}$/.test(g) || !Number.isFinite(share)) return false;
  for (const k of Object.keys(book.discounts)) if (k.toLowerCase() === g.toLowerCase()) delete book.discounts[k];
  if (share > 0) book.discounts[g] = Math.min(1, share);
  return true;
}

/** Sets a field of the rest: a price, the creatures' level, or the ids never sold. False for what the field does not take. */
export function setRest(book: ShopBook, field: string, raw: string): boolean {
  const t = raw.trim().replace(/,/g, "");
  if (field === "except") {
    book.rest.except = [...new Set(raw.split(/[\s,]+/).filter((id) => id !== ""))];
    return true;
  }
  if (!/^\d+$/.test(t)) return false;
  if (field === "item" || field === "tame") book.rest[field] = Math.min(1_000_000_000, Number(t));
  else if (field === "level") book.rest.level = Math.min(1000, Math.max(1, Number(t)));
  else return false;
  return true;
}

/** What the draft changes of the book in force, a line each, none where they are the same. */
export function differs(inForce: ShopBook, draft: ShopBook): string[] {
  const out: string[] = [];
  if (inForce.name !== draft.name) out.push("the shop's name");
  if (!same(inForce.discounts, draft.discounts)) out.push("the discounts");
  if (!same(inForce.rest, draft.rest)) out.push("what everything else costs");
  const lists = [["kits", "kit"], ["offers", "offer"]] as const;
  for (const [list, word] of lists) {
    const was = new Map((inForce[list] as (Kit | Offer)[]).map((x) => [x.id, x]));
    const now = draft[list] as (Kit | Offer)[];
    for (const x of now) {
      const before = was.get(x.id);
      if (!before) out.push(`${word} ${x.id}: new`);
      else if (!same(before, x)) out.push(`${word} ${x.id}: changed`);
    }
    for (const x of inForce[list] as (Kit | Offer)[]) if (!now.some((y) => y.id === x.id)) out.push(`${word} ${x.id}: removed`);
    if (!out.some((l) => l.startsWith(`${word} `)) && !same(now.map((x) => x.id), (inForce[list] as (Kit | Offer)[]).map((x) => x.id))) out.push(`the order of the ${list}`);
  }
  if (!same(inForce.sell, draft.sell)) out.push(draft.sell.length === inForce.sell.length ? "what the shop buys" : `the shop buys ${draft.sell.length} things, not ${inForce.sell.length}`);
  return out;
}

/** What is wrong with the draft as the page can tell: the book's own checks, and what the catalogue lacks as warnings. */
export function draftFaults(draft: ShopBook, known: Known): LoadoutFault[] {
  const out = shopFaults(draft);
  draft.kits.forEach((k, i) => Array.isArray(k.entries) && out.push(...entryWarnings(k.entries, `kits[${i}].entries`, known)));
  draft.offers.forEach((o, i) => o.kind === "items" && Array.isArray(o.entries) && out.push(...entryWarnings(o.entries, `offers[${i}].entries`, known)));
  draft.sell.forEach((s, i) => s.item !== "" && !known.item.has(s.item) && out.push({ path: `sell[${i}].item`, message: `${s.item} is not among the items the game hands out`, warn: true }));
  if (Array.isArray(draft.rest?.except)) for (const id of draft.rest.except) if (!known.item.has(id) && !known.species.has(id)) out.push({ path: "rest.except", message: `the game has no ${id}`, warn: true });
  return out;
}

/** A book read from a file's text, to become the draft, or why it is none. */
export function parseShop(text: string): { book: ShopBook } | { error: string } {
  let made: unknown;
  try {
    made = JSON.parse(text);
  } catch (err) {
    return { error: `not JSON: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (typeof made === "object" && made !== null && !Array.isArray(made) && (made as { revision?: unknown }).revision === undefined) (made as { revision?: unknown }).revision = 0;
  const faults = shopFaults(made).filter((f) => !f.warn);
  if (faults.length > 0) return { error: `${faults[0]!.path === "" ? "" : `${faults[0]!.path}: `}${faults[0]!.message}${faults.length > 1 ? `, and ${faults.length - 1} more` : ""}` };
  return { book: made as ShopBook };
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** The shop's own fields: its name, what everything it does not list costs, and each group's discount. */
export function headHtml(book: ShopBook, faults: readonly LoadoutFault[]): string {
  const rows = Object.entries(book.discounts).map(([g, d]) =>
    `<tr><td>${esc(g)}</td><td><input data-key="disc.${esc(g)}" data-discount="${esc(g)}" type="number" min="0" max="100" step="1" value="${Math.round(d * 100)}" aria-label="Discount for ${esc(g)}"${wrong(faults, `discounts.${g}`)}> %</td><td class="tools"><button data-do="undiscount" data-group="${esc(g)}" class="risk" title="Take this discount away">×</button></td></tr>`,
  );
  return (
    `<div class="fields"><label>Name <input data-key="name" data-shop="name" value="${esc(book.name)}" maxlength="${SHOP_MOST.label}" style="width: 18em"${wrong(faults, "name")}></label></div>${markHtml(faults.filter((f) => f.path === "name"))}` +
    `<h3>Everything else</h3><p class="faint">Every item the game hands out and every creature is sold too, unless an offer below gives it already: a stack of the item, or the creature in a soul ball. A price of 0 sells none.</p>` +
    `<div class="fields"><label>A stack of any item <input data-key="rest.item" data-rest="item" type="number" min="0" step="1" value="${book.rest.item}" style="width: 7em"${wrong(faults, "rest.item")}></label>` +
    `<label>Any creature <input data-key="rest.tame" data-rest="tame" type="number" min="0" step="1" value="${book.rest.tame}" style="width: 7em"${wrong(faults, "rest.tame")}></label>` +
    `<label>at level <input data-key="rest.level" data-rest="level" type="number" min="1" max="1000" step="1" value="${book.rest.level}" style="width: 5em"${wrong(faults, "rest.level")}></label></div>` +
    `<label class="block">Never sold this way, by id, one a line<textarea data-key="rest.except" data-rest="except" rows="2" spellcheck="false"${wrong(faults, "rest.except")}>${esc(book.rest.except.join("\n"))}</textarea></label>${markHtml(faults.filter((f) => f.path.startsWith("rest")))}` +
    `<h3>Discounts by group</h3><p class="faint">A member of several groups gets the best one.</p>` +
    (rows.length === 0 ? '<p class="dim">No group has a discount.</p>' : `<table class="narrow"><thead><tr><th>Group</th><th>Off every price</th><th></th></tr></thead><tbody>${rows.join("")}</tbody></table>`) +
    `<div class="bar"><input id="disc-group" list="groups" placeholder="a group" aria-label="Group" style="width: 12em"><input id="disc-share" type="number" min="1" max="100" step="1" placeholder="%" aria-label="Share off" style="width: 5em"><button data-do="discount">Add a discount</button></div>`
  );
}

/** Kits or offers as a list to pick from, each with its price and how much is wrong with it. */
export function pickHtml(book: ShopBook, list: "kits" | "offers", selected: string, faults: readonly LoadoutFault[], currency: string): string {
  const all = book[list] as (Kit | Offer)[];
  if (all.length === 0) return `<p class="dim">None yet.</p>`;
  return all
    .map((x, i) => {
      const at = faultAt(faults, `${list}[${i}]`);
      const bad = at.filter((f) => !f.warn).length;
      const marks = [
        bad > 0 ? `<span class="chip bad">${plural(bad, "fault")}</span>` : "",
        at.length > bad ? `<span class="chip warn">${plural(at.length - bad, "warning")}</span>` : "",
        x.groups.length > 0 ? `<span class="chip">${esc(x.groups.join(", "))}</span>` : "",
      ].join("");
      const what = list === "kits" ? `${plural((x as Kit).uses, "free use")}` : KIND_WORDS[(x as Offer).kind] ?? (x as Offer).kind;
      const price = x.price === 0 ? "free" : `${pointsText(x.price)} ${esc(currency)}`;
      return `<button class="pick${x.id === selected ? " on" : ""}" data-pick="${list}" data-id="${esc(x.id)}"><b>${esc(x.label)}</b><span class="faint">${esc(x.id)} · ${esc(what)} · ${price}</span>${marks === "" ? "" : `<span class="marks">${marks}</span>`}</button>`;
    })
    .join("");
}

/** The fields a kit and an offer share: id, label, about, price, who may take it. */
function termsHtml(scope: "kit" | "offer", x: Kit | Offer, path: string, faults: readonly LoadoutFault[]): string {
  const f = (field: string, label: string, input: string): string => `<label>${label} ${input.replace("<input", `<input data-key="${scope}.${field}" data-${scope}="${field}"`).replace("<textarea", `<textarea data-key="${scope}.${field}" data-${scope}="${field}"`)}</label>`;
  return (
    `<div class="fields">` +
    f("id", "Id", `<input value="${esc(x.id)}" maxlength="32" spellcheck="false" style="width: 12em"${wrong(faults, `${path}.id`)}>`) +
    f("label", "Label", `<input value="${esc(x.label)}" maxlength="${SHOP_MOST.label}" style="width: 16em"${wrong(faults, `${path}.label`)}>`) +
    f("price", "Price", `<input type="number" min="0" step="1" value="${x.price}" style="width: 7em"${wrong(faults, `${path}.price`)}>`) +
    `</div><div class="fields">` +
    `<label class="grow">About ${`<input data-key="${scope}.about" data-${scope}="about" value="${esc(x.about)}" maxlength="${SHOP_MOST.about}"${wrong(faults, `${path}.about`)}>`}</label></div>` +
    `<div class="fields">` +
    f("groups", "For groups", `<input value="${esc(x.groups.join(", "))}" list="groups" placeholder="everyone" style="width: 14em"${wrong(faults, `${path}.groups`)}>`) +
    f("minLevel", "Least level", `<input type="number" min="0" max="1000" step="1" value="${x.minLevel}" style="width: 5em"${wrong(faults, `${path}.minLevel`)}>`) +
    f("maxLevel", "Most level", `<input type="number" min="0" max="1000" step="1" value="${x.maxLevel}" style="width: 5em"${wrong(faults, `${path}.maxLevel`)}>`) +
    `</div>`
  );
}

const linesHtml = (scope: "kit" | "offer", lines: readonly string[] | undefined, path: string, faults: readonly LoadoutFault[]): string =>
  `<label class="block">Console lines, one a line. {id}, {name} and {team} are the buyer's.<textarea data-key="${scope}.commands" data-${scope}="commands" rows="3" spellcheck="false"${wrong(faults, `${path}.commands`)}>${esc((lines ?? []).join("\n"))}</textarea></label>`;

/** Kit `index` as the page shows it: its fields, its entries as the loadouts page's rows, and its console lines. */
export function kitHtml(book: ShopBook, index: number, known: Known, faults: readonly LoadoutFault[]): string {
  const k = book.kits[index];
  if (!k) return '<p class="dim">Choose a kit, or make a new one.</p>';
  const path = `kits[${index}]`;
  const own = faults.filter((f) => f.path.startsWith(`${path}.`) && !f.path.startsWith(`${path}.entries[`));
  return (
    termsHtml("kit", k, path, faults) +
    `<div class="fields">` +
    `<label>Free uses <input data-key="kit.uses" data-kit="uses" type="number" min="0" step="1" value="${k.uses}" style="width: 5em"${wrong(faults, `${path}.uses`)}></label>` +
    `<label>Minutes between uses <input data-key="kit.cooldownMinutes" data-kit="cooldownMinutes" type="number" min="0" step="1" value="${k.cooldownMinutes}" style="width: 6em"${wrong(faults, `${path}.cooldownMinutes`)}></label>` +
    `<label><input type="checkbox" data-key="kit.onlyAtSpawn" data-kit="onlyAtSpawn"${k.onlyAtSpawn ? " checked" : ""}> Only just after a survivor is made or rises</label>` +
    `</div>${markHtml(own)}` +
    `<div data-entries="kit">${entriesHtml(k.entries, `${path}.entries`, known, faults, { most: SHOP_MOST.entries, empty: "No items and no tames." })}</div>` +
    linesHtml("kit", k.commands, path, faults)
  );
}

/** Offer `index` as the page shows it: its fields, then what its kind gives. */
export function offerHtml(book: ShopBook, index: number, known: Known, catalog: ShopCatalog, faults: readonly LoadoutFault[]): string {
  const o = book.offers[index];
  if (!o) return '<p class="dim">Choose an offer, or make a new one.</p>';
  const path = `offers[${index}]`;
  const own = faults.filter((f) => f.path.startsWith(`${path}.`) && !f.path.startsWith(`${path}.entries[`));
  const kinds = OFFER_KINDS.map((k) => option(k, KIND_WORDS[k], k === o.kind)).join("");
  let gives = "";
  if (o.kind === "items") gives = `<div data-entries="offer">${entriesHtml(o.entries ?? [], `${path}.entries`, known, faults, { most: SHOP_MOST.entries, empty: "Add at least one item or tame." })}</div>`;
  else if (o.kind === "xp") gives = `<div class="fields"><label>Experience <input data-key="offer.xp" data-offer="xp" type="number" min="1" step="1" value="${o.xp ?? 0}" style="width: 9em"${wrong(faults, `${path}.xp`)}></label></div>`;
  else if (o.kind === "engram") {
    const names = (o.engrams ?? []).map((e) => catalog.engrams.find((g) => g.id === e)?.label ?? `${e} (not in the game)`);
    gives = `<div class="fields"><label class="grow">Engrams learned, by id <input data-key="offer.engrams" data-offer="engrams" list="engrams" value="${esc((o.engrams ?? []).join(", "))}" spellcheck="false"${wrong(faults, `${path}.engrams`)}></label></div><p class="faint">${esc(names.join(", "))}</p>`;
  } else if (o.kind === "command") gives = linesHtml("offer", o.commands, path, faults);
  else if (o.kind === "group") {
    gives = `<div class="fields"><label>Group <input data-key="offer.group" data-offer="group" list="groups" value="${esc(o.group ?? "")}" style="width: 12em"${wrong(faults, `${path}.group`)}></label>` +
      `<label>For hours <input data-key="offer.hours" data-offer="hours" type="number" min="0" step="1" value="${o.hours ?? 0}" style="width: 6em"${wrong(faults, `${path}.hours`)}></label><span class="faint">0 is for good. Only an open group with no cheat is sold.</span></div>`;
  } else if (o.kind === "kit") {
    const gone = o.kit && !kitOf(book, o.kit) ? option(o.kit, `${o.kit} (no such kit)`, true) : "";
    gives = `<div class="fields"><label>One more use of <select data-key="offer.kit" data-offer="kit"${wrong(faults, `${path}.kit`)}>${gone}${book.kits.map((k) => option(k.id, `${k.label} (${k.id})`, k.id === o.kit)).join("")}</select></label></div>`;
  }
  return (
    termsHtml("offer", o, path, faults) +
    `<div class="fields">` +
    `<label>Gives <select data-key="offer.kind" data-offer="kind">${kinds}</select></label>` +
    `<label>Category <input data-key="offer.category" data-offer="category" list="categories" value="${esc(o.category)}" maxlength="${SHOP_MOST.category}" style="width: 10em"${wrong(faults, `${path}.category`)}></label>` +
    `<label>A day, at most <input data-key="offer.dayLimit" data-offer="dayLimit" type="number" min="0" step="1" value="${o.dayLimit}" style="width: 5em"${wrong(faults, `${path}.dayLimit`)}></label><span class="faint">0 is no limit.</span>` +
    `</div>${markHtml(own)}${gives}`
  );
}

/** What the shop buys, a row each. */
export function sellHtml(book: ShopBook, known: Known, faults: readonly LoadoutFault[], currency: string): string {
  const rows = book.sell.map((s, i) => {
    const at = `sell[${i}]`;
    const said = faultAt(faults, at);
    const cell = (field: keyof SellOffer, input: string): string => `<td>${input.replace("<input", `<input data-key="sell.${i}.${field}" data-sell="${field}"`)}</td>`;
    return (
      `<tr data-row="${i}"><td class="n faint">${i + 1}</td>` +
      cell("id", `<input value="${esc(s.id)}" maxlength="32" spellcheck="false" style="width: 9em"${wrong(faults, `${at}.id`)}>`) +
      cell("item", `<input value="${esc(s.item)}" list="things" placeholder="an item" spellcheck="false"${wrong(faults, `${at}.item`)}>`) +
      `<td class="dim">${esc(known.item.get(s.item)?.label ?? "")}</td>` +
      cell("count", `<input type="number" min="1" step="1" value="${s.count}"${wrong(faults, `${at}.count`)}>`) +
      cell("price", `<input type="number" min="1" step="1" value="${s.price}"${wrong(faults, `${at}.price`)}>`) +
      `<td class="tools"><button data-do="unsell" data-row="${i}" class="risk" title="The shop no longer buys this">×</button></td></tr>` +
      (said.length === 0 ? "" : `<tr class="said"><td></td><td colspan="6">${markHtml(said)}</td></tr>`)
    );
  });
  return (
    `<div class="scroll"><table><thead><tr><th></th><th>Id</th><th>Item</th><th></th><th>Count</th><th>Pays ${esc(currency)}</th><th></th></tr></thead><tbody>${rows.join("")}</tbody></table></div>` +
    (book.sell.length === 0 ? '<p class="dim">The shop buys nothing.</p>' : "") +
    `<div class="bar"><button data-do="sell"${book.sell.length >= SHOP_MOST.sell ? " disabled" : ""}>Add a thing the shop buys</button><span class="faint">${book.sell.length} of ${SHOP_MOST.sell}</span></div>`
  );
}

/** What stands between the draft and the catalogue in force: its changes and faults, and the revision a save lost to. */
export function barHtml(revision: number, changes: readonly string[], faults: readonly LoadoutFault[], conflict: number): string {
  const stops = faults.filter((f) => !f.warn);
  const lost = conflict < 0 ? "" : `<div class="warn">The catalogue changed: another editor saved revision ${conflict} since this page read it. <button data-do="theirs">Read theirs, and lose these changes</button> <button data-do="over" class="risk">Save over revision ${conflict}</button></div>`;
  const tools = `<button data-do="export" title="The draft as a file.">Export JSON</button><button data-do="import-json" title="A catalogue from a file becomes the draft. Nothing is saved until Save.">Import JSON</button>`;
  if (changes.length === 0) return `<div class="bar"><span class="dim">The catalogue in force, revision ${revision}. A change here is a draft until it is saved.</span><span class="grow"></span>${tools}</div>${lost}`;
  const said = stops.length === 0 ? "" : `<div class="bad">${stops.slice(0, 6).map((f) => `${esc(f.path)}: ${esc(f.message)}`).join("<br>")}${stops.length > 6 ? `<br>and ${stops.length - 6} more` : ""}</div>`;
  return (
    `<div class="bar"><b>Not saved</b><span class="dim">${plural(changes.length, "change")} to revision ${revision}</span><span class="grow"></span>` +
    `<input id="note" placeholder="what this save is for" maxlength="200" style="width: 20em" aria-label="What this save is for"><button data-do="save" class="go"${stops.length > 0 ? " disabled" : ""}>Save</button><button data-do="discard">Discard</button>${tools}</div>` +
    `<div class="faint lines">${changes.slice(0, 12).map(esc).join("<br>")}${changes.length > 12 ? `<br>and ${changes.length - 12} more` : ""}</div>${said}${lost}`
  );
}

/** The datalists the shop's fields offer beside the loadouts' items and creatures. */
export function shopListsHtml(catalog: ShopCatalog, groups: readonly string[], book: ShopBook): string {
  const options = (all: readonly string[]): string => all.map((v) => `<option value="${esc(v)}"></option>`).join("");
  const categories = [...new Set(book.offers.map((o) => o.category).filter((c) => c !== ""))].sort();
  return `<datalist id="engrams">${catalog.engrams.map((e) => `<option value="${esc(e.id)}">${esc(e.label)}</option>`).join("")}</datalist><datalist id="groups">${options(groups)}</datalist><datalist id="categories">${options(categories)}</datalist>`;
}

/** Hours and minutes from minutes. */
const playedText = (m: number): string => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`);

/** Balances, the richest first, each row with what changes it. */
export function balancesHtml(rows: readonly BalanceRow[], currency: string, bank: boolean, chosen: string): string {
  if (rows.length === 0) return '<p class="dim">No survivor found has points.</p>';
  const body = rows.map((r) =>
    `<tr class="${r.id === chosen ? "on" : ""}"><td>${esc(r.name || "(no name)")}</td><td class="faint">${esc(r.id)}</td><td class="num">${pointsText(r.wallet)}</td>${bank ? `<td class="num">${pointsText(r.bank)}</td>` : ""}<td class="faint">${playedText(r.played)}</td>` +
    `<td class="tools"><button data-do="choose" data-id="${esc(r.id)}" title="Change this survivor's points">Change</button><button data-do="history" data-id="${esc(r.id)}" title="This survivor's ledger">Ledger</button></td></tr>`,
  );
  return `<div class="scroll"><table><thead><tr><th>Survivor</th><th>ID</th><th class="num">${esc(currency)}</th>${bank ? '<th class="num">Bank</th>' : ""}<th>Played</th><th></th></tr></thead><tbody>${body.join("")}</tbody></table></div>`;
}

const signed = (n: number): string => (n > 0 ? `+${pointsText(n)}` : n < 0 ? `−${pointsText(-n)}` : "0");

/** The ledger's rows, the newest first. */
export function ledgerHtml(rows: readonly LedgerLine[], bank: boolean): string {
  if (rows.length === 0) return '<p class="dim">No changes yet.</p>';
  const body = rows.map((r) =>
    `<tr><td class="faint">${esc(new Date(r.at).toISOString().slice(0, 16).replace("T", " "))}</td><td>${esc(r.name || r.id)}</td><td class="num">${signed(r.wallet)}</td><td class="num">${pointsText(r.walletAfter)}</td>${bank ? `<td class="num">${signed(r.bank)}</td><td class="num">${pointsText(r.bankAfter)}</td>` : ""}<td>${esc(r.reason)}</td><td class="faint">${esc(r.by)}</td></tr>`,
  );
  return `<div class="scroll"><table><thead><tr><th>When (UTC)</th><th>Survivor</th><th class="num">Wallet</th><th class="num">After</th>${bank ? '<th class="num">Bank</th><th class="num">After</th>' : ""}<th>Why</th><th>By</th></tr></thead><tbody>${body.join("")}</tbody></table></div>`;
}

/** Whether the faults leave the draft fit to save. */
export { savable };
