// Valuable changes (inventories, ownership, structures, births, deaths) go into the next commit together, with their journal entries.
// Positions are lazy, because a stale one is harmless after a crash. Each commit refreshes a slice of the live entities in rotation.
// Nothing is written to the save outside a commit. A commit that fails leaves everything it held for the next one.

import { resolve } from "node:path";
import { TICK_RATE } from "../../shared/coords.ts";
import { MODE_FLYER } from "../../shared/sim/character.ts";
import { F_ALIVE } from "../../shared/sim/entities.ts";
import type { EntityRecord, Records } from "../records.ts";
import type { ServerWorld } from "../world.ts";
import { KEEP, type BackupKeep, type BackupReport } from "./backup.ts";
import { inlineKeeper, type Keeper } from "./keeper.ts";
import { sqliteCode, sqliteIs, type TransferRow, type WorldStore } from "./store.ts";

/** Five seconds. A checkpoint syncs the database file, so this is not every commit. */
const CHECKPOINT_TICKS = 5 * TICK_RATE;

export interface PersistenceOptions {
  /**
   * Ticks in which every body that can move has its position saved once. Each save rewrites a database page, and that
   * volume is what sets how often SQLite stops the tick to checkpoint, so this is a minute and not a second.
   */
  positionTicks: number;
  /**
   * Ticks between two writes of the clock where nothing else is written: a minute. A turn with nothing to save writes
   * nothing, so a crash can set the clock of a world in which nothing happened back this far.
   */
  clockTicks: number;
  /** Journal entries kept. Older ones are deleted. */
  journalKeep: number;
  /** Journal ops counted on their own, each keeping its own latest `journalKeep`: an admin's acts, which no other entry may push out. */
  journalApart: readonly number[];
}

/**
 * One second. A chunk in which only health changed is written this far apart at most, because all that differs in a chunk
 * is written together and a base under fire changes health every tick. A crash can give back a second of damage. It never
 * gives back a piece.
 */
const HEALTH_TICKS = TICK_RATE;
/** Commits between journal prunings. */
const PRUNE_EVERY = 512;
/** The longest wait between two tries of a failing commit, in ticks. */
const RETRY_MOST = 150;
/**
 * The file itself is broken, gone or cannot be written. Trying again will not help, so the world is saved elsewhere.
 * A save moved or deleted under the server is SQLITE_READONLY_DBMOVED to SQLite, and SQLITE_IOERR_VNODE to the one macOS ships.
 */
const BROKEN = ["SQLITE_CORRUPT", "SQLITE_NOTADB", "SQLITE_READONLY", "SQLITE_IOERR_VNODE"];

/** Something saved as one value under a key of its own, in the same transaction as the records it describes. */
export interface Sidecar {
  dirty: boolean;
  serialize(): string;
}

/** Commits have failed since tick `since`. `code` is SQLite's, and `tries` counts the failures. */
export interface Failing {
  since: number;
  tries: number;
  code: string;
  error: string;
  retryAt: number;
}


export interface LoadReport {
  fresh: boolean;
  tick: number;
  structures: number;
  records: number;
}

interface PendingJournal {
  seq: number;
  tick: number;
  op: number;
  data: Uint8Array;
}

