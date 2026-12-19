import { expect, test } from "bun:test";
import { STANCE_AGGRESSIVE } from "../../server/behavior.ts";
import { AnimState, CUE_ROAR } from "../../shared/anim/pose.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { BitReader } from "../../shared/net/codec.ts";
import {
  CMD_ORDER, CMD_SENTRY, EVENT_SENTRY, ORDER_ATTACK, ORDER_FOLLOW, ORDER_MOVE, ORDER_STANCE, ORDER_STAY, ORDER_WANDER, RESULT_BUSY, RESULT_DENIED,
  RESULT_FAR, RESULT_INVALID, RESULT_NOT_YOURS, RESULT_OK, RESULT_STALE, S_EVENT, SENSED_SURVIVOR,
  SENSED_TAME, SENSED_WILD, SENTRY_OFF, SENTRY_TARGETS, SENTRY_TRIBES, SENTRY_WILD, TEXT_NOTICE,
} from "../../shared/net/protocol.ts";
import { sendSentryOrder } from "../../client/core/ui/sentry-order.ts";
import { readSentryScan, type SentryScan } from "../../shared/sim/sentry.ts";
import { V_FOOD, V_HEALTH, V_TORPOR } from "../../shared/sim/vitals.ts";
import { latLonText, latOf, lonOf } from "../../shared/world/coords.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { MARK_ALARM, MARK_THREAT } from "../../shared/world/tactical.ts";
import { flatMap } from "../fixtures/map.ts";
import { listener } from "../fixtures/module.ts";
import { camp, creature, id, pos, put, record, restart, ride, send, survivor, tame, until, type Camp } from "../kit/kit.ts";

function watch(h: Camp["h"], s: Camp["ada"], e: number, mode = SENTRY_TRIBES, gen = h.world.ents.gen[e]!) {
  return send(h, s, CMD_SENTRY, w => { w.u32(e); w.u16(gen); w.u8(mode); });
}

function scans(h: Camp["h"], s: Camp["ada"]): SentryScan[] {
  const end = h.ends[h.sessions.indexOf(s)]!, read = end.onMessage!, heard: SentryScan[] = [];
  end.onMessage = (channel, data) => {
    if (data[0] === S_EVENT && data[1] === EVENT_SENTRY) {
      const scan = readSentryScan(new BitReader(data.subarray(2)));
      if (!scan) throw new Error("The sentry sent a broken scan.");
      heard.push(scan);
    }
    read(channel, data);
  };
  return heard;
}

function notices(s: Camp["ada"]) {
  return s.log.filter(l => l.channel === TEXT_NOTICE && l.text.includes(" sees ")).map(l => l.text);
}

test("a sentry only reports hostile tames in range", () => {
  const { h, ada, at, me } = camp();
  try {
    const { e } = tame(h, ada, "parasaur");
    const bo = survivor(h, "bo", { at: { x: at.x + 50, z: at.z } });
    const friend = creature(h, "dodo", { x: at.x - 6, z: at.z });
    const enemy = creature(h, "dodo", { x: at.x + 31, z: at.z });
    h.host.taming.give(friend.rec, me, 1);
    h.host.taming.give(enemy.rec, record(h, bo), 1);
    const heard = scans(h, ada), leaked = scans(h, bo);
    expect(watch(h, ada, e)).toBe(RESULT_OK);
    h.run(600);
    expect(heard).toBeEmpty();
    h.world.ents.setPosition(enemy.e, at.x + 12, at.y + 40, at.z);
    h.run(600);
    expect(heard).toBeEmpty();
    h.world.ents.setPosition(enemy.e, at.x + 12, at.y, at.z);
    h.run(600);
    expect(heard[0]).toEqual({
      sentry: h.world.ents.handleOf(e), radius: 30, mode: SENTRY_TRIBES, tells: false,
      targets: [{ ...pos(h, enemy.e), kind: SENSED_TAME, species: 0, level: 0, name: "" }],
    });
    expect(leaked).toBeEmpty();
    expect(notices(bo)).toBeEmpty();
    h.world.trust.alliances.add(1, me.team);
    h.world.trust.alliances.add(1, enemy.rec.team);
    h.run(600);
    expect(heard.at(-1)!.targets).toBeEmpty();
  } finally { h.host.shutdown(); }
});

