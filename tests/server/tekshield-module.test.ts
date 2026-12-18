// The tek shield module (modules/tekshield.ts): a generator raises its tribe's dome while powered and fed, burns element
// by its size on a lazy clock, keeps through a restart, and is held to the caps, the spacing and its panel.

import { expect, test } from "bun:test";
import tekshield from "../../modules/tekshield.ts";
import { loadModules } from "../../server/events/load.ts";
import type { FieldView } from "../../server/api/fields.ts";
import { CHUNK_SIZE, STRUCT_UNITS, TICK_RATE } from "../../shared/coords.ts";
import { BOX_OPEN, BOX_SELF, CMD_MOVE, CMD_STRUCT, MOVE_AUTO, RESULT_OK } from "../../shared/net/protocol.ts";
import { NO_PIN, STRUCT_USE } from "../../shared/world/upkeep.ts";
import { ROW_CHOICE } from "../../shared/net/panel.ts";
import { FIELD_BAR_OUT, FIELD_DRY } from "../../shared/sim/field-flags.ts";
import { FIELD_DOWN, FIELD_LEAD, FIELD_UP } from "../../shared/sim/fields.ts";
import { ClientFields } from "../../client/core/fields-late.ts";
import { setDown, useDevice } from "../fixtures/device-kinds.ts";
import { start } from "../fixtures/slots.ts";
import { panelOf } from "../fixtures/teleport.ts";
import { camp, count, put, restart, send, survivor, type CampOptions } from "../kit/kit.ts";
import type { Harness } from "../fixtures/net.ts";

const ELEMENT = "core:element";
const FAST = { TekShieldRequiresPower: false, ShieldPowerUpTimeInSeconds: 0, TekShieldElementPerHourMin: 360, TekShieldElementPerHourMax: 720 } as const;

function shieldCamp(o: CampOptions = {}) {
  return camp({ items: { piece_tek_shield: 3 }, ...o, rules: { ...FAST, ...o.rules }, host: { ...o.host, modules: [tekshield] } });
}

/** The one field of a device at `ref`, as the engine holds it. */
function fieldAt(h: Harness, ref: number): FieldView | null {
  const id = h.host.devices.at(ref)!.id;
  return h.host.fieldEngine.rows().map((i) => h.host.fieldEngine.view(i)!).find((f) => f.device === id) ?? null;
}

const feed = (h: Harness, ref: number, n: number): void => void h.host.items.mint(h.host.fixtures.ensure(ref), h.reg.index.get(ELEMENT)!, n);
const held = (h: Harness, ref: number): number => h.host.items.inv(h.host.fixtures.ensure(ref)).total(h.reg.index.get(ELEMENT)!);

test("a shield with no element stays down, and rises once fed", () => {
  const { h, ada } = shieldCamp();
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  h.run(500);
  expect(fieldAt(h, ref)?.state).toBe("down");
  feed(h, ref, 2);
  h.run(11000);
  expect(fieldAt(h, ref)?.state).toBe("up");
  expect(held(h, ref)).toBe(1);
});

test("element burns on the lazy clock as a tick by tick count would", () => {
  const { h, ada } = shieldCamp();
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  feed(h, ref, 6);
  h.run(11000);
  const f = fieldAt(h, ref)!;
  expect(f.state).toBe("up");
  // A count stepped every tick from the same start: a piece burns down by a tick's share, and the next is taken at 0.
  const per = 10 * TICK_RATE;
  let stock = held(h, ref);
  let piece = (f.fuel * TICK_RATE) / per - stock;
  let most = 0;
  for (let s = 0; s < 35; s++) {
    for (let k = 0; k < TICK_RATE; k++) {
      h.server.tick();
      piece -= 1 / per;
      if (piece <= 1e-9 && stock > 0) {
        stock--;
        piece += 1;
      }
    }
    most = Math.max(most, Math.abs(held(h, ref) - stock));
  }
  expect(most).toBeLessThanOrEqual(1);
  expect(held(h, ref)).toBe(stock);
  expect(held(h, ref)).toBeLessThan(5);
});

