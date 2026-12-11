import { adminContext } from "./shell.ts";
// The admin's shop page: the catalogue (server/admin/shop-routes.ts), changed as a draft and saved whole with the revision
// it was read at; balances and the ledger; and an ArkShop import, checked and then applied. What it shows is made in
// client/core/admin/shop.ts; this is the page's wiring.

import type { Entry, LoadoutFault } from "../../shared/loadout/book.ts";
import { SHOP_MOST, type OfferKind, type ShopBook } from "../../shared/shop/book.ts";
import type { BalanceRow, LedgerLine, ShopBookWire, ShopCatalog, ShopImportAnswer } from "../../shared/shop/page.ts";
import { $, ask } from "./dom.ts";
import { addTo, changeIn, datalistsHtml, fieldChange, knownOf, moveIn, picked, removeIn, withServer, type Known } from "../core/admin/loadouts.ts";
import {
  addKit, addOffer, addSell, balancesHtml, barHtml, copyOne, differs, draftFaults, draftOf, headChange, headHtml, importHtml, kitHtml, kitOf, ledgerHtml, offerHtml, offerOf,
  parseShop, pickHtml, removeKit, removeOffer, renameOne, sellChange, sellHtml, setDiscount, setKind, setKit, setOffer, setSell, shopListsHtml,
} from "../core/admin/shop.ts";

/** The page's state: the catalogue in force as read, the draft and its faults, and the revision a save lost to. */
const S = {
  wire: null as ShopBookWire | null,
  known: null as Known | null,
  catalog: null as ShopCatalog | null,
  draft: null as ShopBook | null,
  faults: [] as LoadoutFault[],
  kit: "",
  offer: "",
  conflict: -1,
  balances: [] as BalanceRow[],
  chosen: "",
  plan: null as ShopImportAnswer | null,
  planned: "",
};

let toSay: [text: string, kind: string] | null = null;
const say = (text: string, kind = "dim"): void => {
  toSay = null;
  $("msg").textContent = text;
  $("msg").className = kind;
};
const failed = (err: unknown): void => say(err instanceof Error ? err.message : String(err), "bad");

async function post(what: string, body: unknown): Promise<{ status: number; answer: Record<string, unknown> }> {
  const r = await fetch((await adminContext()).api(`shop/${what}`), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, answer: (await r.json().catch(() => ({}))) as Record<string, unknown> };
}

/** What names the field in hand, so that it is in hand again after the page is drawn anew. */
function fieldInHand(): string {
  const a = document.activeElement as HTMLElement | null;
  if (!a || a === document.body) return "";
  if (a.dataset.key) return `[data-key="${a.dataset.key}"]`;
  const list = a.closest<HTMLElement>("[data-entries]")?.dataset.entries;
  if (a.dataset.field && list) return `[data-entries="${list}"] tr[data-entry="${a.closest<HTMLElement>("tr")?.dataset.entry ?? ""}"] [data-field="${a.dataset.field}"]`;
  return a.id === "" ? "" : `#${a.id}`;
}

function draw(): void {
  const { wire, draft, known, catalog } = S;
  if (!wire || !draft || !known || !catalog) return;
  due = false;
  if (toSay) say(...toSay);
  if (!kitOf(draft, S.kit)) S.kit = draft.kits[0]?.id ?? "";
  if (!offerOf(draft, S.offer)) S.offer = draft.offers[0]?.id ?? "";
  $("world").textContent = `revision ${wire.revision}${wire.builtin ? ", the built-in catalogue" : ""} · the shop is ${wire.enabled ? "open" : "closed: ShopEnabled=True opens it"} · points are called ${wire.currency}`;
  const note = (document.getElementById("note") as HTMLInputElement | null)?.value ?? "";
  const held = fieldInHand();
  $("bar").innerHTML = barHtml(wire.revision, differs(wire.book, draft), S.faults, S.conflict);
  const again = document.getElementById("note") as HTMLInputElement | null;
  if (again) again.value = note;
  $("head").innerHTML = headHtml(draft, S.faults);
  $("kits").innerHTML = pickHtml(draft, "kits", S.kit, S.faults, wire.currency);
  $("kit").innerHTML = kitHtml(draft, draft.kits.findIndex((k) => k.id === S.kit), known, S.faults);
  $("offers").innerHTML = pickHtml(draft, "offers", S.offer, S.faults, wire.currency);
  $("offer").innerHTML = offerHtml(draft, draft.offers.findIndex((o) => o.id === S.offer), known, catalog, S.faults);
  $("sell").innerHTML = sellHtml(draft, known, S.faults, wire.currency);
  document.getElementById("shop-lists")?.remove();
  document.body.insertAdjacentHTML("beforeend", `<div id="shop-lists" hidden>${shopListsHtml(catalog, wire.groups, draft)}</div>`);
  $("balances").innerHTML = balancesHtml(S.balances, wire.currency, wire.bank, S.chosen);
  $("import").innerHTML = importHtml(S.plan, differs(wire.book, draft).length > 0);
  if (held !== "") document.querySelector<HTMLElement>(held)?.focus();
}

