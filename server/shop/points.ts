// Each survivor's points, as ArkShop keeps them: paid for time played by permission group, spent, traded, banked, and on a
// server that says so taken in part by a death. The numbers live in the shop's store; a world holds those of the survivors
// in it and reads them again when another map has written.
//
// Time pays on the world's clock, everyone at once. A round comes every ShopRewardMinutes. A survivor's first round checks
// it in, and each round after that it is logged in for pays it its groups' amount: so the first payment comes within two
// rounds of joining, and a round is one look over the sessions and one write.

import { TICK_RATE } from "../../shared/coords.ts";
import { TEXT_NOTICE } from "../../shared/net/protocol.ts";
import { Rng } from "../../shared/rng.ts";
import { deathLoss, fee, parseAmounts, pointsText, rewardFor } from "../../shared/shop/rules.ts";
import { event, type Bus } from "../events/bus.ts";
import type { Client, GameServer } from "../game.ts";
import type { EntityRecord, Records } from "../records.ts";
import type { Rules } from "../settings/rules.ts";
import { idText } from "../survivor-ids.ts";
import type { ServerWorld } from "../world.ts";
import type { Account, Played, ShopStore } from "./store.ts";

const POINTS_CHANGED = event("points.changed");
const MINUTE = 60 * TICK_RATE;
/** Minutes between rounds where time pays nothing, so that time played is still counted for ranks. */
const QUIET_ROUND = 5;

export interface PointsContext {
  readonly store: ShopStore;
  readonly rules: Rules;
  readonly game: GameServer;
  readonly records: Records;
  readonly world: ServerWorld;
  readonly bus: Bus;
  /** The names of a session's permission groups, Default among them. */
  groupsOf(c: Client): readonly string[];
  /** A survivor's level. */
  levelOf(rec: EntityRecord): number;
  say(line: string): void;
  seed?: number;
}

/** Who a death is by, as the shop judges it. */
export interface Killing {
  /** The killer's team, or 0 for none or the wild. */
  readonly team: number;
  /** The survivor credited with the kill: the killer, or the rider of the creature that killed. Null for none. */
  readonly credit: EntityRecord | null;
}

export class Points {
  private readonly ctx: PointsContext;
  /** Balances of survivors in this world, by ID. */
  private readonly held = new Map<string, Account>();
  /** The survivors who were logged in at the last round, by pid: the next round pays them. */
  private checked = new Set<number>();
  /** What the last round pays, where the file could not be written yet. */
  private owed: Played[] | null = null;
  private failing = false;
  private commitsSeen = -1;
  private readonly rng: Rng;
  /** Rises whenever a balance held here changes, for what a client is sent. */
  version = 0;

  constructor(ctx: PointsContext) {
    this.ctx = ctx;
    this.rng = new Rng(ctx.seed ?? 0x5409);
  }

  enabled(): boolean {
    return this.ctx.rules.on("ShopEnabled");
  }

  /** What the points are called here. */
  currency(): string {
    return this.ctx.rules.text("ShopCurrency").trim() || "Points";
  }

  /** Points and a count of them as written: "1,250 Points". */
  amount(n: number): string {
    return `${pointsText(n)} ${this.currency()}`;
  }

  bankOn(): boolean {
    return this.ctx.rules.on("ShopBank");
  }

  /** An account as this world last read it, or from the store. */
  account(id: string): Account {
    return this.held.get(id) ?? this.ctx.store.account(id);
  }

  /** What time played pays this session's survivor. */
  rewardOf(c: Client): number {
    const { amounts } = parseAmounts(this.ctx.rules.text("ShopRewardGroups"));
    return rewardFor(this.ctx.groupsOf(c), amounts, this.ctx.rules.on("ShopRewardStack"));
  }

  /** Minutes until a session's survivor is next paid, or -1 where time pays nothing. One not checked in yet waits a round more. */
  nextIn(c: Client): number {
    const interval = this.interval();
    if (interval <= 0 || this.rewardOf(c) <= 0) return -1;
    const round = interval * MINUTE;
    const left = (round - (this.ctx.world.tick % round)) / MINUTE;
    return this.checked.has(c.pid) ? left : left + interval;
  }

  /** Adds `n` (or takes it, where negative) to a wallet. Null where it would go below nothing. */
  give(id: string, n: number, reason: string, by: string): Account | null {
    return this.after(id, this.ctx.store.change(id, n, 0, reason, by), reason, n);
  }

