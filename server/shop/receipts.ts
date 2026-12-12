// A payment and its receipt share one write in shop.sqlite. The next world save marks the receipts whose goods moved.

import type { Persistence } from "../persist/persistence.ts";
import type { ShopStore } from "./store.ts";

interface Receipt {
  seq: number;
  id: string;
  wallet: number;
  bank: number;
  offer: string;
  day: number;
  n: number;
}

export class TradeReceipts {
  private readonly store: ShopStore;
  private readonly save: Persistence;
  private readonly say: (line: string) => void;
  private readonly delivered: number[] = [];
  private failed = false;
  dirty = false;

  constructor(store: ShopStore, save: Persistence, say: (line: string) => void) {
    this.store = store;
    this.save = save;
    this.say = say;
    const db = store.open();
    const rows = db.query<Receipt, [string]>("SELECT * FROM pending_trade WHERE save = ? ORDER BY seq DESC").all(save.saveId);
    if (rows.length) {
      const saved = new Set<number>(JSON.parse(String(save.store.meta("shop_receipts") ?? "[]")));
      store.transaction(() => {
        for (const r of rows) {
          this.drop(r.seq);
          if (saved.has(r.seq)) continue;
          if (!store.change(r.id, -r.wallet, -r.bank, `unsaved trade ${r.seq}`, "")) throw new Error(`could not reverse trade ${r.seq}`);
          if (r.n) db.query("UPDATE bought SET n = n - ? WHERE id = ? AND offer = ? AND day = ?").run(r.n, r.id, r.offer, r.day);
        }
      });
    }
    save.sidecar("shop_receipts", this);
  }

  /** The signed change to the account, written in the transaction that made it. */
  issue(id: string, wallet: number, bank: number, offer = "", day = 0, n = 0): number {
    const row = this.store.open().query("INSERT INTO pending_trade (save, id, wallet, bank, offer, day, n) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(this.save.saveId, id, wallet, bank, offer, day, n);
    return Number(row.lastInsertRowid);
  }

  /** A refund drops its receipt in the same transaction. */
  drop(seq: number): void {
    this.store.open().query("DELETE FROM pending_trade WHERE seq = ?").run(seq);
  }

  mark(seq: number): void {
    this.delivered.push(seq);
    if (this.dirty) return;
    this.dirty = true;
    this.save.afterCommit(() => this.release());
  }

  /** Anyone leaving could carry the purchase, including someone the buyer gave it to. */
  beforeSeal(): boolean {
    if (this.dirty && !this.save.tryCommit(1)) return false;
    return this.delivered.length === 0;
  }

  serialize(): string {
    return JSON.stringify(this.delivered);
  }

  /** A busy shop can wait. The receipts already marked in the save are safe across a restart. */
  release(): void {
    if (this.dirty || !this.delivered.length) return;
    try {
      this.store.open().query("DELETE FROM pending_trade WHERE seq IN (SELECT value FROM json_each(?))").run(this.serialize());
      this.delivered.length = 0;
      this.failed = false;
    } catch (err) {
      if (!this.failed) this.say(`the shop will retry clearing saved trades: ${err instanceof Error ? err.message : String(err)}`);
      this.failed = true;
    }
  }
}
