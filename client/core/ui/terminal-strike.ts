// The terminal's Strike app (planning/workstreams/uplink.md, Terminal and Ion cannon): pick one of the tribe's lit dishes
// with its ion charges and its wait (OWN_UPLINK), aim with a click on the view from the sky (its ring is the strike's
// radius), arm, then confirm within a few seconds. The warning counts down from what the server tells (`ionOf`), and its
// answer comes back as words. Where the cannon does not answer the desk (UplinkIonCannonEnabled off, or the module's
// rule), the app says it is offline and fires nothing.

import { TICK_RATE } from "../../../shared/coords.ts";
import { RESULT_BUSY, RESULT_COOLDOWN, RESULT_DENIED, RESULT_FAR, RESULT_INVALID, RESULT_OK, RESULT_SHORT } from "../../../shared/net/protocol.ts";
import { UPLINK_OFF } from "../../../shared/net/uplink.ts";
import type { UplinkRow } from "../../../shared/net/uplink.ts";
import { ionOf, ionStrike } from "../ion.ts";
import type { ClientSession } from "../session.ts";
import { uplinkOf } from "../uplink.ts";
import type { UiFrame } from "./nodes.ts";
import { clockWords } from "./station.ts";
import { TK_ROW, TK_ALARM, TK_FIRE, TK_GO, TK_HEAD, TK_READ_BIG, TK_SMALL, TK_TEXT, TK_WARN, bearing, distanceWords, glass, key, words } from "./tek-kit.ts";

/** Keys the app takes from its base. */
export const STRIKE_KEYS = 60;
const PANEL = 0, HEAD = 2, STATE = 3, DISH = 10, DISHES_MOST = 6, TARGET = 20, ARM = 22, FIRE = 23, CANCEL = 24, WORDS = 30, COUNT = 40, NOTE = 41, HINT = 42;
/** Keys from the base a test presses. */
export const STRIKE_AT = { dish: DISH, arm: ARM, fire: FIRE, cancel: CANCEL, count: COUNT, note: NOTE } as const;
/** The strike's radius until the server tells one (server/ion.ts ION_RADIUS, UplinkIonCannonRadius). */
export const AIM_RADIUS = 10;
/** Seconds an armed strike waits for its confirm. */
export const ARM_SECONDS = 5;

/** An answer's code in words, where the server gave none. */
const ANSWERS: Readonly<Record<number, string>> = {
  [RESULT_DENIED]: "DENIED",
  [RESULT_FAR]: "NO SIGNAL",
  [RESULT_BUSY]: "THAT DISH'S STRIKE IS ON ITS WAY",
  [RESULT_COOLDOWN]: "THAT DISH FIRED LATELY",
  [RESULT_SHORT]: "THAT DISH HOLDS NO ION CHARGE",
  [RESULT_INVALID]: "NOT ON THE MAP",
};

/** The dishes a strike may go through: the tribe's that are lit. */
export function strikeDishes(s: ClientSession): UplinkRow[] {
  return uplinkOf(s).dishes.filter((d) => d.state !== UPLINK_OFF);
}

export class StrikeApp {
  readonly base: number;
  /** The dish chosen, by id; 0 for none yet. */
  dish = 0;
  /** Where it aims, or null; armed from that server tick, -1 while it is not. */
  target: { x: number; z: number } | null = null;
  armedAt = -1;
  /** The strike asked for: its command, where, the serial of the strikes when it was sent, and the answer's words. */
  private asked = 0;
  private firedAt: { x: number; z: number; serial: number } | null = null;
  note = "";

  constructor(base: number) {
    this.base = base;
  }

  owns(key: number): boolean {
    return key >= this.base && key < this.base + STRIKE_KEYS;
  }

  /** Whether the cannon answers the desk. */
  online(s: ClientSession): boolean {
    return uplinkOf(s).ion;
  }

  /** Aims at (x, z), from a click on the view; an armed strike is disarmed. */
  aim(x: number, z: number): void {
    this.target = { x, z };
    this.armedAt = -1;
    this.note = "";
  }

