// A tribe's members across a cluster, as the permissions register keeps each survivor's team (server/permissions/store.ts
// `issued`). The cluster's worlds share that file, so the count and the joiner's team are written in one transaction, and
// two worlds cannot both take a tribe past MaxNumberOfPlayersInTribe. A world on its own has the file beside its save.

import type { PermissionStore } from "./permissions/store.ts";

export class TribeStore {
  private readonly store: PermissionStore;
  private readonly world: number;
  private readonly now: () => number;

  constructor(store: PermissionStore, world: number, now: () => number) {
    this.store = store;
    this.world = world;
    this.now = now;
  }

  /** Members of `team` on every world, and never fewer than `here`, those this world holds. */
  count(team: number, here: number): number {
    return Math.max(here, this.store.countInTeam(team));
  }

  /**
   * Writes survivor `id` into `team` unless that takes it past `most` members (0: no limit), counting at least `here`.
   * Returns how many the tribe had, or -1 when it is full. Throws when the file cannot be written.
   */
  join(id: string, name: string, team: number, most: number, here: number): number {
    return this.store.transaction(() => {
      const n = this.count(team, here);
      if (most > 0 && n >= most) return -1;
      this.store.putKnown({ id, name, world: this.world, at: this.now(), team });
      return n;
    });
  }

  /** Writes survivor `id`'s new team at once, as it leaves a tribe or is put out. */
  setTeam(id: string, name: string, team: number): void {
    this.store.putKnown({ id, name, world: this.world, at: this.now(), team });
  }

  /**
   * Rows that place a survivor here in a team stop counting where `kept` says this world neither holds it nor sent it
   * away: a save put back from a backup or started afresh. Returns how many.
   */
  sweep(kept: (id: string, name: string) => boolean): number {
    return this.store.transaction(() => {
      let n = 0;
      for (const r of this.store.issuedInTeamsOn(this.world)) {
        if (kept(r.id, r.name)) continue;
        this.store.clearTeam(r.id);
        n++;
      }
      return n;
    });
  }
}
