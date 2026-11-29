// Talk with Cast's people: who is talking to whom, the node each talk is at, and the answers picked. The use key on a
// person opens a talk (server/cast/host.ts); its exchange is its beat's for its role, else its archetype's
// (shared/cast/catalogue.ts exchangeFor). An answer is settled whole: every cost paid and every gift made, or none, and
// then its outcomes, its `picked:` signal and the next node. The person stands and faces the player while it lasts.
// Nothing here is saved: Cast's bodies never outlive a restart, and neither does a talk.

import { exchangeFor, TALK_LABEL_MOST, type Exchange, type Roll, type TalkOption } from "../../shared/cast/catalogue.ts";
import { RESULT_FULL, RESULT_INVALID, RESULT_OK, RESULT_SHORT, RESULT_STALE } from "../../shared/net/protocol.ts";
import type { Cast } from "./engine.ts";
import { FEARED, WARY } from "./menace.ts";
import { meets } from "./memory.ts";
import type { CastStage } from "./stage.ts";
import type { CastPlayer } from "./world.ts";
import { Rng } from "../../shared/rng.ts";

/** Metres between a player and the person past which the talk ends: the use key's reach and a stride. */
export const TALK_M = 5;
/** Seconds a talk waits for an answer before the person goes back to what it was doing. */
export const TALK_IDLE_S = 45;
/** Seconds each look at a talk holds the person for; looked at every half second, so this outlasts the gap. */
const HOLD_S = 2;
/** What a person with no exchange of its own offers: its talk line and a goodbye. */
const SMALL_TALK: Exchange = { start: "hi", nodes: { hi: { line: "talk", options: [{ label: "Bye." }] } } };
/** Times its prices a player known as a menace pays, and what one who will not talk to it says where it has no line. */
const MARKUP = 1.5;
const REFUSE = ["I've got nothing to say to you.", "Stay away from me.", "No. Not you."];

/** What the panel shows: the person, its words, and the answers with whether each can be paid for now. */
export interface TalkPanel {
  /** The body's pid. */
  pid: number;
  name: string;
  /** Changes with the node, so an answer picked from an old panel is refused. */
  serial: number;
  line: string;
  options: { label: string; short: boolean }[];
}

interface Talk extends TalkPanel {
  player: string;
  exchange: Exchange;
  /** Where the node's options came from, by the index shown. */
  shown: TalkOption[];
  /** Tick of the last answer, or of the opening. */
  since: number;
  /** Times its costs: more for a player known as a menace. */
  markup: number;
}

export interface TalkResult {
  code: number;
  /** Words for the player where it was refused for a reason it can mend. */
  why: string;
}

export class CastTalk {
  private readonly stage: CastStage;
  private readonly cast: Cast;
  private readonly byPlayer = new Map<string, Talk>();
  private readonly byPid = new Map<number, string>();
  private serial = 0;
  /** Each player's panel version: a new number at every change to any panel. */
  private readonly changes = new Map<string, number>();
  private counter = 0;
  private readonly rng: Rng;
  /** An item's name as a player reads it. */
  itemName: (item: string) => string = (item) => item.slice(item.indexOf(":") + 1).replace(/_/g, " ");

  constructor(cast: Cast, stage: CastStage, seed = 1) {
    this.cast = cast;
    this.stage = stage;
    this.rng = new Rng(seed);
  }

  /** The panel a player has open, or null. */
  panel(player: string): TalkPanel | null {
    return this.byPlayer.get(player) ?? null;
  }

  /** Changes whenever the player's panel does; 0 while it has never had one. */
  version(player: string): number {
    return this.changes.get(player) ?? 0;
  }

  get open(): number {
    return this.byPlayer.size;
  }

