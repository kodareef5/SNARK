// The build strip without its drawing (ui/strip.ts draws it): the group shown and its tiles, the wheel and keys that
// step through them, G and Backspace, which make the chosen piece in the hands and take it back, and the card's two
// lines. Late code: it comes with the editor, as build.ts's.

import type { ItemDef } from "../../shared/content/defs.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import type { BitWriter } from "../../shared/net/codec.ts";
import { CMD_CRAFT, CMD_SELECT } from "../../shared/net/protocol.ts";
import { remember, type BuildChoice } from "./build-choice.ts";
import { BuildView, ENTRY_SHOWN, GROUP_FOUNDATIONS, GROUP_NAMES, GROUP_RECENT, shortCount, type Placing } from "./build-catalog.ts";
import { MAKE_LEVEL, MAKE_MOST, MAKE_NONE, MAKE_STATION, MAKE_UNLEARNED } from "./craft-counts.ts";
import type { ClientSession } from "./session.ts";
import { ingredientLabel, itemLabel } from "./ui/item-words.ts";

/** The least time between two steps of the wheel. What comes in it is dropped, so a flick's momentum cannot run on. */
export const STEP_MS = 80;
/** A wheel still this long begins afresh. */
const WHEEL_REST_MS = 250;
/** Holding G this long makes all the hands can. */
export const HOLD_ALL_MS = 600;
/** The jobs a queue holds (server/progression.ts). */
const JOBS_MOST = 8;
const GROUPS = GROUP_NAMES.length;

/** What the strip asks of build mode (build.ts). */
export interface StripHost {
  readonly choice: BuildChoice;
  /** Words on the card for a moment. */
  say(words: string, nowMs: number): void;
  /** The strip empties the hand: the piece that was in it is not one put away. */
  forgetHand(): void;
}

export class BuildStrip {
  private readonly host: StripHost;
  view: BuildView | null = null;
  session: ClientSession | null = null;
  /** The group shown, a GROUP_ of build-catalog.ts. */
  group = GROUP_FOUNDATIONS;
  /** Recent as it stood when build mode was entered: its order holds while building. */
  readonly recent: number[] = [];
  /** The items of the group shown, in order. `tilesStamp` moves when they are listed anew. */
  readonly tiles: number[] = [];
  tilesStamp = 0;
  /** The card's lines: what is carried and can be made, and what is being made. */
  stock = "";
  making = "";
  /** The last input was a finger: the card names no key. */
  touch = false;
  private readonly listedFor = [-1, -1, -1];
  private readonly wordsFor = new Float64Array(8).fill(NaN);
  /** The item the group last followed, so a choice made elsewhere shows its group. */
  private followed = 0;
  /** The time of the last frame or key, in ms. */
  nowMs = 0;
  /** When G went down, -1 while it is up; whether its hold has made all. */
  private gAt = -1;
  private gAll = false;
  private accY = 0;
  private accX = 0;
  private stepAt = -Infinity;
  private wheelAt = -Infinity;

  constructor(host: StripHost) {
    this.host = host;
  }

  /** Build mode is entered: what ran out last time goes, the group follows the piece, Recent takes its order. */
  enter(): void {
    this.view?.restart();
    this.recent.length = 0;
    for (const item of this.host.choice.recent) this.recent.push(item);
    this.followed = 0;
    this.listedFor[0] = -1;
  }

  /** Each frame of build mode, and of a piece chosen before it is: recounts where the key moved, and holds G. */
  update(session: ClientSession, reg: Registry, active: boolean, placing: Placing | null, nowMs: number): void {
    this.session = session;
    this.nowMs = nowMs;
    if (!active) {
      this.gAt = -1;
      return;
    }
    if (this.view?.catalog.reg !== reg) {
      this.view = new BuildView(reg);
      this.listedFor[0] = -1;
    }
    this.view.update(session.inventory, session.progress, placing);
    this.follow();
    this.list();
    if (this.gAt >= 0 && !this.gAll && nowMs - this.gAt >= HOLD_ALL_MS) {
      this.gAll = true;
      this.make(Infinity);
    }
    this.words(session, reg);
  }

