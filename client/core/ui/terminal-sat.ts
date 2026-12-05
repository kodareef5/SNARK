// The desk's far eye (planning/workstreams/uplink.md, Terminal: Satellite): the EyeLink the terminal gives the view from
// the sky. It keeps the server's limits (server/sky-eye.ts) so it is seldom refused: a jump past a chunk at most every
// two seconds, and between jumps a pan of half a chunk at most every six ticks, toward where the view wants the eye. The
// view follows where the server holds the eye. Each refusal and each close comes back as words.

import { CHUNK_SIZE } from "../../../shared/coords.ts";
import { EYE_ACQUIRING, EYE_CLOSED, EYE_HARMED, EYE_LIMIT, EYE_LIVE, EYE_REFUSED, EYE_SEAT, EYE_SIGNAL, EYE_TRIBE, EYE_WIDE } from "../../../shared/net/eye.ts";
import { RESULT_BUSY, RESULT_DENIED, RESULT_FAR, RESULT_FULL, RESULT_INVALID, RESULT_OK, RESULT_RATE } from "../../../shared/net/protocol.ts";
import type { ClientSession } from "../session.ts";
import type { EyeLink } from "../sky-view.ts";
import { eyeAt, eyeOf } from "../uplink.ts";

/** The server's EYE_JUMP_TICKS and EYE_PAN_TICKS (server/sky-eye.ts), which the client may not import. */
export const JUMP_TICKS = 60, PAN_TICKS = 6;
/** A pan goes at most this share of a chunk from where the eye is told to be, once the eye is within SETTLED of a chunk of
 * the last place sent; a jump waits JUMP_SLACK ticks past the server's limit, as the clocks and the wire differ. */
const PAN_SHARE = 0.5, SETTLED = 0.25, JUMP_SLACK = 15;

/** A refusal of CMD_EYE in words, by its code. */
export const EYE_REFUSALS: Readonly<Record<number, string>> = {
  [RESULT_DENIED]: "DENIED · THE DISH REFUSED THIS DESK",
  [RESULT_FAR]: "FAR · NO LIT DISH REACHES THIS DESK",
  [RESULT_BUSY]: "BUSY · ANOTHER EYE HOLDS YOUR VIEW",
  [RESULT_RATE]: "RATE · TOO SOON TO JUMP, PANNING THERE",
  [RESULT_FULL]: "FULL · EVERY EYE YOUR DISHES HOLD IS IN USE",
  [RESULT_INVALID]: "OFF THE MAP",
};

/** Why the server closed the eye, in words. */
const CLOSED: Readonly<Record<number, string>> = {
  [EYE_SEAT]: "THE SEAT WAS LEFT",
  [EYE_HARMED]: "HURT · THE EYE CLOSED",
  [EYE_SIGNAL]: "SIGNAL LOST",
  [EYE_REFUSED]: "THE DISH REFUSED THE EYE",
  [EYE_TRIBE]: "YOUR TRIBE CHANGED",
  [EYE_LIMIT]: "A LIMIT WAS LOWERED",
};

export class DeskEye implements EyeLink {
  /** Where the view wants the eye, until it is sent there. */
  private want: { x: number; z: number; f: number } | null = null;
  private jumpAt = -Infinity;
  /** The last place sent. */
  private last: { x: number; z: number } | null = null;
  private panAt = -Infinity;
  /** Commands whose answers are awaited. */
  private readonly asked = new Set<number>();
  /** The last refusal or close in words, "" for none, and the server tick it came. */
  refusal = "";
  refusedAt = 0;
  /** Asked for an eye and not yet closed by hand. */
  wanted = false;
  /** CMD_EYE sent, for a test to count. */
  sent = 0;
  private readonly s: ClientSession;
  private told = EYE_CLOSED;

  constructor(s: ClientSession) {
    this.s = s;
  }

  send(x: number, z: number, ground: number): void {
    if (ground <= 0) {
      this.want = null;
      this.wanted = false;
      if (eyeOf(this.s).state !== EYE_CLOSED) this.post(x, z, 0);
      return;
    }
    this.wanted = true;
    this.want = { x, z, f: ground };
    this.step();
  }

  held(): { readonly x: number; readonly z: number } | null {
    const e = eyeOf(this.s);
    return e.state === EYE_CLOSED ? null : e;
  }

  /** Sends what the view wants as the limits allow, and notes a close it did not ask for. Each frame. */
  step(): void {
    const e = eyeOf(this.s), tick = this.s.serverTick;
    if (e.state === EYE_CLOSED && this.told !== EYE_CLOSED && this.wanted && CLOSED[e.why]) this.refuse(CLOSED[e.why]!);
    this.told = e.state;
    const w = this.want;
    if (!w || tick - this.panAt < PAN_TICKS) return;
    const jump = tick - this.jumpAt >= JUMP_TICKS + JUMP_SLACK;
    // A closed eye opens anew, which the server does not limit as a jump.
    if (e.state === EYE_CLOSED) return this.jump(w, tick);
    // The eye as told is late: it stands near the last place sent once it has nearly come there, and only then is a
    // place within PAN_SHARE of a chunk of it sure to be a pan to the server too.
    const last = this.last, settled = !last || Math.hypot(e.x - last.x, e.z - last.z) < CHUNK_SIZE * SETTLED;
    const d = Math.hypot(w.x - e.x, w.z - e.z);
    if (settled && d <= CHUNK_SIZE * PAN_SHARE) {
      this.want = null;
      this.post(w.x, w.z, w.f);
    } else if (jump) this.jump(w, tick);
    else if (settled) {
      // Too soon to jump: a pan toward it, and the rest after.
      const k = (CHUNK_SIZE * PAN_SHARE) / d;
      this.post(e.x + (w.x - e.x) * k, e.z + (w.z - e.z) * k, w.f);
    }
  }

  private jump(w: { x: number; z: number; f: number }, tick: number): void {
    this.jumpAt = tick;
    this.want = null;
    this.post(w.x, w.z, w.f);
  }

  private post(x: number, z: number, f: number): void {
    this.panAt = this.s.serverTick;
    this.last = f > 0 ? { x, z } : null;
    const seq = eyeAt(this.s, x, z, f);
    this.sent++;
    if (seq !== 0) this.asked.add(seq);
  }

  private refuse(words: string): void {
    this.refusal = words;
    this.refusedAt = this.s.serverTick;
  }

  /** The server's answer to a command; true if it was this eye's. */
  result(seq: number, code: number): boolean {
    if (!this.asked.delete(seq)) return false;
    if (code === RESULT_OK) {
      if (this.refusal !== "" && !this.refusal.startsWith("RATE")) this.refusal = "";
    } else this.refuse(EYE_REFUSALS[code] ?? "REFUSED");
    return true;
  }

  /** Where the eye stands, in words, and whether its picture still waits for its signal. */
  state(): { words: string; acquiring: boolean } {
    const e = eyeOf(this.s);
    if (e.state === EYE_LIVE) return { words: "LIVE", acquiring: false };
    if (e.state === EYE_WIDE) return { words: "LIVE · WIDE, FAR CELLS ONLY", acquiring: false };
    if (e.state === EYE_ACQUIRING) return { words: "ACQUIRING SIGNAL", acquiring: true };
    return { words: this.wanted && this.asked.size > 0 ? "ACQUIRING SIGNAL" : "NO EYE", acquiring: this.wanted };
  }
}