  /**
   * The player pressed use on body `pid`, standing at (x, z): a talk opens, or the one with this person closes. Words to
   * tell the player when the person will not talk now; "" when a talk opened or closed; null for a body none of Cast's.
   */
  use(player: CastPlayer, pid: number): string | null {
    const who = this.stage.talkable(pid);
    if (!who) return null;
    const mine = this.byPlayer.get(player.name);
    if (mine?.pid === pid) {
      this.close(player.name);
      return "";
    }
    if (who.busy) return `${who.c.name} has no time to talk.`;
    const other = this.byPid.get(pid);
    if (other !== undefined && other !== player.name) return `${who.c.name} is busy talking.`;
    if (mine) this.close(player.name);
    // Who knows the player for a menace is wary: one who would not fight it will not talk to it at all if it is feared,
    // and asks more of it if it is known. A situation's own talk is had all the same.
    const kind = this.cast.people.archetype(who.c.archetype);
    const own = who.story ? this.cast.scenes.get(who.story.scene)?.exchanges : undefined;
    const known = kind?.temper === "defends" || own ? 0 : this.stage.knownTo(pid, player.name);
    if (known >= FEARED) {
      this.stage.sayOut(pid, this.stage.lineFor(pid, "refuse", REFUSE));
      this.stage.gesture(pid, "head_shake");
      return `${who.c.name} will not talk to you.`;
    }
    const tick = this.cast.world.tick();
    // The word may move its story to a beat that offers a talk of its own, so the exchange is found after it.
    this.stage.talkedTo(pid, player.name);
    const now = this.stage.talkable(pid);
    if (!now || now.busy) return now ? `${now.c.name} has no time to talk.` : null;
    const sc = now.story ? this.cast.scenes.get(now.story.scene) : undefined;
    const a = this.cast.people.archetype(now.c.archetype)!;
    const ex = exchangeFor(this.cast.cat, sc, now.story?.beat, now.role, a)?.ex ?? SMALL_TALK;
    const t: Talk = { pid, name: now.c.name, serial: 0, line: "", options: [], player: player.name, exchange: ex, shown: [], since: tick, markup: known >= WARY ? MARKUP : 1 };
    this.byPlayer.set(player.name, t);
    this.byPid.set(pid, player.name);
    this.stage.holdFor(pid, player.x, player.z, HOLD_S);
    this.stage.gesture(pid, "wave");
    this.goTo(t, ex.start);
    return "";
  }

  /** The player picked answer `index` of the panel numbered `serial`. */
  pick(player: string, serial: number, index: number): TalkResult {
    const t = this.byPlayer.get(player);
    if (!t) return { code: RESULT_INVALID, why: "" };
    if (serial !== t.serial) return { code: RESULT_STALE, why: "" };
    const o = t.shown[index];
    if (!o) return { code: RESULT_INVALID, why: "" };
    const sv = this.cast.survivors;
    const cost = o.cost ?? {}, gives = o.gives ?? {};
    if (Object.keys(cost).length || Object.keys(gives).length) {
      const why = (o.stock ? this.stage.stockTrade(t.pid, player, cost, gives) : null) ?? sv.trade(player, cost, gives);
      if (why.startsWith("stock:")) return { code: RESULT_SHORT, why: `${t.name} has none of that left to trade.` };
      if (why.startsWith("short:")) {
        const item = why.slice(6), n = cost[item]!;
        return { code: RESULT_SHORT, why: `That takes ${n} ${counted(this.itemName(item), n)}, and you have ${sv.count(player, item)}.` };
      }
      if (why === "full") return { code: RESULT_FULL, why: "Your bag is too full for that." };
      if (why) return { code: RESULT_INVALID, why: "" };
    }
    const pid = t.pid;
    let reply: string | undefined;
    for (const out of o.then ?? []) reply = this.stage.giveFor(pid, out, player) ?? reply;
    t.since = this.cast.world.tick();
    // The person may have been let go by an outcome (its story ended); the talk goes on with it as long as it stands.
    const who = this.stage.talkable(pid);
    // A roll goes on to one of the talk's nodes, or moves the story to a beat and the talk on to `to`.
    let to = o.to;
    if (o.roll) {
      const name = this.stage.roll(o as Roll, player, who?.story ?? null);
      if (Object.hasOwn(t.exchange.nodes, name)) to = name;
      else if (who?.story) this.stage.move(who.story, name, player);
    }
    if (o.signal && who?.story) this.stage.signal(who.story, `picked:${o.signal}`, player);
    if (this.byPlayer.get(player) !== t) return { code: RESULT_OK, why: "" };
    const paid = Object.keys(cost).length > 0 || Object.keys(gives).length > 0;
    const pinned = o.then?.some((x) => x.do === "pin");
    if (to === undefined) {
      this.stage.gesture(pid, paid ? "thumbs_up" : "wave");
      this.close(player);
    } else {
      this.stage.gesture(pid, paid ? "thumbs_up" : pinned ? "point" : "nod");
      this.goTo(t, to, reply);
    }
    return { code: RESULT_OK, why: "" };
  }

