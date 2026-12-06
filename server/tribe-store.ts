// A cluster shares each tribe's name, owner, membership and Discord webhook in its permissions register.

import type { Database } from "bun:sqlite";
import { AllianceStore, type AllianceLog } from "./alliance-store.ts";
import type { Issued, PermissionStore } from "./permissions/store.ts";

export interface TribeRow {
  team: number;
  name: string;
  owner_id: string;
  owner_pid: number;
  made: number;
  renamed: number;
}

export interface TribeOut {
  id: string;
  team: number;
  at: number;
  by: string;
}

export interface TribeRevision {
  id: string;
  revision: number;
}

interface TribeHook {
  name: string;
  webhook: string;
}

const TRIBE_ROWS = "SELECT team, name, owner_id, owner_pid, made, renamed FROM tribes";

const REFUSED_TEAM = `NEW.team != 0 AND (
  EXISTS (SELECT 1 FROM tribe_out WHERE id = NEW.id AND team = NEW.team) OR
  EXISTS (SELECT 1 FROM tribe_ended WHERE team = NEW.team))`;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS tribes (
    team INTEGER PRIMARY KEY, name TEXT NOT NULL, owner_id TEXT NOT NULL, owner_pid INTEGER NOT NULL,
    made INTEGER NOT NULL, renamed INTEGER NOT NULL, webhook TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS tribe_discord_posts (id TEXT PRIMARY KEY, until INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS tribe_discord_until ON tribe_discord_posts (until);
  CREATE TABLE IF NOT EXISTS tribe_out (
    id TEXT NOT NULL, team INTEGER NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL, PRIMARY KEY (id, team)
  );
  CREATE INDEX IF NOT EXISTS tribe_out_team ON tribe_out (team);
  CREATE TABLE IF NOT EXISTS tribe_meta (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1), id TEXT NOT NULL, revision INTEGER NOT NULL
  );
  INSERT OR IGNORE INTO tribe_meta VALUES (1, lower(hex(randomblob(16))), 0);
  CREATE TABLE IF NOT EXISTS tribe_ended (team INTEGER PRIMARY KEY, revision INTEGER NOT NULL, world INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS tribe_ended_revision ON tribe_ended (revision);
  CREATE TRIGGER IF NOT EXISTS issued_old_team_insert AFTER INSERT ON issued WHEN ${REFUSED_TEAM}
  BEGIN UPDATE issued SET team = 0 WHERE id = NEW.id; END;
  CREATE TRIGGER IF NOT EXISTS issued_old_team_update AFTER UPDATE OF team ON issued WHEN ${REFUSED_TEAM}
  BEGIN UPDATE issued SET team = CASE WHEN OLD.team = NEW.team THEN 0 ELSE OLD.team END WHERE id = NEW.id; END;
`;

export class TribeStore {
  private readonly store: PermissionStore;
  private readonly db: Database;
  readonly world: number;
  readonly alliances: AllianceStore;
  private readonly now: () => number;

  constructor(store: PermissionStore, world: number, now: () => number) {
    this.store = store;
    this.db = store.open();
    this.world = world;
    this.now = now;
    this.alliances = this.transaction(() => {
      this.db.exec(SCHEMA);
      if (!this.db.query("SELECT 1 FROM pragma_table_info('tribes') WHERE name = 'webhook'").get()) {
        this.db.exec("ALTER TABLE tribes ADD COLUMN webhook TEXT NOT NULL DEFAULT ''");
      }
      return new AllianceStore(this, this.db, now);
    });
  }

  transaction<T>(write: () => T): T {
    return this.db.inTransaction ? write() : this.store.transaction(write);
  }

  raise(): void {
    this.db.query("UPDATE tribe_meta SET revision = revision + 1 WHERE singleton = 1").run();
  }

  revision(): TribeRevision {
    return this.db.query<TribeRevision, []>("SELECT id, revision FROM tribe_meta WHERE singleton = 1").get()!;
  }

  row(team: number): TribeRow | null {
    return this.db.query<TribeRow, [number]>(TRIBE_ROWS + " WHERE team = ?").get(team);
  }

  named(name: string): TribeRow[] {
    const exact = this.db.query<TribeRow, [string]>(TRIBE_ROWS + " WHERE name = ?").all(name);
    if (exact.length) return exact;
    const wanted = name.toLowerCase().trim().replace(/\s+/g, " ");
    return this.db.query<TribeRow, []>(TRIBE_ROWS).all().filter((row) => row.name.toLowerCase() === wanted);
  }

  rows(teams: readonly number[]): TribeRow[] {
    if (teams.length === 0) return [];
    return this.db.query<TribeRow, [string]>(TRIBE_ROWS + " WHERE team IN (SELECT value FROM json_each(?))").all(JSON.stringify(teams));
  }

  hook(team: number): TribeHook | null {
    return this.db.query<TribeHook, [number]>("SELECT name, webhook FROM tribes WHERE team = ?").get(team);
  }

  setHook(team: number, ownerId: string, webhook: string): boolean {
    if (!ownerId) return false;
    return this.transaction(() => {
      const updated = this.db.query("UPDATE tribes SET webhook = ? WHERE team = ? AND owner_id = ?").run(webhook, team, ownerId);
      if (updated.changes) this.raise();
      return updated.changes > 0;
    });
  }

  clearHook(team: number, expected: string): boolean {
    if (!expected) return false;
    return this.transaction(() => {
      const updated = this.db.query("UPDATE tribes SET webhook = '' WHERE team = ? AND webhook = ?").run(team, expected);
      if (updated.changes) this.raise();
      return updated.changes > 0;
    });
  }

  /** Each webhook gets one post per interval across all worlds. A caller that must wait gets its deadline in milliseconds. */
  reservePost(id: string, now: number, delay: number): number {
    const read = this.db.query<{ until: number }, [string]>("SELECT until FROM tribe_discord_posts WHERE id = ?");
    const held = read.get(id);
    if (held && held.until > now) return held.until;
    return this.transaction(() => {
      this.db.query("DELETE FROM tribe_discord_posts WHERE until <= ?").run(now);
      const reserved = this.db.query("INSERT OR IGNORE INTO tribe_discord_posts (id, until) VALUES (?, ?)").run(id, now + delay);
      return reserved.changes ? 0 : read.get(id)!.until;
    });
  }

  delayPost(id: string, until: number): void {
    this.db.query("INSERT INTO tribe_discord_posts (id, until) VALUES (?, ?) " +
      "ON CONFLICT (id) DO UPDATE SET until = excluded.until WHERE excluded.until > until").run(id, until);
  }

  seed(team: number, name: string, ownerId: string, ownerPid: number): void {
    this.transaction(() => {
      const result = this.db.query(
        "INSERT OR IGNORE INTO tribes (team, name, owner_id, owner_pid, made, renamed) " +
        "SELECT ?, ?, ?, ?, ?, 0 WHERE NOT EXISTS (SELECT 1 FROM tribe_ended WHERE team = ?)",
      ).run(team, name, ownerId, ownerPid, this.now(), team);
      if (result.changes) this.raise();
    });
  }

  rename(team: number, name: string): void {
    this.transaction(() => {
      if (this.db.query("UPDATE tribes SET name = ?, renamed = ? WHERE team = ?").run(name, this.now(), team).changes) this.raise();
    });
  }

  owner(team: number, id: string, pid: number): void {
    this.transaction(() => {
      if (this.db.query("UPDATE tribes SET owner_id = ?, owner_pid = ? WHERE team = ?").run(id, pid, team).changes) this.raise();
    });
  }

  resolveOwner(row: TribeRow, pid: number): TribeRow {
    return this.transaction(() => {
      const current = this.row(row.team);
      if (!current || current.owner_id !== row.owner_id || current.owner_pid) return current ?? row;
      this.owner(row.team, row.owner_id, pid);
      return { ...current, owner_pid: pid };
    });
  }

  drop(team: number): AllianceLog[] {
    return this.transaction(() => {
      const ended = this.db.query("INSERT OR IGNORE INTO tribe_ended (team, revision, world) SELECT ?, revision + 1, ? FROM tribe_meta").run(team, this.world);
      if (!ended.changes) return [];
      const logs = this.alliances.drop(team);
      this.db.query("DELETE FROM tribes WHERE team = ?").run(team);
      this.raise();
      return logs;
    });
  }

  endedSince(revision: number, includeHere = true): number[] {
    return this.db.query<{ team: number }, [number, number]>("SELECT team FROM tribe_ended WHERE revision > ? AND world != ?").all(revision, includeHere ? -1 : this.world).map((r) => r.team);
  }

  ended(team: number): boolean {
    return !!this.db.query("SELECT 1 FROM tribe_ended WHERE team = ?").get(team);
  }

  members(team: number): (Issued & { pid: number })[] {
    return this.db.query<Issued & { pid: number }, [number]>("SELECT id, name, world, at, team, pid FROM issued WHERE team = ? ORDER BY at, id").all(team);
  }

  out(id: string, team: number): TribeOut | null {
    return this.db.query<TribeOut, [string, number]>("SELECT * FROM tribe_out WHERE id = ? AND team = ?").get(id, team);
  }

  /** A traveller can arrive before the register has written its new world. */
  pending(teams?: readonly number[]): TribeOut[] {
    if (teams) {
      if (teams.length === 0) return [];
      return this.db.query<TribeOut, [string]>("SELECT * FROM tribe_out WHERE team IN (SELECT value FROM json_each(?))").all(JSON.stringify(teams));
    }
    return this.db.query<TribeOut, [number]>("SELECT o.* FROM tribe_out o JOIN issued i ON o.id = i.id WHERE i.world = ?").all(this.world);
  }

  kick(id: string, team: number, by: string): boolean {
    return this.transaction(() => {
      const put = this.db.query(
        "INSERT OR IGNORE INTO tribe_out (id, team, at, by) SELECT i.id, i.team, ?, ? FROM issued i JOIN tribes t ON t.team = i.team " +
        "WHERE i.id = ? AND i.team = ? AND t.owner_id = ? AND i.id != t.owner_id",
      ).run(this.now(), by, id, team, by);
      if (!put.changes) return false;
      this.store.clearTeam(id);
      this.raise();
      return true;
    });
  }

  /** Members of `team` on every world, and never fewer than `here`, those this world holds. */
  count(team: number, here: number): number {
    return Math.max(here, this.store.countInTeam(team));
  }

  /** A join returns the previous size, -1 for a full tribe and -2 for one that ended. */
  join(id: string, name: string, team: number, most: number, here: number, pid = 0): number {
    return this.transaction(() => {
      if (this.ended(team)) return -2;
      const n = this.count(team, here);
      if (most > 0 && n >= most) return -1;
      this.db.query("DELETE FROM tribe_out WHERE id = ? AND team = ?").run(id, team);
      this.store.putKnown({ id, name, world: this.world, at: this.now(), team, pid });
      this.raise();
      return n;
    });
  }

  setTeam(id: string, name: string, team: number, pid = 0): void {
    this.transaction(() => {
      this.store.putKnown({ id, name, world: this.world, at: this.now(), team, pid });
      this.raise();
    });
  }

  /** A survivor absent from its restored world counts out unless it left by a transfer. */
  sweep(kept: (id: string, name: string) => boolean): number {
    return this.transaction(() => {
      let n = 0;
      for (const r of this.store.issuedInTeamsOn(this.world)) {
        if (kept(r.id, r.name)) continue;
        this.store.clearTeam(r.id);
        n++;
      }
      if (n) this.raise();
      return n;
    });
  }
}
