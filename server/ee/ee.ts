// Sir. EE himself, for each player (planning/workstreams/sir-ee.md): whether he is out, what he says, and what his own
// player's page is told of him. He is no entity. Two cue bits on the survivor say he is out and that he leads, and each
// page draws him from those. All of it happens on a change; a tick costs one compare, which hears the setting change.

import { CUE_EE_LEADS, CUE_EE_OUT } from "../../shared/anim/pose.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { fitBytes, type BitWriter } from "../../shared/net/codec.ts";
import { EE_DOING_BYTES, EE_END_ARRIVED, EE_END_OWN, EE_END_STOPPED, EE_WHY_BYTES, OWN_EE, TEXT_LOCAL } from "../../shared/net/protocol.ts";
import { F_ALIVE } from "../../shared/sim/entities.ts";
import type { Chat } from "../chat.ts";
import type { Client, GameServer } from "../game.ts";
import { LED_TOOK, type Led } from "../led.ts";
import { part, type EntityRecord, type Records } from "../records.ts";
import { saved } from "../saved.ts";
import type { ServerWorld } from "../world.ts";
import { SAY_ARRIVED, SAY_BLOCKED, SAY_CALLED, SAY_DISMISSED, SAY_OFF_TO, SAY_SETTING, SAY_YOURS, URGENT, inHisWords, lineOf, pick } from "./lines.ts";

export const EE_NAME = "Sir. EE";
/** Metres from the survivor within which others see his line over him. The owner hears every line. */
export const EE_RANGE = 30;
/** Ticks after a line in which he keeps a line that is not urgent to himself. */
export const EE_QUIET_TICKS = 20 * TICK_RATE;
/** Ticks after a lead ends in which the owner is still told why. */
const WHY_TICKS = 10 * TICK_RATE;
/** Characters of what he is doing, at the most. */
const DOING_MOST = 40;
/** Why a lead ended when its player told him to stop, and when they sent him away. */
export const EE_TOLD = "you told him to stop";
const EE_SENT = "you dismissed him";
const TURNED_OFF = "he is turned off on this server";

export interface EeState {
  /** He is out beside the survivor. The one thing saved. */
  out: boolean;
  /** He leads the body on a trip asked of him. */
  leading: boolean;
  /** What he is doing, as the chip says it. */
  doing: string;
  /** How his last lead ended (EE_END_), why in words, and the tick. */
  ended: number;
  why: string;
  endedAt: number;
  /** How the lead he is about to end himself ends, or -1. */
  ending: number;
  /** Changes with what the owner is told (OWN_EE). */
  rev: number;
  /** Lines he has said, and the tick of the last. */
  said: number;
  saidAt: number;
}

export const EE = part<EeState>(() => ({ out: false, leading: false, doing: "", ended: EE_END_OWN, why: "", endedAt: 0, ending: -1, rev: 0, said: 0, saidAt: -EE_QUIET_TICKS }));

saved({
  name: "sir_ee",
  has: (rec) => rec.part(EE)?.out === true,
  write(_rec, w) {
    w.u8(1);
  },
  read(rec, r) {
    const st = rec.own(EE);
    st.out = (r.u8() & 1) !== 0;
    st.rev = 1;
  },
});

export interface EeContext {
  readonly world: ServerWorld;
  readonly game: GameServer;
  readonly records: Records;
  readonly chat: Chat;
  readonly led: Led;
  /** The setting (SirEE), and a number that changes when any setting does. */
  allowed(): boolean;
  settings(): number;
}

export class Ee {
  private readonly ctx: EeContext;
  /** Lines waiting for the tick's end, so a command's answer comes before what he says of it. */
  private readonly who: Client[] = [];
  private readonly what: string[] = [];
  private seen: number;

  constructor(ctx: EeContext) {
    this.ctx = ctx;
    this.seen = ctx.settings();
    ctx.led.onTrip.on((c, arrived, why) => this.tripped(c, arrived, why));
    ctx.led.onEnd.on((c, why) => this.ended(c, why));
    ctx.game.own.add<number>({
      kind: OWN_EE,
      unsent: 0,
      version: (_c, rec) => rec.part(EE)?.rev ?? 0,
      write: (w, _c, rec) => this.write(w, rec.part(EE)!),
    });
  }

  /** What is kept of him for `c`'s survivor, or undefined where he was never called. */
  state(c: Client): EeState | undefined {
    return this.ctx.records.byPid.get(c.pid)?.part(EE);
  }

  /** Brings him out beside `c`'s survivor. "" or why not, in words. */
  call(c: Client): string {
    const rec = this.ctx.records.byPid.get(c.pid);
    if (!rec) return "you have no survivor";
    if (!this.ctx.allowed()) return "Sir. EE is turned off on this server";
    const st = rec.own(EE);
    if (st.out) return "Sir. EE is with you already";
    this.show(c, rec, st, true);
    return this.say(c, st, SAY_CALLED) ? "" : "Sir. EE is with you";
  }

  /** Sends him away, ending a lead of his. "" or why not, in words. */
  dismiss(c: Client): string {
    const rec = this.ctx.records.byPid.get(c.pid), st = rec?.part(EE);
    if (!rec || !st?.out) return "Sir. EE is not with you";
    this.ctx.led.release(c, EE_SENT);
    this.say(c, st, SAY_DISMISSED);
    this.show(c, rec, st, false);
    return "";
  }

