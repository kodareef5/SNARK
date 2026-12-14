// Keeps the screen on while Sir. EE is in control. A phone that locks itself freezes the page, its connection closes, and
// the server pauses autopilot.

import type { ClientSession } from "./session.ts";
import { eeNews } from "./hud/ee-late.ts";

/** A held screen, as the browser's WakeLockSentinel gives it. */
export interface HeldScreen {
  release(): Promise<void>;
  addEventListener(kind: "release", told: () => void): void;
}

export interface AwakeBrowser {
  ask(): Promise<HeldScreen>;
  hidden(): boolean;
  now(): number;
}

/** A refusal is asked again no sooner than this: low power mode refuses every time. A touch asks at once. */
export const AWAKE_RETRY_MS = 10_000;

/** Whether Sir. EE is in control: autopilot is on, or he is doing one job he was given. */
export function eeInControl(s: Pick<ClientSession, "state" | "ee">): boolean {
  return s.state === "active" && !!s.ee && ((s.ee.bits & 2) !== 0 || eeNews(s.ee).pilot?.active === true);
}

export class Awake {
  private held: HeldScreen | null = null;
  private asking = false;
  private wanted = false;
  private retryAt = -Infinity;
  /** A hold was given since the page loaded. Safari gives none until a touch, then gives them freely until a reload. */
  private allowed = false;
  /** A touch came while the browser was deciding. */
  private again = false;
  private tap = false;
  /** Refused even after a touch, as in low power mode: asking the player for another would not help. */
  private hopeless = false;
  private readonly b: AwakeBrowser;

  constructor(b: AwakeBrowser) {
    this.b = b;
  }

  get on(): boolean {
    return this.held !== null;
  }

  /** The browser refused for want of a touch, so the player should be asked for one. */
  get tapNeeded(): boolean {
    return this.tap;
  }

  /** Once a second, and from a touch. The browser drops the hold whenever the page is hidden, so this asks again after. */
  step(wanted: boolean, touched = false): void {
    this.wanted = wanted;
    if (!wanted) {
      this.tap = false;
      this.drop();
      // A touch before he starts is worth a hold let go at once: he may start later with nobody touching the page.
      if (!touched || this.allowed) return;
    }
    if (this.asking) {
      this.again ||= touched;
      return;
    }
    if (this.held || this.b.hidden() || (!touched && this.b.now() < this.retryAt)) return;
    this.asking = true;
    void this.b.ask().then(
      (held) => {
        this.asking = this.again = this.tap = this.hopeless = false;
        this.allowed = true;
        this.held = held;
        held.addEventListener("release", () => {
          if (this.held === held) this.held = null;
        });
        // He may have stopped while the browser was deciding.
        if (!this.wanted) this.drop();
      },
      () => {
        this.asking = false;
        this.retryAt = this.b.now() + AWAKE_RETRY_MS;
        if (this.again) {
          this.again = false;
          return this.step(this.wanted, true);
        }
        if (touched) this.hopeless = true;
        this.tap = this.wanted && !this.hopeless && !this.b.hidden();
      },
    );
  }

  private drop(): void {
    const held = this.held;
    this.held = null;
    void held?.release().catch(() => {});
  }
}
