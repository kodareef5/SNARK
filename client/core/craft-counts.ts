// How many units of an item the survivor can make in the hands now, for the build strip and the Craft screen. What is
// carried counts as hand crafting spends it (Inventory.total: every slot, never a blueprint), less what the units queued
// and not yet begun will burn as each starts (Progression.start). A craft asked for and not yet in the queue the server
// tells is held back as well, so a count drops on the press. Late code: the first frame never imports it.

import type { ItemDef } from "../../shared/content/defs.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { FLAG_BLUEPRINT, type Inventory } from "../../shared/sim/items.ts";

/** Why an item can or cannot be made in the hands (CraftCounts.why). */
export const MAKE_OK = 0;
export const MAKE_UNLEARNED = 1;
export const MAKE_LEVEL = 2;
/** Made at a station (reg.craftAt), never in the hands. */
export const MAKE_STATION = 3;
/** It has no recipe. */
export const MAKE_NONE = 4;

/** The most units one CMD_CRAFT asks for (Progression.craft). */
export const MAKE_MOST = 100;

/** What the counts read of session.progress. */
export interface CraftProgress {
  readonly level: number;
  readonly engrams: readonly number[];
  readonly jobs: readonly { readonly item: number; readonly left: number; readonly doneAt: number }[];
  readonly version: number;
}

/** A craft sent and not yet seen in the queue: `n` units, or 0 to take back. `jobs` is the queue when the server said yes. */
interface Ask {
  seq: number;
  item: number;
  n: number;
  jobs: CraftProgress["jobs"] | null;
}

export class CraftCounts {
  readonly reg: Registry;
  /** Bumped by every recount. A screen compares it with the one it last drew from. */
  stamp = 0;
  /** Per item, the engram that teaches it, or 0. */
  readonly engramOf: Uint16Array;
  /** Per engram, the item it teaches. */
  private readonly teaches: Uint16Array;
  /** Per item, the level below which it cannot be made (CraftFacet.level). */
  private readonly craftLevel: Uint16Array;
  /** Per item, from the last recount: carried, units queued and not begun, what those will burn, and 1 if learned. */
  private readonly carriedOf: Uint32Array;
  private readonly queued: Uint32Array;
  private readonly reserved: Uint32Array;
  private readonly learned: Uint8Array;
  /** The items any of the four holds something for, to clear them. */
  private readonly touched: Int32Array;
  private readonly listed: Uint8Array;
  private touchedCount = 0;
  private level = 1;
  private readonly asks: Ask[] = [];
  /** The recount key: the inventory and its version, the progress version, and the asks'. */
  private inv: Inventory | null = null;
  private invVersion = -1;
  private progVersion = -1;
  private asksVersion = 0;
  private countedAsks = -1;

  constructor(reg: Registry) {
    this.reg = reg;
    const n = reg.defs.length;
    this.engramOf = new Uint16Array(n);
    this.teaches = new Uint16Array(n);
    this.craftLevel = new Uint16Array(n);
    this.carriedOf = new Uint32Array(n);
    this.queued = new Uint32Array(n);
    this.reserved = new Uint32Array(n);
    this.learned = new Uint8Array(n);
    this.touched = new Int32Array(n);
    this.listed = new Uint8Array(n);
    for (let k = 1; k < n; k++) {
      const d = reg.defs[k];
      if (d?.type === "item") this.craftLevel[k] = (d as ItemDef).craft?.level ?? 0;
      if (d?.type !== "engram") continue;
      const item = reg.index.get(d.item);
      if (item === undefined) continue;
      this.teaches[k] = item;
      this.engramOf[item] = k;
    }
  }

  /** Whether `update` would recount. */
  changed(inv: Inventory | null, progress: CraftProgress): boolean {
    return inv !== this.inv || (inv ? inv.version : -1) !== this.invVersion || progress.version !== this.progVersion || this.asksVersion !== this.countedAsks;
  }