test("a solid wall does not hide a survivor from a sentry", () => {
  const { h, ada, at } = camp();
  try {
    const { e } = tame(h, ada, "parasaur");
    h.world.structs.add(id("wall"), at.x, 1.5, at.z + 6, 0, 0, 100);
    const bo = survivor(h, "bo", { at: { x: at.x, z: at.z + 12 } });
    const heard = scans(h, ada);
    expect(watch(h, ada, e)).toBe(RESULT_OK);
    h.run(600);
    expect(heard[0]!.targets[0]).toMatchObject({ ...pos(h, bo), kind: SENSED_SURVIVOR });
  } finally { h.host.shutdown(); }
});

test("wild mode adds only conscious grown hunters", () => {
  const { h, ada, at } = camp();
  try {
    const { e } = tame(h, ada, "tek_parasaur");
    creature(h, "dodo", { x: at.x + 7, z: at.z });
    const young = creature(h, "raptor", { x: at.x + 24, z: at.z });
    young.rec.span = 10000;
    young.rec.grown = h.world.tick + young.rec.span;
    h.world.ents.setYoung(young.e, young.rec.span, young.rec.grown);
    const asleep = creature(h, "raptor", { x: at.x, z: at.z + 24 });
    h.host.survival.add(asleep.rec, V_TORPOR, 10000);
    creature(h, "raptor", { x: at.x - 24, z: at.z }, 30);
    const heard = scans(h, ada);
    expect(watch(h, ada, e)).toBe(RESULT_OK);
    h.run(600);
    expect(heard).toBeEmpty();
    expect(watch(h, ada, e, SENTRY_WILD)).toBe(RESULT_OK);
    h.run(600);
    expect(heard[0]!.mode).toBe(SENTRY_WILD);
    expect(heard[0]!.targets).toHaveLength(1);
    expect(heard[0]!.targets[0]).toMatchObject({ kind: SENSED_WILD, species: id("raptor"), level: 30, name: "" });
    expect(notices(ada)[0]).toContain("a level 30 Raptor");
  } finally { h.host.shutdown(); }
});

test("a Tek Parasaur reaches half as far again and names survivors and tames", () => {
  const { h, ada, at } = camp();
  try {
    const plain = tame(h, ada, "parasaur", { at: { x: at.x - 3, z: at.z } });
    const tek = tame(h, ada, "tek_parasaur", { at: { x: at.x + 3, z: at.z } });
    const bo = survivor(h, "bo", { at: { x: at.x, z: at.z + 42 } });
    const bird = creature(h, "dodo", { x: at.x, z: at.z + 16 }, 8);
    h.host.taming.give(bird.rec, record(h, bo), 1);
    bird.rec.name = "Pip";
    const heard = scans(h, ada);
    expect(watch(h, ada, plain.e)).toBe(RESULT_OK);
    expect(watch(h, ada, tek.e)).toBe(RESULT_OK);
    h.run(600);
    const short = heard.find(s => !s.tells)!, long = heard.find(s => s.tells)!;
    expect(short.targets.map(t => t.name)).toEqual([""]);
    expect(long.radius).toBe(45);
    expect(long.targets.map(t => [t.kind, t.species, t.level, t.name])).toEqual([
      [SENSED_TAME, id("dodo"), 8, "Pip"], [SENSED_SURVIVOR, id("survivor"), 1, "bo"],
    ]);
    expect(notices(ada).some(line => line.includes("Pip") && line.includes("bo (survivor)"))).toBe(true);
  } finally { h.host.shutdown(); }
});

