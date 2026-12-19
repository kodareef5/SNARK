import { BitWriter } from "../../shared/net/codec.ts";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App } from "../../client/core/app.ts";
import { RemoteSample, type ClientSession } from "../../client/core/session.ts";
import { KEY_PROMPT } from "../../client/core/ui/hud.ts";
import { KEY_NAME_TITLE, type NamePrompt } from "../../client/core/ui/tame.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { corePackBytes } from "../fixtures/pack.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { DEV_CONFIG } from "../../server/main.ts";
import { loadConfigFolder } from "../../server/settings/config.ts";
import type { Rules } from "../../server/settings/rules.ts";
import { mateReadyAt } from "../../server/breeding.ts";
import { IMPRINT } from "../../server/imprint.ts";
import type { EntityRecord } from "../../server/records.ts";
import { compileContent, type Registry } from "../../shared/content/registry.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { BOX_OPEN, BOX_SELF, CMD_CLOSE, CMD_FEED, CMD_MOVE, CMD_OPEN, CMD_ORDER, ORDER_ALL, ORDER_FOLLOW, ORDER_MATE, ORDER_STANCE, ORDER_STAY, ORDER_UNMATE, RESULT_DENIED, RESULT_INVALID, RESULT_NOT_YOURS, RESULT_OK } from "../../shared/net/protocol.ts";
import { CARE_SECONDS, MATE_TICKS, WANT_CUDDLE, WANT_FOOD, WANT_NONE, WANT_WALK, growthStep, youngHunger, youngScale, youngShare } from "../../shared/sim/breeding.ts";
import { BTN_USE, MF_ROOTED, stanceEye } from "../../shared/sim/character.ts";
import { F_PROP } from "../../shared/sim/entities.ts";
import { STAT_COUNT } from "../../shared/sim/genome.ts";
import { GAME_HOUR_TICKS } from "../../shared/sim/lazy.ts";
import { V_FOOD, V_HEALTH, V_TORPOR } from "../../shared/sim/vitals.ts";
import { MIND_WANDER } from "../../server/behavior.ts";
import { STAT_FOOD, STAT_HEALTH, statOf } from "../../server/survival.ts";
import { flatGround } from "../fixtures/arena.ts";
import { Harness } from "../fixtures/net.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const id = (name: string): number => reg.index.get(`core:${name}`)!;

/** Ada and Bob with cheats on level ground, five metres apart. */
function pen(host: { dbPath?: string; config?: Rules } = {}, registry: Registry = reg) {
  const h = new Harness({}, 1, 60, { dev: true, ...host }, registry);
  const ada = h.join("ada");
  const bob = h.join("bob");
  h.run(500);
  const g = flatGround(h, 60, 30);
  const at = { x: g.x + 20, z: g.z + 8, y: g.y };
  for (const [s, dx] of [[ada, 0], [bob, -5]] as const) {
    h.say(s, "enablecheats");
    h.say(s, `tp ${(at.x + dx).toFixed(3)} ${at.z.toFixed(3)}`);
  }
  const me = h.host.records.byPid.get(h.client(ada)!.pid)!;
  return { h, ada, bob, at, me };
}

function tame(h: Harness, owner: EntityRecord, species: string, x: number, z: number, female: boolean, level = 10): { e: number; rec: EntityRecord } {
  const e = h.host.spawnCreature(`core:${species}`, x, z, level);
  expect(e).toBeGreaterThanOrEqual(0);
  const rec = h.host.records.byPid.get(h.world.ents.pid[e]!)!;
  rec.genome!.female = female;
  h.host.taming.give(rec, owner, 1);
  return { e, rec };
}

/** Returns the command's result code, or -1 if none came. */
function order(h: Harness, s: ClientSession, e: number, what: number): number {
  let code = -1;
  s.onResult = (seq, c) => void (seq !== 0 && (code = c));
  s.command(CMD_ORDER, (w: BitWriter) => (w.u32(e >>> 0), w.u8(what)));
  h.run(150);
  return code;
}

/** Looks at entity `e` at the fraction `up` of its height and presses the use button. Returns the code of a result with no sequence number, or -1. */
function press(h: Harness, s: ClientSession, e: number, up = 0.5): number {
  const ents = h.world.ents;
  const me = h.ent(s);
  const pilot = h.pilots[h.sessions.indexOf(s)]!;
  const eye = ents.y[me]! + stanceEye(h.reg.move[ents.kind[me]!]!, 0);
  const [dx, dz] = [ents.x[e]! - ents.x[me]!, ents.z[e]! - ents.z[me]!];
  pilot.yaw = Math.atan2(dx, dz);
  pilot.pitch = Math.atan2(ents.y[e]! + h.reg.bodyHeight[ents.kind[e]!]! * up - eye, Math.hypot(dx, dz));
  h.run(150);
  let told = -1;
  s.onResult = (seq, c) => void (seq === 0 && (told = c));
  pilot.buttons = BTN_USE;
  h.run(100);
  pilot.buttons = 0;
  h.run(200);
  return told;
}

const eggs = (h: Harness): EntityRecord[] => [...h.host.records.byPid.values()].filter((r) => r.egg !== null);
const young = (h: Harness): EntityRecord[] => [...h.host.records.byPid.values()].filter((r) => r.grown !== 0);