  /** Recounts if the key moved. Returns whether it did. */
  update(inv: Inventory | null, progress: CraftProgress): boolean {
    if (!this.changed(inv, progress)) return false;
    this.inv = inv;
    this.invVersion = inv ? inv.version : -1;
    this.progVersion = progress.version;
    this.level = progress.level;
    // An ask the server said yes to is in any queue it tells after.
    for (let i = this.asks.length - 1; i >= 0; i--) if (this.asks[i]!.jobs !== null && this.asks[i]!.jobs !== progress.jobs) this.asks.splice(i, 1);
    this.countedAsks = this.asksVersion;
    this.clear();
    const { carriedOf, queued, reserved, learned } = this;
    if (inv) for (let s = 0; s < inv.cap; s++) {
      const item = inv.item[s]!;
      if (item === 0 || (inv.flags[s]! & FLAG_BLUEPRINT) !== 0) continue;
      carriedOf[item] = carriedOf[item]! + inv.count[s]!;
      this.touch(item);
    }
    for (let i = 0; i < progress.engrams.length; i++) {
      const item = this.teaches[progress.engrams[i]!] ?? 0;
      if (item === 0) continue;
      learned[item] = 1;
      this.touch(item);
    }
    // The first job's unit under way has burnt its ingredients already.
    const jobs = progress.jobs;
    for (let j = 0; j < jobs.length; j++) {
      const job = jobs[j]!;
      const notBegun = job.left - (j === 0 && job.doneAt !== 0 ? 1 : 0);
      if (notBegun <= 0) continue;
      queued[job.item] = queued[job.item]! + notBegun;
      this.touch(job.item);
    }
    for (let i = 0; i < this.asks.length; i++) {
      const a = this.asks[i]!;
      queued[a.item] = a.n === 0 ? 0 : queued[a.item]! + a.n;
      this.touch(a.item);
    }
    // Every item with units queued is listed by now; an ingredient listed in this loop has none.
    for (let t = 0; t < this.touchedCount; t++) {
      const item = this.touched[t]!, units = queued[item]!;
      const needs = this.reg.recipeOf[item];
      if (units === 0 || !needs) continue;
      for (let k = 0; k + 1 < needs.length; k += 2) {
        const what = needs[k]!;
        reserved[what] = reserved[what]! + units * needs[k + 1]!;
        this.touch(what);
      }
    }
    this.stamp++;
    return true;
  }

  /** How many are carried, blueprints aside, at the last recount. */
  carried(item: number): number {
    return this.carriedOf[item] ?? 0;
  }

  /** Units of `item` queued in the hands and not yet begun, with the asks not yet in the queue. */
  making(item: number): number {
    return this.queued[item] ?? 0;
  }

  /**
   * What is carried of an ingredient and not held for the queue: its own, and of what stands for it, as the server
   * counts and spends them together (shared/sim/alike.ts). The queue holds back the material a recipe names, so the
   * group is summed before the floor at nothing.
   */
  available(item: number): number {
    let left = (this.carriedOf[item] ?? 0) - (this.reserved[item] ?? 0);
    const others = this.reg.alike[item];
    if (others) for (let i = 0; i < others.length; i++) left += (this.carriedOf[others[i]!] ?? 0) - (this.reserved[others[i]!] ?? 0);
    return left > 0 ? left : 0;
  }

  knows(item: number): boolean {
    return this.learned[item] === 1;
  }

  /** MAKE_OK, or why it cannot be made in the hands. */
  why(item: number): number {
    const reg = this.reg;
    if (!reg.recipeOf[item]) return MAKE_NONE;
    if (reg.craftAt[item] !== 0) return MAKE_STATION;
    if (this.learned[item] !== 1) return MAKE_UNLEARNED;
    return this.level < this.craftLevel[item]! ? MAKE_LEVEL : MAKE_OK;
  }

  /** Units of `item` the hands can make now from what is carried and not held for the queue. 0 when `why` is not MAKE_OK. */
  canMake(item: number): number {
    if (this.why(item) !== MAKE_OK) return 0;
    const needs = this.reg.recipeOf[item]!;
    let n = Infinity;
    for (let k = 0; k + 1 < needs.length; k += 2) {
      const units = Math.floor(this.available(needs[k]!) / needs[k + 1]!);
      if (units < n) n = units;
    }
    return n === Infinity ? MAKE_MOST : n;
  }

  /**
   * Holds back a CMD_CRAFT sent as command `seq`: `n` units of `item`, or 0 to take back its units not begun. It lasts until
   * the server refuses it, or tells a queue after saying yes.
   */
  ask(seq: number, item: number, n: number): void {
    if (seq === 0) return;
    this.asks.push({ seq, item, n, jobs: null });
    this.asksVersion++;
  }

  /** A command's answer (ClientSession.onResult), with the queue as it stood when the answer came. */
  result(seq: number, code: number, progress: CraftProgress): void {
    for (let i = 0; i < this.asks.length; i++) {
      const a = this.asks[i]!;
      if (a.seq !== seq) continue;
      if (code === RESULT_OK) a.jobs = progress.jobs;
      else this.asks.splice(i, 1);
      this.asksVersion++;
      return;
    }
  }

  private touch(item: number): void {
    if (this.listed[item] === 1) return;
    this.listed[item] = 1;
    this.touched[this.touchedCount++] = item;
  }

  private clear(): void {
    for (let t = 0; t < this.touchedCount; t++) {
      const item = this.touched[t]!;
      this.carriedOf[item] = 0;
      this.queued[item] = 0;
      this.reserved[item] = 0;
      this.learned[item] = 0;
      this.listed[item] = 0;
    }
    this.touchedCount = 0;
  }
}

const shared = new WeakMap<Registry, CraftCounts>();

/** The one CraftCounts of a registry, which the build strip and the Craft screen share. */
export function craftCounts(reg: Registry): CraftCounts {
  let c = shared.get(reg);
  if (!c) shared.set(reg, (c = new CraftCounts(reg)));
  return c;
}