  /** The aim the view draws, with the radius of the newest strike told, or null. */
  aimed(s: ClientSession): { x: number; z: number; r: number; armed: boolean } | null {
    if (!this.target || !this.online(s)) return null;
    const told = ionOf(s).strikes.at(-1);
    return { ...this.target, r: told?.radius || AIM_RADIUS, armed: this.armed(s) };
  }

  armed(s: ClientSession): boolean {
    return this.armedAt >= 0 && s.serverTick - this.armedAt < ARM_SECONDS * TICK_RATE;
  }

  /** Disarms, as Escape does. True if it was armed. */
  disarm(): boolean {
    const was = this.armedAt >= 0;
    this.armedAt = -1;
    return was;
  }

  private chosen(s: ClientSession): UplinkRow | null {
    const list = strikeDishes(s);
    let d = list.find((r) => r.id === this.dish) ?? null;
    if (!d) {
      // The first that may fire now, else the first.
      d = list.find((r) => r.charges > 0 && r.ready <= s.serverTick) ?? list[0] ?? null;
      this.dish = d?.id ?? 0;
    }
    return d;
  }

  private canFire(s: ClientSession): boolean {
    const d = this.chosen(s);
    return this.online(s) && !!d && d.charges > 0 && d.ready <= s.serverTick && !!this.target && this.asked === 0;
  }

  press(key: number, s: ClientSession): boolean {
    const k = key - this.base;
    if (k < 0 || k >= STRIKE_KEYS) return false;
    const list = strikeDishes(s);
    if (k >= DISH && k < DISH + DISHES_MOST) {
      const d = list[k - DISH];
      if (d) [this.dish, this.armedAt] = [d.id, -1];
    } else if (k === ARM && this.canFire(s)) [this.armedAt, this.note] = [s.serverTick, ""];
    else if (k === CANCEL) this.disarm();
    else if (k === FIRE && this.armed(s) && this.canFire(s)) {
      const t = this.target!;
      this.asked = ionStrike(s, this.dish, t.x, t.z);
      this.armedAt = -1;
      if (this.asked === 0) this.note = "NOT SENT · NO CONNECTION";
      else [this.firedAt, this.note] = [{ ...t, serial: ionOf(s).serial }, "CALLING THE STRIKE..."];
    }
    return true;
  }

  /** The command's answer; the server's words come in S_ION's answer, read in `build`. */
  result(seq: number, code: number): void {
    if (seq === 0 || seq !== this.asked) return;
    this.asked = 0;
    if (code !== RESULT_OK && this.note.endsWith("...")) this.note = ANSWERS[code] ?? "REFUSED";
  }