export class Persistence {
  /** Changes when the world is saved elsewhere (saveAs). */
  store: WorldStore;
  /** WorldStore.saveId of the file the world was loaded from. A world saved elsewhere keeps it. */
  readonly saveId: string;
  commits = 0;
  /** Commits that wrote more than the clock: what a backup made now would differ by. */
  changes = 0;
  /** Sequence number of the newest journal entry, durable or not. */
  journalSeq = 0;
  durableSeq = 0;
  readonly survivors = new Map<string, number>();
  /** Every transfer the save records, durable or not: what left the world for another of its cluster, and what came. */
  readonly transferRows: TransferRow[] = [];
  /** Per-chunk state other than structures. Each provider encodes the chunks it has marked dirty, and `all` marks every chunk it has state for. */
  readonly blobs: { tag: number; dirty: Set<number>; encode(chunk: number): Uint8Array | null; all(): void }[] = [];
  /** The plans (server/plans.ts): it encodes those it has marked dirty, null for one that is gone, and `all` marks every one. */
  plans: { dirty: Set<number>; encode(id: number): { chunk: number; data: Uint8Array } | null; all(): void } | null = null;
  /** Null while commits succeed. */
  failing: Failing | null = null;
  /** Called with each failure, and once with null when a commit succeeds again. */
  onFailing: ((f: Failing | null) => void) | null = null;
  /** Called with the path when a broken file made the world move to a new one. */
  onMoved: ((path: string) => void) | null = null;
  /** Opens a store at another path, for saveAs. */
  open: ((path: string) => WorldStore) | null = null;
  /** Does the checkpoints and backups: on this thread unless `keepWith` gave it a worker. */
  keeper: Keeper;
  /** Called with what came of each backup. */
  onBackup: ((r: BackupReport) => void) | null = null;
  /** How long backups are kept and how much disk they may take, given with each one asked for. */
  backupKeep: BackupKeep = KEEP;
  /** A backup has been asked for and has not been answered. */
  backingUp = false;
  private backupQueued = false;
  /** `changes` as it was when the last backup that was made was asked for, and as the one being made was: -1 for none. */
  private backedUp = -1;
  private asked = -1;
  private keep: (store: WorldStore) => Keeper = (store) => inlineKeeper(store.db, store.path);

  private readonly world: ServerWorld;
  private readonly records: Records;
  private readonly opts: PersistenceOptions;
  private readonly dirtyChunks = new Set<number>();
  /** Chunks in which only health has changed since they were last written, and the tick each chunk was last written. */
  private readonly hurtChunks = new Set<number>();
  private readonly chunkAt = new Map<number, number>();
  private readonly hurtWritten: number[] = [];
  private readonly sidecars: { key: string; of: Sidecar; every: number; at: number }[] = [];
  private readonly written: number[] = [];
  private readonly pending: PendingJournal[] = [];
  private readonly newSurvivors: [string, number][] = [];
  private readonly transfers: TransferRow[] = [];
  private callbacks: (() => void)[] = [];
  private cursor = 0;
  private savedAt = 0;
  /** Each tracked body earns one tick toward the next position write per tick. */
  private positionRemainder = 0;
  private checkpointAt = 0;
  private checkpointed = 0;
  /** The tick the clock was last written at. */
  private clockAt = -Infinity;
  /** The other meta values as the file holds them, so one that has not changed is not written again. */
  private readonly metaAt = new Map<string, string | number>();
  private readonly metaNew: [string, string | number][] = [];

  constructor(world: ServerWorld, records: Records, store: WorldStore, opts: Partial<PersistenceOptions> = {}) {
    this.world = world;
    this.records = records;
    this.store = store;
    this.saveId = store.saveId;
    this.opts = { positionTicks: 1800, clockTicks: 60 * TICK_RATE, journalKeep: 100_000, journalApart: [], ...opts };
    this.keeper = this.keep(store);
    this.keeper.onBackup = (r) => this.answered(r);
    world.structs.onChunkChanged = (chunk, healthOnly) => (healthOnly ? this.hurtChunks : this.dirtyChunks).add(chunk);
  }

  /** Call once, before the first tick. */
  load(): LoadReport {
    const store = this.store;
    const world = this.world;
    if (!store.fresh) {
      const mapId = store.meta("map_id");
      const mapHash = Number(store.meta("map_hash"));
      const hex = (hash: number): string => hash.toString(16).padStart(8, "0");
      if (mapId !== world.mapId) throw new Error(`save is for map "${mapId}", not "${world.mapId}": start with the map file it was made on`);
      if (mapHash !== world.mapHash) throw new Error(`save is for other bytes of map "${mapId}" (hash ${hex(mapHash)}, and this file's is ${hex(world.mapHash)}): start with the map file it was made on`);
      world.tick = Number(store.meta("tick"));
      world.dayOffset = Number(store.meta("day_offset"));
      this.records.nextSeq = Number(store.meta("next_seq"));
      this.records.nextTeam = Number(store.meta("next_team"));
      this.records.nextSurvivor = Number(store.meta("next_survivor") ?? 1);
    }
    this.savedAt = world.tick;
    // The world holds the map's statics. What changed of them, and what was built, is laid over them.
    const structures = store.loadChunks(world.structs);
    this.dirtyChunks.clear();
    // A fresh save takes in its first commit what the world was made with beyond the map's statics as placed.
    if (store.fresh) for (const chunk of world.structs.held) if (!world.structs.asPlaced(chunk)) this.dirtyChunks.add(chunk);
    for (const rec of store.loadEntities()) this.records.byPid.set(rec.pid, rec);
    // What the operator chose to go on without leaves the save in the next commit, so that choice is made once.
    for (const chunk of store.dropped.chunks) this.dirtyChunks.add(chunk);
    for (const pid of store.dropped.changed) this.records.dirty.add(pid);
    for (const pid of store.dropped.pids) this.records.deleted.push(pid);
    for (const [name, pid] of store.survivors()) this.survivors.set(name, pid);
    this.transferRows.push(...store.transfers());
    this.journalSeq = this.durableSeq = store.lastJournalSeq();
    return { fresh: store.fresh, tick: world.tick, structures, records: this.records.byPid.size };
  }

