// The shop's accounts and their ledger, in shop.sqlite in the cluster's folder, which its worlds share; beside a save in no
// cluster; or in memory without a save. A balance is kept by survivor ID and never in a save, so a transfer, a restore or a
// wipe neither copies nor loses it. Every change is one write transaction with its ledger row, and a spend is a
// conditional update, so two maps cannot spend the same points.

import { Database } from "bun:sqlite";
import { POINTS_MOST, splitSpend } from "../../shared/shop/rules.ts";

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS account (
    id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', wallet INTEGER NOT NULL DEFAULT 0, bank INTEGER NOT NULL DEFAULT 0,
    played INTEGER NOT NULL DEFAULT 0, toward INTEGER NOT NULL DEFAULT 0, lost_at INTEGER NOT NULL DEFAULT 0, made INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS ledger (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, world INTEGER NOT NULL, id TEXT NOT NULL,
    wallet INTEGER NOT NULL, bank INTEGER NOT NULL, wallet_after INTEGER NOT NULL, bank_after INTEGER NOT NULL,
    reason TEXT NOT NULL, by TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ledger_id ON ledger (id, seq);
`;

/** The newest ledger rows a store keeps. */
export const LEDGER_KEPT = 200_000;
/** Writes between two trims of the ledger. */
const TRIM_EVERY = 500;

export interface Account {
  readonly id: string;
  readonly wallet: number;
  readonly bank: number;
  /** Minutes played, not idle, on any map. */
  readonly played: number;
  /** Minutes played since time last paid. */
  readonly toward: number;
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

/** A survivor who played whole minutes since the last count. */
export interface Played {
  readonly id: string;
  readonly name: string;
  readonly minutes: number;
  /** What a reward pays it. */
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
  toward: number;
  lost_at: number;
}

const ACCOUNT = "SELECT id, wallet, bank, played, toward, lost_at FROM account";
const accountOf = (r: AccountSql): Account => ({ id: r.id, wallet: r.wallet, bank: r.bank, played: r.played, toward: r.toward, lostAt: r.lost_at });
const none = (id: string): Account => ({ id, wallet: 0, bank: 0, played: 0, toward: 0, lostAt: 0 });

export class ShopStore {
  private db: Database | null = null;
  readonly path: string;
  private readonly world: number;
  private readonly now: () => number;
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

  /**
   * Adds `wallet` and `bank` (either may be negative) to an account, with a ledger row. Null, and nothing written, where
   * either would go below 0 or above POINTS_MOST.
   */
  change(id: string, wallet: number, bank: number, reason: string, by: string): Account | null {
    return this.transaction(() => {
      this.make(id);
      const row = this.open()
        .query<AccountSql, [number, number, string, number]>(
          "UPDATE account SET wallet = wallet + ?1, bank = bank + ?2 WHERE id = ?3 AND wallet + ?1 >= 0 AND bank + ?2 >= 0" +
            " AND wallet + ?1 <= ?4 AND bank + ?2 <= ?4 RETURNING id, wallet, bank, played, toward, lost_at",
        )
        .get(wallet, bank, id, POINTS_MOST);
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
      const was = this.account(id);
      return this.change(id, wallet - was.wallet, bank === null ? 0 : bank - was.bank, reason, by);
    });
  }

  /** Takes `price` from the wallet, then from the bank where `bank` allows it. Null where the account is short. */
  spend(id: string, price: number, bank: boolean, reason: string, by: string): Account | null {
    if (!whole(price)) return null;
    return this.transaction(() => {
      const was = this.account(id);
      const split = splitSpend(was.wallet, bank ? was.bank : 0, price);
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

  /**
   * Counts whole minutes played, and pays each survivor its reward for every `interval` minutes it reached, in one write.
   * `interval` 0 counts and pays nothing.
   */
  play(rows: readonly Played[], interval: number): Paid[] {
    const paid: Paid[] = [];
    if (rows.length === 0) return paid;
    this.transaction(() => {
      const db = this.open();
      for (const r of rows) {
        this.make(r.id, r.name);
        const row = db.query<{ toward: number }, [number, string, string]>("UPDATE account SET played = played + ?1, toward = toward + ?1, name = ?2 WHERE id = ?3 RETURNING toward").get(r.minutes, r.name, r.id)!;
        if (interval <= 0 || row.toward < interval) continue;
        const times = Math.floor(row.toward / interval);
        db.query("UPDATE account SET toward = toward - ? WHERE id = ?").run(times * interval, r.id);
        const was = this.account(r.id);
        const gives = Math.min(POINTS_MOST - was.wallet, r.pays * times);
        const account = gives > 0 ? this.change(r.id, gives, 0, "time played", "") : this.account(r.id);
        if (gives > 0 && account) paid.push({ id: r.id, paid: gives, account });
      }
    });
    return paid;
  }

  /**
   * A death takes `loss(wallet)` from the victim's wallet, unless it lost points less than `waitMs` ago. The points go to
   * `to` where one is named. Null where nothing was taken.
   */
  lose(victim: string, to: string, waitMs: number, loss: (wallet: number) => number, reason: string): { taken: number; victim: Account; to: Account | null } | null {
    return this.transaction(() => {
      const was = this.account(victim);
      const now = this.now();
      if (waitMs > 0 && was.lostAt > 0 && now - was.lostAt < waitMs) return null;
      const taken = Math.min(was.wallet, Math.max(0, Math.floor(loss(was.wallet))));
      if (taken <= 0) return null;
      const after = this.change(victim, -taken, 0, reason, to);
      if (!after) return null;
      this.open().query("UPDATE account SET lost_at = ? WHERE id = ?").run(now, victim);
      const room = to === "" ? 0 : POINTS_MOST - this.account(to).wallet;
      const gained = to === "" ? null : this.change(to, Math.min(taken, room), 0, reason, victim);
      return { taken, victim: { ...after, lostAt: now }, to: gained };
    });
  }

  /** Every wallet and bank to 0. Answers how many accounts held points. */
  reset(by: string): number {
    return this.transaction(() => {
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