test("a female and a male of one tribe, both told they may, have an egg after half a minute together; it says when it will hatch, and she rests for most of a day or two", () => {
  const { h, ada, at, me } = pen();
  const ents = h.world.ents;
  const breeding = h.host.breeding;
  const f = tame(h, me, "parasaur", at.x - 2, at.z + 3, true);
  const m = tame(h, me, "parasaur", at.x + 2, at.z + 3, false, 25);
  ada.command(CMD_OPEN, (w: BitWriter) => w.u32(f.e));
  h.run(400);
  expect(ada.subject).toMatchObject({ owned: true, breeds: true, mating: false, female: true, stage: 3, maturity: 1, mate: 0, wait: 0 });
  expect(order(h, ada, f.e, ORDER_MATE)).toBe(RESULT_OK);
  h.run(2000);
  expect([f.rec.mating, m.rec.mating, breeding.pairCount]).toEqual([true, false, 0]);
  expect(order(h, ada, m.e, ORDER_MATE)).toBe(RESULT_OK);
  h.run(1100);
  expect([breeding.pairCount, breeding.begun, eggs(h).length]).toEqual([1, 1, 0]);
  const began = h.world.tick;
  // About a third of the way through mating.
  h.run(9000);
  expect(ada.subject!.mating).toBe(true);
  expect(ada.subject!.mate).toBeGreaterThan(0.25);
  expect(ada.subject!.mate).toBeLessThan(0.45);
  expect(eggs(h).length).toBe(0);
  h.run(22000);
  const laid = eggs(h);
  expect([breeding.mated, breeding.pairCount, laid.length >= 1 && laid.length <= 3, laid.length === breeding.laid]).toEqual([1, 0, true, true]);
  const egg = laid[0]!;
  const info = egg.egg!;
  expect(Math.abs(info.hatchAt - info.span - began - MATE_TICKS)).toBeLessThanOrEqual(TICK_RATE + 6);
  expect([egg.kind, egg.name, info.species, info.carrier, info.span]).toEqual([id("egg_parasaur"), "parasaur egg", id("parasaur"), 0, 5142 * TICK_RATE]);
  const ee = h.host.records.entOf.get(egg.pid)!;
  expect([(ents.flags[ee]! & F_PROP) !== 0, ents.span[ee], ents.grown[ee]]).toEqual([true, info.span, info.hatchAt]);
  const off = Math.hypot(egg.x - ents.x[f.e]!, egg.z - ents.z[f.e]!);
  expect([off > reg.bodyRadius[id("parasaur")]!, off < 2]).toEqual([true, true]);
  const g = egg.genome!;
  expect([g.mother, g.father]).toEqual([f.rec.pid, m.rec.pid]);
  for (let s = 0; s < STAT_COUNT; s++) {
    expect([f.rec.genome!.wild[s], m.rec.genome!.wild[s]]).toContain(g.wild[s]);
    expect(g.tamed[s]).toBe(0);
  }
  const rest = (mateReadyAt(f.rec) - (info.hatchAt - info.span)) / TICK_RATE / 3600;
  expect(rest).toBeGreaterThanOrEqual(18);
  expect(rest).toBeLessThan(48);
  expect(mateReadyAt(m.rec)).toBe(0);
  h.run(3000);
  expect([breeding.pairCount, breeding.begun]).toEqual([0, 1]);
  expect(ada.subject).toMatchObject({ mating: true, mate: 0 });
  expect(Math.abs(ada.subject!.wait - (mateReadyAt(f.rec) - h.world.tick) / TICK_RATE)).toBeLessThan(2);

  const seen = new RemoteSample();
  ada.sampleRemote(seen);
  const i = seen.kind.subarray(0, seen.count).indexOf(id("egg_parasaur"));
  expect([i >= 0, seen.name[i], seen.span[i], seen.grown[i]]).toEqual([true, "parasaur egg", info.span, info.hatchAt]);
  ada.command(CMD_CLOSE);
  h.run(200);
  // From the side of the egg away from the mother, so the look hits the egg and not her.
  const [ax, az] = [egg.x - ents.x[f.e]!, egg.z - ents.z[f.e]!];
  h.say(ada, `tp ${(egg.x + (ax / off) * 1.5).toFixed(3)} ${(egg.z + (az / off) * 1.5).toFixed(3)}`);
  expect([press(h, ada, ee, 0.5), h.host.containers.target(h.client(ada)!, 3.5)]).toEqual([-1, ee]);
  h.run(1000);
  expect([ada.open, h.client(ada)!.open, h.host.records.byPid.has(egg.pid), h.host.records.entOf.get(egg.pid)]).toEqual([null, 0, true, ee]);
  expect(h.host.items.audit()).toEqual([]);
});

test("no pair of two of one sex, of two tribes, too far apart, or with one that follows, is unconscious or overloaded; and a pair parted begins again from nothing", () => {
  const { h, ada, bob, at, me } = pen();
  const breeding = h.host.breeding;
  const survival = h.host.survival;
  const f = tame(h, me, "parasaur", at.x - 2, at.z + 3, true);
  const m = tame(h, me, "parasaur", at.x + 2, at.z + 3, false);
  // A willing male 12 m off is too far to pair.
  const far = tame(h, me, "parasaur", at.x - 2, at.z + 15, false);
  expect([order(h, ada, f.e, ORDER_MATE), order(h, ada, far.e, ORDER_MATE)]).toEqual([RESULT_OK, RESULT_OK]);
  h.run(2000);
  expect(breeding.pairCount).toBe(0);
  m.rec.genome!.female = true;
  expect(order(h, ada, m.e, ORDER_MATE)).toBe(RESULT_OK);
  h.run(2000);
  expect(breeding.pairCount).toBe(0);
  m.rec.genome!.female = false;
  h.run(1100);
  expect([breeding.pairCount, breeding.begun, breeding.parted]).toEqual([1, 1, 0]);

  let begun = 1;
  const parts = (what: string, spoil: () => void, mend: () => void): void => {
    spoil();
    h.run(1200);
    expect([what, breeding.pairCount, breeding.parted]).toEqual([what, 0, begun]);
    mend();
    h.run(1200);
    begun++;
    expect([what, breeding.pairCount, breeding.begun]).toEqual([what, 1, begun]);
  };
  parts("following", () => expect(order(h, ada, m.e, ORDER_FOLLOW)).toBe(RESULT_OK), () => expect(order(h, ada, m.e, ORDER_STAY)).toBe(RESULT_OK));
  parts("another tribe's", () => ((m.rec.team = 9999), h.host.refreshBody(m.rec)), () => ((m.rec.team = me.team), h.host.refreshBody(m.rec)));
  parts("unconscious", () => survival.add(f.rec, V_TORPOR, f.rec.vitals!.max[V_TORPOR]! / 1e6 + 1), () => survival.add(f.rec, V_TORPOR, -1e9));
  // 1,000 stone, 500 kg, is over 85% of his weight limit, which makes him too heavy to mate.
  const stone = id("stone");
  parts("overloaded", () => (h.host.items.mint(m.rec, stone, 1000), h.host.refreshBody(m.rec)), () => (h.host.items.burnItem(m.rec, stone, 1000), h.host.refreshBody(m.rec)));
  parts("unwilling", () => expect(order(h, ada, m.e, ORDER_UNMATE)).toBe(RESULT_OK), () => expect(order(h, ada, m.e, ORDER_MATE)).toBe(RESULT_OK));
  // Each parting reset the progress, so the egg comes 30 s after the last beginning, not the first.
  const last = h.world.tick;
  h.run(25000);
  expect(eggs(h).length).toBe(0);
  h.run(6500);
  expect([eggs(h).length >= 1, breeding.mated]).toEqual([true, 1]);
  expect(Math.abs(eggs(h)[0]!.egg!.hatchAt - eggs(h)[0]!.egg!.span - last - MATE_TICKS)).toBeLessThanOrEqual(TICK_RATE + 6);

  // ORDER_ALL (a whistle) cannot set mating, and a grazer does not breed.
  expect(order(h, bob, far.e, ORDER_UNMATE)).toBe(RESULT_NOT_YOURS);
  expect(order(h, ada, ORDER_ALL, ORDER_MATE)).toBe(RESULT_INVALID);
  const box = tame(h, me, "grazer", at.x + 6, at.z + 3, true);
  expect([order(h, ada, box.e, ORDER_MATE), box.rec.mating, far.rec.mating]).toEqual([RESULT_INVALID, false, true]);
});