test("a tribe mate a kilometre away gets the notice and map marks alone", () => {
  const start = { x: 40, z: 40, yaw: 0, name: "Home" };
  const place = { map: writeMap(flatMap(17, { spawns: [start] })), at: () => start };
  const { h, ada, me, at } = camp({ place, tribe: "Herons" });
  try {
    const bo = survivor(h, "bo", { at: { x: at.x + 2, z: at.z }, tribe: "Herons" });
    put(h, bo, { x: at.x + 1000, z: at.z });
    const { e, rec } = tame(h, ada, "parasaur");
    rec.name = "Fern";
    const cy = survivor(h, "cy", { at: { x: at.x, z: at.z + 15 } });
    const bird = creature(h, "dodo", { x: at.x - 12, z: at.z });
    h.host.taming.give(bird.rec, record(h, cy), 1);
    const heard = scans(h, bo), marks = bo.tactical.marks;
    expect(watch(h, ada, e)).toBe(RESULT_OK);
    h.run(1650);
    const where = pos(h, e), dims = h.world.hf.dims;
    const line = `Fern sees 2 enemies near ${latLonText(latOf(dims, where.z), lonOf(dims, where.x)).replace(/\s+/g, " ")}.`;
    expect(notices(bo)).toEqual([line]);
    expect(notices(ada)).toEqual([line]);
    expect(heard).toBeEmpty();
    const kinds = Array.from(marks.kind.subarray(0, marks.count));
    expect(kinds.filter(k => k === MARK_THREAT)).toHaveLength(2);
    const alarm = kinds.indexOf(MARK_ALARM);
    expect(marks.x[alarm]).toBeCloseTo(where.x, 1);
    expect(marks.z[alarm]).toBeCloseTo(where.z, 1);
    expect(h.host.tribes.logOf(me.team).filter(l => l.text.includes(" sees ")).map(l => l.text)).toEqual([line]);
    expect(watch(h, ada, e, SENTRY_OFF)).toBe(RESULT_OK);
    h.world.tick += 3 * TICK_RATE;
    h.run(1100);
    expect(marks.kind.subarray(0, marks.count).includes(MARK_ALARM)).toBe(false);
    expect(marks.kind.subarray(0, marks.count).includes(MARK_THREAT)).toBe(false);
  } finally { h.host.shutdown(); }
});

test("a sentry honks again after four seconds and falls quiet after five", () => {
  const { h, ada, at, me } = camp({ tribe: "Herons" });
  try {
    const { e } = tame(h, ada, "parasaur");
    const bo = survivor(h, "bo", { at: { x: at.x + 12, z: at.z } });
    const heard = scans(h, ada), state = new AnimState();
    const honk = () => {
      state.unpackCue(h.world.ents.cue[e]!);
      expect(state.cue).toBe(CUE_ROAR);
      return state.cueStart;
    };
    expect(watch(h, ada, e)).toBe(RESULT_OK);
    expect(until(h, () => heard.length > 0, 1)).toBe(true);
    const first = honk();
    put(h, bo, { x: at.x + 60, z: at.z });
    h.world.tick += 3 * TICK_RATE;
    h.run(900);
    expect(honk()).toBe((first + 4 * TICK_RATE) & 255);
    expect(heard.at(-1)!.targets).toBeEmpty();
    h.run(1300);
    heard.length = 0;
    h.run(600);
    expect(heard).toBeEmpty();
    put(h, bo, { x: at.x + 12, z: at.z });
    h.run(600);
    expect(heard[0]!.targets).toHaveLength(1);
    expect(notices(ada)).toHaveLength(1);
    expect(watch(h, ada, e, SENTRY_OFF)).toBe(RESULT_OK);
    h.world.tick += 31 * TICK_RATE;
    expect(watch(h, ada, e)).toBe(RESULT_OK);
    h.run(600);
    expect(notices(ada)).toHaveLength(2);
    expect(h.host.tribes.logOf(me.team).filter(l => l.text.includes(" sees "))).toHaveLength(1);
    expect(h.host.setSetting("ParasaurSentryNoticeSeconds", "3")).toBe("");
    expect(h.host.setSetting("ParasaurSentryLogSeconds", "30")).toBe("");
    h.world.tick += 6 * TICK_RATE;
    h.run(600);
    expect(notices(ada)).toHaveLength(3);
    expect(h.host.tribes.logOf(me.team).filter(l => l.text.includes(" sees "))).toHaveLength(2);
  } finally { h.host.shutdown(); }
});

