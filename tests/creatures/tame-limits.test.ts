import { expect, test } from "bun:test";
import { TICK_RATE } from "../../shared/coords.ts";
import { CMD_ORDER, ORDER_MATE, RESULT_FULL, RESULT_OK, TEXT_NOTICE } from "../../shared/net/protocol.ts";
import { V_FOOD, V_TORPOR } from "../../shared/sim/vitals.ts";
import { TAME_LIMIT } from "../../server/tame-limits.ts";
import { camp, creature, id, look, restart, send, survivor, tame, until, use, type Camp } from "../kit/kit.ts";

function dodo({ h, at }: Camp, x: number) {
  return creature(h, "dodo", { x: at.x + x, z: at.z + 3 });
}

function minute(h: Camp["h"]): void {
  h.world.tick += 60 * TICK_RATE;
  h.run(100);
}

test("a full tribe cannot finish a fed tame or loose one from a ball", () => {
  const c = camp({ items: { soul_ball: 1 }, rules: { TamingSpeedMultiplier: 100 } });
  const { h, ada, me, at } = c;
  expect(h.host.rules.num("MaxPersonalTamedDinos")).toBe(500);
  expect(h.host.rules.num("MaxTamedDinos")).toBe(5000);
  const kept = dodo(c, -4);
  expect(h.host.taming.give(kept.rec, me, 1)).toBe(true);
  const bag = h.host.items.inv(me);
  const slot = bag.item.indexOf(id("soul_ball"));
  expect(h.host.balls.keepIn(me, slot, kept.e)).toBe("");
  expect(h.host.setSetting("MaxPersonalTamedDinos", "1")).toBe("");
  expect(h.host.taming.give(dodo(c, 4).rec, me, 1)).toBe(true);

  const why = "Your tribe has 1 of 1 tamed creatures.";
  expect(h.host.balls.looseAt(me, slot, at.x, at.y, at.z + 4, 0)).toBe(why);
  expect([bag.refOf(slot), kept.rec.stored > 0]).toEqual([kept.rec.pid, true]);
  const wild = creature(h, "raptor", { x: at.x, z: at.z + 2.6 });
  h.host.survival.add(wild.rec, V_TORPOR, 10000);
  use(h, ada, wild.e);
  expect(ada.open).not.toBeNull();
  h.host.survival.add(wild.rec, V_FOOD, -80);
  h.host.items.mint(wild.rec, id("meat"), 1);
  expect(until(h, () => ada.log.some((line) => line.channel === TEXT_NOTICE && line.text === why), 3)).toBe(true);
  expect([h.host.taming.bites, wild.rec.team, wild.rec.out]).toEqual([1, 0, true]);
  h.host.shutdown();
});

test("a zero countdown removes the newest tame when its platform puts it over", () => {
  const c = camp({ tribe: "Owls", rules: { MaxTamedDinos_SoftTameLimit: 2, MaxTamedDinos_SoftTameLimit_CountdownForDeletionDuration: 0, DestroyTamesOverTheSoftTameLimit: true, PersonalTamedDinosSaddleStructureCost: 2 } });
  const { h, me } = c;
  const older = dodo(c, -3).rec;
  const newer = dodo(c, 3).rec;
  newer.own(TAME_LIMIT).platform = true;
  expect(h.host.taming.give(older, me, 1)).toBe(true);
  expect(h.host.taming.give(newer, me, 1)).toBe(true);
  minute(h);
  expect(h.host.tribes.logOf(me.team).filter((l) => l.text.includes("soft tame limit"))).toHaveLength(1);
  expect(h.host.records.byPid.has(newer.pid)).toBe(false);
  expect(h.host.records.byPid.has(older.pid)).toBe(true);
  h.host.shutdown();
});

