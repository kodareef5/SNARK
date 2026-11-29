// Tribes share access when they belong to the same alliance in this world.
import { sameOwner, sameTribe } from "../shared/tribe.ts";
import { Signal } from "./signal.ts";
import type { Rules } from "./settings/rules.ts";

export const REL_NONE = 0;
export const REL_SAME = 1;
export const REL_OTHER = 2;
export const REL_ALLY = 3;

const validId = (id: unknown): id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0;

export class Alliances {
  private readonly members = new Map<number, Set<number>>();
  private readonly joined = new Map<number, Set<number>>();
  readonly changed = new Signal<[teams: ReadonlySet<number>]>();
  rules: Rules | null = null;
  version = 0;
  dirty = false;

  allied(a: number, b: number): boolean {
    const groups = this.joined.get(a);
    if (!groups || a === b) return false;
    for (const id of groups) if (this.members.get(id)!.has(b)) return true;
    return false;
  }

  alliesOf(tribe: number): Set<number> {
    const peers = new Set<number>();
    const groups = this.joined.get(tribe);
    if (groups) for (const id of groups) {
      for (const peer of this.members.get(id)!) if (peer !== tribe) peers.add(peer);
    }
    return peers;
  }

  /** Both limits apply to new memberships. Lowering a limit leaves existing members together. */
  add(alliance: number, tribe: number): boolean {
    if (!validId(alliance) || !validId(tribe)) return false;
    const members = this.members.get(alliance);
    if (members?.has(tribe)) return true;
    const groups = this.rules?.num("MaxAlliancesPerTribe") ?? 0;
    const tribes = this.rules?.num("MaxTribesPerAlliance") ?? 0;
    if (groups > 0 && (this.joined.get(tribe)?.size ?? 0) >= groups) return false;
    if (tribes > 0 && (members?.size ?? 0) >= tribes) return false;
    this.publish(this.join(alliance, tribe));
    return true;
  }

  private join(alliance: number, tribe: number): Set<number> {
    let members = this.members.get(alliance);
    if (!members) this.members.set(alliance, members = new Set());
    members.add(tribe);
    let groups = this.joined.get(tribe);
    if (!groups) this.joined.set(tribe, groups = new Set());
    groups.add(alliance);
    return members;
  }

  remove(alliance: number, tribe: number): boolean {
    const members = this.members.get(alliance);
    if (!members?.has(tribe)) return false;
    const affected = new Set(members);
    members.delete(tribe);
    if (!members.size) this.members.delete(alliance);
    const groups = this.joined.get(tribe)!;
    groups.delete(alliance);
    if (!groups.size) this.joined.delete(tribe);
    this.publish(affected);
    return true;
  }

  dropTribe(tribe: number): void {
    const groups = this.joined.get(tribe);
    if (groups) for (const id of groups) this.remove(id, tribe);
  }

  private publish(teams: ReadonlySet<number>): void {
    this.dirty = true;
    this.version++;
    if (teams.size > 1) this.changed.emit(teams);
  }

  serialize(): string {
    return JSON.stringify(Array.from(this.members, ([id, tribes]) => [id, [...tribes]]));
  }

  /** Loads the world's memberships before players arrive, even if the limits fell since the save. */
  restore(saved: string | number | null): void {
    if (typeof saved !== "string") return;
    let rows: unknown;
    try { rows = JSON.parse(saved); } catch { return; }
    if (!Array.isArray(rows)) return;
    for (const row of rows) {
      if (!Array.isArray(row) || !validId(row[0]) || !Array.isArray(row[1])) continue;
      for (const tribe of row[1]) if (validId(tribe)) this.join(row[0], tribe);
    }
  }
}

export class Trust {
  readonly alliances = new Alliances();

  /** ARK keeps ownership, tribe chat and control of tames within the owning tribe. */
  readonly sameTribe = sameTribe;

  /** Some older actions also match two unowned things. */
  readonly sameOwner = sameOwner;

  relation(a: number, b: number): number {
    if (a === 0 || b === 0) return REL_NONE;
    if (sameTribe(a, b)) return REL_SAME;
    return this.alliances.allied(a, b) ? REL_ALLY : REL_OTHER;
  }

  /** ARK turrets and aggressive tames pass over allied tribes. Wild bodies have no tribe. */
  isTarget(a: number, b: number): boolean {
    const relation = this.relation(a, b);
    return relation === REL_NONE || relation === REL_OTHER;
  }

  /** ARK allies share power and passenger seats. SNARK also lets them open unpinned doors. */
  mayUse(a: number, b: number, pinned = false): boolean {
    return pinned ? sameTribe(a, b) : !this.isTarget(a, b);
  }

  /** SNARK sends an ally the same closed rooms and bodies that it sends the owning tribe. */
  maySeeInside(a: number, b: number): boolean {
    return !this.isTarget(a, b);
  }

  /** ARK permits building beside allied foundations and pillars. Snapping still needs ownership. */
  mayBuildNear(a: number, b: number): boolean {
    return !this.isTarget(a, b);
  }
}