test("a resize re-times the burn: a larger shield eats faster", () => {
  const { h, ada } = shieldCamp();
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  feed(h, ref, 20);
  h.run(11000);
  const small = fieldAt(h, ref)!.fuel;
  expect(useDevice(h, ada, ref, 2, 375)).toBe(RESULT_OK);
  h.run(500);
  const big = fieldAt(h, ref)!;
  expect(big.radius).toBe(37.5);
  expect(big.fuel).toBeLessThan(small * 0.6);
});

test("a shield keeps its pool and fuel through a restart", () => {
  const { h, ada } = shieldCamp({ save: true });
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  feed(h, ref, 5);
  h.run(11000);
  const f = fieldAt(h, ref)!;
  h.host.fieldEngine.hit(f.id, 1000, 0);
  h.run(6000);
  const left = fieldAt(h, ref)!;
  const next = restart(h);
  survivor(next, "ada");
  next.run(200);
  const after = fieldAt(next, ref)!;
  expect([after.id, after.state, after.left, after.radius]).toEqual([left.id, "up", left.left, left.radius]);
  expect(Math.abs(after.fuel - left.fuel)).toBeLessThan(15);
  next.host.shutdown();
});

test("tribe cap and spacing refuse a second shield", () => {
  const { h, ada, at } = shieldCamp({ rules: { TekShieldsPerTribe: 1 } });
  setDown(h, ada, "core:piece_tek_shield", 0, 4);
  put(h, ada, { x: at.x + 40, z: at.z });
  expect(() => setDown(h, ada, "core:piece_tek_shield", 0, 4)).toThrow();
  expect(count(h, ada, "piece_tek_shield")).toBe(2);
});

test("the minimum spacing allows exactly ten foundations and refuses less", () => {
  const { h, ada, at } = shieldCamp();
  setDown(h, ada, "core:piece_tek_shield", 0, 4);
  put(h, ada, { x: at.x + 30, z: at.z });
  expect(() => setDown(h, ada, "core:piece_tek_shield", -0.25, 4)).toThrow();
  setDown(h, ada, "core:piece_tek_shield", 0, 4);
});

test("the panel switch takes the dome down and puts it up again", () => {
  const { h, ada } = shieldCamp();
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  feed(h, ref, 5);
  h.run(11000);
  expect(useDevice(h, ada, ref, 0)).toBe(RESULT_OK);
  h.run(300);
  expect(h.host.devices.openFor(h.client(ada)!.pid)).toBe(h.host.devices.at(ref)!.id);
  expect(useDevice(h, ada, ref, 1)).toBe(RESULT_OK);
  h.run(300);
  expect(fieldAt(h, ref)).toBeNull();
  expect(useDevice(h, ada, ref, 1)).toBe(RESULT_OK);
  h.run(300);
  expect(fieldAt(h, ref)?.state).toBe("up");
});

test("ModulesOff leaves the tek shield module out", async () => {
  const on = (await loadModules([], "")).map((d) => d.name);
  const off = (await loadModules([], "", "tekshield")).map((d) => d.name);
  expect(on).toContain("tekshield");
  expect(off).not.toContain("tekshield");
});

test("the [TekShields] rows reach the field a shield raises", () => {
  const { h, ada } = shieldCamp({
    rules: { TekShieldHealth: 5000, TekShieldTakes: "0,0,1,1,1,1", ShieldRegenDelayInSeconds: 20, TekShieldRegenPerSecond: 7, TekShieldMinRadius: 9, TekShieldMaxRadius: 30, TekShieldTrapsEnemies: true, TekShieldEjectsOnLogin: false, TekShieldResizeMetresPerSecond: 3 },
  });
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  feed(h, ref, 3);
  h.run(11000);
  const f = fieldAt(h, ref)!;
  expect([f.pool, f.takes, f.regenDelay, f.regen, f.radius, f.eject]).toEqual([5000, [0, 0, 1, 1, 1, 1], 20, 7, 9, false]);
  expect(f.flags & FIELD_BAR_OUT).toBe(FIELD_BAR_OUT);
  // Grown to the largest at 3 m a second.
  expect(useDevice(h, ada, ref, 2, 300)).toBe(RESULT_OK);
  h.run(3000);
  const t = h.host.combat.fields.table;
  expect(t.radiusAt(f.id, h.world.tick)).toBeGreaterThan(14);
  expect(t.radiusAt(f.id, h.world.tick)).toBeLessThan(20);
});