test("a tame with a platform takes its extra places on the server and in its tribe", () => {
  const c = camp({ rules: { MaxTamedDinos: 4, MaxPersonalTamedDinos: 3, PersonalTamedDinosSaddleStructureCost: 2 } });
  const { h, me } = c;
  const tame = dodo(c, -3).rec;
  const other = dodo(c, 3).rec;
  expect(h.host.taming.give(other, me, 1)).toBe(true);
  tame.own(TAME_LIMIT).platform = true;
  expect(h.host.taming.give(tame, me, 1)).toBe(false);
  expect(h.host.taming.full(me.team, tame)).toBe("Your tribe uses 1 of 3 tame places. This tame needs 3 places.");
  expect(h.host.setSetting("MaxPersonalTamedDinos", "0")).toBe("");
  expect(h.host.setSetting("MaxTamedDinos", "3")).toBe("");
  expect(h.host.taming.full(me.team, tame)).toBe("This server uses 1 of 3 tame places. This tame needs 3 places.");
  expect(h.host.setSetting("MaxTamedDinos", "4")).toBe("");
  expect(h.host.taming.give(tame, me, 1)).toBe(true);
  expect(h.host.taming.count(me.team)).toEqual({ all: 4, ours: 4 });
  expect(h.host.taming.full(me.team)).toBe("This server uses 4 of 4 tame places.");
  expect(h.host.setSetting("MaxTamedDinos", "5")).toBe("");
  expect(h.host.setSetting("MaxPersonalTamedDinos", "4")).toBe("");
  expect(h.host.taming.full(me.team)).toBe("Your tribe uses 4 of 4 tame places.");
  expect(h.host.setSetting("PersonalTamedDinosSaddleStructureCost", "0")).toBe("");
  expect(h.host.taming.count(me.team)).toEqual({ all: 2, ours: 2 });
  h.host.shutdown();
});

test("the newest tames get one warning each in the tribe log and to members online", () => {
  const c = camp({ tribe: "Owls", rules: { MaxTamedDinos_SoftTameLimit: 1, MaxTamedDinos_SoftTameLimit_CountdownForDeletionDuration: 1 } });
  const { h, at, ada, me } = c;
  const bob = survivor(h, "bob", { at, tribe: "Owls" });
  const eve = survivor(h, "eve", { at });
  const newest = dodo(c, -4).rec;
  const middle = dodo(c, 0).rec;
  const oldest = dodo(c, 4).rec;
  for (const [rec, name] of [[oldest, "Fern"], [middle, "Blue"], [newest, "Dot"]] as const) {
    expect(h.host.taming.give(rec, me, 1)).toBe(true);
    rec.name = name;
  }
  minute(h);
  const mark = newest.part(TAME_LIMIT)!.markedAt;
  expect(mark).toBeGreaterThan(0);
  expect([oldest.part(TAME_LIMIT)!.markedAt, middle.part(TAME_LIMIT)!.markedAt]).toEqual([0, mark]);
  minute(h);
  const lines = h.host.tribes.logOf(me.team).map((l) => l.text).filter((text) => text.includes("soft tame limit"));
  expect(lines).toHaveLength(2);
  expect(lines.join(" ")).toContain("Dot");
  expect(lines.join(" ")).toContain("Blue");
  const notices = (s: typeof ada) => s.log.filter((l) => l.channel === TEXT_NOTICE && l.text.includes("soft tame limit")).map((l) => l.text);
  expect(notices(ada)).toEqual(lines);
  expect(notices(bob)).toEqual(lines);
  expect(notices(eve)).toEqual([]);
  expect(h.host.taming.count(me.team).ours).toBe(3);
  h.host.discardCreature(oldest);
  minute(h);
  expect([middle.part(TAME_LIMIT)!.markedAt, newest.part(TAME_LIMIT)!.markedAt]).toEqual([0, mark]);
  h.host.discardCreature(middle);
  minute(h);
  expect(newest.part(TAME_LIMIT)!.markedAt).toBe(0);
  h.host.shutdown();
});

test("a soul ball clears the mark and its tame gets a fresh countdown when loosed", () => {
  const c = camp({ items: { soul_ball: 1 }, rules: { MaxTamedDinos_SoftTameLimit: 0, MaxTamedDinos_SoftTameLimit_CountdownForDeletionDuration: 2, DestroyTamesOverTheSoftTameLimit: true } });
  const { h, me, at } = c;
  const { rec, e } = dodo(c, 0);
  expect(h.host.taming.give(rec, me, 1)).toBe(true);
  minute(h);
  const first = rec.part(TAME_LIMIT)!.markedAt;
  expect(first).toBeGreaterThan(0);
  const slot = h.host.items.inv(me).item.indexOf(id("soul_ball"));
  expect(h.host.balls.keepIn(me, slot, e)).toBe("");
  expect(rec.part(TAME_LIMIT)!.markedAt).toBe(0);
  minute(h);
  expect(h.host.records.byPid.has(rec.pid)).toBe(true);
  expect(h.host.balls.looseAt(me, slot, at.x, at.y, at.z + 4, 0)).toBe("");
  expect(rec.part(TAME_LIMIT)!.markedAt).toBe(0);
  minute(h);
  expect(rec.part(TAME_LIMIT)!.markedAt).toBeGreaterThan(first);
  h.host.shutdown();
});

