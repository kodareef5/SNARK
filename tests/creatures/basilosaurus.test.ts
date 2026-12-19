import { ZONE_TORSO } from "../../shared/anim/human.ts";
import { expect, test } from "bun:test";
import { basilosaurus } from "../../server/basilosaurus.ts";
import { TICK_DT, TICK_RATE } from "../../shared/coords.ts";
import { BOX_SELF, CMD_MOVE, RESULT_OK } from "../../shared/net/protocol.ts";
import { BTN_JUMP, BTN_PRIMARY, BTN_SPRINT, Body, MF_ROOTED, MODE_SWIM, aquaticFloor, stepBody } from "../../shared/sim/character.ts";
import { HOTBAR_SLOTS } from "../../shared/sim/items.ts";
import { V_HEALTH, V_OXYGEN } from "../../shared/sim/vitals.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { MapWater } from "../../shared/world/water.ts";
import { flatMap } from "../fixtures/map.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { flatWorld } from "../fixtures/world.ts";
import { camp, creature, id, pilot, press, ride, send, tame, until, use, type Camp } from "../kit/kit.ts";

const seaLevel = 26;

function trench() {
  const place = { map: writeMap(flatMap(4, { seaLevel })), at: () => ({ x: 128, z: 128 }) };
  const c = camp({ place, items: { meat_prime: 1 }, god: true, rules: { DinoCharacterHealthRecoveryMultiplier: 0 } });
  const { h, ada } = c;
  h.world.ents.setPosition(h.ent(ada), 128, 24.4, 128);
  h.world.history.discontinuity(h.ent(ada));
  h.run(350);
  return c;
}

function whale({ h, ada }: Camp) {
  return tame(h, ada, "basilosaurus", { at: { x: 131, y: 23, z: 128 }, saddled: true });
}

test("a swimmer offers prime meat by hand and wins a wild Basilosaurus", () => {
  const { h, ada, me } = trench();
  try {
    const { e, rec } = creature(h, "basilosaurus", { x: 131, y: 23, z: 128 });
    const inv = ada.inventory!, meat = id("meat_prime");
    expect(send(h, ada, CMD_MOVE, w => {
      w.bits(BOX_SELF, 1); w.varint(inv.item.indexOf(meat)); w.bits(BOX_SELF, 1);
      w.varint(inv.hotbar + HOTBAR_SLOTS - 1); w.u16(0); w.u16(meat);
    })).toBe(RESULT_OK);
    use(h, ada, e);
    expect(rec.team).toBe(me.team);
    expect(rec.out).toBe(false);
    expect(h.host.items.inv(me).total(meat)).toBe(0);
    expect(rec.vitals!.max[V_OXYGEN]).toBe(0);
    expect(h.reg.incubateTicks[rec.kind]).toBeGreaterThan(0);
    expect(h.reg.breedEgg[rec.kind]).toBe(0);
  } finally { h.host.shutdown(); }
});

test("a ridden whale heals in the shallows and takes pressure damage at depth", () => {
  const c = trench(), { h, ada } = c;
  try {
    const { e, rec } = whale(c), { survival } = h.host, { ents } = h.world;
    expect(h.reg.craftAt[rec.saddle]).toBe(id("smithy"));
    ride(h, ada, e);
    const p = pilot(h, ada);
    p.yaw = p.pitch = 0;
    expect(ents.mode[e]).toBe(MODE_SWIM);
    survival.add(rec, V_HEALTH, -100);
    const health = () => survival.value(rec, V_HEALTH);
    const hurt = health();
    h.run(1000);
    expect(health() - hurt).toBeCloseTo(15);
    const move = (depth: number) => {
      ents.setPosition(e, ents.x[e]!, seaLevel - depth, ents.z[e]!);
      h.world.history.discontinuity(e);
      h.run(1000);
    };
    move(10);
    expect(health() - hurt).toBeCloseTo(15);
    move(21);
    expect(health() - hurt).toBeCloseTo(9);
    p.moveZ = 1;
    p.pitch = .6;
    p.buttons = BTN_SPRINT;
    h.run(1300);
    expect(Math.hypot(ents.vx[e]!, ents.vy[e]!, ents.vz[e]!)).toBeCloseTo(11.2, 1);
    expect(ents.y[e]!).toBeGreaterThan(8);
    expect(ada.own.mode).toBe(MODE_SWIM);
  } finally { h.host.shutdown(); }
});