  /** Whether the strip shows `item`: carried, or learned in a tier in use, or run out of since build mode was entered. */
  lists(item: number): boolean {
    const v = this.view, e = v?.catalog.entryOf[item] ?? -1;
    return e >= 0 && (v!.flags[e]! & ENTRY_SHOWN) !== 0;
  }

  /** Whether group `g` has a tile. */
  has(g: number): boolean {
    return g === GROUP_RECENT ? this.recentShown() > 0 : (this.view?.shownIn[g] ?? 0) > 0;
  }

  /** The wheel's notches, down and sideways. Down steps the piece; sideways, or down with Shift, the group. */
  wheel(dy: number, dx: number, shift: boolean, nowMs: number): void {
    if (nowMs - this.wheelAt > WHEEL_REST_MS) this.accX = this.accY = 0;
    this.wheelAt = nowMs;
    if (nowMs - this.stepAt < STEP_MS) return;
    const sideways = Math.abs(dx) > Math.abs(dy);
    if (sideways || shift) this.accX += sideways ? dx : dy;
    else this.accY += dy;
    const by = Math.abs(this.accX) >= 1 ? Math.sign(this.accX) : Math.abs(this.accY) >= 1 ? Math.sign(this.accY) : 0;
    if (by === 0) return;
    if (Math.abs(this.accX) >= 1) this.stepGroup(by);
    else this.step(by);
    this.accX = this.accY = 0;
    this.stepAt = nowMs;
  }

  /** The strip's keys while building: G makes, Backspace takes back, Left and Right step, with Shift by group. */
  key(code: string, down: boolean, repeat: boolean, shift: boolean, nowMs: number): boolean {
    this.nowMs = nowMs;
    if (code === "KeyG") {
      if (!down) this.gAt = -1;
      else if (!repeat && this.make(shift ? 5 : 1) > 0 && !shift) [this.gAt, this.gAll] = [nowMs, false];
      return true;
    }
    if (code === "Backspace") {
      if (down && !repeat) this.takeBack();
      return true;
    }
    if (code !== "ArrowLeft" && code !== "ArrowRight") return false;
    if (down && shift) this.stepGroup(code === "ArrowRight" ? 1 : -1);
    else if (down) this.step(code === "ArrowRight" ? 1 : -1);
    return true;
  }

  /** How far the hold of G is to making all, 0 to 1. */
  holding(): number {
    return this.gAt < 0 || this.gAll ? 0 : Math.min(1, (this.nowMs - this.gAt) / HOLD_ALL_MS);
  }

  /** The window lost the keys. */
  letGo(): void {
    this.gAt = -1;
  }

  /** The next piece `by` along, into the next group with tiles at an end (Recent aside). */
  step(by: number): void {
    const tiles = this.tiles, at = tiles.indexOf(this.host.choice.item);
    const to = at < 0 ? (by > 0 ? 0 : tiles.length - 1) : at + by;
    if (to >= 0 && to < tiles.length) return this.choose(tiles[to]!, false);
    for (let k = 1; k <= GROUPS; k++) {
      const g = (((this.group + by * k) % GROUPS) + GROUPS) % GROUPS;
      if (g === GROUP_RECENT || !this.has(g)) continue;
      this.show(g);
      return this.choose(by > 0 ? tiles[0]! : tiles[tiles.length - 1]!, false);
    }
  }

  /** The next group with tiles `by` along, at the piece last chosen in it. */
  stepGroup(by: number): void {
    for (let k = 1; k < GROUPS; k++) {
      const g = (((this.group + by * k) % GROUPS) + GROUPS) % GROUPS;
      if (this.has(g)) return this.openGroup(g);
    }
  }

  /** Shows group `g` and lists its tiles. */
  show(g: number): void {
    this.group = g;
    if (this.view) this.list();
  }

