// Tribes share access when they belong to the same alliance in this world.
import { sameOwner, sameTribe } from "../shared/tribe.ts";
import { Signal } from "./signal.ts";
import type { Rules } from "./settings/rules.ts";

export const REL_NONE = 0;
export const REL_SAME = 1;
export const REL_OTHER = 2;
export const REL_ALLY = 3;

const validId = (id: unknown): id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0;

export function savedAlliances(saved: string | number | null): [number, number[]][] {
  if (typeof saved !== "string") return [];
  let rows: unknown;
  try { rows = JSON.parse(saved); } catch { return []; }
  if (!Array.isArray(rows)) return [];
  const groups: [number, number[]][] = [];
  for (const row of rows) {
    if (Array.isArray(row) && validId(row[0]) && Array.isArray(row[1])) groups.push([row[0], row[1].filter(validId)]);
  }
  return groups;
}

export class Alliances {
  private readonly members = new Map<number, Set<number>>();
  private readonly joined = new Map<number, Set<number>>();
  readonly changed = new Signal<[teams: ReadonlySet<number>]>();
  rules: Rules | null = null;
  version = 0;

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
    if (!groups) return;
    const affected = new Set<number>();
    for (const id of groups) {
      const members = this.members.get(id)!;
      const kept = new Set(members);
      kept.delete(tribe);
      if (kept.size < 2) kept.clear();
      this.setMembers(id, members, kept, affected);
    }
    this.publish(affected);
  }

  private publish(teams: ReadonlySet<number>): void {
    this.version++;
    this.changed.emit(teams);
  }

  replace(rows: readonly { alliance: number; team: number }[]): void {
    const next = new Map<number, Set<number>>();
    for (const { alliance, team } of rows) {
      let members = next.get(alliance);
      if (!members) next.set(alliance, members = new Set());
      members.add(team);
    }
    const affected = new Set<number>();
    for (const [id, old] of this.members) {
      if (!next.has(id)) this.setMembers(id, old, undefined, affected);
    }
    for (const [id, members] of next) {
      const old = this.members.get(id);
      if (old?.size === members.size && sameMembers(old, members)) continue;
      this.setMembers(id, old, members, affected);
    }
    if (affected.size) this.publish(affected);
  }

  private setMembers(id: number, old: Set<number> | undefined, next: Set<number> | undefined, affected: Set<number>): void {
    if (old) for (const team of old) {
      affected.add(team);
      if (next?.has(team)) continue;
      const groups = this.joined.get(team)!;
      groups.delete(id);
      if (!groups.size) this.joined.delete(team);
    }
    if (!next?.size) { this.members.delete(id); return; }
    this.members.set(id, next);
    for (const team of next) {
      affected.add(team);
      if (old?.has(team)) continue;
      let groups = this.joined.get(team);
      if (!groups) this.joined.set(team, groups = new Set());
      groups.add(id);
    }
  }
}

function sameMembers(old: Set<number>, next: Set<number>): boolean {
  for (const team of next) if (!old.has(team)) return false;
  return true;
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