  /**
   * Saves `of` under meta key `key` in the commit after it turns dirty: the item ledger, the settings the records' timers
   * were computed under (D91), the tribes, the decay clocks. `every` is the fewest ticks between two writes of it.
   */
  sidecar(key: string, of: Sidecar, every = 0): void {
    this.sidecars.push({ key, of, every, at: -every });
  }

  /** Writes the sidecar `key` alone, in a commit of its own: what must outlast a stop that saves nothing else. */
  writeSidecar(key: string): void {
    const s = this.sidecars.find((x) => x.key === key);
    if (s) this.store.transaction(() => this.store.setMeta(key, s.of.serialize()));
  }

  /** Replaces the keeper with one `make` builds, now and whenever the world moves to another file. */
  keepWith(make: (store: WorldStore) => Keeper): void {
    this.keep = make;
    this.rekeep();
  }

  private rekeep(): void {
    this.closeKeeper();
    this.keeper = this.keep(this.store);
    this.keeper.onBackup = (r) => this.answered(r);
    // Another file has no backups, and a keeper that was closed answers nothing.
    this.backingUp = false;
    this.backedUp = this.asked = -1;
  }

  /** Starts a backup. A request during a copy queues one more and returns false. */
  backup(): boolean {
    if (this.backingUp) {
      this.backupQueued = true;
      return false;
    }
    this.backingUp = true;
    this.asked = this.changes;
    this.keeper.backup(this.backupKeep);
    return true;
  }

  /** Whether a backup made now would hold what the last one made holds, the clock aside. */
  get unchanged(): boolean {
    return this.changes === this.backedUp;
  }

  private answered(r: BackupReport): void {
    this.backingUp = false;
    if (r.path !== "") this.backedUp = this.asked;
    this.onBackup?.(r);
    if (this.backupQueued) {
      this.backupQueued = false;
      this.backup();
    }
  }

  /** Stops the keeper, then closes the save without a commit. A server stopping commits first (Host.shutdown). */
  close(): void {
    this.closeKeeper();
    this.store.close();
  }

  private closeKeeper(): void {
    this.keeper.onBackup = null;
    // The worker processes requests in order even when the host is shutting down.
    if (this.backupQueued) this.keeper.backup(this.backupKeep);
    this.backupQueued = false;
    this.keeper.close();
  }

  /** The entry is written in the same transaction as the state it produced. */
  /** Drops the journal's entries past those kept, as every few hundred commits do. */
  prune(): void {
    this.store.pruneJournal(this.opts.journalKeep, this.opts.journalApart);
  }

  journal(op: number, data: Uint8Array): number {
    const seq = ++this.journalSeq;
    this.pending.push({ seq, tick: this.world.tick, op, data: data.slice() });
    return seq;
  }

  /** Run `cb` once everything done so far is durable. */
  afterCommit(cb: () => void): void {
    this.callbacks.push(cb);
  }

  bindSurvivor(name: string, pid: number): void {
    this.survivors.set(name, pid);
    this.newSurvivors.push([name, pid]);
  }

