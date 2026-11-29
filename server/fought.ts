// When each body last harmed or was harmed by another team: what a combat cooldown reads. Nothing steps it and nothing
// saves it, so a restart forgets who was fighting.
//
// Combat tells it through `Combat.onFought`, which the host binds to `mark`, once a blow between two teams has landed.

import { Trust } from "./trust.ts";

export class Fought {
  private readonly at = new Map<number, number>();
  private readonly now: () => number;
  private readonly trust: Trust;

  constructor(now: () => number, trust = new Trust()) {
    this.trust = trust;
    this.now = now;
  }

  /**
   * Record `pidA` of team `teamA` harmed or was harmed by `pidB` of team `teamB` at `tick`. Friends do not count, and
   * neither does a wild creature (team 0). A pid of 0 or less is no body.
   */
  mark(pidA: number, teamA: number, pidB: number, teamB: number, tick: number): void {
    if (teamA === 0 || teamB === 0 || !this.trust.isTarget(teamA, teamB)) return;
    if (pidA > 0) this.at.set(pidA, tick);
    if (pidB > 0) this.at.set(pidB, tick);
  }

  /** Ticks since `pid` last fought another team, or Infinity for never. */
  ago(pid: number): number {
    const t = this.at.get(pid);
    return t === undefined ? Infinity : this.now() - t;
  }
}