// A field left for a button is changed as the button is pressed: the page is drawn after the click.
let due = false;
let pressed = false;
function later(): void {
  due = true;
  setTimeout(() => {
    if (due && !pressed) draw();
  }, 0);
}
const released = (): void => {
  pressed = false;
  if (due) later();
};
const waits = (at: EventTarget | null): boolean => at instanceof Element && at.closest("select") === null && at.closest("button, label, input[type=checkbox]") !== null;
addEventListener("mousedown", (e) => void (pressed = waits(e.target)), true);
addEventListener("mouseup", released, true);
addEventListener("blur", released);

function changed(now = false): void {
  S.faults = draftFaults(S.draft!, S.known!);
  if (now) draw();
  else later();
}

/** Reads the catalogue in force, and the item catalogue the first time, and begins a draft of it. */
async function start(said = "", kind = "dim"): Promise<void> {
  const wire = (await (await ask("shop/book.json")).json()) as ShopBookWire;
  if (!S.catalog) {
    S.catalog = (await (await ask("shop/catalog.json")).json()) as ShopCatalog;
    S.known = knownOf(S.catalog);
    document.body.insertAdjacentHTML("beforeend", datalistsHtml(S.known));
  }
  S.wire = wire;
  S.draft = draftOf(wire.book);
  S.conflict = -1;
  S.faults = withServer(draftFaults(S.draft, S.known!), wire.warnings);
  say(said, kind);
  draw();
}

async function save(expected: number): Promise<void> {
  const note = (document.getElementById("note") as HTMLInputElement | null)?.value ?? "";
  const { status, answer } = await post("book", { book: S.draft, expected, note });
  if (status === 200) {
    const warned = ((answer.warnings as LoadoutFault[] | undefined) ?? []).length;
    const made = `Saved as revision ${String(answer.revision)}`;
    await start(warned === 0 ? `${made}.` : `${made}, with ${warned === 1 ? "1 warning" : `${warned} warnings`}, shown where each is.`, warned === 0 ? "well" : "warn");
  } else if (status === 409) {
    S.conflict = Number(answer.revision);
    say("Not saved: the catalogue changed. Another editor saved first.", "warn");
    draw();
  } else if (status === 422) {
    S.faults = withServer(S.faults.filter((f) => f.warn === true), (answer.faults as LoadoutFault[] | undefined) ?? []);
    say("Not saved: the catalogue has faults. Each is shown where it is.", "bad");
    draw();
  } else say(`Not saved: ${String(answer.error ?? status)}`, "bad");
}

/** The balances: of those found by `find`, or the richest. */
async function balances(find: string): Promise<void> {
  const top = Math.max(1, Math.min(200, Number($<HTMLInputElement>("top").value) || 25));
  const got = (await (await ask(`shop/balances.json?${new URLSearchParams(find === "" ? { top: String(top) } : { find })}`)).json()) as { rows: BalanceRow[] };
  S.balances = got.rows;
  draw();
}

async function ledger(id: string): Promise<void> {
  const got = (await (await ask(`shop/ledger.json?${new URLSearchParams({ id, limit: "100" })}`)).json()) as { rows: LedgerLine[] };
  $("ledger").innerHTML = ledgerHtml(got.rows, S.wire?.bank ?? false);
}

async function changePoints(set: boolean): Promise<void> {
  const id = $<HTMLInputElement>("who").value.trim();
  const amount = Number($<HTMLInputElement>("amount").value);
  if (id === "" || !Number.isSafeInteger(amount)) return say("Give a survivor's ID and a whole amount.", "warn");
  if (set && !confirm(`Set the wallet of ${id} to ${amount}?`)) return;
  const { status, answer } = await post("points", { id, amount, set });
  if (status !== 200) return say(String(answer.error ?? status), "bad");
  const row = answer.row as BalanceRow;
  S.chosen = row.id;
  const at = S.balances.findIndex((r) => r.id === row.id);
  if (at >= 0) S.balances[at] = row;
  else S.balances.unshift(row);
  say(`${row.name || row.id} has ${row.wallet} ${S.wire?.currency ?? ""}.`, "well");
  draw();
  await ledger($<HTMLInputElement>("ledger-who").value.trim());
}