  /** A transfer that left or came, written in the same commit as what it did to the records. */
  noteTransfer(t: TransferRow): void {
    this.transferRows.push(t);
    this.transfers.push(t);
  }

  attach(rec: EntityRecord, ent: number): void {
    this.records.entOf.set(rec.pid, ent);
    this.world.ents.pid[ent] = rec.pid;
  }

  /** The record keeps the entity's last position. */
  detach(pid: number): void {
    const rec = this.records.byPid.get(pid);
    const ent = this.records.entOf.get(pid);
    if (rec && ent !== undefined) {
      this.capture(rec, ent);
      this.records.dirty.add(pid);
    }
    this.records.entOf.delete(pid);
  }

  /**
   * Call between ticks, when there is time to spare. Checkpoints the database if anything was committed in the last
   * CHECKPOINT_TICKS, so that no commit, and so no tick, stops for it.
   */
  idle(): void {
    if (this.world.tick - this.checkpointAt < CHECKPOINT_TICKS || this.commits === this.checkpointed) return;
    this.checkpointAt = this.world.tick;
    this.checkpointed = this.commits;
    this.keeper.checkpoint();
  }

  /**
   * Call every tick. Commits when one is due, every `every` ticks, if there is anything to write: a turn with nothing to
   * save writes nothing. A commit SQLite refused is tried again after 6 ticks, then 12, up to five seconds apart, and the
   * world runs on meanwhile with nothing lost. An error of our own is thrown: it would fail the same way every time, and
   * stopping on the last good commit loses less than running on unsaved. Returns false while commits are failing.
   */
  tryCommit(every: number): boolean {
    const tick = this.world.tick;
    const f = this.failing;
    if (f ? tick < f.retryAt : tick % every !== 0) return f === null;
    if (!f && !this.due()) return true;
    try {
      this.commit();
    } catch (err) {
      const code = sqliteCode(err);
      if (code === "") throw err;
      const now = f ?? (this.failing = { since: tick, tries: 0, code, error: "", retryAt: 0 });
      now.tries++;
      now.code = code;
      now.error = err instanceof Error ? err.message : String(err);
      now.retryAt = tick + Math.min(RETRY_MOST, every * 2 ** Math.min(now.tries - 1, 8));
      if (BROKEN.some((base) => sqliteIs(code, base)) && this.open && this.rescue(tick)) return true;
      this.onFailing?.(now);
      return false;
    }
    if (f) {
      this.failing = null;
      this.onFailing?.(null);
    }
    return true;
  }

  /**
   * Whether a commit now would write more than a clock written under `clockTicks` ago. When it would not, the bodies
   * still earn the turn's share of their position writes, so each is saved once in `positionTicks` whatever was skipped.
   */
  private due(): boolean {
    const world = this.world;
    const records = this.records;
    const tick = world.tick;
    const positionWork = this.positionRemainder + world.history.rows * Math.min(TICK_RATE, tick - this.savedAt);
    if (
      this.commits === 0 || tick - this.clockAt >= this.opts.clockTicks || positionWork >= this.opts.positionTicks ||
      this.callbacks.length > 0 || this.dirtyChunks.size > 0 || records.dirty.size > 0 || records.deleted.length > 0 ||
      this.pending.length > 0 || this.newSurvivors.length > 0 || this.transfers.length > 0 || (this.plans?.dirty.size ?? 0) > 0
    ) return true;
    for (const chunk of this.hurtChunks) if (tick - (this.chunkAt.get(chunk) ?? -HEALTH_TICKS) >= HEALTH_TICKS) return true;
    for (const b of this.blobs) if (b.dirty.size > 0) return true;
    for (const s of this.sidecars) if (s.of.dirty && tick - s.at >= s.every) return true;
    const at = this.metaAt;
    if (
      at.get("day_offset") !== world.dayOffset || at.get("next_seq") !== records.nextSeq || at.get("next_team") !== records.nextTeam ||
      at.get("next_survivor") !== records.nextSurvivor || at.get("frame_next") !== world.structs.frames.next
    ) return true;
    this.positionRemainder = positionWork;
    this.savedAt = tick;
    return false;
  }

  private rescue(tick: number): boolean {
    const path = `${this.store.path}.rescue-t${tick}`;
    try {
      this.saveAs(path);
    } catch {
      return false;
    }
    this.onMoved?.(path);
    return true;
  }