  set(id: string, n: number, reason: string, by: string): Account | null {
    const was = this.ctx.store.account(id).wallet;
    return this.after(id, this.ctx.store.set(id, n, null, reason, by), reason, n - was);
  }

  /** Takes a price from the wallet, then the bank where there is one. Null where the account is short. */
  spend(id: string, price: number, reason: string): Account | null {
    return this.after(id, this.ctx.store.spend(id, price, this.bankOn(), reason, ""), reason, -price);
  }

  /** Gives back what a purchase took, to the wallet and the bank as each paid. */
  back(id: string, wallet: number, bank: number, reason: string): Account | null {
    return this.after(id, this.ctx.store.change(id, wallet, bank, reason, ""), reason, wallet + bank);
  }

  /** Every account to nothing. */
  reset(by: string): number {
    const n = this.ctx.store.reset(by);
    this.reread(true);
    return n;
  }

  /** Moves points from one survivor's wallet to another's, less the trade tax. The words to answer with. */
  trade(from: string, to: string, n: number): string {
    if (!this.ctx.rules.on("ShopTrade")) return "Trading points is off on this server.";
    if (!(Number.isSafeInteger(n) && n > 0)) return "Give a whole number of points above 0.";
    if (from === to) return "You cannot trade with yourself.";
    const tax = fee(n, this.ctx.rules.num("ShopTradeTax"));
    let done;
    try {
      done = this.ctx.store.move(from, to, n, tax, "trade");
    } catch {
      return "Their wallet is full, so nothing was given.";
    }
    if (!done) return `You have only ${this.amount(this.account(from).wallet)} to trade.`;
    this.after(from, done.from, "trade", -n);
    this.after(to, done.to, "trade", n - tax);
    return `You gave ${this.amount(n - tax)}${tax > 0 ? ` (${this.amount(tax)} tax)` : ""}. You have ${this.amount(done.from.wallet)}.`;
  }

  /** Moves points between the wallet and the bank; `n` negative withdraws. The words to answer with. */
  bank(id: string, n: number): string {
    if (!this.bankOn()) return "There is no bank on this server.";
    const was = this.account(id);
    if (n > 0) {
      if (n > was.wallet) return `You carry only ${this.amount(was.wallet)}.`;
      const cut = fee(n, this.ctx.rules.num("ShopDepositFee"));
      const done = this.after(id, this.ctx.store.change(id, -n, n - cut, "deposit", ""), "deposit", -cut);
      return done ? `You banked ${this.amount(n - cut)}${cut > 0 ? ` (a fee of ${this.amount(cut)})` : ""}. ${this.words(done)}` : "The bank is full.";
    }
    if (-n > was.bank) return `The bank holds only ${this.amount(was.bank)}.`;
    const done = this.after(id, this.ctx.store.change(id, -n, n, "withdraw", ""), "withdraw", 0);
    return done ? `You took out ${this.amount(-n)}. ${this.words(done)}` : "Your wallet is full.";
  }

  /** "You have 1,250 Points, and 300 in the bank." */
  words(a: Account): string {
    return `You have ${this.amount(a.wallet)}${this.bankOn() ? `, and ${pointsText(a.bank)} in the bank` : ""}.`;
  }

  /** A survivor died. Under ShopDeathLoss it loses a share of its wallet, which goes to whoever killed it where the rules say so. */
  died(rec: EntityRecord, by: Killing): void {
    const { rules, world } = this.ctx;
    if (!this.enabled()) return;
    const mode = rules.text("ShopDeathLoss").trim().toLowerCase();
    if (mode !== "pvp" && mode !== "any") return;
    if (mode === "pvp" && (rules.on("serverPVE") || by.team === 0 || !world.trust.isTarget(rec.team, by.team))) return;
    if (this.ctx.levelOf(rec) < rules.num("ShopDeathLossLevel")) return;
    const id = idText(rec);
    if (id === "") return;
    const killer = by.credit && by.credit !== rec ? idText(by.credit) : "";
    const to = rules.text("ShopDeathLossTo").trim().toLowerCase() === "killer" ? killer : "";
    const rule = { least: rules.num("ShopDeathLossLeast"), most: rules.num("ShopDeathLossMost"), floor: rules.num("ShopDeathLossFloor") };
    const roll = this.rng.float();
    const done = this.ctx.store.lose(id, to, rules.num("ShopDeathLossWaitMinutes") * 60_000, (wallet) => deathLoss(wallet, rule, roll), killer ? `killed by ${by.credit!.name}` : "death");
    if (!done) return;
    this.after(id, done.victim, "death", -done.taken);
    this.tell(id, `You lost ${this.amount(done.taken)} as you died. ${this.words(done.victim)}`);
    if (done.to && by.credit) {
      this.after(done.to.id, done.to, "kill", done.taken);
      this.tell(done.to.id, `You took ${this.amount(done.taken)} from ${rec.name}. ${this.words(done.to)}`);
    }
  }