test("a saved mark keeps its deadline and only removes the tame when removal is on", () => {
  const c = camp({ save: true, tribe: "Owls", rules: { MaxTamedDinos_SoftTameLimit: 1, MaxTamedDinos_SoftTameLimit_CountdownForDeletionDuration: 120 } });
  const { h, me } = c;
  const old = dodo(c, -3).rec;
  const young = dodo(c, 3).rec;
  expect(h.host.taming.give(old, me, 1)).toBe(true);
  expect(h.host.taming.give(young, me, 1)).toBe(true);
  minute(h);
  const start = young.part(TAME_LIMIT)!.markedAt;
  expect(start).toBeGreaterThan(0);
  minute(h);
  const next = restart(h);
  const loaded = next.host.records.byPid.get(young.pid)!;
  expect(loaded.part(TAME_LIMIT)!.markedAt).toBe(start);
  expect(next.host.tribes.logOf(me.team).filter((l) => l.text.includes("soft tame limit"))).toHaveLength(1);
  expect(next.host.setSetting("DestroyTamesOverTheSoftTameLimit", "true")).toBe("");
  next.world.tick = start + 120 * TICK_RATE - 2;
  next.server.tick();
  expect(next.host.records.byPid.has(young.pid)).toBe(true);
  next.server.tick();
  expect(next.host.records.entOf.has(young.pid)).toBe(false);
  expect(next.host.records.byPid.has(young.pid)).toBe(false);
  expect(next.host.records.byPid.has(old.pid)).toBe(true);
  next.host.shutdown();
});

test("a full tribe cannot force tame, summon a tame or call a new flyer", () => {
  const { h, ada, at } = camp({ rules: { MaxPersonalTamedDinos: 1 } });
  tame(h, ada, "dodo", { at: { x: at.x + 3, z: at.z } });
  const wild = creature(h, "dodo", { x: at.x, z: at.z + 3 });
  look(h, ada, wild.e);
  const limit = "Your tribe has 1 of 1 tamed creatures.";
  const records = h.host.records.byPid.size;
  expect(h.say(ada, "forcetame")).toEqual([limit]);
  expect(wild.rec.team).toBe(0);
  expect(h.say(ada, "gmsummon pteranodon")).toEqual([limit]);
  expect(h.say(ada, "flyto 60")).toEqual([limit]);
  expect(h.host.records.byPid.size).toBe(records);
});

test("a survivor keeps their tames and invitation when the tribe lacks room", () => {
  const { h, ada, me, at } = camp({
    tribe: "Cedar",
    rules: { MaxTamedDinos: 2, MaxPersonalTamedDinos: 1 },
  });
  tame(h, ada, "dodo", { at: { x: at.x - 3, z: at.z } });
  const bob = survivor(h, "bob", { at: { x: at.x + 3, z: at.z } });
  const pet = tame(h, bob, "dodo").rec;
  const oldTeam = pet.team;
  expect(h.say(ada, "tribe invite bob")).toEqual(["You invited bob."]);
  expect(h.say(bob, "tribe accept")).toEqual(["Your tribe has 1 of 1 tamed creatures."]);
  expect(pet.team).toBe(oldTeam);
  expect(bob.tribe.invite).toBe("Cedar");
  expect(h.host.setSetting("MaxPersonalTamedDinos", "2")).toBe("");
  expect(h.say(bob, "tribe accept")[0]).toContain("You joined Cedar.");
  expect(pet.team).toBe(me.team);
});