  /**
   * Writes the whole world from memory into a new file at `path` and carries on there. The old file is closed and left
   * as it is. Its journal stays in it: the new file's journal starts with what is pending. Throws, with the old file
   * still in use, if `path` holds a save or cannot be written.
   */
  saveAs(path: string): void {
    if (!this.open) throw new Error("this world cannot be saved elsewhere");
    if (resolve(path) === resolve(this.store.path)) throw new Error(`the world is already saved in ${path}`);
    const next = this.open(path);
    if (!next.fresh) {
      next.close();
      throw new Error(`${path} already holds a save`);
    }
    const old = this.store;
    const world = this.world;
    this.store = next;
    for (const chunk of world.structs.held) if (!world.structs.asPlaced(chunk)) this.dirtyChunks.add(chunk);
    this.chunkAt.clear();
    for (const pid of this.records.byPid.keys()) this.records.dirty.add(pid);
    for (const b of this.blobs) b.all();
    this.plans?.all();
    for (const s of this.sidecars) s.of.dirty = true;
    this.newSurvivors.length = 0;
    for (const [name, pid] of this.survivors) this.newSurvivors.push([name, pid]);
    this.transfers.length = 0;
    this.transfers.push(...this.transferRows);
    // Another file holds none of the values this one was given.
    this.metaAt.clear();
    try {
      this.commit(true);
    } catch (err) {
      this.store = old;
      next.close();
      throw err;
    }
    this.rekeep();
    try {
      old.close();
    } catch {
      // The old file is the one that failed. There is nothing more to do with it.
    }
    if (this.failing) {
      this.failing = null;
      this.onFailing?.(null);
    }
  }