test("an egg hatches and what hatches is grown on the ticks they were due, watched or not, across restarts; and it has eaten the same to the last millionth", () => {
  const dir = mkdtempSync(join(tmpdir(), "snark-breed-"));
  const dbPath = join(dir, "world.db");
  // At 500 times the hatch speed and 1000 times the growth speed, the egg takes about 10 s and growing up 95 s.
  const hatchTicks = Math.ceil((5142 * TICK_RATE) / 500);
  const growTicks = Math.ceil((95238 * TICK_RATE) / 1000);
  const raise = (away: boolean): { egg: number; grew: number; food: number; health: number; level: number; rest: number } => {
    let { h, ada, at, me } = pen(away ? { dbPath } : {});
    h.say(ada, "setting EggHatchSpeedMultiplier 500");
    h.say(ada, "setting BabyMatureSpeedMultiplier 1000");
    const f = tame(h, me, "parasaur", at.x - 2, at.z + 3, true);
    const m = tame(h, me, "parasaur", at.x + 2, at.z + 3, false);
    expect([order(h, ada, f.e, ORDER_MATE), order(h, ada, m.e, ORDER_MATE)]).toEqual([RESULT_OK, RESULT_OK]);
    h.run(1200);
    expect(h.host.breeding.pairCount).toBe(1);
    const restart = (): void => {
      h.host.shutdown();
      h = new Harness({}, 1, 60, { dev: true, dbPath, config: h.host.rules });
    };
    if (away) {
      // Ada leaves for good, so nobody is near for any of what follows.
      h.say(ada, `tp ${(at.x + 300).toFixed(3)} ${(at.z + 300).toFixed(3)}`);
    }
    h.run(32000);
    const egg = eggs(h)[0]!;
    const info = { ...egg.egg! };
    expect(info.span).toBe(hatchTicks);
    const mother = f.rec.pid;
    const rest = mateReadyAt(f.rec) - (info.hatchAt - info.span);
    if (away) {
      restart();
      const again = h.host.records.byPid.get(egg.pid)!;
      const ee = h.host.records.entOf.get(egg.pid)!;
      expect([again.egg, (h.world.ents.flags[ee]! & F_PROP) !== 0, h.world.ents.grown[ee]]).toEqual([info, true, info.hatchAt]);
      expect([h.host.records.byPid.get(mother)!.mating, mateReadyAt(h.host.records.byPid.get(mother)!)]).toEqual([true, (info.hatchAt - info.span) + rest]);
    }
    // grownAt is the tick on which setYoung clears the entity's young state.
    let grownAt = -1;
    const watch = (): void => {
      const ents = h.world.ents;
      const set = ents.setYoung.bind(ents);
      ents.setYoung = (i, born, grown) => {
        if (born === 0 && grown === 0 && ents.grown[i] !== 0) grownAt = h.world.tick;
        set(i, born, grown);
      };
    };
    watch();
    while (h.world.tick <= info.hatchAt + 5) h.run(500);
    const baby = young(h)[0]!;
    expect([eggs(h).length, young(h).length >= 1]).toEqual([0, true]);
    expect([baby.grown - baby.span, baby.span, baby.team, baby.kind]).toEqual([info.hatchAt, growTicks, 0, id("parasaur")]);
    if (away) {
      // The second restart comes about a third of the way through growing.
      h.run(30000);
      const before = { span: baby.span, grown: baby.grown, food: baby.vitals!.at(V_FOOD, h.world.tick), tick: h.world.tick };
      restart();
      watch();
      const again = h.host.records.byPid.get(baby.pid)!;
      expect({ span: again.span, grown: again.grown, food: again.vitals!.at(V_FOOD, h.world.tick), tick: h.world.tick }).toEqual(before);
      const e = h.host.records.entOf.get(baby.pid)!;
      expect([h.world.ents.span[e], h.world.ents.grown[e]]).toEqual([before.span, before.grown]);
    }
    const pid = baby.pid;
    const due = baby.grown;
    const now = (): EntityRecord => h.host.records.byPid.get(pid)!;
    while (h.world.tick <= due + 5) h.run(500);
    expect([now().span, now().grown, grownAt, h.host.breeding.grownUp >= 1]).toEqual([0, 0, due, true]);
    expect(h.host.items.audit()).toEqual([]);
    // Nobody fed it, so its food is what it hatched with less what it burned.
    const v = now().vitals!;
    const done = { egg: info.span, grew: grownAt - info.hatchAt, food: v.at(V_FOOD, due + 100), health: v.max[V_HEALTH]!, level: now().genome!.level, rest };
    h.host.shutdown();
    void ada;
    return done;
  };
  const watched = raise(false);
  const unwatched = raise(true);
  expect(watched).toEqual({ ...watched, egg: hatchTicks, grew: growTicks });
  expect(unwatched).toEqual(watched);
  rmSync(dir, { recursive: true, force: true });
});

