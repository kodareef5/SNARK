// What the shop's admin page asks of a world (planning/workstreams/shop.md): the catalogue, balances and the ledger read
// with GET; a save, a balance's change and an ArkShop import with POST, behind the admin pages' gate (gate.ts). A change
// is refused as the loadouts page's is (loadout-routes.ts): 403 from another site, 400 for a body the route does not
// take, 409 for a catalogue saved over another editor's, 422 for one with faults. Every change is an act in the admin log.

import { shopErrors, shopFaults, type ShopBook } from "../../shared/shop/book.ts";
import { loadoutCatalog } from "../../shared/loadout/catalog.ts";
import type { BalanceRow, LedgerLine, ShopBookWire, ShopCatalog, ShopImportAnswer } from "../../shared/shop/page.ts";
import { POINTS_MOST, pointsText } from "../../shared/shop/rules.ts";
import { isSurvivorId } from "../../shared/permissions/model.ts";
import type { Actor } from "../acts.ts";
import { shopSurvivor } from "../commands/shop.ts";
import type { Host } from "../host.ts";
import { ARKSHOP_TEXT_MOST, planArkShop, shopPlanDigest, type ShopImportPlan, type ShopPlanned } from "../shop/import.ts";
import type { Account } from "../shop/store.ts";
import { actorOf, onlyRead, stillHolds } from "./gate.ts";
import { body, refusedWrite } from "./supply-routes.ts";

const JSON_HEADERS = { "content-type": "application/json", "cache-control": "no-store" };
const json = (answer: unknown, status = 200): Response => new Response(JSON.stringify(answer), { status, headers: JSON_HEADERS });
/** The largest body a change may be: an ArkShop config at its largest, as JSON text. */
export const SHOP_BODY_MOST = ARKSHOP_TEXT_MOST * 2 + 4096;
const STALE = "The catalogue was saved by another editor since this page read it.";
const PLAN_CHANGED = "What the import would do changed since it was checked. Nothing was changed: look at what it would do now, and apply that.";
/** The most balances a page asks for at once. */
const ROWS_MOST = 200;

export class ShopRoutes {
  private readonly host: Host;
  private catalog = "";

  constructor(host: Host) {
    this.host = host;
  }

  /** The answer to a request under /admin/shop/, or null for any other path. `at` is the path as the gate reads it. */
  answer(req: Request, at: string, url: URL): Response | Promise<Response> | null {
    if (!at.startsWith("/admin/shop/")) return null;
    const what = at.slice("/admin/shop/".length);
    if (what.endsWith(".json")) {
      if (req.method !== "GET" && req.method !== "HEAD") return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
      return this.read(what.slice(0, -5), url);
    }
    const no = refusedWrite(req);
    if (no) return no;
    const by = actorOf(req);
    return body(req, SHOP_BODY_MOST).then((b) => {
      if (b === null) return json({ error: "Expected a JSON object no larger than an ArkShop config." }, 400);
      // A check changes nothing, so it waits for no rank.
      if (what === "import" && b.do === "plan") {
        onlyRead(req);
        return this.importing(b, by);
      }
      return stillHolds(req, this.host) ?? this.write(what, b, by);
    });
  }