async function checkImport(): Promise<void> {
  const text = $<HTMLTextAreaElement>("arkshop").value;
  if (text.trim() === "") return say("Paste an ArkShop config, or choose its file.", "warn");
  const { status, answer } = await post("import", { do: "plan", text });
  if (status !== 200) {
    S.plan = null;
    draw();
    return say(`Not read: ${String(answer.error ?? status)}`, "bad");
  }
  S.plan = answer as unknown as ShopImportAnswer;
  S.planned = text;
  say("Checked. Nothing is changed until Apply.");
  draw();
}

async function applyImport(): Promise<void> {
  const plan = S.plan;
  if (!plan || !S.wire || !S.draft) return;
  if (differs(S.wire.book, S.draft).length > 0 && !confirm("The draft has changes that are not saved. Apply the import and lose them?")) return;
  const { status, answer } = await post("import", { do: "apply", text: S.planned, digest: plan.digest });
  if (status === 200) {
    S.plan = answer as unknown as ShopImportAnswer;
    return start(`Imported from ArkShop as revision ${String(answer.revision)}.`, "well");
  }
  if (status === 409 && typeof answer.digest === "string") {
    S.plan = answer as unknown as ShopImportAnswer;
    say(String(answer.why ?? answer.error), "warn");
    return draw();
  }
  say(`Not imported: ${String(answer.why || answer.error || status)}`, "bad");
}

/** The entries of the kit or offer a control of the entry rows belongs to. */
function entriesOf(at: Element): Entry[] | null {
  const d = S.draft!;
  const list = at.closest<HTMLElement>("[data-entries]")?.dataset.entries;
  if (list === "kit") return kitOf(d, S.kit)?.entries ?? null;
  if (list === "offer") return offerOf(d, S.offer)?.entries ?? null;
  return null;
}

