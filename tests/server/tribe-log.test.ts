// A tribe's log: lines a module or the engine writes, as many as MaxTribeLogs keeps, kept in the save,
// and heard as `tribe.log`. Each tribe's log is a blob of its own in the save.

import { expect, test } from "bun:test";
import { idText } from "../../server/survivor-ids.ts";
import { TAG_TRIBE_LOG, TRIBE_LINE_MOST } from "../../server/tribes.ts";
import { TestCluster, beat, keyAt, rise, travel } from "../fixtures/cluster.ts";
import { camp, restart, survivor, record } from "../kit/kit.ts";
import { listener } from "../fixtures/module.ts";

test("a module's line goes in its tribe's log, is heard, and the oldest go past MaxTribeLogs", () => {
  const ears = listener("ears", ["tribe.log"]);
  const { h, me } = camp({ host: { modules: [ears.def] }, rules: { MaxTribeLogs: 3 } });
  const m = ears.heard.context!;
  m.act.tribeLog(me.team, "before the tribe");
  expect(h.host.tribes.logOf(me.team)).toEqual([]);
  expect(h.host.tribes.create(me, "Wolves")).toBe("");
  h.run(60);
  for (let i = 1; i <= 5; i++) m.act.tribeLog(me.team, `line ${i}`);
  expect(h.host.tribes.logOf(me.team).map((l) => l.text)).toEqual(["line 3", "line 4", "line 5"]);
  expect(h.host.tribes.logOf(me.team).every((l) => l.tick === h.world.tick)).toBe(true);
  h.run(60);
  expect(ears.heard.lines).toEqual([`tribe.log: {"team":${me.team},"text":"ada founded Wolves."}`, ...[1, 2, 3, 4, 5].map((i) => `tribe.log: {"team":${me.team},"text":"line ${i}"}`)]);
  m.act.tribeLog(me.team, "a\nbroken\tline  ");
  m.act.tribeLog(me.team, "x".repeat(400));
  m.act.tribeLog(me.team, " \n ");
  expect(h.host.tribes.logOf(me.team).slice(-2).map((l) => l.text)).toEqual(["a broken line", "x".repeat(TRIBE_LINE_MOST)]);
  expect(h.host.setSetting("MaxTribeLogs", "1")).toBe("");
  expect(h.host.tribes.logOf(me.team).map((l) => l.text)).toEqual(["x".repeat(TRIBE_LINE_MOST)]);
  m.act.tribeLog(0, "nobody's");
  h.run(60);
  expect(ears.heard.lines.length).toBe(8);
  h.host.shutdown();
});

test("the log is kept over a restart, and goes with the tribe when its last member leaves", () => {
  const ears = listener("ears", []);
  const { h, ada: ada0, me } = camp({ save: true, host: { modules: [ears.def] } });
  expect(h.say(ada0, "tribe log")).toEqual(["You are in no tribe, so there is no log."]);
  expect(h.host.tribes.create(me, "Owls")).toBe("");
  expect(h.say(ada0, "tribe log")).toEqual(["0 min ago  ada founded Owls."]);
  ears.heard.context!.act.tribeLog(me.team, "built a pad");
  h.host.tribes.writeLog(me.team, "lost a pad");
  const team = me.team;
  h.run(30);
  expect(h.say(ada0, "tribe log")).toEqual(["0 min ago  ada founded Owls.", "0 min ago  built a pad", "0 min ago  lost a pad"]);
  const next = restart(h);
  expect(next.host.tribes.logOf(team).map((l) => l.text)).toEqual(["ada founded Owls.", "built a pad", "lost a pad"]);
  const ada = survivor(next, "ada");
  expect(next.host.tribes.leave(record(next, ada))).toBe("");
  expect(next.host.tribes.logOf(team)).toEqual([]);
  next.host.shutdown();
});