test("a rider can steer in reverse without sprinting", () => {
  const c = trench(), { h, ada } = c;
  try {
    const { e } = whale(c), { ents } = h.world;
    ride(h, ada, e);
    const p = pilot(h, ada);
    p.yaw = p.pitch = 0;
    expect(until(h, () => ents.yaw[e] === 0, 5)).toBe(true);
    const z = ents.z[e]!;
    p.moveZ = -1;
    p.buttons = BTN_SPRINT;
    h.run(1000);
    expect(ents.z[e]).toBeLessThan(z - 1);
    expect(ents.vz[e]).toBeCloseTo(-2);
    expect(ada.own.vz).toBeCloseTo(-2);
    p.yaw = Math.PI / 4;
    h.run(600);
    expect(ents.vx[e]).toBeLessThan(-.5);
    expect(ada.own.vx).toBeLessThan(-.5);
  } finally { h.host.shutdown(); }
});

function shoal() {
  const w = flatWorld(), { hf } = w;
  hf.seaLevel = 8;
  for (let z = 0; z < hf.nz; z++) for (let x = 0; x < hf.nx; x++) hf.setSample(x, z, Math.max(0, z * hf.cell - 64));
  const b = new Body();
  b.kind = w.kind("core:basilosaurus");
  b.x = 64; b.z = 65; b.y = 5.2;
  const p = w.reg.tamedMove[b.kind]!;
  const floor = () => aquaticFloor(hf, b.x, b.z, b.yaw, p, b.y);
  const swim = (ticks: number, move: number, yaw = 0, buttons = BTN_SPRINT) => {
    for (let i = 0; i < ticks; i++) stepBody(w, b, 0, move, yaw, 0, buttons, p, TICK_DT);
  };
  return { b, w, swim, floor };
}

test("a stranded whale can ease off a bank and steer back into deep water", () => {
  const { b, swim, floor } = shoal();
  expect(floor()).toBe(Infinity);
  swim(5, 127);
  expect(b.z).toBe(65);
  b.mflags = MF_ROOTED;
  swim(5, -127);
  expect(b.z).toBe(65);
  b.mflags = 0;
  swim(15, -127, 1024, BTN_SPRINT | BTN_JUMP);
  expect(b.yaw).toBe(1024);
  expect(b.z).toBeCloseTo(64.5, 1);
  expect(floor()).toBe(Infinity);
  swim(50, -127);
  expect(Number.isFinite(floor())).toBe(true);
  expect(b.vz).toBeCloseTo(-2);
  expect(b.mode).toBe(MODE_SWIM);
});

test("a whale with a grounded tail can pull forward into open water", () => {
  const { b, swim, floor } = shoal();
  b.yaw = 32768;
  b.z = 60;
  expect(floor()).toBe(Infinity);
  swim(5, -127, b.yaw);
  expect(b.z).toBe(60);
  swim(15, 127, b.yaw);
  expect(b.z).toBeCloseTo(59.5);
  swim(35, 127, b.yaw);
  expect(Number.isFinite(floor())).toBe(true);
});

test("a whale with its nose outside a lake can back into it", () => {
  const { b, w, swim, floor } = shoal(), { hf } = w;
  hf.seaLevel = -Infinity;
  hf.water = MapWater.fromGrid(w.dims, hf.minY, hf.stepY, 64, [{ name: "Lake", level: 40 * 256 }], Uint16Array.of(1, 1, 0, 0));
  b.z = 60;
  expect(floor()).toBe(Infinity);
  swim(10, 127);
  expect(b.z).toBe(60);
  swim(15, -127);
  expect(b.z).toBeCloseTo(59.5);
  swim(20, -127);
  expect(Number.isFinite(floor())).toBe(true);
});

