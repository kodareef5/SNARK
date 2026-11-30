// A world click captures the mouse. Screens borrow it until they close. Escape frees it until the next world click.

export const LOCK_KEEP = 0;
export const LOCK_TAKE = 1;
export const LOCK_FREE = 2;
/** The error's name where a browser has no raw mouse movement to give (`unadjustedMovement`). */
export const RAW_REFUSED = "NotSupportedError";

export class LockRule {
  private engaged = false;
  /** A request is out and not yet answered. */
  pending = false;

  /** A primary mouse click on the world. */
  click(): void { this.engaged = true; }

  /** A held Escape does nothing. A fresh press while aiming belongs to the mouse. */
  escape(wants: boolean, locked: boolean, repeat: boolean): boolean {
    if (repeat) return true;
    if (!wants || !this.engaged || !(locked || this.pending)) return false;
    this.engaged = false;
    return true;
  }

  /** The browser can release the mouse without delivering an Escape key to the page. */
  lost(wants: boolean, playing: boolean): number {
    if (wants) {
      this.engaged = false;
      return LOST_ESCAPE;
    }
    return playing ? LOST_TO_FIELD : LOST_TO_SCREEN;
  }

  /**
   * The browser refused the lock. True where it refused only the mouse's raw movement (`raw` was asked and `name` is the
   * error's): the lock is then asked for again without it. Otherwise only a new click on the world asks again.
   */
  refused(raw = false, name?: string): boolean {
    if (raw && name === RAW_REFUSED) return true;
    this.engaged = false;
    return false;
  }

  /** What to do now that the interface `wants` the mouse or not and the page holds it or not. */
  step(wants: boolean, locked: boolean): number {
    if (wants && !locked && this.engaged && !this.pending) return LOCK_TAKE;
    if (locked && (!wants || !this.engaged)) return LOCK_FREE;
    return LOCK_KEEP;
  }
}

/** The browser released the mouse during play. */
export const LOST_ESCAPE = 0;
/** A screen that keeps the field took the mouse, as the dock does: only the mouse's held buttons let go. */
export const LOST_TO_FIELD = 1;
/** Another screen took the mouse: every held input lets go. */
export const LOST_TO_SCREEN = 2;
