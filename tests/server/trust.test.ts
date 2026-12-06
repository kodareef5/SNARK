import { expect, test } from "bun:test";
import tekshield from "../../modules/tekshield.ts";
import { plansOf } from "../../client/core/plans.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { AIR_TRAILER_ART } from "../../content/vehicles/air-freight-art.ts";
import { BOARD_ID } from "../../content/vehicles/skateboard.ts";
import { STANCE_NEUTRAL, STANCE_YOURS } from "../../server/behavior.ts";
import { blocks } from "../../server/blocking.ts";
import { PAIR_TICKS } from "../../server/breeding.ts";
import { CreatureTraits } from "../../server/creature-traits.ts";
import { PART_HAIR } from "../../server/people/look.ts";
import { freePlace } from "../../server/place.ts";
import { XP_CRAFT } from "../../server/progression.ts";
import { Alliances, REL_ALLY, REL_NONE, REL_OTHER, REL_SAME } from "../../server/trust.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { STRUCT_UNITS } from "../../shared/coords.ts";
import { makeHandle } from "../../shared/ids.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { PLACE_PLAN, makePlaceRequest, writeJoin, writeNew, writeRest } from "../../shared/net/place.ts";
import { PLAN_NOT_YOURS, PLAN_OK, makePlanCommit, writePlanCommit } from "../../shared/net/plan.ts";
import { CHOOSE_DIED, CMD_BUILD_PREVIEW, CMD_NAME, CMD_OPEN, CMD_ORDER, CMD_PLACE, CMD_PLAN_CANCEL, CMD_PLAN_COMMIT, CMD_RESPAWN, CMD_STRUCT, ORDER_ATTACK, ORDER_MATE, ORDER_STAY, RESULT_DENIED, RESULT_ENEMY_NEAR, RESULT_FULL, RESULT_INVALID, RESULT_LOCKED, RESULT_NOT_YOURS, RESULT_OBSTRUCTED, RESULT_OK, RESULT_PIN, TEXT_ALLIANCE, TEXT_TRIBE } from "../../shared/net/protocol.ts";
import { AIR_ACTION } from "../../shared/sim/air-support.ts";
import { encodeBlueprint, makeBlueprint } from "../../shared/world/blueprint.ts";
import { frame, frameOf } from "../../shared/world/frame.ts";
import { pieceBook } from "../../shared/world/plan.ts";
import { MARK_MATE, MARK_TAME } from "../../shared/world/tactical.ts";
import { STRUCT_LIGHT } from "../../shared/world/upkeep.ts";
import { setDown, useDevice } from "../fixtures/device-kinds.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { house } from "../fixtures/house.ts";
import { WOOD, at as planPiece, grid, uploadParts } from "../fixtures/plans.ts";
import { SOUTH, join, set as wallPiece, slot, start } from "../fixtures/slots.ts";
import { takeTeleportBytes } from "../../client/core/teleport-load.ts";
import { TP_BEGIN, readTeleport, teleportMessage } from "../../shared/net/teleport.ts";
import { ACT_PUBLIC, destinations, goTo, pad, padCamp, panelOf, stand } from "../fixtures/teleport.ts";
import { fired, plant, turret, turretCamp } from "../fixtures/turrets.ts";
import { camp, creature, id, look, pos, record, restart, seen, send, survivor, type CampOptions, until, vehicle } from "../kit/kit.ts";

test("alliance limits apply to each new membership and zero lifts them", () => {
  const { h } = camp({ rules: { MaxTribesPerAlliance: 2, MaxAlliancesPerTribe: 1 } });
  try {
    const { alliances } = h.world.trust;
    expect(h.world.trust.sameOwner(0, 0)).toBe(true);
    expect(h.world.trust.mayUse(0, 0)).toBe(false);
    expect(alliances.add(1, 0)).toBe(false);
    expect(alliances.add(1, 10)).toBe(true);
    expect(alliances.add(1, 20)).toBe(true);
    expect(alliances.add(1, 20)).toBe(true);
    expect(alliances.add(1, 30)).toBe(false);
    expect(alliances.add(2, 20)).toBe(false);
    expect(h.host.setSetting("MaxTribesPerAlliance", "0")).toBe("");
    expect(alliances.add(1, 30)).toBe(true);
    expect(h.host.setSetting("MaxAlliancesPerTribe", "0")).toBe("");
    expect(alliances.add(2, 20)).toBe(true);
    expect(alliances.add(2, 40)).toBe(true);
    const relation = (a: number, b: number) => h.host.tribes.relation(a, b);
    expect([relation(10, 10), relation(20, 10), relation(10, 40), relation(0, 0)]).toEqual([REL_SAME, REL_ALLY, REL_OTHER, REL_NONE]);
    expect([...alliances.alliesOf(20)]).toEqual([10, 30, 40]);
    expect(alliances.remove(2, 20)).toBe(true);
    expect(relation(20, 40)).toBe(REL_OTHER);
    expect(relation(20, 30)).toBe(REL_ALLY);
  } finally { h.host.shutdown(); }
});

test("an alliance reload tells old and new allies once when a tribe changes", () => {
  const alliances = new Alliances();
  const changes: number[][] = [];
  alliances.changed.on(teams => changes.push([...teams].sort((a, b) => a - b)));
  const rows = [1, 2, 3, 4].map(team => ({ alliance: team < 3 ? 1 : 2, team }));
  alliances.replace(rows);
  alliances.replace(rows.toReversed());
  alliances.replace([{ alliance: 1, team: 5 }, ...rows.slice(1)]);
  expect(changes).toEqual([[1, 2, 3, 4], [1, 2, 5]]);
  expect(alliances.alliesOf(1).size).toBe(0);
  expect([...alliances.alliesOf(2)]).toEqual([5]);
});