test("a whale can back down a slope with its belly on the bottom", () => {
  const { b, swim, floor } = shoal();
  b.z = 70; b.y = 6.42;
  expect(floor()).toBe(Infinity);
  swim(15, -127);
  expect(b.z).toBeCloseTo(69.5);
  expect(b.y).toBeCloseTo(5.92, 1);
});

test("a whale cannot swim onto a bank or travel on dry ground", () => {
  const { b, swim, floor } = shoal();
  b.z = 62;
  swim(20, 127);
  expect(b.z).toBeGreaterThan(63);
  expect(Number.isFinite(floor())).toBe(true);
  const stopped = b.z;
  swim(15, -127);
  expect(b.z).toBeLessThan(stopped - .5);
  b.z = 75; b.y = 12;
  swim(10, -127);
  expect(b.z).toBe(75);
});

test("an awake tame produces one oil a minute and pauses at twenty", () => {
  const c = trench(), { h } = c;
  try {
    const { rec } = whale(c), { creatures, survival, items, records } = h.host;
    const sea = basilosaurus(h.world, creatures, records, survival, items);
    const oil = id("oil"), pulse = (120 - rec.pid % 60) * TICK_RATE;
    const inv = items.inv(rec);
    items.mint(rec, oil, 19);
    sea.step(pulse - TICK_RATE);
    expect(inv.total(oil)).toBe(19);
    sea.step(pulse);
    expect(inv.total(oil)).toBe(20);
    sea.step(pulse + 60 * TICK_RATE);
    expect(inv.total(oil)).toBe(20);
    expect(items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

artTest("the whale's jaws reach prey ahead of a swimmer in the saddle", () => {
  const c = trench(), { h, ada } = c;
  try {
    const { e } = whale(c), { ents } = h.world;
    ride(h, ada, e);
    const p = pilot(h, ada);
    p.yaw = p.pitch = 0;
    expect(until(h, () => ents.yaw[e] === 0, 5)).toBe(true);
    const prey = creature(h, "anglerfish", { x: ents.x[e]!, y: ents.y[e]! + .9, z: ents.z[e]! + 6.3 });
    const health = () => h.host.survival.value(prey.rec, V_HEALTH);
    const before = health();
    press(h, ada, BTN_PRIMARY);
    expect(until(h, () => health() < before, 1)).toBe(true);
  } finally { h.host.shutdown(); }
});

test("a swimmer meets an allied whale at its flank and can dive below it", () => {
  const c = trench(), { h, ada } = c;
  try {
    const { e } = whale(c), a = h.world.ents, swimmer = h.ent(ada);
    a.yaw[e] = 0;
    h.host.creatures.mind.face(e, 131, 140);
    h.run(300);
    const p = pilot(h, ada);
    p.yaw = Math.PI / 2;
    p.pitch = 0;
    p.moveZ = 1;
    h.run(2000);
    expect(a.x[swimmer]).toBeGreaterThan(128.5);
    expect(a.x[swimmer]).toBeLessThan(a.x[e]! - 1.2);
    p.pitch = -1.4;
    h.run(2300);
    expect(a.y[swimmer]).toBeLessThan(a.y[e]! - 2);
    p.pitch = 0;
    h.run(2000);
    expect(a.x[swimmer]).toBeGreaterThan(a.x[e]! + 1);
  } finally { h.host.shutdown(); }
});

test("Basilosaurus carries a rider through a jellyfish sting", () => {
  const c = trench(), { h, ada, me } = c;
  try {
    const { e, rec } = whale(c), { ents } = h.world;
    ride(h, ada, e);
    const source = creature(h, "cnidaria", { x: 140, y: 22, z: 128 }).rec;
    const sting = h.reg.combat[source.kind]!.primary!;
    const hp = h.host.survival.value(rec, V_HEALTH);
    h.host.combat.creatureContact(source, e, sting, undefined,
      [ents.x[e]!, ents.y[e]! + 1, ents.z[e]!], ZONE_TORSO, 1);
    expect(h.host.survival.value(rec, V_HEALTH)).toBeLessThan(hp);
    expect(ents.seat[h.ent(ada)]).toBeTruthy();
    for (const r of [rec, me]) expect(h.host.buffs.has(r, id("jelly_stun"))).toBe(false);
  } finally { h.host.shutdown(); }
});
