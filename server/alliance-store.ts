// Alliance offers and memberships share the tribe register's write transaction and revision.

import type { Database } from "bun:sqlite";
import type { TribeStore } from "./tribe-store.ts";
import { cleanTribeName } from "./tribes.ts";

const OFFER_MS = 10 * 60 * 1000;
const OWNER_ONLY = "only the tribe's owner may do that";
const NO_OFFER = "you have no current offer from that tribe";

interface Alliance {
  id: number;
  name: string;
}

interface Offer {
  id: number;
  alliance: number;
  name: string;
  from_team: number;
  to_team: number;
  by_id: string;
  until: number;
}

export interface AllianceLog {
  teams: number[];
  text: string;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS alliances (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, made INTEGER NOT NULL, founder_team INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS alliance_tribes (
    alliance INTEGER NOT NULL, team INTEGER NOT NULL, since INTEGER NOT NULL, PRIMARY KEY (alliance, team)
  );
  CREATE INDEX IF NOT EXISTS alliance_tribes_team ON alliance_tribes (team, alliance);
  CREATE TABLE IF NOT EXISTS alliance_offers (
    id INTEGER PRIMARY KEY AUTOINCREMENT, alliance INTEGER NOT NULL, name TEXT NOT NULL,
    from_team INTEGER NOT NULL, to_team INTEGER NOT NULL, by_id TEXT NOT NULL, until INTEGER NOT NULL,
    UNIQUE (from_team, to_team)
  );
  CREATE INDEX IF NOT EXISTS alliance_offers_to ON alliance_offers (to_team);
  CREATE INDEX IF NOT EXISTS alliance_offers_until ON alliance_offers (until);
  CREATE TABLE IF NOT EXISTS alliance_imports (save_id TEXT PRIMARY KEY);
`;

export class AllianceStore {
  private readonly book: TribeStore;
  private readonly db: Database;
  private readonly now: () => number;

  constructor(book: TribeStore, db: Database, now: () => number) {
    this.book = book;
    this.db = db;
    this.now = now;
    db.exec(SCHEMA);
  }

  of(team: number): Alliance[] {
    return this.db.query<Alliance, [number]>(
      "SELECT a.id, a.name FROM alliance_tribes t JOIN alliances a ON a.id = t.alliance WHERE t.team = ? ORDER BY a.id",
    ).all(team);
  }

  offers(team: number): (Offer & { from_name: string; to_name: string })[] {
    return this.db.query<Offer & { from_name: string; to_name: string }, [number, number, number]>(
      "SELECT o.*, f.name AS from_name, t.name AS to_name FROM alliance_offers o " +
      "JOIN tribes f ON f.team = o.from_team JOIN tribes t ON t.team = o.to_team " +
      "WHERE (o.from_team = ? OR o.to_team = ?) AND o.until > ? ORDER BY o.id",
    ).all(team, team, this.now());
  }

  memberships(teams: readonly number[]): { alliance: number; team: number }[] {
    if (!teams.length) return [];
    return this.db.query<{ alliance: number; team: number }, [string]>(
      "SELECT alliance, team FROM alliance_tribes WHERE alliance IN " +
      "(SELECT alliance FROM alliance_tribes WHERE team IN (SELECT value FROM json_each(?)))",
    ).all(JSON.stringify(teams));
  }

  importSave(saveId: string, rows: readonly (readonly [number, readonly number[]])[]): void {
    this.book.transaction(() => {
      if (!this.db.query("INSERT OR IGNORE INTO alliance_imports VALUES (?)").run(saveId).changes) return;
      for (const [oldId, members] of rows) {
        const teams = [...new Set(members)].filter((team) => !this.book.ended(team));
        if (teams.length < 2) continue;
        const id = this.create(`Alliance ${oldId}`, teams[0]!);
        for (const team of teams) this.join(id, team);
      }
      this.book.raise();
    });
  }

  offer(from: number, to: number, by: string, alliance = 0, name = ""): string {
    return this.book.transaction(() => {
      const tribe = this.book.row(from);
      if (!by || tribe?.owner_id !== by) return OWNER_ONLY;
      if (from === to) return "a tribe cannot make an offer to itself";
      if (!this.book.row(to)) return "that tribe has ended";
      let named = cleanTribeName(name || tribe.name);
      if (!named) return "that alliance name is not valid";
      if (alliance) {
        const group = this.of(from).find((g) => g.id === alliance);
        if (!group) return "your tribe is outside that alliance";
        if (name) return "that alliance already has a name";
        if (this.isMember(alliance, to)) return "that tribe already belongs to the alliance";
        named = group.name;
      }
      const now = this.now();
      if (this.pending(from, to, now)) return "your tribe already has an offer open to that tribe";
      this.db.query("DELETE FROM alliance_offers WHERE until <= ?").run(now);
      this.db.query("INSERT INTO alliance_offers (alliance, name, from_team, to_team, by_id, until) VALUES (?, ?, ?, ?, ?, ?)")
        .run(alliance, named, from, to, by, now + OFFER_MS);
      this.book.raise();
      return "";
    });
  }

  accept(to: number, from: number, by: string, maxAlliances: number, maxTribes: number): AllianceLog[] | string {
    return this.book.transaction(() => {
      const invited = this.book.row(to);
      if (!by || invited?.owner_id !== by) return OWNER_ONLY;
      const offer = this.pending(from, to, this.now());
      const inviter = this.book.row(from);
      if (!offer || !inviter) return NO_OFFER;
      let id = offer.alliance;
      if (id && !this.isMember(id, from)) return "the proposing tribe has left that alliance";
      if (id && this.isMember(id, to)) return "your tribe already belongs to that alliance";
      const teams = id ? this.teams(id) : [from];
      if (maxTribes > 0 && teams.length + 1 > maxTribes) return `the alliance may hold only ${maxTribes} ${maxTribes === 1 ? "tribe" : "tribes"}`;
      if (maxAlliances > 0 && (this.of(from).length + (id ? 0 : 1) > maxAlliances || this.of(to).length + 1 > maxAlliances))
        return `a tribe may hold only ${maxAlliances} ${maxAlliances === 1 ? "alliance" : "alliances"}`;
      if (!id) {
        id = this.create(offer.name, from);
        this.join(id, from);
      }
      this.join(id, to);
      this.db.query("DELETE FROM alliance_offers WHERE id = ? OR (alliance = ? AND to_team = ?)").run(offer.id, id, to);
      this.book.raise();
      const text = offer.alliance
        ? `${invited.name} joined ${offer.name}.`
        : `${inviter.name} and ${invited.name} formed the alliance ${offer.name}.`;
      teams.push(to);
      return [{ teams, text }];
    });
  }

  decline(to: number, from: number, by: string): string {
    return this.book.transaction(() => {
      if (!by || this.book.row(to)?.owner_id !== by) return OWNER_ONLY;
      const removed = this.db.query("DELETE FROM alliance_offers WHERE from_team = ? AND to_team = ? AND until > ?").run(from, to, this.now());
      if (!removed.changes) return NO_OFFER;
      this.book.raise();
      return "";
    });
  }

  leave(team: number, alliance: number, by: string): AllianceLog[] | string {
    return this.book.transaction(() => {
      const tribe = this.book.row(team);
      if (!by || tribe?.owner_id !== by) return OWNER_ONLY;
      const group = this.of(team).find((g) => g.id === alliance);
      if (!group) return "your tribe is outside that alliance";
      const logs = this.remove(team, tribe.name, group);
      this.book.raise();
      return logs;
    });
  }

  drop(team: number): AllianceLog[] {
    return this.book.transaction(() => {
      const name = this.book.row(team)?.name ?? `Tribe ${team}`;
      const logs = this.of(team).flatMap((group) => this.remove(team, name, group));
      const removed = this.db.query("DELETE FROM alliance_offers WHERE from_team = ? OR to_team = ?").run(team, team);
      if (logs.length || removed.changes) this.book.raise();
      return logs;
    });
  }

  private remove(team: number, name: string, group: Alliance): AllianceLog[] {
    const id = group.id;
    const teams = this.teams(id);
    const logs = [{ teams, text: `${name} left ${group.name}.` }];
    if (teams.length <= 2) {
      this.db.query("DELETE FROM alliance_tribes WHERE alliance = ?").run(id);
      this.db.query("DELETE FROM alliance_offers WHERE alliance = ?").run(id);
      this.db.query("DELETE FROM alliances WHERE id = ?").run(id);
      logs.push({ teams, text: `${group.name} ended.` });
    } else {
      this.db.query("DELETE FROM alliance_tribes WHERE alliance = ? AND team = ?").run(id, team);
      this.db.query("DELETE FROM alliance_offers WHERE alliance = ? AND from_team = ?").run(id, team);
    }
    return logs;
  }

  private teams(alliance: number): number[] {
    return this.db.query<{ team: number }, [number]>("SELECT team FROM alliance_tribes WHERE alliance = ?").all(alliance).map((row) => row.team);
  }

  private isMember(alliance: number, team: number): boolean {
    return !!this.db.query("SELECT 1 FROM alliance_tribes WHERE alliance = ? AND team = ?").get(alliance, team);
  }

  private pending(from: number, to: number, now: number): Offer | null {
    return this.db.query<Offer, [number, number, number]>(
      "SELECT * FROM alliance_offers WHERE from_team = ? AND to_team = ? AND until > ?",
    ).get(from, to, now);
  }

  private create(name: string, founder: number): number {
    const added = this.db.query("INSERT INTO alliances (name, made, founder_team) VALUES (?, ?, ?)").run(name, this.now(), founder);
    return Number(added.lastInsertRowid);
  }

  private join(alliance: number, team: number): void {
    this.db.query("INSERT INTO alliance_tribes (alliance, team, since) VALUES (?, ?, ?)").run(alliance, team, this.now());
  }
}
