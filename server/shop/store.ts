// The shop's accounts and their ledger, in shop.sqlite in the cluster's folder, which its worlds share; beside a save in no
// cluster; or in memory without a save. A balance is kept by survivor ID and never in a save, so a transfer, a restore or a
// wipe neither copies nor loses it. Every change is one write transaction with its ledger row, and a spend is a
// conditional update, so two maps cannot spend the same points.

import { Database } from "bun:sqlite";
import { POINTS_MOST, splitSpend } from "../../shared/shop/rules.ts";

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS account (
    id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', wallet INTEGER NOT NULL DEFAULT 0, bank INTEGER NOT NULL DEFAULT 0,
    played INTEGER NOT NULL DEFAULT 0, lost_at INTEGER NOT NULL DEFAULT 0, made INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS ledger (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, world INTEGER NOT NULL, id TEXT NOT NULL,
    wallet INTEGER NOT NULL, bank INTEGER NOT NULL, wallet_after INTEGER NOT NULL, bank_after INTEGER NOT NULL,
    reason TEXT NOT NULL, by TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ledger_id ON ledger (id, seq);
  CREATE TABLE IF NOT EXISTS pending_trade (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, save TEXT NOT NULL, id TEXT NOT NULL, wallet INTEGER NOT NULL,
    bank INTEGER NOT NULL, offer TEXT NOT NULL, day INTEGER NOT NULL, n INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS pending_id ON pending_trade (id);
  CREATE TABLE IF NOT EXISTS kit_use (
    id TEXT NOT NULL, kit TEXT NOT NULL, bought INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0, last INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (id, kit)
  );
  CREATE TABLE IF NOT EXISTS bought (id TEXT NOT NULL, offer TEXT NOT NULL, day INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (id, offer, day));
  CREATE TABLE IF NOT EXISTS book (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), revision INTEGER NOT NULL, body TEXT NOT NULL);
`;

/** The newest ledger rows a store keeps. */
export const LEDGER_KEPT = 200_000;
/** Writes between two trims of the ledger. */
const TRIM_EVERY = 500;

export interface Account {
  readonly id: string;
  readonly wallet: number;
  readonly bank: number;
  /** Minutes played on any map, counted a round at a time. */
  readonly played: number;
  /** When a death last took points, in ms, or 0. */
  readonly lostAt: number;
}

export interface LedgerRow {
  readonly seq: number;
  readonly at: number;
  readonly world: number;
  readonly id: string;
  readonly wallet: number;
  readonly bank: number;
  readonly walletAfter: number;
  readonly bankAfter: number;
  readonly reason: string;
  readonly by: string;
}

/** One survivor's uses of one kit: those it bought, those it took, and when it last took one. */
export interface KitUse {
  readonly bought: number;
  readonly used: number;
  readonly last: number;
}

/** A survivor a round of the clock counts: the minutes it played, and what the round pays it. */
export interface Played {
  readonly id: string;
  readonly name: string;
  readonly minutes: number;
  readonly pays: number;
}

/** A reward paid for time played. */
export interface Paid {
  readonly id: string;
  readonly paid: number;
  readonly account: Account;
}

interface AccountSql {
  id: string;
  wallet: number;
  bank: number;
  played: number;
  lost_at: number;
}

const ACCOUNT = "SELECT id, wallet, bank, played, lost_at FROM account";
const accountOf = (r: AccountSql): Account => ({ id: r.id, wallet: r.wallet, bank: r.bank, played: r.played, lostAt: r.lost_at });
const none = (id: string): Account => ({ id, wallet: 0, bank: 0, played: 0, lostAt: 0 });

export class ShopStore {
  private db: Database | null = null;
  readonly path: string;
  private readonly world: number;
  readonly now: () => number;
  private writes = 0;

  /** `path` is shop.sqlite, or ":memory:". The file opens at the first use. */
  constructor(path: string, world: number, now: () => number) {
    this.path = path;
    this.world = world;
    this.now = now;
  }

  open(): Database {
    if (this.db) return this.db;
    const db = new Database(this.path, { create: true });
    db.exec("PRAGMA busy_timeout=2500;" + SCHEMA);
    return (this.db = db);
  }

  close(): void {
    this.db?.close();
    this.db = null;
  }

  /** How long a read or write waits for another world's lock, in ms. A running world waits little: it is inside its tick. */
  patience(ms: number): void {
    this.open().exec(`PRAGMA busy_timeout=${Math.max(0, Math.floor(ms))};`);
  }

  /** Changes when another connection, on this map or another, committed a change. */
  commits(): number {
    const row = this.open().query("PRAGMA data_version").get() as { data_version?: number } | null;
    return row?.data_version ?? 0;
  }

  /** Runs `fn` in one write transaction, which no other world's write interleaves. */
  transaction<T>(fn: () => T): T {
    const db = this.open();
    if (db.inTransaction) return fn();
    const done = db.transaction(fn).immediate();
    if (++this.writes % TRIM_EVERY === 0) this.trim();
    return done;
  }

  account(id: string): Account {
    const row = this.open().query<AccountSql, [string]>(ACCOUNT + " WHERE id = ?").get(id);
    return row ? accountOf(row) : none(id);
  }

  accounts(ids: readonly string[]): Account[] {
    if (ids.length === 0) return [];
    const rows = this.open().query<AccountSql, [string]>(ACCOUNT + " WHERE id IN (SELECT value FROM json_each(?))").all(JSON.stringify(ids));
    const by = new Map(rows.map((r) => [r.id, accountOf(r)]));
    return ids.map((id) => by.get(id) ?? none(id));
  }

  /** The richest accounts, wallet and bank together. */
  top(n: number): Account[] {
    return this.open().query<AccountSql, [number]>(ACCOUNT + " ORDER BY wallet + bank DESC, id LIMIT ?").all(n).map(accountOf);
  }

  /** Keep sale proceeds unspent and room to refund purchases until the goods are saved. */
  private limits(id: string): { floor: number; wallet: number; bank: number } {
    const held = this.open().query<{ sales: number; wallet: number; bank: number }, [string]>(
      "SELECT SUM(MAX(wallet, 0)) AS sales, SUM(MIN(wallet, 0)) AS wallet, SUM(bank) AS bank FROM pending_trade WHERE id = ? GROUP BY id",
    ).get(id);
    return { floor: held?.sales ?? 0, wallet: POINTS_MOST + (held?.wallet ?? 0), bank: POINTS_MOST + (held?.bank ?? 0) };
  }

  /**
   * Adds `wallet` and `bank` (either may be negative) to an account, with a ledger row. Null, and nothing written, where
   * either would go below 0 or above POINTS_MOST.
   */
  change(id: string, wallet: number, bank: number, reason: string, by: string): Account | null {
    return this.transaction(() => {
      this.make(id);
      const limit = this.limits(id);
      const row = this.open()
        .query<AccountSql, [number, number, string, number, number, number]>(
          "UPDATE account SET wallet = wallet + ?1, bank = bank + ?2 WHERE id = ?3 AND wallet + ?1 >= ?4 AND bank + ?2 >= 0" +
            " AND wallet + ?1 <= ?5 AND bank + ?2 <= ?6 RETURNING id, wallet, bank, played, lost_at",
        )
        .get(wallet, bank, id, limit.floor, limit.wallet, limit.bank);
      if (!row) return null;
      const after = accountOf(row);
      if (wallet !== 0 || bank !== 0) this.note(id, wallet, bank, after, reason, by);
      return after;
    });
  }

  /** Sets an account's wallet, and its bank where given. */
  set(id: string, wallet: number, bank: number | null, reason: string, by: string): Account | null {
    if (!whole(wallet) || (bank !== null && !whole(bank))) return null;
    return this.transaction(() => {
      if (this.open().query("SELECT 1 FROM pending_trade WHERE id = ?").get(id)) return null;
      const was = this.account(id);
      return this.change(id, wallet - was.wallet, bank === null ? 0 : bank - was.bank, reason, by);
    });
  }

  /** Takes `price` from the wallet, then from the bank where `bank` allows it. Null where the account is short. */
  spend(id: string, price: number, bank: boolean, reason: string, by: string): Account | null {
    if (!whole(price)) return null;
    return this.transaction(() => {
      const was = this.account(id);
      const split = splitSpend(was.wallet - this.limits(id).floor, bank ? was.bank : 0, price);
      return split ? this.change(id, -split.wallet, -split.bank, reason, by) : null;
    });
  }

  /** Moves `n` from one wallet to another, less `fee`, which goes to nobody. Null where `from` is short. */
  move(from: string, to: string, n: number, fee: number, reason: string): { from: Account; to: Account } | null {
    if (!whole(n) || n === 0 || !whole(fee) || fee > n || from === to) return null;
    return this.transaction(() => {
      const paid = this.change(from, -n, 0, reason, to);
      if (!paid) return null;
      const got = this.change(to, n - fee, 0, reason, from);
      if (!got) throw new Error("the receiving account is full");
      return { from: paid, to: got };
    });
  }

  /** A round of the clock: each survivor's minutes counted and its reward given, in one write. */
  play(rows: readonly Played[]): Paid[] {
    const paid: Paid[] = [];
    if (rows.length === 0) return paid;
    this.transaction(() => {
      const db = this.open();
      for (const r of rows) {
        this.make(r.id, r.name);
        db.query("UPDATE account SET played = played + ?1, name = ?2 WHERE id = ?3").run(r.minutes, r.name, r.id);
        const gives = Math.min(this.limits(r.id).wallet - this.account(r.id).wallet, r.pays);
        const account = gives > 0 ? this.change(r.id, gives, 0, "time played", "") : null;
        if (account) paid.push({ id: r.id, paid: gives, account });
      }
    });
    return paid;
  }

  /**
   * A death takes `loss(wallet)` from the victim's wallet, unless it lost points less than `waitMs` ago. The points go to
   * `to` where one is named. Null where nothing was taken.
   */
  lose(victim: string, to: string, waitMs: number, loss: (wallet: number) => number, reason: string): { taken: number; credited: number; victim: Account; to: Account | null } | null {
    return this.transaction(() => {
      const was = this.account(victim);
      const now = this.now();
      if (waitMs > 0 && was.lostAt > 0 && now - was.lostAt < waitMs) return null;
      const spendable = was.wallet - this.limits(victim).floor;
      const taken = Math.min(spendable, Math.max(0, Math.floor(loss(spendable))));
      if (taken <= 0) return null;
      const after = this.change(victim, -taken, 0, reason, to);
      if (!after) return null;
      this.open().query("UPDATE account SET lost_at = ? WHERE id = ?").run(now, victim);
      const room = to === "" ? 0 : this.limits(to).wallet - this.account(to).wallet;
      const credited = Math.min(taken, room);
      const gained = credited > 0 ? this.change(to, credited, 0, reason, victim) : null;
      return { taken, credited, victim: { ...after, lostAt: now }, to: gained };
    });
  }

  /** Every wallet and bank to 0. Answers how many accounts held points. */
  reset(by: string): number {
    return this.transaction(() => {
      if (this.open().query("SELECT 1 FROM pending_trade LIMIT 1").get()) throw new Error("wait for the shop trades to save before resetting points");
      const held = this.open().query<AccountSql, []>(ACCOUNT + " WHERE wallet != 0 OR bank != 0").all();
      for (const r of held) this.change(r.id, -r.wallet, -r.bank, "reset", by);
      return held.length;
    });
  }

  /** The newest ledger rows, of one account or of all. */
  ledger(id: string | null, limit: number): LedgerRow[] {
    const n = Math.max(1, Math.min(10_000, Math.floor(limit)));
    const db = this.open();
    const rows = (id === null
      ? db.query("SELECT * FROM ledger ORDER BY seq DESC LIMIT ?").all(n)
      : db.query("SELECT * FROM ledger WHERE id = ? ORDER BY seq DESC LIMIT ?").all(id, n)) as Record<string, number & string>[];
    return rows.map((r) => ({
      seq: r.seq, at: r.at, world: r.world, id: r.id, wallet: r.wallet, bank: r.bank,
      walletAfter: r.wallet_after, bankAfter: r.bank_after, reason: r.reason, by: r.by,
    }));
  }

  /** The catalogue's revision, or 0 where none was saved and the built-in one stands. */
  bookRevision(): number {
    return this.open().query<{ revision: number }, []>("SELECT revision FROM book WHERE singleton = 1").get()?.revision ?? 0;
  }

  /** The catalogue's text as saved, or null. */
  bookText(): { revision: number; body: string } | null {
    return this.open().query<{ revision: number; body: string }, []>("SELECT revision, body FROM book WHERE singleton = 1").get();
  }

  /** Saves the catalogue over the revision `expected`. False, with nothing written, where another saved since. */
  saveBook(body: string, expected: number, revision: number): boolean {
    return this.transaction(() => {
      if (this.bookRevision() !== expected) return false;
      this.open().query("INSERT OR REPLACE INTO book (singleton, revision, body) VALUES (1, ?, ?)").run(revision, body);
      return true;
    });
  }

  kitUse(id: string, kit: string): KitUse {
    return this.open().query<KitUse, [string, string]>("SELECT bought, used, last FROM kit_use WHERE id = ? AND kit = ?").get(id, kit) ?? { bought: 0, used: 0, last: 0 };
  }

  /** Every kit a survivor has used or bought. */
  kitUses(id: string): Map<string, KitUse> {
    const rows = this.open().query<KitUse & { kit: string }, [string]>("SELECT kit, bought, used, last FROM kit_use WHERE id = ?").all(id);
    return new Map(rows.map((r) => [r.kit, { bought: r.bought, used: r.used, last: r.last }]));
  }

  /** Takes one use of a kit with `free` uses to start, unless none is left or its cooldown runs. The reason, or "". */
  takeKit(id: string, kit: string, free: number, cooldownMs: number): string {
    return this.transaction(() => {
      const u = this.kitUse(id, kit);
      if (free + u.bought - u.used <= 0) return "You have no uses of it left.";
      const now = this.now();
      if (cooldownMs > 0 && u.last > 0 && now - u.last < cooldownMs) return `You may take it again in ${Math.ceil((cooldownMs - (now - u.last)) / 60_000)} min.`;
      this.open().query("INSERT INTO kit_use (id, kit, used, last) VALUES (?1, ?2, 1, ?3) ON CONFLICT (id, kit) DO UPDATE SET used = used + 1, last = ?3").run(id, kit, now);
      return "";
    });
  }

  /** Gives back a use taken, as when nothing of the kit could be handed over: `last` is when it was last taken before. */
  untakeKit(id: string, kit: string, last: number): void {
    this.transaction(() => void this.open().query("UPDATE kit_use SET used = MAX(0, used - 1), last = ? WHERE id = ? AND kit = ?").run(last, id, kit));
  }

  /** Adds uses of a kit, or takes them where `n` is negative; never below none bought. */
  addKitUses(id: string, kit: string, n: number): KitUse {
    return this.transaction(() => {
      this.open().query("INSERT INTO kit_use (id, kit, bought) VALUES (?1, ?2, MAX(0, ?3)) ON CONFLICT (id, kit) DO UPDATE SET bought = MAX(0, bought + ?3)").run(id, kit, n);
      return this.kitUse(id, kit);
    });
  }

  /** Every use of every kit, as at the start. */
  resetKits(): number {
    return this.transaction(() => this.open().query("DELETE FROM kit_use").run().changes);
  }

  /** How many of an offer a survivor bought on a day. */
  boughtOn(id: string, offer: string, day: number): number {
    return this.open().query<{ n: number }, [string, string, number]>("SELECT n FROM bought WHERE id = ? AND offer = ? AND day = ?").get(id, offer, day)?.n ?? 0;
  }

  /** Counts `n` more of an offer bought on a day, and lets go of days before it. */
  addBought(id: string, offer: string, day: number, n: number): void {
    this.transaction(() => {
      const db = this.open();
      db.query("INSERT INTO bought (id, offer, day, n) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (id, offer, day) DO UPDATE SET n = n + ?4").run(id, offer, day, n);
      db.query("DELETE FROM bought WHERE id = ? AND day < ?").run(id, day);
    });
  }

  private make(id: string, name = ""): void {
    this.open().query("INSERT OR IGNORE INTO account (id, name, made) VALUES (?, ?, ?)").run(id, name, this.now());
  }

  private note(id: string, wallet: number, bank: number, after: Account, reason: string, by: string): void {
    this.open()
      .query("INSERT INTO ledger (at, world, id, wallet, bank, wallet_after, bank_after, reason, by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(this.now(), this.world, id, wallet, bank, after.wallet, after.bank, reason.slice(0, 200), by);
  }

  private trim(): void {
    this.open().query("DELETE FROM ledger WHERE seq <= (SELECT MAX(seq) FROM ledger) - ?").run(LEDGER_KEPT);
  }
}

function whole(n: number): boolean {
  return Number.isSafeInteger(n) && n >= 0 && n <= POINTS_MOST;
}