artTest("what hatches is nobody's and helpless until someone takes it; then it is theirs, small, hungry and weak, eats what it is given, and is no mount, no mate and nothing to tame until it is grown", () => {
  const { h, ada, bob, at, me } = pen();
  const ents = h.world.ents;
  const breeding = h.host.breeding;
  const survival = h.host.survival;
  const mind = h.host.creatures.mind;
  // At 1000 times the growth speed, growing up takes 95 s.
  h.say(ada, "setting BabyMatureSpeedMultiplier 1000");
  h.say(bob, `tp ${(at.x + 200).toFixed(3)} ${(at.z + 200).toFixed(3)}`);
  const f = tame(h, me, "parasaur", at.x - 2, at.z + 3, true);
  const m = tame(h, me, "parasaur", at.x + 2, at.z + 3, false);
  expect([order(h, ada, f.e, ORDER_MATE), order(h, ada, m.e, ORDER_MATE)]).toEqual([RESULT_OK, RESULT_OK]);
  h.run(32500);
  const laid = eggs(h);
  expect(laid.length).toBeGreaterThanOrEqual(1);
  // The hatch cheat acts on the egg Ada looks at.
  const first = laid[0]!;
  const ee = h.host.records.entOf.get(first.pid)!;
  const off = Math.hypot(first.x - ents.x[f.e]!, first.z - ents.z[f.e]!);
  h.say(ada, `tp ${(first.x + ((first.x - ents.x[f.e]!) / off) * 1.5).toFixed(3)} ${(first.z + ((first.z - ents.z[f.e]!) / off) * 1.5).toFixed(3)}`);
  press(h, ada, ee, 0.5);
  expect(h.say(ada, "hatch")).toEqual(["hatched"]);
  expect([h.host.records.byPid.has(first.pid), ents.resolve(ents.handleOf(ee)) === ee && ents.kind[ee] === id("egg_parasaur")]).toEqual([false, false]);
  const baby = young(h)[0]!;
  const e = h.host.records.entOf.get(baby.pid)!;
  // Any other eggs of the litter are removed, so there is one young.
  for (const other of eggs(h)) {
    const body = h.host.records.entOf.get(other.pid);
    if (body !== undefined) ents.destroy(body);
    h.host.records.delete(other.pid);
  }

  expect([baby.team, breeding.unclaimed(baby), baby.genome === first.genome, baby.span, ents.span[e], ents.grown[e], ents.team[e]]).toEqual([0, true, true, Math.ceil((95238 * TICK_RATE) / 1000), baby.span, baby.grown, 0]);
  const full = (stat: number): number => statOf(reg, baby, stat, 0);
  /** Health and food limits and hunger follow its growth step: a tenth of an adult's limits at birth, and 510 times an adult's hunger. */
  const asItShouldBe = (): void => {
    const step = growthStep(baby.span, baby.grown, baby.vitals!.tick);
    expect(baby.vitals!.max[V_HEALTH]! / 1e6).toBeCloseTo(full(STAT_HEALTH) * youngShare(step), 3);
    expect(baby.vitals!.max[V_FOOD]! / 1e6).toBeCloseTo(full(STAT_FOOD) * youngShare(step), 3);
    expect(baby.vitals!.rate[V_FOOD]).toBe(-Math.round((0.27 * 1e6 * youngHunger(step)) / GAME_HOUR_TICKS));
  };
  asItShouldBe();
  expect(growthStep(baby.span, baby.grown, h.world.tick)).toBeLessThan(10);
  const stages = new Set<number>([breeding.subject(baby).stage]);

  // At a quarter of adult size, a ray at 1.6 m passes over it and a ray at 0.4 m hits it.
  // Each ray comes level from 4 m off on the side given and ends just past the body's middle. It ignores Ada.
  const cast = (who: number, up: number, ux: number, uz: number, reach = 4.5): number => h.host.combat.castBodies(h.ent(ada), ents.x[who]! + ux * 4, ents.y[who]! + up, ents.z[who]! + uz * 4, -ux, 0, -uz, reach);
  const [ux, uz] = [(first.x - ents.x[f.e]!) / off, (first.z - ents.z[f.e]!) / off];
  expect(cast(m.e, 1.6, 1, 0)).toBe(m.e);
  // The high ray continues past the hatchling to the middle of its mother.
  expect(cast(e, 1.6, ux, uz, 4 + off)).toBe(f.e);
  expect(cast(e, 0.4, ux, uz)).toBe(e);
  expect(youngScale(reg.birthScale[baby.kind]!, baby.span, baby.grown, h.world.tick)).toBeLessThan(0.35);
  // Clients get span and grown, the two numbers they scale the drawn body by.
  const seen = new RemoteSample();
  ada.sampleRemote(seen);
  const i = seen.id.subarray(0, seen.count).indexOf(e);
  expect([i >= 0, seen.span[i], seen.grown[i], seen.team[i]]).toEqual([true, baby.span, baby.grown, 0]);

  // Provoked, it does not move. An aggressive tame (stance 2) does not attack it. Knocked out, it cannot be tamed.
  const [x0, z0] = [ents.x[e]!, ents.z[e]!];
  h.host.creatures.provoke(e, at.x, at.z, h.ent(ada));
  expect(order(h, ada, m.e, ORDER_STANCE + 2)).toBe(RESULT_OK);
  h.run(2500);
  expect([ents.x[e], ents.z[e], mind.mind[e], mind.move[e], mind.targetOf(m.e)]).toEqual([x0, z0, MIND_WANDER, 0, -1]);
  expect(order(h, ada, m.e, ORDER_STANCE + 1)).toBe(RESULT_OK);
  survival.add(baby, V_TORPOR, baby.vitals!.max[V_TORPOR]! / 1e6 + 1);
  h.run(200);
  expect([baby.out, baby.tame]).toEqual([true, null]);
  survival.add(baby, V_TORPOR, -1e9);
  h.run(200);
  expect(baby.out).toBe(false);

  // The use button claims it for Ada's tribe. She still stands on the side away from its mother, so her look hits it.
  const had = ada.tamed.length;
  expect(press(h, ada, e, 0.08)).toBe(-1);
  expect([baby.team, ents.team[e], breeding.claimed, breeding.unclaimed(baby), ada.tamed.length - had, ada.tamed.at(-1)]).toEqual([me.team, me.team, 1, false, 1, { handle: ents.handleOf(e), kind: id("parasaur"), level: baby.genome!.level, te: 255 }]);
  expect(mind.owned.has(e)).toBe(true);
  // A second press opens it. It refuses a saddle and an order to mate.
  expect(press(h, ada, e, 0.08)).toBe(-1);
  expect(ada.open !== null).toBe(true);
  expect(ada.subject).toMatchObject({ owned: true, breeds: true, mating: false, female: baby.genome!.female });
  expect(ada.subject!.stage).toBeLessThan(3);
  expect(ada.subject!.maturity).toBeLessThan(0.5);
  let code = -1;
  ada.onResult = (seq, c) => void (seq !== 0 && (code = c));
  const put = (item: string, n: number, slot: number): void => {
    h.say(ada, `give ${item} ${n}`);
    const inv = ada.inventory!;
    ada.command(CMD_MOVE, (w: BitWriter) => (w.bits(BOX_SELF, 1), w.varint(inv.item.indexOf(id(item))), w.bits(BOX_OPEN, 1), w.varint(slot), w.u16(0), w.u16(id(item))));
    h.run(150);
  };
  put("saddle_parasaur", 1, 0);
  ada.command(CMD_FEED, (w: BitWriter) => (w.varint(0), w.u16(id("saddle_parasaur"))));
  h.run(150);
  expect([code, baby.saddle, h.host.riding.mount(h.client(ada)!, e) !== RESULT_OK]).toEqual([RESULT_DENIED, 0, true]);
  expect([order(h, ada, e, ORDER_MATE), baby.mating]).toEqual([RESULT_INVALID, false]);
  h.host.items.burnItem(baby, id("saddle_parasaur"), 1);

  // It carries a share of an adult's load. 300 stone roots it and not the adult.
  const stone = id("stone");
  h.host.items.mint(baby, stone, 300);
  h.host.items.mint(m.rec, stone, 300);
  h.host.refreshBody(baby);
  h.host.refreshBody(m.rec);
  expect([(ents.mflags[e]! & MF_ROOTED) !== 0, (ents.mflags[m.e]! & MF_ROOTED) !== 0]).toEqual([true, false]);
  h.host.items.burnItem(baby, stone, 300);
  h.host.items.burnItem(m.rec, stone, 300);
  h.host.refreshBody(baby);

  // With berries in its inventory it eats one when it is hungry enough, so it does not starve.
  put("berry", 60, 1);
  ada.command(CMD_CLOSE);
  h.run(200);
  const meals = h.host.taming.meals;
  h.say(bob, `tp ${(x0 + ux * 1.5 - uz * 1.2).toFixed(3)} ${(z0 + uz * 1.5 + ux * 1.2).toFixed(3)}`);
  press(h, bob, e, 0.08);
  expect([baby.team, bob.open, breeding.claimed]).toEqual([me.team, null, 1]);

  // Stages: baby (0), juvenile (1) from a tenth grown, adolescent (2) from half, grown (3).
  let checked = 0;
  while (baby.grown !== 0 && h.world.tick < baby.grown - 20) {
    h.run(4000);
    if (baby.grown === 0) break;
    stages.add(breeding.subject(baby).stage);
    asItShouldBe();
    checked++;
  }
  expect([[...stages].sort(), checked > 10]).toEqual([[0, 1, 2], true]);
  expect(h.host.taming.meals - meals).toBeGreaterThanOrEqual(2);
  expect(survival.value(baby, V_FOOD)).toBeGreaterThan(0);
  h.run(3000);
  expect([baby.span, baby.grown, ents.span[e], ents.grown[e], breeding.grownUp, breeding.subject(baby).stage]).toEqual([0, 0, 0, 0, 1, 3]);
  expect(baby.vitals!.max[V_HEALTH]! / 1e6).toBeCloseTo(full(STAT_HEALTH), 3);
  expect(baby.vitals!.max[V_FOOD]! / 1e6).toBeCloseTo(full(STAT_FOOD), 3);
  expect(baby.vitals!.rate[V_FOOD]).toBe(-Math.round((0.27 * 1e6) / GAME_HOUR_TICKS));
  expect(cast(e, 1.6, ux, uz)).toBe(e);
  expect([order(h, ada, e, ORDER_MATE), baby.mating]).toEqual([RESULT_OK, true]);
  expect(h.host.items.audit()).toEqual([]);
});