test("a full tribe cannot begin mating or finish a pair already together", () => {
  const { h, ada, me, at } = camp({ rules: { MaxPersonalTamedDinos: 2, MatingSpeedMultiplier: 12 } });
  const female = creature(h, "dodo", { x: at.x - 0.7, z: at.z + 4 });
  const male = creature(h, "dodo", { x: at.x + 0.7, z: at.z + 4 });
  female.rec.genome!.female = true;
  male.rec.genome!.female = false;
  expect(h.host.taming.give(female.rec, me, 1)).toBe(true);
  expect(h.host.taming.give(male.rec, me, 1)).toBe(true);
  const mate = (e: number) => send(h, ada, CMD_ORDER, (w) => { w.u32(e); w.u8(ORDER_MATE); });
  const notices = () => ada.log.filter((line) => line.channel === TEXT_NOTICE && line.text === "Your tribe has 2 of 2 tamed creatures.");
  expect(mate(female.e)).toBe(RESULT_FULL);
  expect([female.rec.mating, notices().length]).toEqual([false, 1]);

  expect(h.host.setSetting("MaxPersonalTamedDinos", "3")).toBe("");
  expect(mate(female.e)).toBe(RESULT_OK);
  expect(mate(male.e)).toBe(RESULT_OK);
  expect(until(h, () => h.host.breeding.pairCount === 1, 2)).toBe(true);
  expect(h.host.setSetting("MaxPersonalTamedDinos", "2")).toBe("");
  h.run(4000);
  expect([h.host.breeding.pairCount, h.host.breeding.laid, notices().length]).toEqual([0, 0, 2]);
});

test("an egg waits at the tribe limit and hatches when there is room", () => {
  const { h, ada, me, at } = camp({ rules: { MaxPersonalTamedDinos: 1 } });
  const parent = creature(h, "dodo", { x: at.x + 1, z: at.z + 3 });
  expect(h.host.taming.give(parent.rec, me, 1)).toBe(true);
  const egg = h.host.records.create(h.reg.breedEgg[parent.rec.kind]!);
  egg.team = me.team;
  egg.genome = parent.rec.genome;
  egg.x = at.x;
  egg.y = at.y;
  egg.z = at.z + 2;
  egg.egg = { species: parent.rec.kind, span: 1, hatchAt: 1, carrier: 0 };
  h.host.death.place(egg);
  h.host.breeding.setDown(egg);
  const notices = () => ada.log.filter((line) => line.channel === TEXT_NOTICE && line.text === "Your tribe has 1 of 1 tamed creatures.");
  h.run(200);
  expect([h.host.breeding.hatched, h.host.records.byPid.has(egg.pid), notices().length]).toEqual([0, true, 1]);
  expect(h.say(ada, "hatch all")).toEqual(["0 hatched. Your tribe has 1 of 1 tamed creatures."]);
  expect(h.host.setSetting("MaxPersonalTamedDinos", "2")).toBe("");
  h.world.tick = egg.egg.hatchAt - 1;
  h.run(200);
  expect([h.host.breeding.hatched, h.host.records.byPid.has(egg.pid)]).toEqual([1, false]);

  const young = [...h.host.records.byPid.values()].find((rec) => rec.grown !== 0)!;
  expect(h.host.setSetting("MaxPersonalTamedDinos", "1")).toBe("");
  expect(h.host.breeding.claim(h.client(ada)!, young)).toBe(RESULT_FULL);
  h.run(150);
  expect([young.team, notices().length]).toEqual([0, 2]);
  expect(h.host.setSetting("MaxPersonalTamedDinos", "2")).toBe("");
  expect(h.host.breeding.claim(h.client(ada)!, young)).toBe(RESULT_OK);
  expect(h.host.taming.count(me.team).ours).toBe(2);

  const unborn = h.host.records.create(parent.rec.kind);
  unborn.genome = parent.rec.genome;
  const due = h.world.tick + 120 * TICK_RATE;
  unborn.egg = { species: parent.rec.kind, span: 120 * TICK_RATE, hatchAt: due, carrier: parent.rec.pid };
  expect(h.say(ada, "hatch all")).toEqual(["0 hatched. Your tribe has 2 of 2 tamed creatures."]);
  expect(unborn.egg.hatchAt).toBe(due);
  expect(h.host.setSetting("MaxPersonalTamedDinos", "3")).toBe("");
  expect(h.say(ada, "hatch all")).toEqual(["1 hatched"]);
  h.host.shutdown();
});