test("a broken shield rises after ShieldRespawnDelayInSeconds, its generator wounded", () => {
  const { h, ada } = shieldCamp({ rules: { ShieldRespawnDelayInSeconds: 5 } });
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  feed(h, ref, 3);
  h.run(11000);
  const f = fieldAt(h, ref)!;
  h.host.fieldEngine.breakRow(f.id, 0);
  h.run(500);
  expect(fieldAt(h, ref)!.state).toBe("down");
  const t = h.world.structs.chunks[ref >>> 16]!;
  expect(t.hp[ref & 65535]).toBe(Math.floor(h.reg.maxHp[t.kind[ref & 65535]!]! * 0.1));
  // Its element went with the break: it rises again once fed.
  expect(held(h, ref)).toBe(0);
  feed(h, ref, 2);
  h.run(16000);
  expect(fieldAt(h, ref)!.state).toBe("up");
});

test("TekShieldBreaksGenerator takes the generator with the shield", () => {
  const { h, ada } = shieldCamp({ rules: { TekShieldBreaksGenerator: true } });
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  feed(h, ref, 3);
  h.run(11000);
  h.host.fieldEngine.breakRow(fieldAt(h, ref)!.id, 0);
  h.run(500);
  expect(h.host.devices.at(ref)).toBeNull();
  expect(h.host.fieldEngine.rows()).toEqual([]);
});

test("a live map cap is independent of the spacing and tribe cap", () => {
  const { h, ada, at } = shieldCamp({ rules: { MaxTekShields: 1, MinShieldPlacementDistanceInFoundations: 2 } });
  setDown(h, ada, "core:piece_tek_shield", 0, 4);
  put(h, ada, { x: at.x + 15, z: at.z });
  expect(() => setDown(h, ada, "core:piece_tek_shield", 0, 4)).toThrow();
  expect(h.host.setSetting("MaxTekShields", "2")).toBe("");
  expect(h.host.setSetting("TekShieldsPerTribe", "1")).toBe("");
  expect(() => setDown(h, ada, "core:piece_tek_shield", 0, 4)).toThrow();
  expect(h.host.setSetting("TekShieldsPerTribe", "2")).toBe("");
  expect(h.host.setSetting("MinShieldPlacementDistanceInFoundations", "6")).toBe("");
  expect(() => setDown(h, ada, "core:piece_tek_shield", 0, 4)).toThrow();
  expect(h.host.setSetting("MinShieldPlacementDistanceInFoundations", "5")).toBe("");
  setDown(h, ada, "core:piece_tek_shield", 0, 4);
  h.host.shutdown();
});

test("a tek shield whose field would overlap another's is refused", () => {
  const { h, ada, at } = shieldCamp({ rules: { MinShieldPlacementDistanceInFoundations: 0 } });
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  feed(h, ref, 3);
  h.run(11000);
  expect(useDevice(h, ada, ref, 2, 300)).toBe(RESULT_OK);
  h.run(30000);
  put(h, ada, { x: at.x + 32, z: at.z });
  expect(() => setDown(h, ada, "core:piece_tek_shield", 0, 4)).toThrow();
  put(h, ada, { x: at.x + 40, z: at.z });
  setDown(h, ada, "core:piece_tek_shield", 0, 4);
});

/** The panel's actions by place (modules/tekshield.ts). */
const [OPEN, TOGGLE, , , TYPE] = [0, 1, 2, 3, 4];

/** A shield standing 4 m north of ada, fed. */
function standingShield(o: CampOptions = {}) {
  const c = shieldCamp(o);
  const ref = setDown(c.h, c.ada, "core:piece_tek_shield", 0, 4);
  feed(c.h, ref, 20);
  c.h.run(11000);
  return { ...c, ref };
}