test("a world loads its alliances from the tribe store after a restart", () => {
  const { h, ada, me } = camp({ save: true, tribe: "Larks" });
  const bo = survivor(h, "bo", { tribe: "Herons" });
  const other = record(h, bo).team;
  h.say(ada, "alliance propose Herons as Flock");
  expect(h.say(bo, "alliance accept Larks")).toEqual(["Larks and Herons formed the alliance Flock."]);
  const next = restart(h);
  try {
    const owner = survivor(next, "ada");
    expect(next.host.persistence!.store.meta("alliances")).toBeNull();
    expect(next.host.tribes.book!.alliances.of(other).map(group => group.name)).toEqual(["Flock"]);
    expect(next.world.trust.mayUse(me.team, other)).toBe(true);
    expect(next.host.tribes.leave(record(next, owner))).toBe("");
    expect(next.world.trust.mayUse(me.team, other)).toBe(false);
    expect(next.host.tribes.logOf(other).slice(-2).map(line => line.text)).toEqual(["Larks left Flock.", "Flock ended."]);
  } finally { next.host.shutdown(); }
});

test("joining and leaving an alliance changes the rows and bodies a session gets", () => {
  const { h, ada, me } = camp({ cheats: false, rules: { CreativeForAll: false } });
  try {
    const person = survivor(h, "inside", { tribe: "Home" });
    const friend = survivor(h, "neighbour", { tribe: "Neighbours" });
    const guest = survivor(h, "visitor");
    const team = record(h, person).team;
    const home = house(h.world.structs, 0, 140, 140, team);
    home.room(0, 0, 3, { s: k => k === 1 ? "doorframe_stone" : null });
    home.put("door_stone", 3, 0, 0, 0);
    const crate = id("storage_box"), floor = 2 * h.reg.halfY[id("foundation_stone")]!;
    const ref = h.world.structs.add(crate, 144.5, floor + h.reg.halfY[crate]!, 144.5, 0, team, 100);
    const go = (s: typeof ada, x: number, z: number, y = 0) => {
      const e = h.ent(s);
      h.world.ents.setPosition(e, x, y, z);
      h.world.history.discontinuity(e);
    };
    go(person, 143, 143, floor + 0.01);
    go(guest, 146, 145, floor + 0.01);
    go(ada, 144.5, 128);
    const check = (visible: boolean) => {
      h.run(1800);
      expect(h.client(ada)!.admin).toBe(false);
      expect(ada.world!.structs.chunks[ref >>> 16]?.kind[ref & 65535] === crate).toBe(visible);
      expect(seen(ada, h.ent(person)) !== null).toBe(visible);
      expect(seen(ada, h.ent(guest)) !== null).toBe(visible);
    };
    check(false);
    h.world.trust.alliances.add(1, team);
    h.world.trust.alliances.add(1, me.team);
    check(true);
    h.world.trust.alliances.remove(1, me.team);
    check(false);
    h.world.trust.alliances.add(1, record(h, friend).team);
    const joinTribe = (founder: typeof ada) => {
      expect(h.host.tribes.invite(record(h, founder), me, true)).toBe("");
      expect(h.host.tribes.accept(me)).toBe("");
    };
    joinTribe(friend);
    check(true);
    expect(h.host.tribes.leave(me)).toBe("");
    check(false);
    joinTribe(person);
    check(true);
  } finally { h.host.shutdown(); }
});

test("tribe chat, experience, map marks and grooming stay within the tribe", () => {
  const { h, ada, me, at } = camp({ tribe: "Herons", items: { scissors: 1 }, rules: { serverPVE: true, MapPlayers: "Off", CastEnabled: true } });
  try {
    const x = at.x, z = at.z;
    const same = survivor(h, "bo", { at: { x: x + 1, z }, tribe: "Herons" });
    const ally = survivor(h, "cy", { at: { x, z: z + 1 }, tribe: "Larks" });
    const stranger = survivor(h, "di", { at: { x: x - 1, z } });
    const viewers = [same, ally, stranger];
    const people = viewers.map(s => record(h, s));
    h.world.trust.alliances.add(1, me.team);
    h.world.trust.alliances.add(1, people[1]!.team);
    const pin = h.host.pins.place(me.team, me.pid, x, z, 0, true, "gate");
    ada.chat(TEXT_TRIBE, "back at the gate");
    ada.chat(TEXT_ALLIANCE, "the bridge is open");
    h.run(300);
    expect([ada, ...viewers].map(s => s.log.some(l => l.channel === TEXT_ALLIANCE && l.text === "ada: the bridge is open"))).toEqual([true, true, true, false]);
    expect(viewers.map(s => s.log.some(l => l.channel === TEXT_TRIBE && l.text.includes("back at the gate")))).toEqual([true, false, false]);
    expect(viewers.map(s => s.pins.some(p => p.id === pin.id))).toEqual([true, false, false]);
    const before = people.map(p => p.xp);
    h.host.progression.addXp(me, 10, XP_CRAFT);
    expect(people.map((p, i) => p.xp - before[i]!)).toEqual([5, 0, 0]);
    const pet = creature(h, "dodo", { x: x + 3, z });
    h.host.taming.give(pet.rec, me, 1);
    const health = people.map(p => h.host.overhead.details(pet.e, p)?.health ?? -1);
    expect(health.map(v => v >= 0)).toEqual([true, false, false]);
    const slot = h.host.items.inv(me).item.indexOf(id("scissors"));
    expect(viewers.map(s => h.host.relook.groom(h.client(ada)!, slot, id("scissors"), s.ownHandle, PART_HAIR, 0))).toEqual([RESULT_OK, RESULT_DENIED, RESULT_DENIED]);
    h.world.structs.add(id("foundation_wood"), x + 10, 0.19, z, 0, me.team, 100);
    h.run(11000);
    expect(viewers.map(s => h.host.cast.cast.player(s.name).safe)).toEqual([true, false, false]);
    for (const s of viewers) {
      const marks = s.tactical.marks, rows = [...marks.kind.subarray(0, marks.count)];
      expect(rows.includes(MARK_TAME)).toBe(s === same);
      expect(rows.filter(k => k === MARK_MATE).length).toBe(s === same ? 2 : 1);
    }
    h.host.clouds.make(id("grenade_poison"), x, at.y, z, me.pid);
    h.run(1200);
    expect(people.map(p => h.host.buffs.has(p, id("poisoned")))).toEqual([true, false, false]);
  } finally { h.host.shutdown(); }
});