async function act(at: HTMLElement): Promise<void> {
  const { wire, draft: d } = S;
  if (!wire || !d) return;
  const what = at.dataset.do!;
  const index = Number(at.dataset.entry ?? at.dataset.row);
  if (what === "item" || what === "tame" || what === "up" || what === "down" || what === "del") {
    const entries = entriesOf(at);
    if (!entries) return;
    if (what === "item" || what === "tame") addTo(entries, what, SHOP_MOST.entries);
    else if (what === "del") removeIn(entries, index);
    else moveIn(entries, index, what === "up" ? -1 : 1);
  } else if (what === "new-kit" || what === "copy-kit") {
    const id = what === "new-kit" ? addKit(d) : copyOne(d, "kits", S.kit);
    if (id === null) return say("The catalogue holds no more kits.", "warn");
    S.kit = id;
  } else if (what === "remove-kit") {
    const why = removeKit(d, S.kit);
    if (why !== "") return say(why, "warn");
  } else if (what === "new-offer" || what === "copy-offer") {
    const id = what === "new-offer" ? addOffer(d) : copyOne(d, "offers", S.offer);
    if (id === null) return say("The catalogue holds no more offers.", "warn");
    S.offer = id;
  } else if (what === "remove-offer") removeOffer(d, S.offer);
  else if (what === "sell") addSell(d);
  else if (what === "unsell") removeIn(d.sell, index);
  else if (what === "discount") {
    const share = Number($<HTMLInputElement>("disc-share").value) / 100;
    if (!setDiscount(d, $<HTMLInputElement>("disc-group").value, share) || !(share > 0)) return say("Name a group and a share from 1 to 100.", "warn");
  } else if (what === "undiscount") setDiscount(d, at.dataset.group!, 0);
  else if (what === "discard") [S.draft, S.conflict] = [draftOf(wire.book), -1];
  else if (what === "save") return save(wire.revision);
  else if (what === "over") return save(S.conflict);
  else if (what === "theirs") return start("Read again.");
  else if (what === "import-json") return $<HTMLInputElement>("file").click();
  else if (what === "export") {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([`${JSON.stringify(d, null, 1)}\n`], { type: "application/json" }));
    a.download = `shop-r${wire.revision}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    return;
  } else if (what === "find") return balances($<HTMLInputElement>("find").value.trim());
  else if (what === "top") return balances("");
  else if (what === "choose") {
    S.chosen = at.dataset.id!;
    $<HTMLInputElement>("who").value = S.chosen;
    $("amount").focus();
    return draw();
  } else if (what === "history") {
    $<HTMLInputElement>("ledger-who").value = at.dataset.id!;
    await ledger(at.dataset.id!);
    return void $("ledger-part").scrollIntoView({ block: "start" });
  } else if (what === "ledger") return ledger($<HTMLInputElement>("ledger-who").value.trim());
  else if (what === "ledger-all") {
    $<HTMLInputElement>("ledger-who").value = "";
    return ledger("");
  } else if (what === "add-points" || what === "set-points") return changePoints(what === "set-points");
  else if (what === "check-import") return checkImport();
  else if (what === "apply-import") return applyImport();
  else return;
  changed(true);
}

document.addEventListener("click", (e) => {
  const at = (e.target as HTMLElement).closest<HTMLElement>("[data-do],[data-pick]");
  if (!at) return;
  if (at.dataset.pick !== undefined) {
    if (at.dataset.pick === "kits") S.kit = at.dataset.id!;
    else S.offer = at.dataset.id!;
    return draw();
  }
  void act(at).catch(failed);
});

document.addEventListener("change", (e) => {
  const at = e.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  const { wire, draft: d, known } = S;
  if (!wire || !d || !known) return;
  const ticked = at instanceof HTMLInputElement && at.type === "checkbox";
  if (at.id === "file" || at.id === "arkshop-file") {
    const file = (at as HTMLInputElement).files?.[0];
    if (!file) return;
    void file.text().then((text) => {
      at.value = "";
      if (at.id === "arkshop-file") {
        $<HTMLTextAreaElement>("arkshop").value = text;
        return checkImport();
      }
      const made = parseShop(text);
      if ("error" in made) return say(`Not read: ${made.error}`, "bad");
      made.book.revision = wire.revision;
      S.draft = made.book;
      say("Read from the file. Not saved yet.");
      changed(true);
    }).catch(failed);
    return;
  }
  if (at.id === "arkshop" || at.id === "find" || at.id === "top" || at.id === "who" || at.id === "amount" || at.id === "ledger-who" || at.id === "disc-group" || at.id === "disc-share" || at.id === "note") return;
  const value = ticked ? (at as HTMLInputElement).checked : at.value;
  if (at.dataset.shop === "name") d.name = at.value.trim();
  else if (at.dataset.discount !== undefined) setDiscount(d, at.dataset.discount, Number(at.value) / 100);
  else if (at.dataset.kit !== undefined || at.dataset.offer !== undefined) {
    const scope = at.dataset.kit !== undefined ? "kits" : "offers";
    const field = (at.dataset.kit ?? at.dataset.offer)!;
    const id = scope === "kits" ? S.kit : S.offer;
    if (field === "id") {
      const next = at.value.trim();
      const why = renameOne(d, scope, id, next);
      if (why === "") scope === "kits" ? (S.kit = next) : (S.offer = next);
      toSay = [why, "warn"];
    } else if (field === "kind") setKind(d, id, at.value as OfferKind);
    else {
      const change = headChange(field, value);
      if (change) scope === "kits" ? setKit(d, id, change) : setOffer(d, id, change);
      toSay = [change ? "" : "That is not what this field takes.", "warn"];
    }
  } else if (at.dataset.sell !== undefined) {
    const raw = at.dataset.sell === "item" ? picked(known, at.value, "item") || at.value : at.value;
    const change = sellChange(at.dataset.sell, raw);
    if (change) setSell(d, Number(at.closest<HTMLElement>("tr")?.dataset.row), change);
    toSay = [change ? "" : "That is not what this field takes.", "warn"];
  } else if (at.dataset.field) {
    const entries = entriesOf(at);
    const field = at.dataset.field;
    const raw = ticked ? (at as HTMLInputElement).checked : field === "item" || field === "tame" ? picked(known, at.value, field) || at.value : at.value;
    const change = fieldChange(field, raw);
    if (change && entries) changeIn(entries, Number(at.closest<HTMLElement>("tr")?.dataset.entry), change, known);
    toSay = [change ? "" : "That is not what this field takes.", "warn"];
  } else return;
  changed();
});

addEventListener("beforeunload", (e) => {
  if (S.wire && S.draft && differs(S.wire.book, S.draft).length > 0) e.preventDefault();
});
start()
  .then(() => Promise.all([balances(""), ledger("")]))
  .catch(failed);
