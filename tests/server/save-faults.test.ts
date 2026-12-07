// What the server does when the save cannot be written. Nothing is lost, and the world runs on.
import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Persistence } from "../../server/persist/persistence.ts";
import { REJECT_DENIED } from "../../shared/net/protocol.ts";
import { Harness } from "../fixtures/net.ts";

const dir = mkdtempSync(join(tmpdir(), "snark-faults-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Makes every commit fail as SQLite would with `code`, or as our own code would with none, until `mend` is called. */
function breakStore(p: Persistence, code: string): { tries: () => number; mend: () => void } {
  const store = p.store;
  // The host logs these. A test that wants them sets its own after this.
  p.onFailing = null;
  p.onMoved = null;
  const real = store.transaction.bind(store);
  let broken = true;
  let tries = 0;
  store.transaction = (write) => {
    if (!broken) return real(write);
    tries++;
    throw Object.assign(new Error(code === "" ? "a bug of ours" : "database or disk is full"), code === "" ? {} : { code });
  };
  return { tries: () => tries, mend: () => (broken = false) };
}

function world(name: string) {
  const db = join(dir, `${name}.db`);
  const h = new Harness({}, 1, 60, { dbPath: db });
  const ada = h.join("ada");
  h.run(1000);
  const rec = h.host.records.byPid.get(h.client(ada)!.pid)!;
  return { db, h, ada, rec, p: h.host.persistence!, stone: h.reg.index.get("core:stone")!, wall: h.reg.index.get("core:wall")! };
}

test("commits that fail for fifty ticks do not stop the server, and the first good one holds everything", () => {
  const { db, h, ada, rec, p, stone, wall } = world("full");
  const fault = breakStore(p, "SQLITE_FULL");
  const said: (string | null)[] = [];
  p.onFailing = (f) => said.push(f ? f.code : null);
  let durable = 0;
  p.afterCommit(() => durable++);
  h.host.items.mint(rec, stone, 40);
  const added = h.world.structs.add(wall, 250.25, 1.5, 230, 4096, 9, 777);
  expect(h.say(ada, "tribe create Night Shift")[0]).toContain("You founded Night Shift");
  const [tick, commits] = [h.world.tick, p.commits];

  h.run((50 * 1000) / 30);
  expect(h.world.tick).toBeGreaterThanOrEqual(tick + 49);
  expect([p.failing!.code, p.commits, durable]).toEqual(["SQLITE_FULL", commits, 0]);
  // Tried again after 6 ticks, then 12, 24 and 48, not every tick.
  expect(fault.tries()).toBeGreaterThanOrEqual(3);
  expect(fault.tries()).toBeLessThanOrEqual(6);
  expect(h.host.records.dirty.has(rec.pid)).toBe(true);
  expect(p.store.meta("tribes")).toBeNull();

  fault.mend();
  h.run(6000);
  expect([p.failing, durable]).toEqual([null, 1]);
  expect(said[0]).toBe("SQLITE_FULL");
  expect(said[said.length - 1]).toBeNull();
  h.host.shutdown();

  const h2 = new Harness({}, 1, 60, { dbPath: db });
  expect(h2.host.records.byPid.get(rec.pid)!.inv!.total(stone)).toBe(40);
  expect(h2.world.structs.chunks[Math.floor(added / 65536)]!.hp[added & 0xffff]).toBe(777);
  expect([...h2.host.tribes.byId.values()].map((t) => t.name)).toEqual(["Night Shift"]);
  expect(h2.host.items.audit()).toEqual([]);
  h2.host.shutdown();
});

test("another program holding the file makes commits wait their turn, not the server stop", () => {
  const { db, h, rec, p, stone } = world("held");
  p.onFailing = null;
  const other = new Database(db);
  other.exec("BEGIN IMMEDIATE");
  h.host.items.mint(rec, stone, 3);
  const tick = h.world.tick;
  h.run(1000);
  expect(h.world.tick).toBeGreaterThan(tick + 25);
  expect(p.failing!.code).toBe("SQLITE_BUSY");
  other.exec("COMMIT");
  other.close();
  h.run(6000);
  expect(p.failing).toBeNull();
  h.host.shutdown();
  const h2 = new Harness({}, 1, 60, { dbPath: db });
  expect(h2.host.records.byPid.get(rec.pid)!.inv!.total(stone)).toBe(3);
  h2.host.shutdown();
});

test("sessions are told after ten seconds without a save, and nobody new joins after a minute", () => {
  const { h, ada, rec, p, stone } = world("told");
  breakStore(p, "SQLITE_FULL");
  // A turn with nothing to save writes nothing, so there is something to save.
  h.host.items.mint(rec, stone, 1);
  const told = (): number => ada.log.filter((l) => l.text.includes("has not been able to save")).length;
  h.run(9000);
  expect(told()).toBe(0);
  h.run(2000);
  expect(told()).toBe(1);
  const bob = h.join("bob");
  h.run(500);
  expect(bob.state).toBe("active");
  h.run(51000);
  const cy = h.join("cy");
  h.run(500);
  expect([cy.state, cy.closeReason]).toEqual(["closed", REJECT_DENIED]);
  expect(told()).toBe(2);
});

test("an error of our own in a commit is not swallowed", () => {
  const { h, rec, p, stone } = world("bug");
  breakStore(p, "");
  h.host.items.mint(rec, stone, 1);
  expect(() => h.run(500)).toThrow("a bug of ours");
});

test("the decay clocks are written inside a commit, a minute apart at most, and always at shutdown", () => {
  const { db, h, rec, p, stone } = world("decay");
  h.run(61000);
  const decay = h.host.build.decay;
  decay.dirty = true;
  h.run(1000);
  // Written by the next commit, and the flag is cleared only then.
  expect(decay.dirty).toBe(false);
  const at = p.commits;
  decay.dirty = true;
  // Something else is saved meanwhile, and the clocks wait their minute.
  h.host.items.mint(rec, stone, 1);
  h.run(5000);
  expect(p.commits).toBeGreaterThan(at);
  expect(decay.dirty).toBe(true);
  h.host.shutdown();
  expect(decay.dirty).toBe(false);
  new Harness({}, 1, 60, { dbPath: db }).host.shutdown();
});

test("saveas writes the whole world to a new file and carries on there", () => {
  const { db, h, ada, rec, p, stone } = world("move");
  h.host.items.mint(rec, stone, 12);
  h.run(500);
  const other = join(dir, "moved.db");
  expect(h.say(ada, `saveas ${other}`)[0]).toContain("denied");
  expect(h.host.exec(`saveas ${other}`)).toBe(`the world is now saved in ${other}`);
  expect(h.host.exec(`saveas ${other}`)).toContain("already saved in");
  expect(h.host.exec(`saveas ${db}`)).toContain("already holds a save");
  expect(p.store.path).toBe(other);
  h.host.items.mint(rec, stone, 5);
  h.run(500);
  const tick = h.world.tick;
  h.host.shutdown();

  const moved = new Harness({}, 1, 60, { dbPath: other });
  expect(moved.host.loaded).toEqual({ fresh: false, tick, structures: h.world.structs.count, records: h.host.records.byPid.size });
  expect(moved.host.records.byPid.get(rec.pid)!.inv!.total(stone)).toBe(17);
  expect(moved.host.items.audit()).toEqual([]);
  expect(moved.join("ada").state).not.toBe("closed");
  moved.host.shutdown();
  // The first file was left as it was at the move.
  const first = new Harness({}, 1, 60, { dbPath: db });
  expect(first.host.records.byPid.get(rec.pid)!.inv!.total(stone)).toBe(12);
  first.host.shutdown();
});

test("a save file that is broken is left, and the world is saved beside it", () => {
  const { db, h, rec, p, stone } = world("corrupt");
  h.host.items.mint(rec, stone, 9);
  breakStore(p, "SQLITE_CORRUPT");
  const moved: string[] = [];
  p.onMoved = (path) => void moved.push(path);
  h.run(500);
  expect(moved.length).toBe(1);
  expect(moved[0]!.startsWith(`${db}.rescue-t`)).toBe(true);
  expect([p.failing, p.store.path]).toEqual([null, moved[0]!]);
  h.run(500);
  h.host.shutdown();
  expect(statSync(moved[0]!).size).toBeGreaterThan(0);
  const h2 = new Harness({}, 1, 60, { dbPath: moved[0]! });
  expect(h2.host.records.byPid.get(rec.pid)!.inv!.total(stone)).toBe(9);
  expect(h2.host.items.audit()).toEqual([]);
  h2.host.shutdown();
});

test("SQLite's longer codes for a file that is gone or broken bring the rescue too, and one for a busy file does not", () => {
  const { h, rec, stone } = world("gone");
  const p = h.host.persistence!;
  const moved: string[] = [];
  // Bun reports the extended code. The first is macOS's for a save that was moved or deleted, the second SQLite's own.
  for (const code of ["SQLITE_IOERR_VNODE", "SQLITE_READONLY_DBMOVED", "SQLITE_CORRUPT_INDEX"]) {
    breakStore(p, code);
    p.onMoved = (path) => void moved.push(path);
    // Each has something to save: a broken file is found by the write that fails.
    h.host.items.mint(rec, stone, 2);
    h.run(500);
    expect([code, p.failing, p.store.path]).toEqual([code, null, moved.at(-1)!]);
  }
  expect(moved.length).toBe(3);
  const fault = breakStore(p, "SQLITE_BUSY_SNAPSHOT");
  p.onMoved = (path) => void moved.push(path);
  h.host.items.mint(rec, stone, 3);
  h.run(500);
  expect([p.failing!.code, moved.length]).toEqual(["SQLITE_BUSY_SNAPSHOT", 3]);
  fault.mend();
  h.run(6000);
  h.host.shutdown();
  const h2 = new Harness({}, 1, 60, { dbPath: moved[2]! });
  expect(h2.host.records.byPid.get(rec.pid)!.inv!.total(stone)).toBe(9);
  h2.host.shutdown();
});

test("nothing writes to the save outside a commit", () => {
  const root = join(import.meta.dir, "../../server");
  // These stores' database is the cluster's permissions register, a file apart from the save.
  const register = new Set(["tribe-store.ts", "alliance-store.ts"]);
  const outside: string[] = [];
  const walk = (folder: string): void => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      if (statSync(path).isDirectory()) {
        if (name !== "persist") walk(path);
      } else if (name.endsWith(".ts")) {
        const text = readFileSync(path, "utf8");
        const save = /\.setMeta\(|\.saveChunk\(|\.saveEntity\(|\.saveBlob\(|\.appendJournal\(/.test(text);
        const db = !register.has(name) && /\.db\.(exec|query|prepare|run)\(/.test(text);
        if (save || db) outside.push(path.slice(root.length + 1));
      }
    }
  };
  walk(root);
  expect(outside).toEqual([]);
});

test("a base under fire is written once a second, and a piece that falls is in the very next commit", () => {
  const { db, h, p, wall } = world("siege");
  const structs = h.world.structs;
  const a = structs.add(wall, 250.25, 1.5, 230, 4096, 9, 1e6);
  const b = structs.add(wall, 252.25, 1.5, 230, 4096, 9, 500);
  const chunk = Math.floor(a / 65536);
  h.run(500);
  const store = p.store;
  const real = store.saveChunk.bind(store);
  let writes = 0;
  store.saveChunk = (c, t) => {
    if (c === chunk) writes++;
    real(c, t);
  };
  // Thirty ticks of damage: five commits, of which the first writes the chunk and at most one more does.
  for (let n = 0; n < 30; n++) {
    structs.damage(a, 1, h.world.tick);
    h.run(1000 / 30);
  }
  expect(writes).toBeGreaterThanOrEqual(1);
  expect(writes).toBeLessThanOrEqual(2);
  // A piece destroyed is a change of shape, written by the next commit however lately the chunk was.
  const before = writes;
  structs.damage(b, 1e9, h.world.tick);
  h.run(250);
  expect(writes).toBe(before + 1);
  // A server that dies now has lost at most a second of the damage, and no piece comes back.
  structs.damage(a, 7, h.world.tick);
  h.run(100);
  const hp = structs.chunks[chunk]!.hp[a & 0xffff]!;
  p.store.close();
  const h2 = new Harness({}, 1, 60, { dbPath: db });
  const t = h2.world.structs.chunks[chunk]!;
  expect(t.kind[b & 0xffff]).toBe(0);
  expect(t.hp[a & 0xffff]).toBeGreaterThanOrEqual(hp);
  expect(t.hp[a & 0xffff]).toBeLessThanOrEqual(hp + 7 + 30);
  // A server that stops writes what a commit had put off.
  h2.world.structs.damage(a, 3, h2.world.tick);
  h2.run(250);
  h2.world.structs.damage(a, 3, h2.world.tick);
  const last = h2.world.structs.chunks[chunk]!.hp[a & 0xffff]!;
  h2.host.shutdown();
  const h3 = new Harness({}, 1, 60, { dbPath: db });
  expect(h3.world.structs.chunks[chunk]!.hp[a & 0xffff]).toBe(last);
  h3.host.shutdown();
});