test("a tame obeys its tribe, helps allies and hunts strangers", () => {
  const { h, ada, me, at } = camp();
  try {
    const bea = survivor(h, "bea", { at: { x: at.x - 1, z: at.z } });
    const cyd = survivor(h, "cyd", { at: { x: at.x + 1, z: at.z } });
    const ally = record(h, bea);
    const { alliances } = h.world.trust;
    alliances.add(1, me.team);
    alliances.add(1, ally.team);
    const make = (name: string, dx: number, dz: number) => {
      const t = creature(h, name, { x: at.x + dx, z: at.z + dz });
      h.host.taming.give(t.rec, me, 1);
      return t;
    };
    const dodo = make("dodo", 0, 1.3);
    const { combat, breeding, carry, balls, creatures, fought } = h.host;
    const { mind } = creatures;
    for (const s of [ada, bea, cyd]) {
      const actor = record(h, s), c = h.client(s)!;
      const owns = s === ada, target = s === cyd;
      const here = pos(h, s);
      const egg = h.host.eggs.lay(id("raptor"), me.team, here.x, here.y, here.z + 1, 0)!;
      expect(h.host.eggs.take(c, h.host.records.entOf.get(egg.pid)!)).toBe(RESULT_OK);
      expect(h.host.eggs.angered).toBe(0);
      expect(blocks(h.world, dodo.e, actor.team)).toBe(!owns);
      expect(balls.refusal(actor, dodo.e, 0) === "").toBe(owns);
      expect(send(h, s, CMD_NAME, w => { w.u32(h.world.ents.handleOf(dodo.e)); w.string("chick"); })).toBe(owns ? RESULT_OK : RESULT_NOT_YOURS);
      expect(send(h, s, CMD_OPEN, w => w.u32(dodo.e))).toBe(owns ? RESULT_OK : RESULT_NOT_YOURS);
      expect(send(h, s, CMD_ORDER, w => { w.u32(dodo.e); w.u8(ORDER_STAY); })).toBe(owns ? RESULT_OK : RESULT_NOT_YOURS);
      expect(carry.pickUp(c, dodo.e, true)).toBe(owns ? RESULT_OK : RESULT_NOT_YOURS);
      if (owns) carry.drop(c);
      expect(combat.creatureHostile(dodo.rec, actor)).toBe(target);
      expect(combat.mayShove(dodo.rec, actor)).toBe(target);
      fought.mark(actor.pid, actor.team, dodo.rec.pid, me.team, h.world.tick);
      expect(fought.ago(actor.pid)).toBe(target ? 0 : Infinity);
      mind.order(dodo.e, STANCE_NEUTRAL);
      mind.provoke(dodo.e, at.x, at.z, c.ent);
      expect(mind.targetOf(dodo.e)).toBe(target ? c.ent : -1);
      mind.order(dodo.e, STANCE_NEUTRAL);
      mind.alert(actor.team, c.ent, h.ent(cyd));
      expect(mind.targetOf(dodo.e)).toBe(target ? -1 : h.ent(cyd));
      mind.order(dodo.e, STANCE_YOURS);
      mind.assist(c.ent, h.ent(cyd));
      expect(mind.targetOf(dodo.e)).toBe(target ? -1 : h.ent(cyd));
    }
    for (const [s, result] of [[ada, RESULT_INVALID], [bea, RESULT_INVALID], [cyd, RESULT_OK]] as const) {
      expect(send(h, ada, CMD_ORDER, w => { w.u32(dodo.e); w.u8(ORDER_ATTACK); w.u32(h.ent(s)); })).toBe(result);
    }
    expect(mind.targetOf(dodo.e)).toBe(h.ent(cyd));
    alliances.add(1, record(h, cyd).team);
    expect(mind.targetOf(dodo.e)).toBe(-1);
    alliances.remove(1, record(h, cyd).team);
    const hen = make("dodo", 12, 0), cock = make("dodo", 12, 1.1);
    hen.rec.genome!.female = true;
    cock.rec.genome!.female = false;
    for (const s of [cyd, bea, ada]) {
      h.host.taming.give(cock.rec, record(h, s), 1);
      for (const t of [hen, cock]) breeding.order(t.rec, ORDER_MATE);
      breeding.step(PAIR_TICKS);
      expect(breeding.pairs.get(hen.rec.pid)?.male).toBe(s === cyd ? undefined : cock.rec.pid);
    }
    const flyer = make("pteranodon", 8, 0);
    h.say(ada, "flyto 25");
    expect(h.host.courses.has(flyer.e)).toBe(true);
    for (const s of [cyd, bea, ada]) {
      h.say(s, "flyto stop");
      expect(h.host.courses.has(flyer.e)).toBe(s !== ada);
    }
    const trike = make("trike", 32, 1), rex = make("rex", 42, 1);
    const traits = new CreatureTraits({ world: h.world, records: h.host.records, refresh() {} });
    for (const s of [ada, bea, cyd]) {
      h.host.taming.give(rex.rec, record(h, s), 1);
      traits.remove(trike.rec);
      traits.step([trike.e], 1);
      expect(traits.damageOf(trike.rec) > 1).toBe(s === cyd);
    }
    const people = [me, ally, record(h, cyd)];
    h.host.setSetting("FullFriendlyFire", "true");
    expect(people.map(actor => combat.mayShove(dodo.rec, actor))).toEqual([true, true, true]);
    h.host.setSetting("serverPVE", "true");
    expect(people.map(actor => combat.mayShove(dodo.rec, actor))).toEqual([true, false, false]);
  } finally { h.host.shutdown(); }
});