  private read(what: string, url: URL): Response {
    const { shop, points, permissions } = this.host;
    if (what === "book") {
      const book = shop.book();
      const wire: ShopBookWire = {
        revision: book.revision,
        builtin: book.revision === 0,
        book,
        warnings: shopFaults(book, this.host.world.reg).filter((f) => f.warn),
        groups: permissions.groups().map((g) => g.name),
        currency: points.currency(),
        enabled: points.enabled(),
        bank: points.bankOn(),
      };
      return json(wire);
    }
    if (what === "catalog") {
      // The content does not change while the world runs.
      if (this.catalog === "") {
        const catalog: ShopCatalog = { ...loadoutCatalog(this.host.world.reg), engrams: this.engrams().map((e) => ({ id: e.id, label: e.label })) };
        this.catalog = JSON.stringify(catalog);
      }
      return new Response(this.catalog, { headers: JSON_HEADERS });
    }
    if (what === "balances") {
      const find = (url.searchParams.get("find") ?? "").trim();
      const top = Math.max(1, Math.min(ROWS_MOST, Math.floor(Number(url.searchParams.get("top"))) || 50));
      return json({ rows: find === "" ? this.host.shopStore.top(top).map((a) => this.row(a)) : this.found(find, top) });
    }
    if (what === "ledger") {
      const id = (url.searchParams.get("id") ?? "").trim();
      const limit = Math.max(1, Math.min(500, Math.floor(Number(url.searchParams.get("limit"))) || 100));
      const names = new Map<string, string>();
      const name = (who: string): string => names.get(who) ?? (names.set(who, this.nameOf(who)), names.get(who)!);
      const rows: LedgerLine[] = this.host.shopStore.ledger(id === "" ? null : id, limit).map((r) => ({
        seq: r.seq, at: r.at, id: r.id, name: name(r.id), wallet: r.wallet, bank: r.bank, walletAfter: r.walletAfter, bankAfter: r.bankAfter, reason: r.reason, by: r.by,
      }));
      return json({ rows });
    }
    return json({ error: "No such page." }, 404);
  }

  private write(what: string, b: Record<string, unknown>, by: Actor): Response {
    if (what === "book") {
      const expected = b.expected;
      if (typeof expected !== "number" || !Number.isSafeInteger(expected) || expected < 0) return json({ error: "A save names the revision it was made from." }, 400);
      if (typeof b.book !== "object" || b.book === null || Array.isArray(b.book)) return json({ error: "A save carries the catalogue." }, 400);
      const note = typeof b.note === "string" ? b.note.replace(/[\r\n\t]+/g, " ").trim().slice(0, 200) : "";
      return this.save({ ...(b.book as ShopBook), revision: expected }, expected, by, `shop catalogue saved${note === "" ? "" : ` (${note})`}`);
    }
    if (what === "points") return this.points(b, by);
    if (what === "import") return this.importing(b, by);
    return json({ error: "No such act." }, 404);
  }

  /** Saves a catalogue over revision `expected`, and writes `did` in the admin log. */
  private save(book: ShopBook, expected: number, by: Actor, did: string): Response {
    const store = this.host.shopStore;
    if (store.bookRevision() !== expected) return json({ error: STALE, revision: store.bookRevision() }, 409);
    const faults = shopErrors(book, this.host.world.reg);
    if (faults.length > 0) return json({ error: "The catalogue has faults.", faults }, 422);
    const why = this.host.shop.saveBook(book, expected);
    // Another map saved between the look above and the write.
    if (why !== "") return store.bookRevision() !== expected ? json({ error: STALE, revision: store.bookRevision() }, 409) : json({ error: why }, 422);
    const now = this.host.shop.book();
    this.host.acts.write(by, `${did}: revision ${now.revision}`);
    return json({ revision: now.revision, warnings: shopFaults(now, this.host.world.reg).filter((f) => f.warn) });
  }

  /** Adds to a survivor's wallet, or sets it, as AddPoints, ChangePoints and SetPoints do. */
  private points(b: Record<string, unknown>, by: Actor): Response {
    const set = b.set === true;
    const n = b.amount;
    if (typeof n !== "number" || !Number.isSafeInteger(n) || Math.abs(n) > POINTS_MOST || (set && n < 0)) {
      return json({ error: set ? `An amount is a whole number from 0 to ${pointsText(POINTS_MOST)}.` : "An amount is a whole number, with a minus to take." }, 400);
    }
    if (typeof b.id !== "string") return json({ error: "Name a survivor by its ID." }, 400);
    const to = shopSurvivor(this.host, b.id);
    if (typeof to === "string") return json({ error: to }, 404);
    const { points } = this.host;
    const done = set ? points.set(to.id, n, "SetPoints", by.name) : points.give(to.id, n, "ChangePoints", by.name);
    if (!done) return json({ error: `${to.name} has only ${points.amount(points.account(to.id).wallet)}.` }, 409);
    this.host.acts.write(by, set ? `points of ${to.name} (${to.id}) set to ${pointsText(n)}` : `${n < 0 ? "took" : "gave"} ${pointsText(Math.abs(n))} points ${n < 0 ? "from" : "to"} ${to.name} (${to.id})`);
    return json({ row: this.row(done) });
  }

