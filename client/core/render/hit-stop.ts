// A blow's hit stop (planning/workstreams/greatsword.md, "Second pass: energy"): the body that struck and the body it
// struck are drawn held still for a few ticks, then fast until they have caught up. Only the drawing waits: the
// simulation, the server and what is sent never stop. Characters asks `lag` as it poses a creature (holdBack).

/** A body catches up over this many times the ticks it was held. */
export const CATCH_UP = 2;
/** The most ticks a body is ever drawn behind. */
export const LAG_MOST = 8;

export class HitStop {
  /** Per body: the tick of the clock it is drawn by that its hold began on, and the ticks it holds. */
  private readonly from = new Map<number, number>();
  private readonly held = new Map<number, number>();

  /** Holds body `id` still for `ticks` more, from `tick` of the clock it is drawn by, on top of what it is behind already. */
  hold(id: number, ticks: number, tick: number): void {
    const behind = this.lag(id, tick);
    this.from.set(id, tick - behind);
    this.held.set(id, Math.min(LAG_MOST, behind + ticks));
  }

  /** Ticks body `id` is drawn behind `tick`: all of them while it holds, then fewer until it has caught up. */
  readonly lag = (id: number, tick: number): number => {
    const from = this.from.get(id);
    if (from === undefined) return 0;
    const held = this.held.get(id)!, since = tick - from;
    // A clock that steps back a little, as a remote body's may, is not behind and keeps its hold.
    if (since < 0) return 0;
    if (since <= held) return since;
    const left = held - (since - held) / CATCH_UP;
    if (left > 0) return left;
    this.from.delete(id);
    this.held.delete(id);
    return 0;
  };
}
