// Water standing above the sea, served in a map file: swum into, out of and between at different heights with no
// correction, breathed and drowned in, drunk from and a vessel filled in, a body sinking in it, and ARK's rules for a bed
// and a fire under it. A dry dome on a pond's bed is air: breathed in, a fire and a bed are set in it, and its fall floods it,
// unless it is raised again before the water comes.
import { expect, test } from "bun:test";
import { Rng } from "../../shared/rng.ts";
import { STRUCT_UNITS } from "../../shared/coords.ts";
import type { BitWriter } from "../../shared/net/codec.ts";
import { BOX_SELF, CMD_MOVE, CMD_SELECT, CMD_USE, RESULT_DENIED, RESULT_INVALID, RESULT_OK } from "../../shared/net/protocol.ts";
import { PLACE_NEW, makePlaceRequest } from "../../shared/net/place.ts";
import { BTN_JUMP, BTN_SPRINT, BTN_USE, MODE_SWIM, MODE_WALK } from "../../shared/sim/character.ts";
import { FIELD_DRY, FIELD_STOP_IN } from "../../shared/sim/field-flags.ts";
import { V_OXYGEN, V_WATER } from "../../shared/sim/vitals.ts";
import { capsuleFree } from "../../shared/world/collide.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { DRINK } from "../../server/use.ts";
import { LAKES, lakesMap } from "../fixtures/lakes.ts";
import { Harness } from "../fixtures/net.ts";
import { camp, restart } from "../kit/kit.ts";

const MAP = writeMap(lakesMap());

/** A dry dome of radius 8 on the high pond's bed at its middle, through its surface, raised by the console: its row. */
function dome(h: Harness, s: ReturnType<Harness["join"]>): number {
  const said = h.say(s, `field add ${LAKES.high.x} 16 ${LAKES.high.z} 8 shots dry`).join("\n");
  h.run(300);
  return Number(/field (\d+) raised/.exec(said)![1]);
}

function admin(link = {}) {
  const h = new Harness({}, 1, 60, { dev: true, map: MAP });
  const s = h.join("ada", link);
  h.run(500);
  expect(h.say(s, "enablecheats")).toEqual(["cheats enabled"]);
  return { h, s, pilot: h.pilots[0]!, ents: h.world.ents, e: h.ent(s), rec: h.host.records.byPid.get(h.client(s)!.pid)! };
}

test("the client reads the map's water from its file, and swimming into, out of and between waters at different heights costs no corrections at 60 ms", () => {
  const { h, s, pilot, ents, e } = admin({ latencyMs: 60 });
  expect(s.world!.hf.waterAt(LAKES.high.x, LAKES.high.z)).toBe(LAKES.high.surface);
  const p = h.reg.move[ents.kind[e]!]!;
  const modes = new Set<number>();
  const bodies = new Set<number>();
  let inside = 0;
  let corrections = 0;
  const rng = new Rng(5);
  /** From (x, z), legs toward (tx, tz) and back past where it began, swerving, sprinting and jumping now and then. */
  const legs = (x: number, z: number, tx: number, tz: number, n: number): void => {
    expect(h.say(s, `tp ${x} ${z}`)[0]).toContain("at ");
    h.run(500);
    const from = s.stats.corrections;
    for (let i = 0; i < n; i++) {
      const [gx, gz] = i % 2 === 0 ? [tx, tz] : [x, z];
      pilot.yaw = Math.atan2(gx - s.own.x, gz - s.own.z) + rng.range(-0.3, 0.3);
      pilot.pitch = rng.range(-0.6, 0.4);
      [pilot.moveZ, pilot.moveX] = [1, rng.range(-0.3, 0.3)];
      pilot.buttons = (rng.int(3) === 0 ? BTN_JUMP : 0) | (rng.int(2) === 0 ? BTN_SPRINT : 0);
      h.run(5000, () => {
        modes.add(s.own.mode);
        bodies.add(h.world.hf.water!.bodyAt(ents.x[e]!, ents.z[e]!));
        if (!capsuleFree(h.world, ents.x[e]!, ents.y[e]!, ents.z[e]!, p.radius, p.height)) inside++;
      });
    }
    [pilot.moveX, pilot.moveZ, pilot.buttons] = [0, 0, 0];
    h.run(800);
    corrections += s.stats.corrections - from;
  };
  // Along the channel across the step between its reaches; into the pond 20 m up from its terrace and out; into the low pond.
  legs(58, LAKES.river.z, 84, LAKES.river.z, 6);
  legs(LAKES.high.x, LAKES.high.z + LAKES.high.r + 10, LAKES.high.x, LAKES.high.z, 4);
  legs(LAKES.low.x + LAKES.low.r + 8, LAKES.low.z, LAKES.low.x, LAKES.low.z, 4);
  expect([modes.has(MODE_SWIM), modes.has(MODE_WALK), [...bodies].sort()]).toEqual([true, true, [0, 1, 2, 3, 4]]);
  expect([inside, corrections]).toEqual([0, 0]);
  expect([s.own.x, s.own.y, s.own.z, s.own.mode]).toEqual([ents.x[e]!, ents.y[e]!, ents.z[e]!, ents.mode[e]!]);
});