test("a saddle lets an ally ride as a passenger and only its tribe steer", () => {
  const { registry, errors } = compileContent(CORE_CONTENT.map(def => {
    if (def.type !== "item" || def.id !== "core:saddle_parasaur") return def;
    const saddle = def.saddle!;
    return { ...def, saddle: { ...saddle, seats: [...saddle.seats!, { id: "passenger", anchor: [0, 2, -1], entry: [1.7, 0, -1] }] } };
  }));
  if (!registry) throw new Error(errors.join("\n"));
  const { h, ada, at, me } = camp({ registry });
  try {
    const guest = survivor(h, "bea", { at: { x: at.x + 1, z: at.z } });
    const mount = creature(h, "parasaur", { x: at.x, z: at.z + 2 });
    h.host.taming.give(mount.rec, me, 1);
    mount.rec.saddle = registry.index.get("core:saddle_parasaur")!;
    const ride = h.host.riding, c = h.client(guest)!;
    expect(ride.mount(c, mount.e)).toBe(RESULT_NOT_YOURS);
    h.world.trust.alliances.add(1, me.team);
    h.world.trust.alliances.add(1, record(h, guest).team);
    expect(ride.mount(c, mount.e)).toBe(RESULT_OK);
    h.run(1000);
    expect(ride.riding(c)).toBe(true);
    expect(ride.riderOf(mount.e)).toBeNull();
    expect(ride.mount(h.client(ada)!, mount.e)).toBe(RESULT_OK);
    h.run(1000);
    expect(ride.riderOf(mount.e)?.pid).toBe(me.pid);
    h.world.trust.alliances.remove(1, record(h, guest).team);
    h.run(100);
    expect(ride.riding(c)).toBe(false);
  } finally { h.host.shutdown(); }
});

test("in PvE a driver hitches only a trailer of their own tribe; in PvP a stranger's too", () => {
  const { h, ada, me, at } = camp({ rules: { serverPVE: true } });
  try {
    const semi = vehicle(h, ada, "semi", { at: { x: at.x, z: at.z + 20 }, drive: true });
    const other = record(h, survivor(h, "bea"));
    const { ents, trust } = h.world;
    const trailer = h.host.spawnVehicle("core:air_trailer", ents.x[semi.e]!, ents.z[semi.e]! - 6.35, other.team, 0);
    const rec = h.host.records.byPid.get(ents.pid[trailer]!)!;
    ents.vz[semi.e] = -0.2;
    h.host.hitches.latch();
    expect(h.host.hitches.trailerOf(semi.e)).toBe(-1);
    trust.alliances.add(1, other.team);
    trust.alliances.add(1, me.team);
    h.host.hitches.latch();
    expect(h.host.hitches.trailerOf(semi.e)).toBe(-1);
    rec.team = me.team;
    ents.setTeam(trailer, me.team);
    h.host.hitches.latch();
    expect(h.host.hitches.trailerOf(semi.e)).toBe(trailer);
  } finally { h.host.shutdown(); }
});

test("in PvP a driver backing onto a stranger's trailer couples it and takes it for their tribe", () => {
  const { h, ada, me, at } = camp();
  try {
    const semi = vehicle(h, ada, "semi", { at: { x: at.x, z: at.z + 20 }, drive: true });
    const other = record(h, survivor(h, "bea"));
    const { ents } = h.world;
    const trailer = h.host.spawnVehicle("core:air_trailer", ents.x[semi.e]!, ents.z[semi.e]! - 6.35, other.team, 0);
    const rec = h.host.records.byPid.get(ents.pid[trailer]!)!;
    ents.vz[semi.e] = -0.2;
    h.host.hitches.latch();
    expect([h.host.hitches.trailerOf(semi.e), rec.team]).toEqual([trailer, me.team]);
  } finally { h.host.shutdown(); }
});

function buildingCamp(options: CampOptions = {}) {
  const scene = camp(options);
  const ally = scene.me.team + 1, stranger = ally + 1;
  scene.h.world.trust.alliances.add(1, scene.me.team);
  scene.h.world.trust.alliances.add(1, ally);
  return { ...scene, ally, stranger };
}