test("a young one wants a cuddle, a food or a walk from its claimer; each met adds its share of imprinting, a want missed past its grace loses it, and a restart keeps both on time", () => {
  const dir = mkdtempSync(join(tmpdir(), "snark-imprint-"));
  const dbPath = join(dir, "world.db");
  let { h, ada, bob, at, me } = pen({ dbPath });
  h.say(ada, "tribe create Lagoon");
  // It grows up in 9524 ticks and wants care every 2160, so it wants care 4 times, a quarter each. A missed want's grace is
  // 2700 ticks for now, and then it loses a hundredth every 9.
  for (const [name, value] of [["BabyMatureSpeedMultiplier", "300"], ["BabyCuddleIntervalMultiplier", "0.0025"], ["BabyCuddleGracePeriodMultiplier", "10"], ["BabyCuddleLoseImprintQualitySpeedMultiplier", "10"]]) expect(h.host.setSetting(name!, value!)).toBe("");
  h.say(ada, `tp ${at.x.toFixed(3)} ${(at.z + 1).toFixed(3)}`);
  h.say(bob, `tp ${(at.x - 1.5).toFixed(3)} ${(at.z + 2).toFixed(3)}`);
  const e = h.host.spawnCreature("core:parasaur", at.x, at.z + 3.5, 10);
  const rec = h.host.records.byPid.get(h.world.ents.pid[e]!)!;
  h.host.creatures.mind.stay(e, 0xffffffff);
  h.host.breeding.newborn(rec, e);
  const imprint = h.host.breeding.imprint;
  const born = rec.grown - rec.span;
  expect([rec.span, imprint.interval(), imprint.share(rec)]).toEqual([9524, 2160, 0.25]);

  // Claimed, it is imprinted on Ada, and its first want comes one interval after its birth.
  expect(press(h, ada, e, 0.08)).toBe(-1);
  const care = rec.part(IMPRINT)!;
  expect([rec.team, care.by, care.quality, care.wantAt, care.want !== WANT_NONE]).toEqual([me.team, me.pid, 0, born + 2160, true]);
  // Before it is due the use key opens it, and its sheet says who it is imprinted on and when it wants what.
  press(h, ada, e, 0.08);
  expect(ada.subject).toMatchObject({ imprint: 0, imprinter: "ada", want: care.want, careAt: care.wantAt, late: false });
  ada.command(CMD_CLOSE);
  const health = (): number => statOf(h.world.reg, rec, STAT_HEALTH, 0);
  const before = health();

  // A cuddle: Bob, of another tribe, cannot give it, and Ada can.
  care.want = WANT_CUDDLE;
  expect(h.say(ada, "carenow")).toEqual(["it wants a cuddle now"]);
  press(h, bob, e, 0.08);
  expect(care.quality).toBe(0);
  press(h, ada, e, 0.08);
  expect([care.quality, imprint.cared, care.wantAt - h.world.tick > 2000]).toEqual([0.25, 1, true]);
  expect(health()).toBeGreaterThan(before);
  expect(rec.vitals!.max[V_HEALTH]! / 1e6).toBeCloseTo(health() * youngShare(growthStep(rec.span, rec.grown, rec.vitals!.tick)), 3);

  // A food: Ada needs one berry in her inventory, and it is eaten.
  care.want = WANT_FOOD;
  care.food = id("berry");
  expect(h.say(ada, "carenow")).toEqual(["it wants berry now"]);
  press(h, ada, e, 0.08);
  ada.command(CMD_CLOSE);
  expect(care.quality).toBe(0.25);
  h.say(ada, "give berry 2");
  press(h, ada, e, 0.08);
  expect([care.quality, h.host.items.inv(me).total(id("berry"))]).toEqual([0.5, 1]);

  // A walk: 50 m with it following her. Part of the way does not meet it, and the press opens it instead; the rest is put
  // by hand, as a young one is slow.
  care.want = WANT_WALK;
  expect(h.say(ada, "carenow")).toEqual(["it wants a walk of 50 m behind you now"]);
  expect(order(h, ada, e, ORDER_FOLLOW)).toBe(RESULT_OK);
  const pilot = h.pilots[0]!;
  [pilot.yaw, pilot.moveZ] = [Math.PI / 2, 127];
  h.run(5000);
  pilot.moveZ = 0;
  expect(care.walked).toBeGreaterThan(5);
  expect(imprint.shown(rec).walked).toBe(care.walked / 50);
  expect(order(h, ada, e, ORDER_STAY)).toBe(RESULT_OK);
  // Ada and Bob stand either side of it.
  const ents = h.world.ents;
  h.say(ada, `tp ${(ents.x[e]! - 2).toFixed(3)} ${ents.z[e]!.toFixed(3)}`);
  h.say(bob, `tp ${(ents.x[e]! + 1.5).toFixed(3)} ${ents.z[e]!.toFixed(3)}`);
  press(h, ada, e, 0.08);
  expect([care.quality, ada.open !== null]).toEqual([0.5, true]);
  ada.command(CMD_CLOSE);
  care.walked = 50;
  // Bob, in her tribe now, may not give it, unless the server lets anyone. Each care then counts for 0.4 of its share.
  expect([h.say(ada, "tribe invite bob").length, h.say(bob, "tribe accept").length]).toEqual([1, 1]);
  expect(h.host.records.byPid.get(h.client(bob)!.pid)!.team).toBe(me.team);
  press(h, bob, e, 0.08);
  expect([care.quality, bob.open !== null]).toEqual([0.5, true]);
  bob.command(CMD_CLOSE);
  expect([h.host.setSetting("AllowAnyoneBabyImprintCuddle", "true"), h.host.setSetting("BabyImprintAmountMultiplier", "0.4")]).toEqual(["", ""]);
  press(h, bob, e, 0.08);
  expect([care.quality, care.by]).toEqual([0.6, me.pid]);
  expect(h.host.setSetting("AllowAnyoneBabyImprintCuddle", "false")).toBe("");

  // Missed: after a grace of 27 ticks it loses a hundredth every 9, and says so.
  expect(h.host.setSetting("BabyCuddleGracePeriodMultiplier", "0.1")).toBe("");
  const wanted = care.want;
  expect(imprint.dueNow(rec)).toEndWith(" now");
  const due = care.wantAt;
  h.run(2000);
  const lost = (tick: number): number => Math.max(0, Math.floor((tick - due - 27) / 9));
  expect(care.quality).toBeCloseTo(0.6 - 0.01 * lost(h.world.tick), 9);
  expect([imprint.shown(rec).late, imprint.lost]).toEqual([true, lost(h.world.tick)]);

  // A restart keeps its imprinting and its want where they were in time, and the loss goes on.
  const [had, left] = [care.quality, care.wantAt - h.world.tick];
  h.host.shutdown();
  h = new Harness({}, 1, 60, { dev: true, dbPath, config: h.host.rules });
  const again = h.host.records.byPid.get(rec.pid)!;
  const kept = again.part(IMPRINT)!;
  expect([kept.quality, kept.by, kept.want, kept.wantAt - h.world.tick]).toEqual([had, me.pid, wanted, left]);
  h.run(1000);
  expect(kept.quality).toBeLessThan(had - 0.02);
  expect(h.host.breeding.imprint.shown(again).late).toBe(true);
  // Grown, it wants nothing more and keeps its imprinting.
  expect(h.host.breeding.growNow(again)).toBe(true);
  const final = kept.quality;
  expect([again.grown, kept.want, kept.wantAt, kept.quality, h.host.breeding.imprint.shown(again).late]).toEqual([0, WANT_NONE, 0, final, false]);
  h.run(1000);
  expect(kept.quality).toBe(final);
  h.host.shutdown();
  rmSync(dir, { recursive: true, force: true });
});