  /** A trip to `place` that `c` asked of him has begun: he is out, he leads, and he says where to. */
  leads(c: Client, place: string): void {
    const rec = this.ctx.records.byPid.get(c.pid);
    if (!rec) return;
    const st = rec.own(EE);
    st.leading = true;
    st.ending = -1;
    st.doing = fitBytes([...`To ${place}`].slice(0, DOING_MOST).join(""), EE_DOING_BYTES);
    st.ended = EE_END_OWN;
    st.why = "";
    this.show(c, rec, st, true);
    this.say(c, st, SAY_OFF_TO, place);
  }

  /** Ends a lead because its player said so. */
  stop(c: Client): void {
    this.ctx.led.release(c, EE_TOLD);
  }

  /** Once a tick: a change of the settings is looked at, and the lines of this tick are said. */
  step(): void {
    const now = this.ctx.settings();
    if (now !== this.seen) {
      this.seen = now;
      if (!this.ctx.allowed()) this.retire();
    }
    if (this.who.length > 0) this.flush();
  }

  /** A trip ended. He says so, and a trip asked for at the console ends the lead with it. */
  private tripped(c: Client, arrived: boolean, why: string): void {
    const st = this.state(c);
    if (st?.leading) {
      st.ending = arrived ? EE_END_ARRIVED : EE_END_STOPPED;
      this.say(c, st, arrived ? SAY_ARRIVED : SAY_BLOCKED, inHisWords(why));
    }
    this.ctx.led.release(c, arrived ? "arrived" : why);
  }

  /** A lead ended: the body is its player's again, and the owner is told how it ended. */
  private ended(c: Client, why: string): void {
    const rec = this.ctx.records.byPid.get(c.pid), st = rec?.part(EE);
    if (!rec || !st?.leading) return;
    const own = why === LED_TOOK || why === EE_TOLD || why === EE_SENT;
    st.ended = st.ending >= 0 ? st.ending : own ? EE_END_OWN : EE_END_STOPPED;
    st.why = st.ended === EE_END_STOPPED ? fitBytes(why, EE_WHY_BYTES) : "";
    st.endedAt = this.ctx.world.tick;
    st.ending = -1;
    st.leading = false;
    st.doing = "";
    if (!this.ctx.allowed()) {
      // The setting went off under him: he says so and is put away.
      st.why = TURNED_OFF;
      this.say(c, st, SAY_SETTING);
      this.show(c, rec, st, false);
      return;
    }
    if (why === LED_TOOK || why === EE_TOLD) this.say(c, st, SAY_YOURS);
    this.show(c, rec, st, st.out);
  }

  /** A body was made for `c` and given its record (server/host.ts): one whose companion is out wears his bit from its first snapshot. */
  embody(c: Client): void {
    const rec = this.ctx.records.byPid.get(c.pid), st = rec?.part(EE);
    if (!rec || !st?.out) return;
    this.show(c, rec, st, this.ctx.allowed());
  }

  /** The setting went off: every companion that is out says so and is put away. One that leads goes as its lead ends. */
  private retire(): void {
    for (const c of this.ctx.game.clients) {
      if (!c?.active) continue;
      const rec = this.ctx.records.byPid.get(c.pid), st = rec?.part(EE);
      if (!rec || !st?.out || st.leading) continue;
      this.say(c, st, SAY_SETTING);
      this.show(c, rec, st, false);
    }
  }

  /** Sets whether he is out, brings the body's cue bits up to date with that and with whether he leads, and has the owner told. */
  private show(c: Client, rec: EntityRecord, st: EeState, out: boolean): void {
    if (st.out !== out) {
      st.out = out;
      this.ctx.records.dirty.add(rec.pid);
    }
    st.rev++;
    const world = this.ctx.world, ents = world.ents, e = c.ent;
    if (e < 0) return;
    const word = ((ents.cue[e]! & ~(CUE_EE_OUT | CUE_EE_LEADS)) | (st.out ? CUE_EE_OUT : 0) | (st.leading ? CUE_EE_LEADS : 0)) >>> 0;
    if (word === ents.cue[e]) return;
    ents.cue[e] = word;
    world.history.cued(e);
  }

  /** He says one of `occasion`'s lines, unless he spoke too lately for one that can wait. Whether he said it. */
  private say(c: Client, st: EeState, occasion: number, word = ""): boolean {
    const tick = this.ctx.world.tick;
    if (!URGENT[occasion] && tick - st.saidAt < EE_QUIET_TICKS) return false;
    this.who.push(c);
    this.what.push(lineOf(occasion, pick(occasion, c.pid, st.said), word));
    st.said++;
    st.saidAt = tick;
    return true;
  }

  /** Says the lines kept this tick: over the survivor for those within EE_RANGE of it, and to its player alone where it has no body. */
  private flush(): void {
    const { chat, game, world } = this.ctx, ents = world.ents;
    for (let i = 0; i < this.who.length; i++) {
      const c = this.who[i]!, e = c.ent;
      if (c.closed) continue;
      if (e >= 0 && (ents.flags[e]! & F_ALIVE) !== 0) chat.npcSay(EE_NAME, ents.x[e]!, ents.y[e]!, ents.z[e]!, this.what[i]!, EE_RANGE, e, true);
      else game.sendChat(c, TEXT_LOCAL, chat.format(EE_NAME, TEXT_LOCAL, this.what[i]!));
    }
    this.who.length = this.what.length = 0;
  }

  private write(w: BitWriter, st: EeState): void {
    const told = st.ended !== EE_END_OWN && this.ctx.world.tick - st.endedAt < WHY_TICKS;
    w.bits((st.out ? 1 : 0) | (st.leading ? 2 : 0) | ((told ? st.ended : 0) << 2), 4);
    w.string(st.doing);
    w.string(told ? st.why : "");
  }
}