test("allies open unpinned doors and leave locked boxes and beds to their owners", () => {
  const { h, me, ally, stranger, ada, at } = buildingCamp();
  const c = h.client(ada)!, { build, beds, fixtures } = h.host, w = h.world;
  try {
    for (const [i, team] of [me.team, ally, stranger].entries()) {
      const x = at.x + 5 + i * 4;
      const put = (kind: string, dz: number) => w.structs.add(id(kind), x, 1, at.z + dz, 0, team, 100);
      const door = put("door_wood", 3), box = put("storage_box", 6), bed = put("bed", 9);
      const lock = fixtures.ensure(door);
      lock.lock = 1;
      expect(build.use(c, door)).toBe(team === stranger ? RESULT_LOCKED : RESULT_OK);
      lock.pin = 2031;
      expect(build.use(c, door)).toBe(team === me.team ? RESULT_OK : RESULT_PIN);
      if (team !== me.team) expect(build.use(c, door, 2031)).toBe(RESULT_OK);
      fixtures.ensure(box).lock = 1;
      expect(build.keeps(c, box)).toBe(team === me.team);
      fixtures.ensure(bed);
      expect(beds.places(me, CHOOSE_DIED).some(p => p.ref === bed)).toBe(team === me.team);
      beds.died(me, team);
      beds.died(me, team);
      expect(beds.places(me, CHOOSE_DIED)[0]!.readyAt > w.tick).toBe(team === stranger);
    }
  } finally { h.host.shutdown(); }
});

test("a builder can work beside allies and only join or furnish its own floor", () => {
  const { h, ada, me, at, stranger, ally } = buildingCamp({ items: { piece_foundation_wood: 4, piece_storage_box: 1 } });
  const w = h.world, owner = me.team, c = h.client(ada)!, unit = STRUCT_UNITS;
  try {
    const x = at.x + 4, z = at.z + 5, kind = id("foundation_wood");
    const ref = start(w, kind, x, .15, z, 0, owner);
    const key = { fr: 0, k0: 0, k1: 0 };
    expect(slot(w, ref, kind, 0, 0, key)).toBe(true);
    for (const team of [stranger, ally, owner]) {
      me.team = team;
      w.ents.team[c.ent] = team;
      takeInHand(h, ada, id("piece_foundation_wood"));
      const nearby = send(h, ada, CMD_PLACE, wr => writeNew(wr, 0, (x - 6) * unit, z * unit, 0));
      expect(nearby).toBe(team === stranger ? RESULT_ENEMY_NEAR : RESULT_OK);
      if (nearby === RESULT_OK) w.structs.remove(h.host.build.last);
      expect(send(h, ada, CMD_PLACE, wr => writeJoin(wr, 0, key.fr, key.k0, key.k1))).toBe(team === owner ? RESULT_OK : RESULT_NOT_YOURS);
      takeInHand(h, ada, id("piece_storage_box"), 1);
      expect(send(h, ada, CMD_PLACE, wr => writeRest(wr, 0, ref, x * unit, z * unit, 0))).toBe(team === owner ? RESULT_OK : RESULT_NOT_YOURS);
    }
  } finally { h.host.shutdown(); }
});

test("strangers can wall in a tribe's bed and allies leave it usable", () => {
  const { h, ada, me, at, stranger, ally } = buildingCamp();
  const w = h.world;
  const x = at.x + 6, z = at.z;
  const bed = w.structs.add(id("bed"), x, .4, z, 0, me.team, 100);
  const fixture = h.host.fixtures.ensure(bed);
  fixture.name = "Home";
  try {
    for (const [dx, dz] of [[0, 1.4], [0, -1.4], [1.4, 0], [-1.4, 0]]) {
      w.structs.add(id("wall_wood"), x + dx!, 1.8, z + dz!, dx === 0 ? 0 : 16384, stranger, 1000);
    }
    const rise = () => send(h, ada, CMD_RESPAWN, wr => {
      wr.u8(ada.respawnPoints.findIndex(p => p.name === "Home")); wr.u8(ada.placesList);
    });
    h.say(ada, "suicide");
    expect(rise()).toBe(RESULT_OBSTRUCTED);
    w.structs.reown(stranger, ally);
    expect(rise()).toBe(RESULT_OK);
    h.say(ada, "suicide");
    fixture.readyAt = 0;
    w.structs.reown(ally, me.team);
    expect(rise()).toBe(RESULT_OK);
  } finally { h.host.shutdown(); }
});

