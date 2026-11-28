// When each body last harmed or was harmed by another team: what a combat cooldown reads. Nothing steps it and nothing
// saves it, so a restart forgets who was fighting.
//
// How Combat calls this: `Combat.land` calls `fought.mark(by.pid, by.team, victim.pid, victim.team, world.tick)` once a
// hit has landed, with the host's `fought` (Host.fought) handed to Combat where it is made in server/host.ts.

import { friendly } from "./tribes.ts";

export class Fought {
  private readonly at = new Map<number, number>();
  private readonly now: () => number;

  constructor(now: () => number) {
    this.now = now;
  }

  /**
   * Record `pidA` of team `teamA` harmed or was harmed by `pidB` of team `teamB` at `tick`. Friends do not count, and
   * neither does a wild creature (team 0). A pid of 0 or less is no body.
   */
  mark(pidA: number, teamA: number, pidB: number, teamB: number, tick: number): void {
    if (teamA === 0 || teamB === 0 || friendly(teamA, teamB)) return;
    if (pidA > 0) this.at.set(pidA, tick);
    if (pidB > 0) this.at.set(pidB, tick);
  }

  /** Ticks since `pid` last fought another team, or Infinity for never. */
  ago(pid: number): number {
    const t = this.at.get(pid);
    return t === undefined ? Infinity : this.now() - t;
  }
}