/** Core content, but a parasaur bears live young: no egg, 10 minutes carried and 50 growing. */
function liveRegistry(): Registry {
  const { registry, errors } = compileContent(CORE_CONTENT.map((d) => (d.type === "species" && d.id === "core:parasaur" ? { ...d, breeds: { incubate: 600, mature: 3000 } } : d)));
  if (!registry) throw new Error(errors.join("\n"));
  return registry;
}

test("a species that bears its young alive goes the same way with no egg: carried, born where the mother then stands, and lost with her", () => {
  const dir = mkdtempSync(join(tmpdir(), "snark-bear-"));
  const dbPath = join(dir, "world.db");
  const live = liveRegistry();
  const parasaur = live.index.get("core:parasaur")!;
  let { h, ada, at, me } = pen({ dbPath }, live);
  // At 100 times the speed, the young are carried for 6 s.
  h.say(ada, "setting EggHatchSpeedMultiplier 100");
  const a = tame(h, me, "parasaur", at.x - 3, at.z + 3, true);
  const b = tame(h, me, "parasaur", at.x + 3, at.z + 3, true);
  const m = tame(h, me, "parasaur", at.x, at.z + 6, false);
  for (const c of [a, b, m]) expect(order(h, ada, c.e, ORDER_MATE)).toBe(RESULT_OK);
  h.run(1200);
  // One male pairs with both females at once.
  expect(h.host.breeding.pairCount).toBe(2);
  h.run(31000);
  const carried = eggs(h);
  const ofA = carried.filter((r) => r.egg!.carrier === a.rec.pid);
  const ofB = carried.filter((r) => r.egg!.carrier === b.rec.pid);
  expect([h.host.breeding.mated, ofA.length >= 1, ofB.length >= 1, ofA.length + ofB.length === carried.length]).toEqual([2, true, true, true]);
  // A carried young has no entity, and its record's kind is the species, not an egg.
  for (const r of carried) expect([r.kind, h.host.records.entOf.get(r.pid), r.egg!.span]).toEqual([parasaur, undefined, (600 * TICK_RATE) / 100]);
  const bodies = (): number => {
    let n = 0;
    for (let i = 0; i < h.world.ents.cap; i++) if ((h.world.ents.flags[i]! & 1) !== 0 && h.world.ents.kind[i] === parasaur) n++;
    return n;
  };
  expect(bodies()).toBe(3);
  const [pa, pb] = [a.rec.pid, b.rec.pid];
  const due = carried[0]!.egg!.hatchAt;
  h.host.shutdown();
  // Restarted on the same rules. Other rules would change how long the young are carried.
  h = new Harness({}, 1, 60, { dev: true, dbPath, config: h.host.rules }, live);
  expect([eggs(h).length, bodies(), young(h).length]).toEqual([carried.length, 3, 0]);
  h.host.survival.add(h.host.records.byPid.get(pb)!, V_HEALTH, -1e9);
  expect(h.host.records.byPid.has(pb)).toBe(false);
  while (h.world.tick <= due + 5) h.run(500);
  const born = young(h);
  const mother = h.host.records.byPid.get(pa)!;
  const me2 = h.host.records.entOf.get(pa)!;
  expect([born.length, eggs(h).length, h.host.breeding.hatched]).toEqual([ofA.length, 0, ofA.length]);
  for (const r of born) {
    expect([r.grown - r.span, r.team, r.kind, r.genome!.mother, r.span]).toEqual([due, 0, parasaur, mother.pid, 3000 * TICK_RATE]);
    expect([r.x, r.z]).toEqual([h.world.ents.x[me2]!, h.world.ents.z[me2]!]);
  }
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
  rmSync(dir, { recursive: true, force: true });
  void me;
});