test("in the pond 20 m up a survivor's head goes under and comes up, and E drinks from the water she stands or swims in and fills a vessel", () => {
  const { h, s, pilot, ents, e, rec } = admin();
  const sv = h.host.survival;
  const press = (): void => {
    pilot.buttons = BTN_USE;
    h.run(100);
    pilot.buttons = 0;
    h.run(200);
  };
  sv.add(rec, V_WATER, -60);
  // On the dry plain E finds nothing to do.
  h.say(s, `tp ${LAKES.spawn.x} ${LAKES.spawn.z}`);
  h.run(500);
  let was = sv.value(rec, V_WATER);
  press();
  expect(sv.value(rec, V_WATER)).toBeLessThanOrEqual(was);

  // Put on the bed of the high pond's middle her head is under; she comes up to swim at the surface, and dives again.
  h.say(s, `tp ${LAKES.high.x} ${LAKES.high.z}`);
  h.run(500);
  expect([ents.mode[e], sv.isSubmerged(rec)]).toEqual([MODE_SWIM, true]);
  pilot.buttons = BTN_JUMP;
  h.run(3000);
  pilot.buttons = 0;
  h.run(300);
  expect([ents.mode[e], ents.y[e]! < LAKES.high.surface, sv.isSubmerged(rec)]).toEqual([MODE_SWIM, true, false]);
  [pilot.pitch, pilot.moveZ] = [-1.2, 1];
  h.run(1500);
  expect(sv.isSubmerged(rec)).toBe(true);
  [pilot.pitch, pilot.moveZ, pilot.buttons] = [0, 0, BTN_JUMP];
  h.run(3000);
  pilot.buttons = 0;
  expect(sv.isSubmerged(rec)).toBe(false);
  was = sv.value(rec, V_WATER);
  press();
  expect(sv.value(rec, V_WATER)).toBeCloseTo(was + DRINK, 0);

  // Standing to her shins at the low pond's edge, she drinks again and fills a water skin there.
  const hf = h.world.hf;
  let x = LAKES.low.x;
  while (x < LAKES.low.x + LAKES.low.r + 2 && !(hf.heightAt(x, LAKES.low.z) > LAKES.low.surface - 0.6 && hf.heightAt(x, LAKES.low.z) < LAKES.low.surface - 0.15)) x += 0.25;
  h.say(s, `tp ${x} ${LAKES.low.z}`);
  h.run(1000);
  expect([ents.mode[e], ents.y[e]! < LAKES.low.surface]).toEqual([MODE_WALK, true]);
  was = sv.value(rec, V_WATER);
  press();
  expect(sv.value(rec, V_WATER)).toBeCloseTo(was + DRINK, 0);
  const skin = h.reg.index.get("core:waterskin")!;
  h.host.items.mint(rec, skin, 1);
  const inv = h.host.items.inv(rec);
  const slot = inv.item.indexOf(skin);
  let code = -1;
  s.onResult = (_seq, c) => void (code = c);
  s.command(CMD_USE, (w: BitWriter) => (w.varint(slot), w.u16(skin)));
  h.run(200);
  expect([code, inv.dur[slot]]).toEqual([RESULT_OK, 100]);
});