test("allies build beside a base and only its owners snap, plan or upkeep there", () => {
  const { h, me, at, ada, ally, stranger } = buildingCamp({ items: { template_hammer: 1 } });
  const w = h.world, c = h.client(ada)!, foundation = id("foundation_wood"), book = pieceBook(h.reg);
  const blueprint = makeBlueprint("One floor", "ada", "", [planPiece(h.reg, "foundation", WOOD, grid(0, 0), 0, 0)]);
  const encoded = encodeBlueprint(blueprint, book.forms);
  if (!encoded.ok) throw Error(encoded.fault.reason);
  try {
    takeInHand(h, ada, id("template_hammer"));
    const owner = me.team;
    const ref = start(w, foundation, at.x + 4, .15, at.z, 0, owner);
    const fr = w.structs.frameAt(ref), views = plansOf(ada);
    const setTeam = (team: number) => {
      me.team = team;
      w.ents.team[c.ent] = team;
    };
    for (const team of [stranger, ally, owner]) {
      setTeam(team);
      expect(w.claims.enemyNear(team, at.x + 4, at.z, 12, 2)).toBe(team === stranger);
      const seq = ada.command(CMD_BUILD_PREVIEW, wr => {
        wr.u16(foundation); wr.sbits((at.x + 4) * STRUCT_UNITS, 32); wr.sbits(0, 32);
        wr.sbits(at.z * STRUCT_UNITS, 32); wr.varint(fr);
      });
      h.run(400);
      expect(ada.buildPreview.seq === seq).toBe(team === owner);
      uploadParts(h, ada, encoded.bytes);
      ada.command(CMD_PLAN_COMMIT, wr => writePlanCommit(wr, { ...makePlanCommit(), fr, m0: 2 }));
      h.run(400);
      expect(views.report.code).toBe(team === owner ? PLAN_OK : PLAN_NOT_YOURS);
      const decay = h.host.build.decay;
      decay.visit(team, ref >>> 16, 10000);
      const clocks: number[] = JSON.parse(decay.serialize());
      expect(clocks.includes(10000)).toBe(team === owner);
    }
    const plan = views.report.id;
    const req = { ...makePlaceRequest(), mode: PLACE_PLAN, index: 0, plan };
    for (const team of [stranger, ally, owner]) {
      setTeam(team);
      h.run(200);
      expect(views.plans.has(plan)).toBe(team === owner);
      expect(h.host.plans.pick(me, req, 0, h.host.items.inv(me))).toBe(team === owner ? RESULT_OK : RESULT_NOT_YOURS);
      expect(send(h, ada, CMD_PLAN_CANCEL, wr => wr.varint(plan))).toBe(team === owner ? RESULT_OK : RESULT_NOT_YOURS);
    }
    const block = w.structs.add(id("block"), at.x + 10, 1, at.z, 0, owner, 100);
    expect(block).toBeGreaterThanOrEqual(0);
    for (const team of [stranger, ally, owner]) {
      expect(freePlace(w, at.x + 10, 0, at.z, .4, 1.8, team, .3, .6)).toBe(team === owner);
    }
  } finally { h.host.shutdown(); }
});

test("the tribe keeps its boards, its freight calls and its drone racks", () => {
  const { h, ada, me, ally, stranger, at } = buildingCamp();
  const c = h.client(ada)!, w = h.world, ents = w.ents;
  try {
    const rig = h.host.spawnVehicle("core:semi", at.x + 20, at.z, me.team, 0);
    const board = h.host.spawnVehicle(BOARD_ID, at.x + 1, at.z, me.team, 0);
    const trailer = h.host.spawnVehicle(AIR_TRAILER_ART.id, at.x + 9, at.z, me.team, 0);
    const rack = { id: 1, pid: ents.pid[trailer]!, owner: 0, team: me.team, open: 0, opening: false, slots: 1, selected: 0 };
    h.host.airSupport.begin(JSON.stringify({ next: 2, racks: [rack], calls: [], cooldown: [] }));
    const owner = me.team;
    for (const team of [stranger, ally, owner]) {
      me.team = team;
      ents.team[c.ent] = team;
      ents.seat[c.ent] = rig + 1;
      ents.seatSlot[c.ent] = 1;
      ents.seatGen[c.ent] = ents.gen[rig]!;
      const far = { x: at.x + 80, y: 0, z: at.z, yaw: 0 };
      expect(h.host.airSupport.call(c, far)).toBe(team === owner ? RESULT_FULL : RESULT_DENIED);
      ents.seat[c.ent] = 0;
      ents.seatSlot[c.ent] = 0;
      ents.setPosition(c.ent, at.x + 11, 0, at.z);
      expect(h.host.airSupport.view(c).pod === rack.id).toBe(team === owner);
      const wr = new BitWriter(12), rd = new BitReader();
      wr.u8(AIR_ACTION.dismiss); wr.u32(rack.id); wr.u8(0); rd.reset(wr.bytes());
      expect(h.host.airSupport.command(c, rd)).toBe(team === owner ? RESULT_OK : RESULT_NOT_YOURS);
      ents.setPosition(c.ent, at.x, 0, at.z);
      expect(h.host.urban.nearbyBoard(c)).toBe(team === owner ? RESULT_OK : -1);
      if (c.drive === board) expect(h.host.urban.standOff(c)).toBe(true);
      expect(h.host.vehicles.packBoard(c, makeHandle(board, ents.gen[board]!))).toBe(team === owner ? RESULT_OK : RESULT_DENIED);
    }
  } finally { h.host.shutdown(); }
});

test("a turret stops firing when its target joins an alliance", () => {
  const { h, ada, at, me } = turretCamp({ rules: { TurretTargetClasses: "survivors" } });
  const gun = turret(h, ada, 0, 3);
  h.run(1200);
  expect(fired(h, gun)).toBe(0);
  const guest = survivor(h, "Guest", { at: { x: at.x + 10, z: at.z + 3 }, god: true });
  expect(until(h, () => fired(h, gun) > 0, 5)).toBe(true);
  h.world.trust.alliances.add(1, me.team);
  h.world.trust.alliances.add(1, record(h, guest).team);
  const before = fired(h, gun);
  h.run(1200);
  expect(fired(h, gun)).toBe(before);
  h.host.shutdown();
});