  /**
   * Writes everything that changed, and the clock, in one transaction, whether or not anything did: tryCommit is what
   * skips a turn with nothing to save. `last` writes every dirty sidecar whatever its interval, as a shutdown does.
   */
  commit(last = false): void {
    const store = this.store;
    const world = this.world;
    const records = this.records;
    const callbacks = this.callbacks;
    this.callbacks = [];

    const history = world.history;
    // A clock jump earns at most a second of position writes in one commit.
    const elapsed = Math.min(TICK_RATE, world.tick - this.savedAt);
    const positionWork = this.positionRemainder + history.rows * elapsed;
    const positions = Math.floor(positionWork / this.opts.positionTicks);
    let cursor = this.cursor;
    let moved = 0;
    this.metaNew.length = 0;
    // A value the file already holds is not written again.
    const put = (key: string, value: string | number): void => {
      if (this.metaAt.get(key) === value) return;
      store.setMeta(key, value);
      this.metaNew.push([key, value]);
    };
    try {
      store.transaction(() => {
        // A chunk's row is what differs from the map, and a chunk that stands as placed again loses its row.
        for (const chunk of this.dirtyChunks) store.saveChunk(chunk, world.structs);
        this.hurtWritten.length = 0;
        for (const chunk of this.hurtChunks) {
          if (this.dirtyChunks.has(chunk)) continue;
          if (!last && world.tick - (this.chunkAt.get(chunk) ?? -HEALTH_TICKS) < HEALTH_TICKS) continue;
          store.saveChunk(chunk, world.structs);
          this.hurtWritten.push(chunk);
        }
        for (const pid of records.dirty) {
          const rec = records.byPid.get(pid);
          if (!rec) continue;
          const ent = records.entOf.get(pid);
          if (ent !== undefined) this.capture(rec, ent);
          store.saveEntity(rec);
        }
        for (const pid of records.deleted) store.deleteEntity(pid);
        for (let i = 0; i < positions; i++) {
          if (cursor >= history.rows) cursor = 0;
          const ent = history.tracked(cursor++);
          const pid = world.ents.pid[ent]!;
          if (pid === 0 || records.dirty.has(pid)) continue;
          const rec = records.byPid.get(pid);
          if (!rec) continue;
          this.capture(rec, ent);
          store.saveEntity(rec);
          moved++;
        }
        for (const b of this.blobs) for (const chunk of b.dirty) store.saveBlob(chunk, b.tag, b.encode(chunk));
        if (this.plans) {
          for (const id of this.plans.dirty) {
            const plan = this.plans.encode(id);
            store.savePlan(id, plan ? plan.chunk : 0, plan ? plan.data : null);
          }
        }
        for (const j of this.pending) store.appendJournal(j.seq, j.tick, j.op, j.data);
        this.written.length = 0;
        this.sidecars.forEach((s, i) => {
          if (!s.of.dirty || (!last && world.tick - s.at < s.every)) return;
          store.setMeta(s.key, s.of.serialize());
          this.written.push(i);
        });
        // The journal is an audit trail, not the state, so only the recent part is kept.
        if (this.commits % PRUNE_EVERY === PRUNE_EVERY - 1) store.pruneJournal(this.opts.journalKeep, this.opts.journalApart);
        for (const [name, pid] of this.newSurvivors) store.saveSurvivor(name, pid);
        for (const t of this.transfers) store.saveTransfer(t);
        store.setMeta("tick", world.tick);
        put("day_offset", world.dayOffset);
        put("next_seq", records.nextSeq);
        put("next_team", records.nextTeam);
        put("next_survivor", records.nextSurvivor);
        put("frame_next", world.structs.frames.next);
        put("world_id", records.worldId);
        put("save_id", this.saveId);
        put("map_id", world.mapId);
        put("map_hash", world.mapHash);
      });
    } catch (err) {
      // Nothing was written. Keep the callbacks so a later commit can release them, and trust no value as written.
      this.callbacks = callbacks.concat(this.callbacks);
      this.metaAt.clear();
      throw err;
    }

    for (const [key, value] of this.metaNew) this.metaAt.set(key, value);
    this.clockAt = world.tick;
    if (
      moved > 0 || this.metaNew.length > 0 || this.written.length > 0 || this.hurtWritten.length > 0 || this.dirtyChunks.size > 0 ||
      records.dirty.size > 0 || records.deleted.length > 0 || this.pending.length > 0 || this.newSurvivors.length > 0 ||
      this.transfers.length > 0 || (this.plans?.dirty.size ?? 0) > 0 || this.blobs.some((b) => b.dirty.size > 0)
    ) this.changes++;

    this.cursor = cursor;
    this.positionRemainder = positionWork % this.opts.positionTicks;
    this.savedAt = world.tick;
    // The dirty sets are cleared and the callbacks run only after the transaction succeeds.
    for (const chunk of this.dirtyChunks) {
      this.hurtChunks.delete(chunk);
      this.chunkAt.set(chunk, world.tick);
    }
    for (const chunk of this.hurtWritten) {
      this.hurtChunks.delete(chunk);
      this.chunkAt.set(chunk, world.tick);
    }
    this.dirtyChunks.clear();
    records.dirty.clear();
    records.deleted.length = 0;
    this.pending.length = 0;
    this.newSurvivors.length = 0;
    this.transfers.length = 0;
    this.durableSeq = this.journalSeq;
    for (const i of this.written) {
      this.sidecars[i]!.of.dirty = false;
      this.sidecars[i]!.at = world.tick;
    }
    for (const b of this.blobs) b.dirty.clear();
    this.plans?.dirty.clear();
    this.commits++;
    for (const cb of callbacks) cb();
  }

  /** Where a body held in place (at a desk's chair) is kept instead of where it is: it stands there when it comes back. */
  heldAt: ((ent: number) => { x: number; y: number; z: number } | null) | null = null;

  /** The record takes the entity's position, and whether it flies, if the entity lives. */
  capture(rec: EntityRecord, ent: number): void {
    const ents = this.world.ents;
    if ((ents.flags[ent]! & F_ALIVE) === 0) return;
    const held = this.heldAt?.(ent);
    rec.x = held?.x ?? ents.x[ent]!;
    rec.y = held?.y ?? ents.y[ent]!;
    rec.z = held?.z ?? ents.z[ent]!;
    rec.yaw = ents.yaw[ent]!;
    rec.jetSpent = ents.jetSpent[ent]!;
    rec.flying = ents.mode[ent] === MODE_FLYER;
    rec.creatureMode = ents.creatureMode[ent]!;
  }
}