test("a dodo swims at the surface of the pond 20 m up, and killed there its body sinks to the pond's bed", () => {
  const { h } = admin();
  const ents = h.world.ents;
  const e = h.host.spawnCreature("core:dodo", LAKES.high.x, LAKES.high.z, 1);
  h.host.creatures.mind.stay(e, 0xffffffff);
  h.run(4000);
  expect([ents.mode[e], ents.y[e]! > LAKES.high.surface - 1, ents.y[e]! < LAKES.high.surface]).toEqual([MODE_SWIM, true, true]);
  const rec = h.host.records.byPid.get(ents.pid[e]!)!;
  const before = new Set(h.host.corpses.bodies.keys());
  h.host.survival.hurt(rec, 1e6, 0);
  for (let k = 0; k < 120 && h.host.corpses.falling > 0; k++) h.run(250);
  const body = [...h.host.corpses.bodies.values()].find((b) => !before.has(b.e))!;
  expect([h.host.corpses.falling, body.y < LAKES.high.surface - 2.5, Math.abs(body.y - h.world.hf.heightAt(body.x, body.z)) < 0.3]).toEqual([0, true, true]);
});

test("as in ARK, a bed is not set down under water, and a fire under water is not lit, in a lake as in the sea", () => {
  const { h, s, rec } = admin();
  const id = (name: string): number => h.reg.index.get(`core:${name}`)!;
  const U = STRUCT_UNITS;
  // A campfire on the high pond's bed, 3 m under, and one on its terrace, each with wood.
  const fire = (x: number, z: number): number => {
    const ref = h.world.structs.add(id("campfire"), x, Math.ceil(h.world.hf.heightAt(x, z) * U) / U + 0.25, z, 0, rec.team, 500);
    h.host.items.mint(h.host.fixtures.ensure(ref), id("wood"), 4);
    return ref;
  };
  expect([h.host.stations.toggle(fire(LAKES.high.x, LAKES.high.z)), h.host.stations.toggle(fire(LAKES.high.x, LAKES.high.z + LAKES.high.r + 6))]).toEqual([RESULT_INVALID, RESULT_OK]);
  // A sleeping bag in hand: refused on the pond's shallows under water, set down on the terrace.
  h.say(s, `give piece_sleeping_bag 2`);
  const inv = s.inventory!;
  s.command(CMD_MOVE, (w: BitWriter) => (w.bits(BOX_SELF, 1), w.varint(inv.item.indexOf(id("piece_sleeping_bag"))), w.bits(BOX_SELF, 1), w.varint(inv.hotbar), w.u16(0), w.u16(id("piece_sleeping_bag"))));
  h.run(150);
  s.command(CMD_SELECT, (w: BitWriter) => w.u8(0));
  h.run(150);
  const shore = { x: LAKES.high.x, z: LAKES.high.z + LAKES.high.r - 3 };
  h.say(s, `tp ${shore.x} ${shore.z + 3}`);
  h.run(800);
  const c = h.client(s)!;
  const set = (x: number, z: number): number => h.host.build.set(c, { ...makePlaceRequest(), mode: PLACE_NEW, x: Math.round(x * U), z: Math.round(z * U) });
  expect(h.world.hf.heightAt(shore.x, shore.z)).toBeLessThan(LAKES.high.surface - 0.5);
  expect(set(shore.x, shore.z)).toBe(RESULT_DENIED);
  h.run(200);
  expect(s.log.some((l) => l.text.includes("A bed cannot be placed under water."))).toBe(true);
  expect(set(shore.x, shore.z + 5)).toBe(RESULT_OK);
});