test("an open shield can take fuel and open its controls even at fixture zero", () => {
  const { h, ada } = shieldCamp({ at: { x: 32, z: 32 }, items: { piece_tek_shield: 1, element: 2, piece_storage_box: 1 } });
  const shield = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  const box = setDown(h, ada, "core:piece_storage_box", -3, 0);
  const open = (ref: number) => {
    expect(send(h, ada, CMD_STRUCT, (w) => (w.u32(ref), w.u8(STRUCT_USE), w.u16(NO_PIN)))).toBe(RESULT_OK);
    h.run(200);
  };
  expect(shield).toBe(0);
  open(shield);
  expect(ada.open?.deviceRef).toBe(shield);
  const fuel = h.reg.index.get(ELEMENT)!;
  expect(send(h, ada, CMD_MOVE, (w) => {
    w.bits(BOX_SELF, 1);
    w.varint(ada.inventory!.item.indexOf(fuel));
    w.bits(BOX_OPEN, 1);
    w.varint(MOVE_AUTO);
    w.u16(0);
    w.u16(fuel);
  })).toBe(RESULT_OK);
  h.run(200);
  expect([ada.inventory!.total(fuel), ada.open!.inventory.total(fuel)]).toEqual([0, 2]);
  expect(useDevice(h, ada, ada.open!.deviceRef!, OPEN)).toBe(RESULT_OK);
  h.run(200);
  expect(panelOf(ada)?.ref).toBe(shield);
  open(box);
  expect(ada.open?.kind).toBe(h.reg.index.get("core:storage_box"));
  expect(ada.open?.deviceRef).toBeUndefined();
  h.host.shutdown();
});

test("an open shield keeps its controls when its deck crosses a chunk edge", () => {
  const { h, ada, me } = shieldCamp({ at: { x: CHUNK_SIZE - 1, z: 32 } });
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 3);
  const rec = h.host.fixtures.find(ref)!;
  const { structs } = h.world;
  const floor = start(h.world, h.reg.index.get("core:foundation_wood")!, rec.x, rec.y - 1, rec.z, 0, me.team);
  const frame = structs.frames.get(structs.frameAt(floor))!;
  frame.carrier = me.pid;
  structs.putOnDeck(ref, frame);
  expect(send(h, ada, CMD_STRUCT, (w) => (w.u32(ref), w.u8(STRUCT_USE), w.u16(NO_PIN)))).toBe(RESULT_OK);
  h.run(200);
  expect(ada.open?.deviceRef).toBe(ref);
  expect(structs.moveFrame(frame.gid, frame.ox + 2 * STRUCT_UNITS, frame.oy, frame.oz, frame.yaw)).toBe(true);
  h.run(200);
  expect(rec.at).not.toBe(ref);
  expect(ada.open?.deviceRef).toBe(rec.at);
  expect(useDevice(h, ada, ada.open!.deviceRef!, OPEN)).toBe(RESULT_OK);
  h.run(200);
  expect(panelOf(ada)?.ref).toBe(rec.at);
  h.host.shutdown();
});

test("the panel's Type row makes a shield Vacuum: its field is dry and burns twice", () => {
  const { h, ada, ref } = standingShield();
  expect(useDevice(h, ada, ref, OPEN)).toBe(RESULT_OK);
  h.run(200);
  const row = panelOf(ada)!.rows.find((r) => r.type === ROW_CHOICE);
  expect(row?.type === ROW_CHOICE ? [row.label, row.options, row.at] : null).toEqual(["Type", ["Shield", "Vacuum"], 0]);
  const plain = fieldAt(h, ref)!;
  expect([plain.flags & FIELD_DRY, plain.burn!.perHour]).toEqual([0, 360]);
  expect(useDevice(h, ada, ref, TYPE, 1)).toBe(RESULT_OK);
  h.run(300);
  const f = fieldAt(h, ref)!;
  expect([f.id, f.flags & FIELD_DRY, f.burn!.perHour, h.host.devices.at(ref)!.bag.vacuum]).toEqual([plain.id, FIELD_DRY, 720, true]);
  const t = h.host.combat.fields.table;
  expect(t.dryAt(f.x, f.y + 1, f.z, h.world.tick)).toBe(true);
  // Back to Shield, from the lead on.
  expect(useDevice(h, ada, ref, TYPE, 0)).toBe(RESULT_OK);
  h.run(300);
  expect([fieldAt(h, ref)!.flags & FIELD_DRY, t.dryAt(f.x, f.y + 1, f.z, h.world.tick)]).toEqual([0, false]);
});