  /** Draws it in the box (x, y, w, h). */
  build(f: UiFrame, x: number, y: number, w: number, h: number, s: ClientSession, at: { x: number; z: number }): void {
    const b = this.base, tick = s.serverTick, PAD = 12, left = x + PAD, inner = w - PAD * 2;
    glass(f, b + PANEL, x, y, w, h);
    words(f, b + HEAD, left, y + 8, inner, TK_HEAD, "ION CANNON · ORBITAL STRIKE");
    if (!this.online(s)) {
      words(f, b + STATE, left, y + 40, inner, TK_READ_BIG, "OFFLINE");
      words(f, b + WORDS, left, y + 76, inner, TK_TEXT, "THE CANNON DOES NOT ANSWER THIS DESK.");
      words(f, b + WORDS + 1, left, y + 96, inner, TK_SMALL, "IT IS SWITCHED OFF ON THIS SERVER,");
      words(f, b + WORDS + 2, left, y + 112, inner, TK_SMALL, "OR YOUR RANK MAY NOT FIRE.");
      this.target = null;
      this.armedAt = -1;
      return;
    }
    // The answer to the last asking, once it has come.
    const seen = ionOf(s), fired = this.firedAt;
    if (fired && seen.answer && seen.serial !== fired.serial && this.note.endsWith("...")) {
      const a = seen.answer;
      this.note = a.code === RESULT_OK ? "STRIKE CALLED" : (a.why !== "" ? a.why.toUpperCase() : ANSWERS[a.code] ?? "REFUSED");
    }
    let top = y + 32;
    words(f, b + WORDS + 3, left, top, inner, TK_SMALL, "UPLINK");
    top += 18;
    const list = strikeDishes(s), chosen = this.chosen(s);
    list.slice(0, DISHES_MOST).forEach((d, i) => {
      const wait = d.ready > tick ? `WAIT ${clockWords((d.ready - tick) / TICK_RATE)}` : "READY";
      const off = distanceWords(Math.hypot(d.x - at.x, d.z - at.z)) + " " + bearing(-(d.x - at.x), d.z - at.z);
      key(f, b + DISH + i, left, top, inner, 28, `  DISH ${i + 1}  ·  ${off}  ·  ${d.charges} ${d.charges === 1 ? "CHARGE" : "CHARGES"}  ·  ${wait}`, true, d === chosen, TK_ROW);
      top += 31;
    });
    if (list.length === 0) {
      words(f, b + DISH, left, top + 4, inner, TK_WARN, "NO LIT DISH");
      top += 26;
    }
    top += 8;
    words(f, b + WORDS + 4, left, top, inner, TK_SMALL, "TARGET");
    top += 18;
    const t = this.target;
    words(f, b + TARGET, left, top, inner, t ? TK_TEXT : TK_WARN, t ? `${distanceWords(Math.hypot(t.x - at.x, t.z - at.z))} ${bearing(-(t.x - at.x), t.z - at.z)} OF THE VIEW'S MIDDLE` : "CLICK THE VIEW TO AIM");
    top += 28;
    // Two steps: arm, then confirm within ARM_SECONDS.
    const armed = this.armed(s);
    if (!armed) this.armedAt = -1;
    if (armed) {
      const left2 = ARM_SECONDS - (tick - this.armedAt) / TICK_RATE;
      key(f, b + FIRE, left, top, inner * 0.62, 40, `CONFIRM · FIRE ${Math.ceil(left2)}`, this.canFire(s), false, TK_FIRE);
      key(f, b + CANCEL, left + inner * 0.62 + 6, top, inner * 0.38 - 6, 40, "CANCEL");
    } else {
      const why = !chosen ? "NO DISH" : chosen.charges === 0 ? "NO ION CHARGE" : chosen.ready > tick ? "THE DISH WAITS" : !t ? "AIM FIRST" : this.asked ? "CALLING..." : "";
      key(f, b + ARM, left, top, inner, 40, why === "" ? "ARM STRIKE" : `ARM STRIKE · ${why}`, why === "", false, TK_GO);
    }
    top += 48;
    words(f, b + HINT, left, top, inner, TK_SMALL, armed ? "ESC CANCELS" : "ARM, THEN CONFIRM WITHIN 5 S");
    top += 22;
    if (this.note !== "") {
      words(f, b + NOTE, left, top, inner, this.note === "STRIKE CALLED" ? TK_TEXT : TK_WARN, this.note);
      top += 22;
    }
    // The warning of the strike called, counted down, then its fall.
    const k = fired ? seen.strikes.findLast((r) => Math.hypot(r.x - fired.x, r.z - fired.z) < 2) : undefined;
    if (k) {
      const left3 = (k.from + k.warning - tick) / TICK_RATE;
      const line = k.off ? "CALLED OFF" : k.struck >= 0 ? (k.shield ? "A SHIELD TOOK THE STRIKE" : "IMPACT") : `IMPACT IN ${Math.max(0, Math.ceil(left3))} S`;
      words(f, b + COUNT, left, Math.min(top + 4, y + h - 34), inner, k.struck < 0 && !k.off ? TK_ALARM : TK_READ_BIG, line);
    }
  }
}