test("a forge or a fabricator whose foot is under water is not lit, in a lake as in the sea, though its middle is above it; on the bank beside a lake it is", () => {
  const { h, rec } = admin();
  try {
    const id = (name: string): number => h.reg.index.get(`core:${name}`)!;
    const hf = h.world.hf;
    const { high } = LAKES;
    /** A station of `kind` with its foot at `foot` over (x, z), holding its fuel; returns what lighting it answers. */
    const light = (kind: string, fuel: string, x: number, foot: number, z: number): number => {
      const k = id(kind);
      const ref = h.world.structs.add(k, x, foot + h.reg.halfY[k]!, z, 0, rec.team, 2500);
      h.host.items.mint(h.host.fixtures.ensure(ref), id(fuel), 2);
      return h.host.stations.toggle(ref);
    };
    // Its foot a tenth of a metre under the surface and its middle well above it: in the sea, and in the high pond 20 m up.
    expect(hf.heightAt(128, 30)).toBeLessThan(LAKES.sea);
    expect(hf.waterAt(high.x, high.z)).toBe(high.surface);
    expect([light("forge", "wood", 128, LAKES.sea - 0.1, 30), light("forge", "wood", high.x, high.surface - 0.1, high.z)]).toEqual([RESULT_DENIED, RESULT_DENIED]);
    expect([light("fabricator", "gasoline", 132, LAKES.sea - 0.1, 30), light("fabricator", "gasoline", high.x + 4, high.surface - 0.1, high.z)]).toEqual([RESULT_DENIED, RESULT_DENIED]);
    // A campfire there is lit: only its middle must be out of the water.
    expect(light("campfire", "wood", high.x - 4, high.surface - 0.1, high.z)).toBe(RESULT_OK);
    // At the pond's edge, where the square under the forge's middle is the sea's but one under a corner is the pond's, a foot
    // sunk below the pond's surface is under its water.
    const z = high.z + high.r + LAKES.cell / 2 + 1.5;
    expect([hf.waterAt(high.x, z), hf.waterAt(high.x, z - 0.6)]).toEqual([LAKES.sea, high.surface]);
    expect(light("forge", "wood", high.x, high.surface - 0.1, z)).toBe(RESULT_DENIED);
    // On the dry bank, over the pond's squares but on ground above its surface, the forge and the fabricator are lit.
    const bank = high.z + high.r + 1.5;
    const ground = Math.max(hf.heightAt(high.x, bank - 1), hf.heightAt(high.x, bank + 1), hf.heightAt(high.x + 6, bank - 1), hf.heightAt(high.x + 6, bank + 1));
    expect([hf.waterAt(high.x, bank), ground > high.surface]).toEqual([high.surface, true]);
    expect([light("forge", "wood", high.x, ground, bank), light("fabricator", "gasoline", high.x + 5, ground, bank)]).toEqual([RESULT_OK, RESULT_OK]);
  } finally {
    h.host.shutdown();
  }
});

test("in a dry dome on the pond's bed a survivor keeps her oxygen; beside it her head is under", () => {
  const { h, s, rec } = admin();
  dome(h, s);
  const sv = h.host.survival;
  const full = sv.value(rec, V_OXYGEN);
  h.say(s, `tp ${LAKES.high.x} ${LAKES.high.z}`);
  h.run(3000);
  expect([sv.isSubmerged(rec), sv.value(rec, V_OXYGEN)]).toEqual([false, full]);
  h.say(s, `tp ${LAKES.high.x + 14} ${LAKES.high.z}`);
  h.run(500);
  expect(sv.isSubmerged(rec)).toBe(true);
});

test("a fire and a forge light in a dry dome under the pond's surface, not beside it, and go out as it falls", () => {
  const { h, s, rec } = admin();
  try {
    const id = (name: string): number => h.reg.index.get(`core:${name}`)!;
    const hf = h.world.hf, { high } = LAKES;
    const row = dome(h, s);
    /** A station of `kind` on the pond's bed at (x, z), holding its fuel: its ref and what lighting it answers. */
    const light = (kind: string, fuel: string, x: number, z: number): [number, number] => {
      const k = id(kind);
      const ref = h.world.structs.add(k, x, Math.ceil(hf.heightAt(x, z) * STRUCT_UNITS) / STRUCT_UNITS + h.reg.halfY[k]!, z, 0, rec.team, 2500);
      h.host.items.mint(h.host.fixtures.ensure(ref), id(fuel), 4);
      return [ref, h.host.stations.toggle(ref)];
    };
    const [fire, lit] = light("campfire", "wood", high.x, high.z);
    const [forge, forged] = light("forge", "wood", high.x + 3, high.z);
    expect([hf.heightAt(high.x, high.z) < high.surface - 3, lit, forged]).toEqual([true, RESULT_OK, RESULT_OK]);
    expect([light("campfire", "wood", high.x + 14, high.z)[1], light("forge", "wood", high.x, high.z + 14)[1]]).toEqual([RESULT_INVALID, RESULT_DENIED]);
    const burning = (ref: number): boolean => !!h.host.fixtures.find(ref)?.fire;
    // Taken away, the dome stands down with its lead: the fires burn until the water comes, then go out.
    h.host.fieldEngine.remove(row);
    h.server.tick();
    expect([burning(fire), burning(forge)]).toEqual([true, true]);
    h.run(1000);
    expect([burning(fire), burning(forge), h.world.structs.chunks[fire >>> 16]!.kind[fire & 0xffff]]).toEqual([false, false, id("campfire")]);
  } finally {
    h.host.shutdown();
  }
});