test("TekShieldVacuumBurn sets a vacuum shield's element rate", () => {
  const { h, ada, ref } = standingShield({ rules: { TekShieldVacuumBurn: 3 } });
  expect(useDevice(h, ada, ref, TYPE, 1)).toBe(RESULT_OK);
  h.run(300);
  expect(fieldAt(h, ref)!.burn!.perHour).toBe(1080);
});

test("TekShieldVacuum turned off makes a vacuum shield plain and refuses the type", () => {
  const { h, ada, ref } = standingShield();
  expect(useDevice(h, ada, ref, TYPE, 1)).toBe(RESULT_OK);
  h.run(300);
  expect(h.host.setSetting("TekShieldVacuum", "False")).toBe("");
  h.run(300);
  const f = fieldAt(h, ref)!;
  expect([f.flags & FIELD_DRY, f.burn!.perHour, h.host.devices.at(ref)!.bag.vacuum]).toEqual([0, 360, false]);
  useDevice(h, ada, ref, TYPE, 1);
  h.run(300);
  expect([fieldAt(h, ref)!.flags & FIELD_DRY, h.host.devices.at(ref)!.bag.vacuum]).toEqual([0, false]);
  expect(useDevice(h, ada, ref, OPEN)).toBe(RESULT_OK);
  h.run(200);
  expect(panelOf(ada)!.rows.some((r) => r.type === ROW_CHOICE)).toBe(false);
});

test("a vacuum shield switched off floods at the lead's end, told before it", () => {
  const { h, ada, ref } = standingShield();
  expect(useDevice(h, ada, ref, TYPE, 1)).toBe(RESULT_OK);
  h.run(500);
  const f = fieldAt(h, ref)!, id = f.id;
  expect(ada.fields).toBeInstanceOf(ClientFields);
  const server = h.host.combat.fields.table, client = (ada.fields as ClientFields).table!;
  expect(client.dryAt(f.x, f.y + 1, f.z, h.world.tick)).toBe(true);
  expect(useDevice(h, ada, ref, TOGGLE)).toBe(RESULT_OK);
  // Not freed: standing down from its lead on, and the session holds that change before it takes effect.
  const since = server.since[id]!;
  expect([fieldAt(h, ref), server.used[id], server.state[id], since > h.world.tick]).toEqual([null, 1, FIELD_DOWN, true]);
  h.run(50);
  expect([client.since[id], client.state[id], client.stateAt(id, since - 1)]).toEqual([since, FIELD_DOWN, FIELD_UP]);
  for (const t of [server, client]) expect([t.dryAt(f.x, f.y + 1, f.z, since - 1), t.dryAt(f.x, f.y + 1, f.z, since)]).toEqual([true, false]);
  h.run(((FIELD_LEAD * 2 + 4) * 1000) / TICK_RATE);
  expect([server.used[id], client.used[id]]).toEqual([0, 0]);
  // Switched on again it rises as a new dome, dry again.
  expect(useDevice(h, ada, ref, TOGGLE)).toBe(RESULT_OK);
  h.run(500);
  const again = fieldAt(h, ref)!;
  expect([again.state, again.flags & FIELD_DRY]).toEqual(["up", FIELD_DRY]);
});

test("a vacuum shield switched on again during its flood rises again", () => {
  const { h, ada, ref } = standingShield();
  expect(useDevice(h, ada, ref, TYPE, 1)).toBe(RESULT_OK);
  h.run(500);
  expect(useDevice(h, ada, ref, TOGGLE)).toBe(RESULT_OK);
  expect(useDevice(h, ada, ref, TOGGLE)).toBe(RESULT_OK);
  h.run(1000);
  const f = fieldAt(h, ref)!;
  expect([f.state, f.flags & FIELD_DRY, h.host.fieldEngine.rows().length]).toEqual(["up", FIELD_DRY, 1]);
});