  /** Ends the player's talk, if it has one; the person goes back to what it was doing. */
  close(player: string): void {
    const t = this.byPlayer.get(player);
    if (!t) return;
    this.byPlayer.delete(player);
    this.byPid.delete(t.pid);
    this.stage.letGo(t.pid);
    this.changed(player);
  }

  /** Ends every talk (Cast turned off). */
  closeAll(): void {
    for (const p of [...this.byPlayer.keys()]) this.close(p);
  }

  /**
   * Every few ticks: a talk ends when its player walks away, leaves or dies, when the person is gone or taken by
   * trouble, or when nothing was said for a while. The rest hold their person and see whether what each answer costs can
   * be paid now.
   */
  step(players: readonly CastPlayer[]): void {
    if (!this.byPlayer.size) return;
    const world = this.cast.world, tick = world.tick();
    if (tick % Math.max(1, Math.round(world.rate / 2)) !== 0) return;
    for (const t of [...this.byPlayer.values()]) {
      const p = players.find((q) => q.name === t.player);
      const who = this.stage.talkable(t.pid);
      const at = who ? this.stage.bodyAt(t.pid) : null;
      if (!p || !who || who.busy || !at || Math.hypot(at.x - p.x, at.z - p.z) > TALK_M || tick - t.since > TALK_IDLE_S * world.rate) {
        this.close(t.player);
        continue;
      }
      this.stage.holdFor(t.pid, p.x, p.z, HOLD_S);
      const short = this.shortOf(t.player, t.shown, t.pid);
      if (short.some((s, i) => s !== t.options[i]!.short)) {
        short.forEach((s, i) => (t.options[i]!.short = s));
        this.changed(t.player);
      }
    }
  }

  /** The talk moves to a node: its line said out loud and shown, and the answers whose `if` holds for the player. */
  private goTo(t: Talk, node: string, reply?: string): void {
    const n = t.exchange.nodes[node];
    if (!n) return this.close(t.player);
    const m = this.cast.survivors.memory(t.player);
    const world = this.cast.world, tick = world.tick();
    const count = (item: string) => this.cast.survivors.count(t.player, item);
    const vars = this.stage.talkable(t.pid)?.story?.vars;
    t.shown = n.options.filter((o) => !o.if || (m !== null && meets(o.if, m, tick, world.hour(), count, () => this.rng.float(), vars)));
    // A player known for a menace pays more, and its answers say so.
    if (t.markup !== 1) t.shown = t.shown.map((o) => (o.cost ? this.dearer(o, t.markup) : o));
    // An answer is always there to end it, if every other was not for this player.
    if (!t.shown.length) t.shown = [{ label: "Bye." }];
    const short = this.shortOf(t.player, t.shown, t.pid);
    t.options = t.shown.map((o, i) => ({ label: o.label, short: short[i]! }));
    t.line = reply ?? this.stage.lineFor(t.pid, n.line, t.exchange.lines?.[n.line]);
    t.serial = ++this.serial;
    this.stage.sayOut(t.pid, t.line);
    this.changed(t.player);
  }

  /** An answer at `by` times its cost, rounded up, its price in its label told anew. */
  private dearer(o: TalkOption, by: number): TalkOption {
    const cost = Object.fromEntries(Object.entries(o.cost!).map(([item, n]) => [item, Math.ceil(n * by)]));
    const price = Object.entries(cost).map(([item, n]) => `${n} ${counted(this.itemName(item), n)}`).join(", ");
    const label = `${o.label.replace(/\s*\([^)]*\)\s*$/, "")} (${price})`;
    return { ...o, cost, label: label.length <= TALK_LABEL_MOST ? label : o.label };
  }

  /** For each answer, whether the player lacks what it costs, or the person what it sells from its own stock. */
  private shortOf(player: string, options: readonly TalkOption[], pid: number): boolean[] {
    const sv = this.cast.survivors;
    return options.map((o) => Object.entries(o.cost ?? {}).some(([item, n]) => sv.count(player, item) < n) || (!!o.stock && Object.entries(o.gives ?? {}).some(([item, n]) => this.stage.stock(pid, item) < n)));
  }

  private changed(player: string): void {
    this.changes.set(player, ++this.counter);
  }
}

/** A thing's name for n of it: a berry, 8 berries. Most of the game's things (fiber, hide, meat) are not counted so. */
function counted(name: string, n: number): string {
  return n > 1 && /[^aeiou]y$/.test(name) && !name.endsWith("jerky") ? `${name.slice(0, -1)}ies` : name;
}