test("a turret intercepts rockets from strangers and spares allies", () => {
  const { h, ada, at, me } = turretCamp();
  const shooter = survivor(h, "Guest", { at: { x: at.x, z: at.z + 66 }, god: true });
  const gun = turret(h, ada, 0, 4);
  const mount = h.host.mounts.api().get(gun.id)!;
  look(h, shooter, mount);
  h.run(300);
  const fire = () => {
    const shots = h.host.projectiles;
    shots.launch(h.client(shooter)!, record(h, shooter), id("rocket_launcher"), 0, id("rocket"), 1);
    expect(until(h, () => shots.flyingCount === 0, 8)).toBe(true);
    return h.host.mounts.intercepted;
  };
  expect(fire()).toBe(1);
  h.world.trust.alliances.add(1, me.team);
  h.world.trust.alliances.add(1, record(h, shooter).team);
  expect(fire()).toBe(1);
  h.host.shutdown();
});

test("turret settings and ammunition stay with the tribe", () => {
  const { h, ada, me, at } = turretCamp({ items: { piece_ammo_box: 1 } });
  const guest = survivor(h, "Guest", { at: { x: at.x + 2, z: at.z } });
  const guestTeam = record(h, guest).team;
  const own = turret(h, ada, 0, 3, 0);
  const other = plant(h, "core:turret_auto", at.x + 5, at.z + 2, guestTeam, 0);
  const box = setDown(h, ada, "core:piece_ammo_box", -2, -2);
  const stock = h.host.fixtures.ensure(box);
  const mounts = h.host.mounts;
  h.host.items.mint(stock, id("round_advanced_rifle"), 8);
  const panel = (who: typeof ada) => {
    h.host.devices.act(record(h, who), own.ref, 0, 0, "");
    h.host.devices.step();
    return h.host.devices.openFor(record(h, who).pid);
  };
  expect([panel(ada), panel(guest)]).toEqual([own.id, 0]);
  h.world.trust.alliances.add(1, me.team);
  h.world.trust.alliances.add(1, guestTeam);
  expect(panel(guest)).toBe(0);
  expect([h.server.mayOpen(h.client(ada)!, own.id), h.server.mayOpen(h.client(guest)!, own.id)]).toEqual([true, false]);
  expect(mounts.refill(stock.pid, 30, 8)).toBe(8);
  expect(h.host.items.inv(other.rec).total(id("round_advanced_rifle"))).toBe(0);
  h.host.devices.act(me, own.ref, 2, 5, "");
  h.host.devices.act(me, own.ref, 7, 0, "");
  h.host.devices.step();
  expect(mounts.api().get(own.id)?.settings.mode).toBe("wild");
  expect(mounts.api().get(other.id)?.settings.mode).toBe("all");
  h.host.shutdown();
});

test("a Tek shield admits allied riders and shots and keeps its own controls", () => {
  const { h, ada, at, me } = camp({ items: { piece_tek_shield: 1 }, rules: {
    TekShieldRequiresPower: false, ShieldPowerUpTimeInSeconds: 0,
  }, host: { modules: [tekshield] } });
  const guest = survivor(h, "Guest", { at: { x: at.x + 3, z: at.z } });
  const them = record(h, guest);
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  h.host.items.mint(h.host.fixtures.ensure(ref), id("element"), 5);
  h.run(11000);
  const engine = h.host.fieldEngine;
  const device = h.host.devices.at(ref)!;
  const shell = engine.view(Number(device.bag.field))!;
  expect(shell.state).toBe("up");
  const shot = (team: number) => engine.table.ray(team, shell.x - 20, shell.y, shell.z, 1, 0, 0, 25, h.world.tick);
  const body = (team: number, rider: number) => engine.riddenStanding(team, [rider]).passes(shell.id, h.world.tick);
  expect([shot(me.team), body(me.team, me.pid), body(me.team, them.pid)]).toEqual([Infinity, true, false]);
  expect(shot(them.team)).toBeLessThan(20);
  const panel = (who: typeof me) => {
    h.host.devices.act(who, ref, 0, 0, "");
    h.host.devices.step();
    return h.host.devices.openFor(who.pid);
  };
  expect([panel(me), panel(them)]).toEqual([device.id, 0]);
  expect(engine.standingOf(h.client(guest)!).passes(shell.id, h.world.tick)).toBe(false);
  h.world.trust.alliances.add(1, me.team);
  h.world.trust.alliances.add(1, them.team);
  h.run(1100);
  expect([shot(them.team), body(them.team, me.pid), panel(them)]).toEqual([Infinity, true, 0]);
  expect(engine.standingOf(h.client(guest)!).passes(shell.id, h.world.tick)).toBe(true);
  h.host.shutdown();
});

test("a lit Tek Generator starts powering allies when they join", () => {
  const { h, ada, me, at } = camp({ items: { piece_tek_generator: 1 } });
  const ref = setDown(h, ada, "core:piece_tek_generator", 0, 4);
  h.host.items.mint(h.host.fixtures.ensure(ref), id("element"), 1);
  expect(send(h, ada, CMD_STRUCT, w => { w.u32(ref); w.u8(STRUCT_LIGHT); })).toBe(RESULT_OK);
  const power = h.host.tekPower;
  const other = me.team + 1;
  power.watch(9999, other, at.x, at.z);
  expect([power.poweredAt(me.team, at.x, at.z), power.powered(9999)]).toEqual([true, false]);
  h.world.trust.alliances.add(1, me.team);
  h.world.trust.alliances.add(1, other);
  expect(power.powered(9999)).toBe(true);
  h.world.trust.alliances.remove(1, other);
  expect(power.powered(9999)).toBe(false);
  h.host.shutdown();
});