  /** Checks an ArkShop config, or applies the plan the page was shown. */
  private importing(b: Record<string, unknown>, by: Actor): Response {
    if (typeof b.text !== "string") return json({ error: "Send the ArkShop config as text." }, 400);
    if (b.do !== "plan" && b.do !== "apply") return json({ error: "An import is checked, then applied." }, 400);
    if (b.do === "apply" && (typeof b.digest !== "string" || b.digest === "")) return json({ error: "Check the import first: Apply makes only the changes the check showed." }, 400);
    const planned = this.plan(b.text);
    if (!planned.ok) return json({ error: planned.reason }, 400);
    const shown = this.shown(planned.plan);
    if (b.do === "plan") return json(shown);
    if (shown.digest !== b.digest) return json({ ...shown, ok: false, why: PLAN_CHANGED }, 409);
    if (shown.faults.length > 0) return json({ ...shown, ok: false, why: "The catalogue it makes has faults." }, 422);
    const c = shown.counts;
    const saved = this.save(planned.plan.book, planned.plan.book.revision, by, `shop catalogue imported from ArkShop, ${c.kits} kits, ${c.offers} offers, ${c.sell} buy-backs`);
    if (saved.status !== 200) return saved;
    return json({ ...shown, revision: this.host.shop.book().revision } satisfies ShopImportAnswer);
  }

  private plan(text: string): ShopPlanned {
    const { host } = this;
    const drops = host.supply.compiled().book;
    return planArkShop(text, {
      inForce: host.shop.book(),
      catalog: loadoutCatalog(host.world.reg),
      engrams: this.engrams(),
      commands: host.console.commands.keys(),
      group: (name) => host.permissions.group(name) !== undefined,
      tiers: drops.tiers.map((t) => ({ key: t.key, level: t.level })),
      classes: drops.classes.map((k) => k.key),
    });
  }

  private shown(p: ShopImportPlan): ShopImportAnswer {
    const faults = shopErrors(p.book, this.host.world.reg);
    return { ok: true, why: "", notes: [...p.notes], settings: [...p.settings], counts: { kits: p.book.kits.length, offers: p.book.offers.length, sell: p.book.sell.length }, faults, digest: shopPlanDigest(p) };
  }

  /** The game's engrams, each with the item it teaches. */
  private engrams(): { id: string; label: string; item: string }[] {
    const out: { id: string; label: string; item: string }[] = [];
    for (const d of this.host.world.reg.defs) {
      if (d?.type !== "engram") continue;
      const e = d as unknown as { id: string; label?: string; item?: string };
      out.push({ id: e.id, label: e.label ?? e.id, item: e.item ?? "" });
    }
    return out;
  }

  /** Accounts by ID, or of survivors whose name holds `find`. */
  private found(find: string, most: number): BalanceRow[] {
    const want = find.toLowerCase();
    if (isSurvivorId(find)) return [this.row(this.host.shopStore.account(want))];
    const ids = new Set<string>();
    const exact = shopSurvivor(this.host, find);
    if (typeof exact !== "string") ids.add(exact.id);
    for (const s of this.host.permissions.allIssued()) {
      if (ids.size >= most) break;
      if (s.name.toLowerCase().includes(want)) ids.add(s.id);
    }
    return this.host.shopStore.accounts([...ids]).map((a) => this.row(a)).sort((x, y) => y.wallet + y.bank - (x.wallet + x.bank));
  }

  private row(a: Account): BalanceRow {
    return { id: a.id, name: this.nameOf(a.id), wallet: a.wallet, bank: a.bank, played: a.played };
  }

  private nameOf(id: string): string {
    return this.host.survivorById(id)?.name ?? this.host.permissions.issued(id)?.name ?? "";
  }
}