test("the watch speeds hunger and ends with one log line when food runs out", () => {
  const { h, ada, me } = camp({ tribe: "Herons", rules: { DinoCharacterFoodDrainMultiplier: 7 } });
  try {
    const { e, rec } = tame(h, ada, "parasaur");
    rec.name = "Fern";
    const food = () => h.host.survival.value(rec, V_FOOD);
    const drain = () => {
      const start = food(), tick = h.world.tick;
      h.run(400);
      return (start - food()) / (h.world.tick - tick);
    };
    const normal = drain();
    expect(normal).toBeGreaterThan(0);
    expect(watch(h, ada, e)).toBe(RESULT_OK);
    expect(drain()).toBeCloseTo(normal * 10, 6);
    expect(h.host.setSetting("ParasaurSentryFoodMultiplier", "4")).toBe("");
    h.run(1000 / TICK_RATE);
    expect(drain()).toBeCloseTo(normal * 4, 6);
    h.host.survival.add(rec, V_FOOD, normal * 8 - food());
    h.run(700);
    expect([food(), rec.sentry]).toEqual([0, SENTRY_OFF]);
    expect(h.host.tribes.logOf(me.team).filter(l => l.text === "Fern stopped watching: it is starving.")).toHaveLength(1);
    h.host.survival.add(rec, V_FOOD, 100);
    expect(drain()).toBeCloseTo(normal, 6);
  } finally { h.host.shutdown(); }
});

test("a watch survives a stay, and a follow order or a mount ends it", () => {
  const { h, ada, me } = camp();
  try {
    const { e, rec } = tame(h, ada, "parasaur", { saddled: true });
    const order = (what: number) => send(h, ada, CMD_ORDER, w => { w.u32(e); w.u8(what); });
    expect(order(ORDER_WANDER)).toBe(RESULT_OK);
    expect(watch(h, ada, e)).toBe(RESULT_OK);
    expect([rec.follow, rec.wander]).toEqual([0, false]);
    expect(order(ORDER_STAY)).toBe(RESULT_OK);
    expect(rec.sentry).not.toBe(SENTRY_OFF);
    expect(order(ORDER_FOLLOW)).toBe(RESULT_OK);
    expect([rec.sentry, rec.follow]).toEqual([SENTRY_OFF, me.pid]);
    expect(watch(h, ada, e)).toBe(RESULT_OK);
    expect(rec.follow).toBe(0);
    ride(h, ada, e);
    expect(rec.sentry).toBe(SENTRY_OFF);
    expect(watch(h, ada, e)).toBe(RESULT_BUSY);
  } finally { h.host.shutdown(); }
});

test("a sentry leaves its route and holds its ground until ordered to attack", () => {
  const { h, ada, at, me } = camp();
  try {
    const { e, rec } = tame(h, ada, "parasaur");
    const bo = survivor(h, "bo", { at: { x: at.x + 10, z: at.z } });
    const pin = h.host.pins.place(me.team, me.pid, at.x, at.z + 18, 0, true, "");
    const move = () => send(h, ada, CMD_ORDER, w => { w.u32(e); w.u8(ORDER_MOVE); w.varint(pin.id); });
    expect(watch(h, ada, e)).toBe(RESULT_OK);
    expect(move()).toBe(RESULT_OK);
    expect(rec.sentry).toBe(SENTRY_OFF);
    expect(h.host.courses.has(e)).toBe(true);
    expect(watch(h, ada, e)).toBe(RESULT_OK);
    expect(h.host.courses.has(e)).toBe(false);
    expect(send(h, ada, CMD_ORDER, w => { w.u32(e); w.u8(ORDER_STANCE + STANCE_AGGRESSIVE); })).toBe(RESULT_OK);
    h.run(200);
    const here = pos(h, e);
    h.host.creatures.provoke(e, at.x + 10, at.z, h.ent(bo));
    h.run(600);
    expect(pos(h, e)).toEqual(here);
    expect(h.host.creatures.mind.targetOf(e)).toBe(-1);
    expect(send(h, ada, CMD_ORDER, w => { w.u32(e); w.u8(ORDER_ATTACK); w.u32(h.ent(bo)); })).toBe(RESULT_OK);
    expect(rec.sentry).toBe(SENTRY_OFF);
    expect(h.host.creatures.mind.targetOf(e)).toBe(h.ent(bo));
    expect(h.host.creatures.mind.stance[e]).toBe(STANCE_AGGRESSIVE);
  } finally { h.host.shutdown(); }
});