  step(tick: number): void {
    if (!this.enabled()) {
      if (this.checked.size > 0) this.checked.clear();
      this.owed = null;
      return;
    }
    if (tick % TICK_RATE !== 0) return;
    this.reread(false);
    const interval = this.interval();
    if (tick % ((interval > 0 ? interval : QUIET_ROUND) * MINUTE) === 0) this.round(tick, interval);
    else if (this.owed) this.settle();
  }

  /** A round of the clock: whoever was here at the last round is paid, and whoever is here now is checked in for the next. */
  private round(tick: number, interval: number): void {
    const idle = Math.round(this.ctx.rules.num("ShopIdleMinutes") * MINUTE);
    const here = new Set<number>();
    const rows: Played[] = [];
    for (const c of this.ctx.game.clients) {
      if (!c?.active || c.closed || c.pid === 0) continue;
      const rec = this.ctx.records.byPid.get(c.pid);
      const id = rec ? idText(rec) : "";
      if (!rec || id === "") continue;
      here.add(c.pid);
      // One who has pressed nothing for ShopIdleMinutes keeps its place and is not paid.
      if (!this.checked.has(c.pid) || (idle > 0 && tick - c.activeAt > idle)) continue;
      rows.push({ id, name: rec.name, minutes: interval > 0 ? interval : QUIET_ROUND, pays: interval > 0 ? this.rewardOf(c) : 0 });
    }
    this.checked = here;
    this.owed = rows.length > 0 ? rows : null;
    this.settle();
  }

  /** Writes what the last round owes, in one write. A file another map holds locked is tried again each second until the next round. */
  private settle(): void {
    if (!this.owed) return;
    try {
      const paid = this.ctx.store.play(this.owed);
      this.owed = null;
      this.failing = false;
      for (const p of paid) {
        this.after(p.id, p.account, "time played", p.paid);
        this.tell(p.id, `+${this.amount(p.paid)} for time played. ${this.words(p.account)}`);
      }
      this.reread(true);
    } catch (err) {
      // Said once, not each second, until it writes again.
      if (!this.failing) this.ctx.say(`the shop could not pay a round of time played: ${err instanceof Error ? err.message : String(err)}`);
      this.failing = true;
    }
  }

  /** The balances of survivors in this world read again, where another map wrote or `always`. */
  private reread(always: boolean): void {
    try {
      this.read(always);
    } catch {
      // A file another map holds locked is read again next second.
      this.commitsSeen = -1;
    }
  }

  private read(always: boolean): void {
    const commits = this.ctx.store.commits();
    if (!always && commits === this.commitsSeen) return;
    this.commitsSeen = commits;
    const ids: string[] = [];
    for (const c of this.ctx.game.clients) {
      const rec = c?.active && !c.closed ? this.ctx.records.byPid.get(c.pid) : undefined;
      const id = rec ? idText(rec) : "";
      if (id !== "") ids.push(id);
    }
    const now = new Set(ids);
    for (const id of this.held.keys()) if (!now.has(id)) this.held.delete(id);
    for (const a of this.ctx.store.accounts(ids)) {
      const was = this.held.get(a.id);
      if (was && was.wallet === a.wallet && was.bank === a.bank && was.played === a.played) continue;
      this.held.set(a.id, a);
      this.version++;
    }
  }

  /** Keeps what a change left, and tells modules. */
  private after(id: string, a: Account | null, reason: string, delta: number): Account | null {
    if (!a) return null;
    this.held.set(id, a);
    this.version++;
    if (delta !== 0) this.ctx.bus.after(POINTS_CHANGED, { account: id, delta, reason, balance: a.wallet + a.bank });
    return a;
  }

  private tell(id: string, text: string): void {
    for (const c of this.ctx.game.clients) {
      if (!c?.active || c.closed) continue;
      const rec = this.ctx.records.byPid.get(c.pid);
      if (rec && idText(rec) === id) this.ctx.game.sendText(c, TEXT_NOTICE, text);
    }
  }

  private interval(): number {
    return Math.max(0, Math.floor(this.ctx.rules.num("ShopRewardMinutes")));
  }
}