test("a development server reads a folder of its own, with taming, hatching and growing up turned up so that raising a creature takes minutes; the folder is the truth at every start; and the cheats hurry the rest", () => {
  const dir = mkdtempSync(join(tmpdir(), "snark-dev-"));
  const dbPath = join(dir, "world.db");
  const dev = loadConfigFolder(DEV_CONFIG);
  expect([dev.report.unknown, dev.report.refused, dev.report.waiting]).toEqual([[], [], []]);
  const applied = dev.report.applied.map(a => a.row.name);
  for (const setting of ["TamingSpeedMultiplier", "EggHatchSpeedMultiplier", "BabyMatureSpeedMultiplier", "MatingIntervalMultiplier", "BabyCuddleIntervalMultiplier"]) {
    expect(applied).toContain(setting);
  }
  let { h, ada, at, me } = pen({ dbPath, config: dev.rules });
  const rules = h.host.rules;
  expect([rules.num("TamingSpeedMultiplier"), rules.num("EggHatchSpeedMultiplier"), rules.num("BabyMatureSpeedMultiplier"), rules.num("MatingIntervalMultiplier"), rules.num("BabyCuddleIntervalMultiplier"), rules.on("ShowFloatingDamageText"), rules.on("AlwaysAllowStructurePickup")]).toEqual([10, 50, 300, 0.002, 0.002, true, true]);
  // At these rates a parasaur egg takes under 2 minutes and the young about 5. At 1x they take an hour and a half and more than a day.
  const [egg, grow] = [reg.incubateTicks[id("parasaur")]! / TICK_RATE, reg.matureTicks[id("parasaur")]! / TICK_RATE];
  expect([egg / rules.num("EggHatchSpeedMultiplier") < 120, grow / rules.num("BabyMatureSpeedMultiplier") < 360, egg > 5000, grow > 90000]).toEqual([true, true, true, true]);
  // The young parasaur wants care five times as it grows.
  expect(Math.floor(grow / rules.num("BabyMatureSpeedMultiplier") / (CARE_SECONDS * rules.num("BabyCuddleIntervalMultiplier")))).toBe(5);
  h.say(ada, "setting EggHatchSpeedMultiplier 7");
  expect(h.host.rules.num("EggHatchSpeedMultiplier")).toBe(7);
  h.host.shutdown();
  h = new Harness({}, 1, 60, { dev: true, dbPath, config: loadConfigFolder(DEV_CONFIG).rules });
  expect([h.host.rules.num("EggHatchSpeedMultiplier"), h.host.rules.num("BabyMatureSpeedMultiplier")]).toEqual([50, 300]);
  h.host.shutdown();
  rmSync(dir, { recursive: true, force: true });

  ({ h, ada, at, me } = pen());
  h.host.spawnCreature("core:parasaur", at.x, at.z + 4, 7);
  h.pilots[0]!.yaw = 0;
  h.run(300);
  expect(h.say(ada, "forcetame")).toEqual(["tamed core:parasaur level 7"]);
  expect(h.say(ada, "forcetame")).toEqual(["it is yours already"]);
  const mine = [...h.host.records.byPid.values()].filter((r) => r.kind === id("parasaur") && r.team === me.team);
  expect(mine.length).toBe(1);
  // Made young by hand, to try the grow cheat.
  const rec = mine[0]!;
  rec.span = 100000;
  rec.grown = h.world.tick + 100000;
  h.host.refreshBody(rec);
  expect(rec.vitals!.max[V_HEALTH]! / 1e6).toBeCloseTo(statOf(reg, rec, STAT_HEALTH, 0) * 0.1, 3);
  expect([h.say(ada, "grow"), rec.grown, h.say(ada, "grow"), h.say(ada, "hatch"), h.say(ada, "hatch all")]).toEqual([["grown"], 0, ["nothing young there"], ["no egg there"], ["0 hatched"]]);
  expect(rec.vitals!.max[V_HEALTH]! / 1e6).toBeCloseTo(statOf(reg, rec, STAT_HEALTH, 0), 3);
});

