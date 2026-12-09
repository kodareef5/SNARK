// The server feeds to Discord and each webhook's send slot, in discord.sqlite in the cluster's folder, which its worlds
// share; beside a save in no cluster; or in memory without a save.

import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { EVERY_MAP, isTopic, type FeedMaps, type Topic } from "../../shared/discord-feeds.ts";
import type { SendSlots } from "./webhook.ts";

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS feeds (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, webhook TEXT NOT NULL, maps TEXT NOT NULL, topics TEXT NOT NULL,
    by_name TEXT NOT NULL, by_id TEXT NOT NULL, made INTEGER NOT NULL, fault TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS posts (id TEXT PRIMARY KEY, until INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS posts_until ON posts (until);
  CREATE TABLE IF NOT EXISTS silence (world INTEGER PRIMARY KEY, quiet INTEGER NOT NULL, at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS meta (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), revision INTEGER NOT NULL);
  INSERT OR IGNORE INTO meta VALUES (1, 0);
`;

export interface Feed {
  id: number;
  name: string;
  /** The webhook URL as it was pasted, or "" once Discord turned it off. */
  webhook: string;
  maps: FeedMaps;
  topics: Topic[];
  by: string;
  byId: string;
  made: number;
  /** Why Discord turned the webhook off, or "". */
  fault: string;
}

/** What an admin sets of a feed. */
export type FeedFields = Pick<Feed, "name" | "webhook" | "maps" | "topics">;

interface FeedRowSql {
  id: number;
  name: string;
  webhook: string;
  maps: string;
  topics: string;
  by_name: string;
  by_id: string;
  made: number;
  fault: string;
}

const mapsText = (maps: FeedMaps): string => (maps === EVERY_MAP ? EVERY_MAP : JSON.stringify(maps));

function mapsOf(text: string): FeedMaps {
  if (text === EVERY_MAP) return EVERY_MAP;
  try {
    const list = JSON.parse(text) as unknown;
    return Array.isArray(list) ? list.filter((n): n is number => Number.isSafeInteger(n)) : [];
  } catch {
    return [];
  }
}

const feedOf = (r: FeedRowSql): Feed => ({
  id: r.id, name: r.name, webhook: r.webhook, maps: mapsOf(r.maps), topics: r.topics.split(",").filter(isTopic),
  by: r.by_name, byId: r.by_id, made: r.made, fault: r.fault,
});

export class DiscordStore implements SendSlots {
  private db: Database | null = null;
  readonly path: string;

  /** `path` is discord.sqlite, or ":memory:". The file opens at the first use that needs it. */
  constructor(path: string) {
    this.path = path;
  }

  private open(): Database {
    if (this.db) return this.db;
    const db = new Database(this.path, { create: true });
    db.exec("PRAGMA busy_timeout=2500;" + SCHEMA);
    return (this.db = db);
  }

  /** Whether there is a file to read: a world that never made a feed or posted makes none. */
  private present(): boolean {
    return this.db !== null || this.path === ":memory:" || existsSync(this.path);
  }

  /** Changes with every change to the feeds, by any world. -1 while there is no file. */
  revision(): number {
    if (!this.present()) return -1;
    return this.open().query<{ revision: number }, []>("SELECT revision FROM meta WHERE singleton = 1").get()?.revision ?? 0;
  }

  feeds(): Feed[] {
    if (!this.present()) return [];
    return this.open().query<FeedRowSql, []>("SELECT * FROM feeds ORDER BY id").all().map(feedOf);
  }

  feed(id: number): Feed | null {
    if (!this.present()) return null;
    const r = this.open().query<FeedRowSql, [number]>("SELECT * FROM feeds WHERE id = ?").get(id);
    return r ? feedOf(r) : null;
  }

  private raise(): void {
    this.open().query("UPDATE meta SET revision = revision + 1 WHERE singleton = 1").run();
  }

  private write<T>(fn: (db: Database) => T): T {
    const db = this.open();
    return db.transaction(() => fn(db)).immediate();
  }

  /** A new feed's id, or 0 where there are `most` already. */
  make(f: FeedFields, by: { name: string; id: string }, at: number, most: number): number {
    return this.write((db) => {
      const n = db.query<{ n: number }, []>("SELECT count(*) AS n FROM feeds").get()!.n;
      if (n >= most) return 0;
      const made = db.query("INSERT INTO feeds (name, webhook, maps, topics, by_name, by_id, made) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(f.name, f.webhook, mapsText(f.maps), f.topics.join(","), by.name, by.id, at);
      this.raise();
      return Number(made.lastInsertRowid);
    });
  }

  /** Sets what an admin sets of feed `id`. A new webhook clears the fault. False where there is no such feed. */
  change(id: number, f: FeedFields): boolean {
    return this.write((db) => {
      const changed = db.query("UPDATE feeds SET name = ?, webhook = ?, maps = ?, topics = ?, fault = CASE WHEN webhook = ? THEN fault ELSE '' END WHERE id = ?")
        .run(f.name, f.webhook, mapsText(f.maps), f.topics.join(","), f.webhook, id);
      if (changed.changes) this.raise();
      return changed.changes > 0;
    });
  }

  remove(id: number): boolean {
    return this.write((db) => {
      const gone = db.query("DELETE FROM feeds WHERE id = ?").run(id);
      if (gone.changes) this.raise();
      return gone.changes > 0;
    });
  }

  /** Turns a feed's webhook off with Discord's words, only if the feed still has that webhook. */
  refuse(id: number, webhook: string, fault: string): boolean {
    if (!webhook) return false;
    return this.write((db) => {
      const off = db.query("UPDATE feeds SET webhook = '', fault = ? WHERE id = ? AND webhook = ?").run(fault, id, webhook);
      if (off.changes) this.raise();
      return off.changes > 0;
    });
  }

  /** Each webhook gets one post per interval across all worlds. A caller that must wait gets its deadline in milliseconds. */
  reservePost(id: string, now: number, delay: number): number {
    const read = this.open().query<{ until: number }, [string]>("SELECT until FROM posts WHERE id = ?");
    const held = read.get(id);
    if (held && held.until > now) return held.until;
    return this.write((db) => {
      db.query("DELETE FROM posts WHERE until <= ?").run(now);
      const reserved = db.query("INSERT OR IGNORE INTO posts (id, until) VALUES (?, ?)").run(id, now + delay);
      return reserved.changes ? 0 : read.get(id)!.until;
    });
  }

  delayPost(id: string, until: number): void {
    this.open().query("INSERT INTO posts (id, until) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET until = excluded.until WHERE excluded.until > until").run(id, until);
  }

  /** Marks `world` quiet. True for the one caller that marked it, which says so. */
  quiet(world: number, at: number): boolean {
    return this.write((db) => db.query("INSERT INTO silence (world, quiet, at) VALUES (?, 1, ?) ON CONFLICT (world) DO UPDATE SET quiet = 1, at = excluded.at WHERE quiet = 0").run(world, at).changes > 0);
  }

  /** The worlds marked quiet. */
  quietWorlds(): Set<number> {
    if (!this.present()) return new Set();
    return new Set(this.open().query<{ world: number }, []>("SELECT world FROM silence WHERE quiet = 1").all().map((r) => r.world));
  }

  /** Marks a quiet `world` heard again. True for the one caller that marked it, which says so. */
  back(world: number, at: number): boolean {
    if (!this.present()) return false;
    return this.write((db) => db.query("UPDATE silence SET quiet = 0, at = ? WHERE world = ? AND quiet = 1").run(at, world).changes > 0);
  }

  /** A world that starts says so itself, so nobody says it came back. */
  started(world: number, at: number): void {
    if (!this.present()) return;
    this.open().query("UPDATE silence SET quiet = 0, at = ? WHERE world = ?").run(at, world);
  }

  close(): void {
    this.db?.close();
    this.db = null;
  }
}