test("a restart keeps a sheltered fire lit and quenches one mid-flood", () => {
  const { h, ada, me } = camp({ save: true, host: { map: MAP } });
  const row = dome(h, ada);
  const { x, z } = LAKES.high, k = h.reg.index.get("core:campfire")!;
  const y = Math.ceil(h.world.hf.heightAt(x, z) * STRUCT_UNITS) / STRUCT_UNITS + h.reg.halfY[k]!;
  const ref = h.world.structs.add(k, x, y, z, 0, me.team, 2500);
  const fire = h.host.fixtures.ensure(ref);
  h.host.items.mint(fire, h.reg.index.get("core:wood")!, 4);
  expect(h.host.stations.toggle(ref)).toBe(RESULT_OK);
  const dry = restart(h);
  expect(dry.host.records.byPid.get(fire.pid)?.fire).toBeTruthy();
  dry.host.fieldEngine.remove(row);
  dry.server.tick();
  expect(dry.host.records.byPid.get(fire.pid)?.fire).toBeTruthy();
  const wet = restart(dry);
  try {
    expect(wet.host.records.byPid.get(fire.pid)?.fire).toBeNull();
    expect(wet.host.records.byPid.get(fire.pid)?.kind).toBe(k);
  } finally {
    wet.host.shutdown();
  }
});

test("a dome taken away and raised again at once stays dry and its fire lit", () => {
  const { h, s, rec } = admin();
  try {
    const k = h.reg.index.get("core:campfire")!, hf = h.world.hf, { high } = LAKES;
    const row = dome(h, s);
    const fire = h.world.structs.add(k, high.x, Math.ceil(hf.heightAt(high.x, high.z) * STRUCT_UNITS) / STRUCT_UNITS + h.reg.halfY[k]!, high.z, 0, rec.team, 2500);
    h.host.items.mint(h.host.fixtures.ensure(fire), h.reg.index.get("core:wood")!, 4);
    expect(h.host.stations.toggle(fire)).toBe(RESULT_OK);
    h.host.fieldEngine.remove(row);
    h.server.tick();
    h.server.tick();
    // The same dome again, as a shield switched back on: the draining row is taken back up, with no charge.
    const again = h.host.fieldEngine.raise("admin", { x: high.x, y: 16, z: high.z, radius: 8, owner: -1, rule: "all", flags: FIELD_DRY | FIELD_STOP_IN, pool: Infinity, takes: [0, 0, 0, 0, 0, 0], regen: 0, tag: "admin", charge: 300 });
    let wet = 0;
    for (let k = 0; k < 120; k++) {
      h.server.tick();
      if (!h.host.combat.fields.table.dryAt(high.x, hf.heightAt(high.x, high.z) + 0.5, high.z, h.world.tick)) wet++;
    }
    expect([again, wet, !!h.host.fixtures.find(fire)?.fire]).toEqual([row, 0, true]);
  } finally {
    h.host.shutdown();
  }
});

test("a bed is set down in a dry dome on the pond's bed, and not in the water beside it", () => {
  const { h, s } = admin();
  const id = (name: string): number => h.reg.index.get(`core:${name}`)!;
  const U = STRUCT_UNITS, { high } = LAKES;
  dome(h, s);
  h.say(s, `give piece_sleeping_bag 2`);
  const inv = s.inventory!;
  s.command(CMD_MOVE, (w: BitWriter) => (w.bits(BOX_SELF, 1), w.varint(inv.item.indexOf(id("piece_sleeping_bag"))), w.bits(BOX_SELF, 1), w.varint(inv.hotbar), w.u16(0), w.u16(id("piece_sleeping_bag"))));
  h.run(150);
  s.command(CMD_SELECT, (w: BitWriter) => w.u8(0));
  h.run(150);
  h.say(s, `tp ${high.x} ${high.z + 4}`);
  h.run(800);
  const c = h.client(s)!;
  const set = (x: number, z: number): number => h.host.build.set(c, { ...makePlaceRequest(), mode: PLACE_NEW, x: Math.round(x * U), z: Math.round(z * U) });
  expect(set(high.x, high.z + 9)).toBe(RESULT_DENIED);
  h.run(200);
  expect(s.log.some((l) => l.text.includes("A bed cannot be placed under water."))).toBe(true);
  expect(set(high.x, high.z + 2)).toBe(RESULT_OK);
});
