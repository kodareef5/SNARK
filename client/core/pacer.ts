// Frames at an even interval. On a display faster than the rate asked, the page draws on every second or third of the
// display's frames, so each frame stays on screen as long as the one before; drawn on every one, a frame the GPU could
// not finish in one interval stays two and the next stays one, and the eye sees the stutter. The shell asks on each
// animation frame whether to draw it. A browser whose GPU is behind slows its animation frames, so the display's rate
// cannot always be learned: until it is, no frame is drawn sooner than EARLY of the interval asked after the last.

import { RefreshTarget } from "./assets/frames.ts";

/** The rate frames are held near by default, a second. */
export const PACE_HZ = 60;
/** A rate this share of the one asked is near enough: 165 Hz drawn every third frame is 55 a second, not 82. */
const NEAR = 0.9;
/** The soonest a frame is drawn after the last, as a share of the interval asked: 12.5 ms at 60. */
const EARLY = 0.75;

export class Pacer {
  /** The display's interval, learned from every animation frame. */
  readonly display = new RefreshTarget();
  /** The rate asked, a second; 0 draws every animation frame. */
  hz = PACE_HZ;
  private last = -1;
  private seen = -1;

  /** How many of the display's intervals a frame is held: the most that keeps the rate within NEAR of the one asked. */
  get every(): number {
    if (this.hz <= 0) return 1;
    return Math.max(1, Math.floor(1000 / this.display.ms / (this.hz * NEAR)));
  }

  /** The interval frames are held at, ms. */
  get interval(): number {
    return this.display.ms * this.every;
  }

  /** An animation frame at `now`, ms: whether to draw it. */
  draw(now: number): boolean {
    if (this.seen >= 0) this.display.frame(now - this.seen);
    this.seen = now;
    // Half a display's interval early is on time: the animation frames' own times wander by a fraction of a millisecond.
    // A display no faster than the rate asked, or one not yet found faster, is held to EARLY.
    const asked = this.hz > 0 ? 1000 / this.hz : 0, known = this.display.ms < asked * 0.95;
    const soonest = asked === 0 ? 0 : known ? (this.every - 0.5) * this.display.ms : EARLY * asked;
    if (this.last >= 0 && now - this.last < soonest) return false;
    this.last = now;
    return true;
  }

  /** The page was hidden or the display changed: what was found is forgotten. */
  reset(): void {
    this.display.reset();
    this.last = this.seen = -1;
  }
}