test("a saved watch starts scanning again after a restart", () => {
  const { h, ada, at } = camp({ save: true });
  const { e, rec } = tame(h, ada, "parasaur");
  expect(watch(h, ada, e, SENTRY_WILD)).toBe(RESULT_OK);
  const next = restart(h);
  try {
    const heard = scans(next, survivor(next, "ada"));
    expect(next.host.records.byPid.get(rec.pid)!.sentry).toBe(SENTRY_WILD);
    creature(next, "raptor", { x: at.x + 24, z: at.z });
    next.run(600);
    expect(heard[0]!.targets[0]!.kind).toBe(SENSED_WILD);
  } finally { next.host.shutdown(); }
});

test("knockout, a change of tribe and death each end the watch", () => {
  const { h, ada, at } = camp();
  try {
    const { e, rec } = tame(h, ada, "parasaur");
    const bo = survivor(h, "bo", { at: { x: at.x + 2, z: at.z }, tribe: "Herons" });
    expect(watch(h, ada, e)).toBe(RESULT_OK);
    h.host.survival.add(rec, V_TORPOR, 10000);
    h.run(100);
    expect([rec.out, rec.sentry]).toEqual([true, SENTRY_OFF]);
    expect(watch(h, ada, e)).toBe(RESULT_DENIED);
    h.host.survival.add(rec, V_TORPOR, -10000);
    expect(watch(h, ada, e)).toBe(RESULT_OK);
    h.say(bo, "tribe invite ada");
    h.say(ada, "tribe accept");
    expect([rec.team, rec.sentry]).toEqual([record(h, bo).team, SENTRY_OFF]);
    expect(watch(h, ada, e)).toBe(RESULT_OK);
    h.host.survival.add(rec, V_HEALTH, -10000);
    h.run(100);
    expect(rec.sentry).toBe(SENTRY_OFF);
  } finally { h.host.shutdown(); }
});

test("the order checks reach, ownership, age, species, generation and mode", () => {
  const { h, ada, at } = camp();
  try {
    const { e, rec } = tame(h, ada, "parasaur");
    const bo = survivor(h, "bo", { at: { x: at.x + 2, z: at.z } });
    expect(watch(h, bo, e)).toBe(RESULT_NOT_YOURS);
    expect(watch(h, ada, e, SENTRY_TRIBES, h.world.ents.gen[e]! + 1)).toBe(RESULT_STALE);
    expect(watch(h, ada, e, 3)).toBe(RESULT_INVALID);
    put(h, ada, { x: at.x + 10, z: at.z });
    expect(watch(h, ada, e)).toBe(RESULT_FAR);
    put(h, ada, at);
    rec.span = 10000;
    rec.grown = h.world.tick + rec.span;
    h.world.ents.setYoung(e, rec.span, rec.grown);
    expect(watch(h, ada, e)).toBe(RESULT_DENIED);
    const dodo = tame(h, ada, "dodo", { at: { x: at.x - 3, z: at.z } });
    expect(watch(h, ada, dodo.e)).toBe(RESULT_INVALID);
    expect([rec.sentry, dodo.rec.sentry]).toEqual([SENTRY_OFF, SENTRY_OFF]);
  } finally { h.host.shutdown(); }
});