test("a line saves only its own tribe's log, and a gone tribe's log leaves the save", () => {
  const { h, ada, me } = camp({ save: true });
  expect(h.host.tribes.create(me, "Owls")).toBe("");
  h.run(600);
  const store = h.host.persistence!.store;
  const saved = () => store.loadBlobs(TAG_TRIBE_LOG).map((row) => row.chunk);
  expect(saved()).toEqual([me.team]);
  h.host.tribes.writeLog(me.team, "built a pad");
  expect([...h.host.tribes.logs.dirty]).toEqual([me.team]);
  expect(store.meta("tribes")).not.toContain("built a pad");
  h.run(600);
  expect(h.host.tribes.logs.dirty.size).toBe(0);
  const team = me.team;
  expect(h.host.tribes.leave(record(h, ada))).toBe("");
  h.run(600);
  expect(saved()).not.toContain(team);
  h.host.shutdown();
});

test("a world marks the log lines it copies from the cluster", () => {
  const ears = listener("ears", ["tribe.log"]);
  const { h, me, at } = camp({ tribe: "Herons", host: { modules: [ears.def] } });
  try {
    const bob = record(h, survivor(h, "bob", { tribe: "Herons", at }));
    const store = h.host.tribes.book!;
    const events: unknown[] = [];
    ears.heard.each = ({ data }) => events.push({ ...data });
    const team = me.team;
    store.rename(team, "Owls");
    store.owner(team, idText(bob), bob.pid);
    h.host.tribeBook.poll();
    expect(store.kick(idText(me), team, idText(bob))).toBe(true);
    h.host.tribeBook.poll();
    h.run(60);
    expect(events).toEqual([
      { team, text: "The tribe was named Owls.", source: "cluster" },
      { team, text: "bob owns the tribe now.", source: "cluster" },
      { team, text: "ada was put out.", source: "cluster" },
    ]);
  } finally { h.host.shutdown(); }
});

test("a returning owner can read a local alliance line written while away", () => {
  const t = new TestCluster();
  const clock = { ms: Date.now() };
  const folder = "away-log";
  let island = t.server("Island", folder, clock);
  const city = t.server("Miami", folder, clock);
  try {
    beat(island, city);
    const ada = t.survivor(island, "ada"), bo = t.survivor(island, "bo");
    const team = ada.me.team;
    expect(island.h.host.tribes.create(ada.me, "Owls")).toBe("");
    expect(island.h.host.tribes.create(bo.me, "Larks")).toBe("");
    const ticket = travel(island, ada.session, city.world);
    expect(ticket).toBeInstanceOf(Uint8Array);
    const away = city.h.join("ada", {}, { key: keyAt("ada", city.world), ticket: ticket as Uint8Array });
    rise(city, away);
    expect(island.h.host.tribes.byId.has(team)).toBe(false);
    expect(city.h.say(away, "alliance propose Larks")).toEqual(["You invited Larks to form Owls."]);
    const formed = "Owls and Larks formed the alliance Owls.";
    expect(island.h.say(bo.session, "alliance accept Owls")).toEqual([formed]);
    city.h.run(1000);
    expect(city.h.host.tribes.logOf(team).map(l => l.text)).not.toContain(formed);
    island.h.host.shutdown();
    island = t.server("Island", folder, clock);
    beat(island, city);
    const back = travel(city, away, island.world);
    expect(back).toBeInstanceOf(Uint8Array);
    const home = island.h.join("ada", {}, { key: keyAt("ada", island.world), ticket: back as Uint8Array });
    rise(island, home);
    expect(island.h.say(home, "tribe log")).toEqual(["0 min ago  ada founded Owls.", `0 min ago  ${formed}`]);
    island.h.say(home, "tribe leave");
    expect(island.h.host.tribes.logOf(team)).toEqual([]);
    city.h.run(1000);
    expect(city.h.host.tribes.logOf(team)).toEqual([]);
  } finally {
    island.h.host.shutdown();
    city.h.host.shutdown();
    t.cleanup();
  }
});