test("a Tek door senses allies until the owner sets a PIN", () => {
  const { h, ada, at, me } = camp();
  const guest = survivor(h, "Guest", { at: { x: at.x + 2, z: at.z } });
  const base = start(h.world, id("foundation_metal"), at.x + 12, at.y, at.z + 12, 0, me.team);
  const jamb = join(h.world, base, id("doorframe_metal"), SOUTH);
  const door = join(h.world, jamb, id("door_tek"), 0);
  const row = h.world.structs.chunks[door >>> 16]!, slot = door & 65535;
  frameOf(row.yaw[slot]!, row.twAt(slot));
  const c = frame.cos, s = frame.sin;
  const approach = (who: typeof ada, depth: number) => h.world.ents.setPosition(h.ent(who),
    row.x[slot]! + depth * s, row.y[slot]! - h.reg.halfY[id("door_tek")]! + 0.05, row.z[slot]! + depth * c);
  const kind = () => h.reg.ids[row.kind[slot]!]!;
  approach(guest, -1.7);
  h.run(350);
  expect(kind()).toBe("core:door_tek");
  h.world.trust.alliances.add(1, me.team);
  h.world.trust.alliances.add(1, record(h, guest).team);
  h.run(350);
  expect(kind()).toBe("core:door_open_tek");
  approach(guest, -4);
  h.run(2600);
  const fixture = h.host.fixtures.ensure(door);
  fixture.pin = 1945;
  fixture.lock = 1;
  approach(guest, -1.7);
  h.run(350);
  expect(kind()).toBe("core:door_tek");
  approach(guest, -4);
  approach(ada, -1.7);
  h.run(350);
  expect(kind()).toBe("core:door_open_tek");
  h.host.shutdown();
});

test("allies hold a Tek phase wall open", () => {
  const { h, ada, at, me } = camp();
  const guest = survivor(h, "Guest", { at: { x: at.x + 2, z: at.z } });
  const base = start(h.world, id("foundation_metal"), at.x + 12, at.y, at.z + 12, 0, me.team);
  const ref = wallPiece(h.world, h.world.structs.frameAt(base), id("phase_wall_tek"), 1, 0);
  const row = h.world.structs.chunks[ref >>> 16]!, i = ref & 65535;
  frameOf(row.yaw[i]!, row.twAt(i));
  const c = frame.cos, s = frame.sin;
  const approach = (who: typeof ada, depth: number) => h.world.ents.setPosition(h.ent(who),
    row.x[i]! + depth * s, row.y[i]! - 1.48, row.z[i]! + depth * c);
  approach(guest, -1.7);
  h.run(350);
  expect(row.kind[i]).toBe(id("phase_wall_tek"));
  approach(ada, -1.7);
  h.run(350);
  expect(row.kind[i]).toBe(id("phase_wall_open_tek"));
  approach(ada, -4);
  approach(guest, -4);
  h.run(2700);
  expect(row.kind[i]).toBe(id("phase_wall_tek"));
  h.world.trust.alliances.add(1, me.team);
  h.world.trust.alliances.add(1, record(h, guest).team);
  approach(guest, -1.7);
  h.run(350);
  expect(row.kind[i]).toBe(id("phase_wall_open_tek"));
  approach(guest, 0.12);
  h.run(2700);
  expect(row.kind[i]).toBe(id("phase_wall_open_tek"));
  h.host.shutdown();
});

test("an ally can travel with a tribe to a public pad", () => {
  const { h, ada, at, me } = padCamp();
  const from = pad(h, ada, at), to = pad(h, ada, { x: at.x + 60, z: at.z });
  const ally = survivor(h, "Ally", { at: { x: at.x, z: at.z - 14 } });
  const stranger = survivor(h, "Stranger", { at: { x: at.x + 4, z: at.z - 14 } });
  h.world.trust.alliances.add(1, me.team);
  h.world.trust.alliances.add(1, record(h, ally).team);
  const listed = (who: typeof ada) => {
    h.host.devices.act(record(h, who), from, 0, 0, "");
    h.run(150);
    return destinations(panelOf(who)).length;
  };
  stand(h, ally, from, 4, 0);
  stand(h, stranger, from, -4, 0);
  expect([listed(ally), listed(stranger)]).toEqual([0, 0]);
  stand(h, ada, from);
  expect(listed(ada)).toBe(1);
  stand(h, ada, to);
  expect(useDevice(h, ada, to, ACT_PUBLIC, 1)).toBe(RESULT_OK);
  stand(h, ada, from);
  const names = (who: typeof ada) => takeTeleportBytes(who).flatMap(bytes => {
    const message = teleportMessage();
    return readTeleport(new BitReader(bytes), message) && message.op === TP_BEGIN ? [message.name] : [];
  });
  for (const who of [ada, ally, stranger]) names(who);
  expect(goTo(h, ada, from)).toBe(RESULT_OK);
  h.run(250);
  expect(names(ada)).toContain("a teleporter");
  expect(names(ally)).toContain("a teleporter");
  expect(names(stranger)).toContain("");
  h.run(5000);
  expect(pos(h, ally).x).toBeGreaterThan(at.x + 40);
  expect(pos(h, stranger).x).toBeLessThan(at.x + 20);
  h.host.shutdown();
});