test("a module can refuse a watch and zero radius disables the order", () => {
  const { def, heard } = listener("orders", ["creature.order"]);
  const { h, ada } = camp({ host: { modules: [def] } });
  try {
    const { e, rec } = tame(h, ada, "parasaur");
    heard.each = event => { if (event.data.order === "sentry") event.refuse("No watch here."); };
    expect(watch(h, ada, e)).toBe(RESULT_DENIED);
    heard.each = null;
    expect(watch(h, ada, e)).toBe(RESULT_OK);
    expect(h.host.setSetting("ParasaurSentryRadius", "0")).toBe("");
    expect(watch(h, ada, e)).toBe(RESULT_DENIED);
    expect(rec.sentry).toBe(SENTRY_OFF);
  } finally { h.host.shutdown(); }
});

test("50 sentries keep the nearest hunters among 100 bodies over 60 ticks", () => {
  const { h, ada, me, at } = camp({ tribe: "Herons" });
  try {
    const { sentry, records, taming } = h.host;
    const posts = [], hunters = [];
    for (let i = 0; i < 50; i++) {
      const e = h.host.spawnCreature(i ? "core:parasaur" : "core:tek_parasaur", at.x + (i % 10 - 4.5) * 3, at.z - 3 - Math.floor(i / 10) * 3, 1);
      const rec = records.byPid.get(h.world.ents.pid[e]!)!;
      expect(taming.give(rec, me, 1)).toBe(true);
      sentry.start(rec, SENTRY_WILD);
      posts.push(e);
    }
    for (let i = 0; i < 100; i++) {
      const e = h.host.spawnCreature("core:raptor", at.x + (i % 10 - 4.5) * 2, at.z + 2 + Math.floor(i / 10) * 2, 1);
      expect(e).toBeGreaterThanOrEqual(0);
      hunters.push(pos(h, e));
    }
    const heard = scans(h, ada);
    const start = performance.now();
    for (let tick = 0; tick < 60; tick++) {
      h.world.tick++;
      sentry.step();
    }
    const elapsed = performance.now() - start;
    console.log(`50 sentries scanned 100 bodies over 60 ticks in ${elapsed.toFixed(2)} ms.`);
    expect(elapsed).toBeLessThan(500);
    h.net.advance(h.now + 100);
    expect(heard).toHaveLength(50 * 4);
    expect(new Set(heard.map(s => s.sentry)).size).toBe(50);
    const line = notices(ada).find(text => text.startsWith("Tek Parasaur"))!;
    expect(line).toContain("a level 1 Raptor, a level 1 Raptor, a level 1 Raptor");
    expect(line).toContain("more near ");
    expect(h.host.tribes.logOf(me.team).filter(l => l.text.includes(" sees "))).toHaveLength(1);
    const e = posts[0]!, first = heard.find(s => s.sentry === h.world.ents.handleOf(e))!;
    const here = pos(h, e);
    const distance = (p: typeof here) => Math.hypot(p.x - here.x, p.z - here.z);
    expect(first.targets.map(distance)).toEqual(hunters.map(distance).sort((a, b) => a - b).slice(0, SENTRY_TARGETS));
  } finally { h.host.shutdown(); }
});

test("the client's order starts a watch and its session keeps the scans", () => {
  const { h, ada, at, me } = camp();
  try {
    const { e, rec } = tame(h, ada, "parasaur");
    const bo = survivor(h, "bo", { at: { x: at.x + 50, z: at.z } });
    const enemy = creature(h, "dodo", { x: at.x + 12, z: at.z });
    h.host.taming.give(enemy.rec, record(h, bo), 1);
    sendSentryOrder(ada, e, h.world.ents.gen[e]!, 1 + SENTRY_OFF);
    h.run(600);
    expect(rec.sentry).toBe(SENTRY_TRIBES);
    expect(ada.scans.at(-1)?.targets.map(t => t.kind)).toEqual([SENSED_TAME]);
    expect(me.team).not.toBe(enemy.rec.team);
  } finally { h.host.shutdown(); }
});