test("a whole client, looking at an egg, is told when it will hatch and takes it up with the use key; set down, it hatches, and looking at what hatched, that it is there to take; and taking it with the use key, is asked its name", () => {
  const h = new Harness({}, 1, 60, { dev: true });
  const app = new App(h.join("ada", { latencyMs: 20 }, { manual: true }), h.reg, parsePack(corePackBytes()));
  const run = (ms: number): void => h.run(ms, (now) => void app.frame(now, 1280, 720));
  const say = (line: string): void => (app.session.text(line), run(300));
  run(500);
  say("enablecheats");
  const g = flatGround(h, 60, 30);
  const at = { x: g.x + 20, z: g.z + 8 };
  say(`tp ${at.x.toFixed(3)} ${at.z.toFixed(3)}`);
  const me = h.host.records.byPid.get(h.client(app.session)!.pid)!;
  const f = tame(h, me, "parasaur", at.x - 2, at.z + 6, true);
  const m = tame(h, me, "parasaur", at.x + 2, at.z + 6, false);
  f.rec.mating = m.rec.mating = true;
  run(32500);
  // Clearing the list keeps the naming panel shut. It would capture the keyboard.
  app.session.tamed.length = 0;
  run(100);
  expect(app.ui.screen<NamePrompt>("naming").open).toBe(false);
  const egg = eggs(h)[0]!;
  const ents = h.world.ents;
  // Ada stands 1.5 m from the egg, on the side away from its mother, and looks down at it.
  const off = Math.hypot(egg.x - ents.x[f.e]!, egg.z - ents.z[f.e]!);
  const [ux, uz] = [(egg.x - ents.x[f.e]!) / off, (egg.z - ents.z[f.e]!) / off];
  say(`tp ${(egg.x + ux * 1.5).toFixed(3)} ${(egg.z + uz * 1.5).toFixed(3)}`);
  app.controls.yaw = Math.atan2(-ux, -uz);
  app.controls.pitch = Math.atan2(reg.bodyHeight[egg.kind]! / 2 - 1.62, 1.5);
  run(400);
  const left = Math.ceil((egg.egg!.hatchAt - h.world.tick) / TICK_RATE);
  expect(app.ui.frame.find(KEY_PROMPT)!.text).toBe(`E  take parasaur egg  ${Math.floor(left / 3600)}h ${Math.floor((left % 3600) / 60)}m to hatch`);
  app.key("KeyE", true);
  run(100);
  app.key("KeyE", false);
  run(300);
  // Taken up, it is a fertilised egg in her bag and no longer lies there; nothing was opened.
  const inv = h.host.items.inv(me);
  const slot = inv.item.indexOf(id("parasaur_egg_fertile"));
  expect([app.session.open, h.host.records.byPid.has(egg.pid), h.host.records.entOf.has(egg.pid), slot >= 0 && inv.refOf(slot) === egg.pid]).toEqual([null, true, false, true]);
  // Set down, it lies ahead of her, and the hatch cheat finds it.
  expect(h.host.eggs.put(me, slot, 0)).toBe(true);
  for (const other of eggs(h)) h.host.breeding.hatchNow(other);
  run(400);
  const baby = young(h).find((r) => r.x === egg.x && r.z === egg.z)!;
  const [bx, bz] = [baby.x - ents.x[h.ent(app.session)]!, baby.z - ents.z[h.ent(app.session)]!];
  app.controls.yaw = Math.atan2(bx, bz);
  app.controls.pitch = Math.atan2(0.25 - 1.62, Math.hypot(bx, bz));
  run(400);
  expect([baby.team, app.ui.frame.find(KEY_PROMPT)!.text]).toEqual([0, "E  take the young parasaur"]);
  app.key("KeyE", true);
  run(100);
  app.key("KeyE", false);
  run(400);
  expect([baby.team, app.ui.screen<NamePrompt>("naming").open, app.ui.frame.find(KEY_NAME_TITLE)!.text]).toEqual([me.team, true, `Yours: a young parasaur, level ${baby.genome!.level}`]);

  // Its want due, the prompt offers care only when she can give it: a food needs one in her bag. A hold of E opens
  // her creature's wheel either way, and the prompt says so.
  app.key("Escape", true);
  app.key("Escape", false);
  const care = baby.part(IMPRINT)!;
  [care.want, care.food] = [WANT_FOOD, id("berry")];
  say("carenow");
  run(400);
  expect(app.ui.frame.find(KEY_PROMPT)?.text ?? "").toBe("hold E  options");
  say("give berry 1");
  run(400);
  expect(app.ui.frame.find(KEY_PROMPT)!.text).toBe("E  care    hold E  options");
  app.key("KeyE", true);
  run(100);
  app.key("KeyE", false);
  run(400);
  expect(care.quality).toBeGreaterThan(0);
  expect(app.ui.frame.find(KEY_PROMPT)?.text ?? "").toBe("hold E  options");
});

test("two Tek Parasaurs hatch a Tek egg while an ordinary Parasaur cannot pair", () => {
  const { h, ada, at, me } = pen();
  try {
    h.say(ada, "setting EggHatchSpeedMultiplier 500");
    const female = tame(h, me, "tek_parasaur", at.x - 2, at.z + 3, true);
    const regular = tame(h, me, "parasaur", at.x + 2, at.z + 3, false);
    expect(order(h, ada, female.e, ORDER_MATE)).toBe(RESULT_OK);
    expect(order(h, ada, regular.e, ORDER_MATE)).toBe(RESULT_OK);
    h.run(2200);
    expect(h.host.breeding.pairCount).toBe(0);
    const male = tame(h, me, "tek_parasaur", at.x - 2, at.z + 6.5, false);
    expect(order(h, ada, male.e, ORDER_MATE)).toBe(RESULT_OK);
    h.run(33000);
    const laid = eggs(h);
    expect(laid.length).toBeGreaterThan(0);
    for (const rec of laid) {
      expect(rec.kind).toBe(id("egg_tek_parasaur"));
      expect(reg.propFertile[rec.kind]).toBe(id("tek_parasaur_egg_fertile"));
      expect(rec.egg!.species).toBe(id("tek_parasaur"));
      expect([rec.genome!.mother, rec.genome!.father]).toEqual([female.rec.pid, male.rec.pid]);
    }
    h.run(12000);
    expect(eggs(h)).toHaveLength(0);
    expect(young(h).map(r => r.kind)).toEqual(laid.map(() => id("tek_parasaur")));
  } finally {
    h.host.shutdown();
  }
});

test("a tame Dimetrodon warms eggs laid nearby once per clutch", () => {
  const { h, ada, at, me } = pen();
  try {
    const a = tame(h, me, "parasaur", at.x - 2, at.z + 3, true);
    const b = tame(h, me, "parasaur", at.x + 2, at.z + 3, false);
    tame(h, me, "dimetrodon", at.x, at.z + 5, true);
    expect(order(h, ada, a.e, ORDER_MATE)).toBe(RESULT_OK);
    expect(order(h, ada, b.e, ORDER_MATE)).toBe(RESULT_OK);
    h.run(33000);
    const egg = eggs(h)[0]!;
    expect(egg.egg!.span).toBe(Math.ceil(.75 * reg.incubateTicks[id("parasaur")]!));
  } finally { h.host.shutdown(); }
});
