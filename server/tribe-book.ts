// Each world keeps the shared tribe names and owners that its survivors need.

import type { EntityRecord, Records } from "./records.ts";
import { idText, type SurvivorIds } from "./survivor-ids.ts";
import type { TribeRevision, TribeStore } from "./tribe-store.ts";
import type { Tribes } from "./tribes.ts";
import type { ServerWorld } from "./world.ts";

export class TribeBook {
  private seen: TribeRevision | null = null;
  private localVersion = -1;
  private readonly store: TribeStore;
  private readonly tribes: Tribes;
  private readonly records: Records;
  private readonly ids: SurvivorIds;
  private readonly world: ServerWorld;

  constructor(store: TribeStore, tribes: Tribes, records: Records, ids: SurvivorIds, world: ServerWorld) {
    this.store = store;
    this.tribes = tribes;
    this.records = records;
    this.ids = ids;
    this.world = world;
  }

  start(): void {
    this.kicks();
    // A save from before a tribe was founded can still hold the founder's team as a personal team.
    const unlisted = new Map<number, EntityRecord[]>();
    for (const rec of this.records.byPid.values()) {
      if (!rec.sid || !rec.team || this.tribes.of(rec)) continue;
      const survivors = unlisted.get(rec.team);
      if (survivors) survivors.push(rec);
      else unlisted.set(rec.team, [rec]);
    }
    if (unlisted.size) {
      for (const row of this.store.rows([...unlisted.keys()])) {
        for (const rec of unlisted.get(row.team)!) this.tribes.arrived(rec, "", false);
      }
      for (const team of this.store.endedSince(-1)) {
        for (const rec of unlisted.get(team) ?? []) this.tribes.applyKick(rec);
      }
    }
    this.store.transaction(() => {
      for (const tribe of this.tribes.byId.values()) {
        if (!tribe.owner && !tribe.ownerId) continue;
        const owner = this.records.byPid.get(tribe.owner);
        this.store.seed(tribe.id, tribe.name, owner ? idText(owner) : tribe.ownerId ?? "", tribe.owner);
      }
    });
    this.poll();
  }

  poll(): void {
    const stamp = this.store.revision();
    const previous = this.seen?.id === stamp.id ? this.seen.revision : -1;
    if (previous === stamp.revision && this.localVersion === this.tribes.version) return;
    const teams = [...this.tribes.byId.keys()];
    this.kicks(teams);
    for (const team of this.store.endedSince(previous, previous < 0)) this.tribes.ended(team);
    for (const row of this.store.rows(teams)) {
      const tribe = this.tribes.byId.get(row.team);
      if (!tribe) continue;
      const heir = !row.owner_pid && row.owner_id ? this.ids.find(row.owner_id) : null;
      const known = heir?.team === row.team ? this.store.resolveOwner(row, heir.pid) : row;
      this.tribes.applyRow(tribe, known);
    }
    // Tames and structures keep their allies even when their last survivor travels away.
    const owners = new Set(this.tribes.byId.keys());
    this.world.claims.addOwners(owners);
    for (const rec of this.records.byPid.values()) if (rec.team) owners.add(rec.team);
    this.world.trust.alliances.replace(this.store.alliances.memberships([...owners]));
    if (previous !== stamp.revision) this.tribes.panel.refresh();
    this.seen = stamp;
    this.localVersion = this.tribes.version;
  }

  private kicks(teams?: readonly number[]): void {
    for (const out of this.store.pending(teams)) {
      const rec = this.ids.find(out.id);
      if (rec?.team === out.team) this.tribes.applyKick(rec);
    }
  }
}