  /** Shows group `g` at the piece last chosen in it, as a press on its name does. */
  openGroup(g: number): void {
    if (!this.has(g)) return;
    this.show(g);
    const last = this.host.choice.last[g] ?? 0;
    this.choose(last !== 0 && this.tiles.includes(last) ? last : this.tiles[0]!, false);
  }

  /**
   * Builds `item` from now. A `chosen` one, by a click or a tap, goes to the front of Recent; one the wheel passes does
   * not. A hand that holds anything else is emptied, so the hotbar lights no other piece.
   */
  choose(item: number, chosen: boolean): void {
    const c = this.host.choice, s = this.session, inv = s?.inventory;
    if (item === 0) return;
    c.last[this.group] = this.followed = item;
    if (chosen) remember(c.recent, item);
    if (item === c.item) return;
    c.item = item;
    if (!s || !inv || s.held < 0 || s.handChanging || inv.item[inv.hotbar + s.held] === item) return;
    s.command(CMD_SELECT, (w: BitWriter) => w.u8(255));
    this.host.forgetHand();
  }

  /**
   * Makes `n` of the chosen piece in the hands, as many as can be made where that is fewer: in commands of at most 100,
   * one for each job the queue holds. Each counts at once (CraftCounts.ask). Says why where none can. Returns how many.
   */
  make(n: number): number {
    const s = this.session, view = this.view, item = this.host.choice.item;
    if (!s || !view || item === 0) return 0;
    // Recounted first, so presses between two frames each count what the last asked for.
    const counts = view.counts;
    counts.update(s.inventory, s.progress);
    const can = counts.canMake(item);
    if (can === 0) {
      const why = this.reason(item);
      this.host.say(why.charAt(0).toUpperCase() + why.slice(1), this.nowMs);
      return 0;
    }
    let left = Math.min(n, can), made = 0;
    // A first command may join the last job; each more takes a job of its own.
    for (let jobs = s.progress.jobs.length; left > 0 && (made === 0 || jobs < JOBS_MOST); jobs++) {
      const k = Math.min(left, MAKE_MOST);
      counts.ask(s.command(CMD_CRAFT, (w: BitWriter) => (w.u16(item), w.u8(k))), item, k);
      left -= k;
      made += k;
    }
    return made;
  }

  /** Takes back the units of the chosen piece queued in the hands and not yet begun. */
  takeBack(): void {
    const s = this.session, view = this.view, item = this.host.choice.item;
    if (!s || !view || item === 0) return;
    if (view.counts.making(item) === 0) return this.host.say("Nothing of it waits to be made", this.nowMs);
    view.counts.ask(s.command(CMD_CRAFT, (w: BitWriter) => (w.u16(item), w.u8(0))), item, 0);
  }

  /** The server's answer to command `seq`: a craft asked for lets go where refused. */
  result(seq: number, code: number): void {
    if (this.session) this.view?.counts.result(seq, code, this.session.progress);
  }

  /** How far the unit of `item` under way in the hands is, 0 to 1; 0 where none is. */
  unitDone(item: number, reg: Registry): number {
    const s = this.session, first = s?.progress.jobs[0];
    if (!s || !first || first.item !== item || first.doneAt === 0) return 0;
    const ticks = ((reg.defs[item] as ItemDef | null)?.craft?.seconds ?? 1) * TICK_RATE;
    return Math.max(0, Math.min(1, 1 - (first.doneAt - s.serverTick) / ticks));
  }

  /** Why none of `item` can be made now, after "None carried · ": "" where some can. */
  reason(item: number): string {
    const view = this.view!, counts = view.counts, reg = view.catalog.reg;
    switch (counts.why(item)) {
      case MAKE_STATION: return `made at the ${itemLabel(reg, reg.craftAt[item]!).toLowerCase()}`;
      case MAKE_UNLEARNED: return this.touch ? "learn its engram first" : "learn its engram first (P)";
      case MAKE_LEVEL: return `needs level ${(reg.defs[item] as ItemDef).craft!.level}`;
      case MAKE_NONE: return "it cannot be made";
    }
    if (counts.canMake(item) > 0) return "";
    const needs = reg.recipeOf[item]!, short: string[] = [];
    for (let k = 0; k + 1 < needs.length; k += 2) {
      const what = needs[k]!, want = needs[k + 1]!, have = counts.available(what);
      if (have < want) short.push(`${want - have} more ${ingredientLabel(reg, what).toLowerCase()}`);
    }
    return `needs ${short.join(" and ")}`;
  }

  private recentShown(): number {
    let n = 0;
    for (const item of this.recent) if (this.lists(item)) n++;
    return n;
  }

  /** A piece chosen elsewhere (a hotbar slot, a pick, the bag) shows its own group, unless the one shown holds it. */
  private follow(): void {
    const item = this.host.choice.item, cat = this.view!.catalog;
    if (item === this.followed) return;
    this.followed = item;
    const e = cat.entryOf[item] ?? -1;
    if (e < 0 || (this.group === GROUP_RECENT && this.recent.includes(item)) || cat.entries[e]!.group === this.group) return;
    this.group = cat.entries[e]!.group;
  }

  /** Lists the group's tiles anew where the counts, the group or Recent moved. */
  private list(): void {
    const v = this.view!, f = this.listedFor, cat = v.catalog, tiles = this.tiles;
    if (f[0] === v.stamp && f[1] === this.group && f[2] === this.recent.length) return;
    [f[0], f[1], f[2]] = [v.stamp, this.group, this.recent.length];
    tiles.length = 0;
    if (this.group === GROUP_RECENT) for (const item of this.recent) {
      if (this.lists(item)) tiles.push(item);
    }
    else for (let i = cat.groupStart[this.group]!; i < cat.groupStart[this.group + 1]!; i++) if ((v.flags[i]! & ENTRY_SHOWN) !== 0) tiles.push(cat.entries[i]!.item);
    this.tilesStamp++;
  }

  /** The card's lines, made anew only when what they say has moved. */
  private words(session: ClientSession, reg: Registry): void {
    const v = this.view!, item = this.host.choice.item, e = v.catalog.entryOf[item] ?? -1, counts = v.counts;
    if (e < 0) {
      this.stock = this.making = "";
      return;
    }
    const held = v.held[e]!, more = v.more[e]!, jobs = session.progress.jobs, first = jobs[0];
    const under = first !== undefined && first.item === item && first.doneAt !== 0;
    const units = counts.making(item) + (under ? 1 : 0);
    const secs = under ? Math.max(0, Math.ceil((first.doneAt - session.serverTick) / TICK_RATE)) : jobs.length === 0 ? -1 : -2;
    const w = this.wordsFor;
    if (w[0] === item && w[1] === held && w[2] === more && w[3] === v.stamp && w[4] === units && w[5] === secs && w[6] === (this.touch ? 1 : 0)) return;
    [w[0], w[1], w[2], w[3], w[4], w[5], w[6]] = [item, held, more, v.stamp, units, secs, this.touch ? 1 : 0];
    const seconds = (reg.defs[item] as ItemDef | null)?.craft?.seconds ?? 0;
    const why = held > 0 && more === 0 && counts.why(item) !== MAKE_STATION ? "" : this.reason(item);
    this.stock = held > 0
      ? `${shortCount(held)} carried${more > 0 ? ` · ${shortCount(more)} more from your bag` : why ? ` · ${why}` : ""}`
      : `None carried · ${why || (this.touch ? `tap it again to make it (${seconds} s)` : `G makes 1 (${seconds} s)`)}`;
    this.making = units === 0 ? "" : `Making ${units} · ${secs >= 0 ? `next in ${secs} s` : secs === -1 ? "starting" : "waits its turn"}`;
  }
}
