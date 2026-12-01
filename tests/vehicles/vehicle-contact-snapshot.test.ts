import { expect, test } from 'bun:test';
import { JET_VEHICLE } from '../../content/vehicles/jet.ts';
import { familyOf } from '../../shared/sim/families.ts';
import '../../shared/sim/families/jet.ts';
import { Body } from '../../shared/sim/character.ts';
import { COMPACT_VEHICLE } from '../../content/vehicles/compact.ts';
import { BitReader, BitWriter } from '../../shared/net/codec.ts';
import { CONTACT_HEADER_BITS, CONTACT_LINEAR, CONTACT_MECHANICAL, ContactBaseline, ContactSnapshot, contactBody, publicContactBody, readContacts, writeContacts } from '../../shared/net/contact.ts';
import { makeHandle } from '../../shared/ids.ts';
import { stepVehicleBody } from '../../shared/sim/vehicle-body.ts';
import { flatWorld } from '../fixtures/world.ts';

function snapshot() {
  const world = flatWorld(), out = new ContactSnapshot();
  out.owner = makeHandle(18, 4); out.epoch = 27; out.count = 16;
  for (let i = 0; i < out.count; i++) {
    const p = out.rows[i]!, b = p.body;
    p.handle = makeHandle(40 + i, i + 1); p.epoch = 3;
    p.mass = i === 0 ? 1100.00000004 : 1100; p.radius = .432123456; p.height = 1.5123456789;
    p.response = i % 3 === 0 ? 'protected' : i % 3 === 1 ? 'fixed' : 'dynamic';
    b.kind = world.kind('core:compact'); b.vehicle = true; b.fuel = 40; b.vehiclePayloadMass = 280;
    b.x = 40; b.z = 40;
    for (let t = 0; t < 20; t++) stepVehicleBody(world, b, -45, 127, 0, COMPACT_VEHICLE);
    p.kind = b.kind; p.vehicle = true; p.parkingBrake = i % 2 === 0; p.grounded = b.grounded;
    contactBody(b, p.state);
  }
  return out;
}

test('contact snapshot carries only public motion with exact capsule shapes and qualified identities', () => {
  const src = snapshot(), dst = new ContactSnapshot(), w = new BitWriter(4096), r = new BitReader();
  writeContacts(w, src, 4096 * 8);
  expect(w.overflow).toBe(false);
  r.reset(w.bytes()); expect(readContacts(r, dst, 100)).toBe(true);
  expect([dst.tick, dst.owner, dst.epoch, dst.count, dst.truncated]).toEqual([100, src.owner, 27, 16, false]);
  for (let i = 0; i < src.count; i++) {
    const a = src.rows[i]!, b = dst.rows[i]!;
    for (const key of [...CONTACT_LINEAR, ...CONTACT_MECHANICAL]) expect(b.body[key]).toBe(Math.fround(a.body[key]));
    expect([b.handle, b.epoch, b.response, b.mass, b.radius, b.height]).toEqual([a.handle, a.epoch, a.response, a.mass, a.radius, a.height]);
    expect(b.parkingBrake).toBe(a.parkingBrake);
    expect(b.body.vehiclePayloadMass).toBe(0); expect(b.body.fuel).toBe(0);
  }
});

test('a driver meets only a nearby jet wheel that its contact snapshot shows', () => {
  const src = new ContactSnapshot(), dst = new ContactSnapshot(), w = new BitWriter(512), r = new BitReader();
  src.owner = makeHandle(18, 4); src.count = 1;
  const row = src.rows[0]!, body = new Body();
  row.handle = makeHandle(19, 4); row.vehicle = true; row.mass = 10000;
  const world = flatWorld();
  row.kind = world.kind('core:jet');
  body.vehicle = true; body.kind = row.kind; body.x = body.z = 40; body.y = 1.3;
  const car = { x: 40, y: 0, z: 40 + JET_VEHICLE.spec.noseGear, pitch: 0, yaw: 0, roll: 0 };
  const family = familyOf(COMPACT_VEHICLE)!;
  for (const gear of [0, 1]) {
    body.vehicleGear = gear;
    publicContactBody(body, row.body, JET_VEHICLE);
    w.reset(); writeContacts(w, src, 4096); r.reset(w.bytes());
    expect(readContacts(r, dst, 1)).toBe(true);
    const jet = dst.rows[0]!.state;
    expect(jet.gear).toBe(gear);
    expect(!!family.meetsVehicle(COMPACT_VEHICLE, car, JET_VEHICLE, jet)).toBe(gear !== 0);
  }
  const parked = { x: body.x, y: body.y, z: body.z, pitch: 0, yaw: 0, roll: 0 };
  expect(family.meetsVehicle(COMPACT_VEHICLE, car, JET_VEHICLE, parked)).not.toBeNull();
});

test('every contact packet budget keeps its priority prefix and leaves the following view readable', () => {
  const src = snapshot(), dst = new ContactSnapshot(), r = new BitReader();
  for (const bytes of [9, 32, 128, 240, 480, 960]) {
    const w = new BitWriter(bytes + 4), budget = bytes * 8;
    writeContacts(w, src, budget);
    expect(w.overflow).toBe(false); expect(w.pos).toBeLessThanOrEqual(budget);
    w.u32(0xcafef00d);
    expect(w.overflow).toBe(false);
    r.reset(w.bytes()); expect(readContacts(r, dst, 100)).toBe(true);
    expect(r.u32()).toBe(0xcafef00d); expect(r.overflow).toBe(false);
    expect(dst.truncated).toBe(true);
    for (let i = 0; i < dst.count; i++) expect(dst.rows[i]!.handle).toBe(src.rows[i]!.handle);
    if (bytes === 480) expect(dst.count).toBeGreaterThanOrEqual(2);
  }
  const w = new BitWriter(16);
  writeContacts(w, src, CONTACT_HEADER_BITS);
  expect(w.pos).toBe(CONTACT_HEADER_BITS);
  r.reset(w.bytes()); expect(readContacts(r, dst, 100)).toBe(true); expect(dst.count).toBe(0);
});

test('contact decoding rejects malformed counts, non-finite physical facts and truncated bodies', () => {
  const src = snapshot(), dst = new ContactSnapshot(), w = new BitWriter(4096), r = new BitReader();
  w.bool(true); w.u32(src.owner); w.u32(0); w.bits(17, 5); w.bool(false);
  r.reset(w.bytes()); expect(readContacts(r, dst, 1)).toBe(false);
  src.count = 1;
  for (const field of ['mass', 'vx', 'vehicleQw'] as const) {
    w.reset();
    const p = src.rows[0]!, object = field === 'mass' ? p : p.body, key = field as keyof typeof object;
    const old = object[key];
    (object as unknown as Record<string, number>)[field] = NaN;
    writeContacts(w, src, 4096 * 8);
    r.reset(w.bytes()); expect(readContacts(r, dst, 2)).toBe(false);
    (object as unknown as Record<string, unknown>)[field] = old;
  }
  w.reset(); writeContacts(w, src, 4096 * 8);
  r.reset(w.bytes().subarray(0, w.byteLength - 4)); expect(readContacts(r, dst, 3)).toBe(false);
});


test('private survivor/vehicle changes do not alter contact packet bytes', () => {
  const src = snapshot(), w = new BitWriter(4096); src.count = 1;
  writeContacts(w, src, 32768); const before = w.bytes().slice();
  const b = src.rows[0]!.body;
  Object.assign(b, { fuel: 3, vehiclePayloadMass: 473, vehicleFlooding: .72, vehicleHullCondition: .1,
    vehicleEngineCondition: .3, vehicleRpm: 7182, stamina: 3, staminaMax: 273, speedQ: 1684, swimQ: 1148,
    yaw: 54321, pitch: -3456, held: 71, rounds: 9, act: 2, bloom: 12, kick: 17 });
  w.reset(); writeContacts(w, src, 32768); expect(w.bytes()).toEqual(before);
});

test('bounded decoder rejects out-of-map motion, unreasonable shapes and duplicate identities before queries', () => {
  const src = snapshot(), dst = new ContactSnapshot(), w = new BitWriter(4096), r = new BitReader(); src.count = 1;
  const p = src.rows[0]!;
  const invalid = (edit: () => void, undo: () => void) => {
    edit(); w.reset(); writeContacts(w, src, 32768); r.reset(w.bytes());
    expect(readContacts(r, dst, 100, 128, 128)).toBe(false); undo();
  };
  const oldX = p.body.x;
  invalid(() => { p.body.x = 130; }, () => { p.body.x = oldX; });
  const oldV = p.body.vx;
  invalid(() => { p.body.vx = 257; }, () => { p.body.vx = oldV; });
  const radius = p.radius;
  invalid(() => { p.radius = 65; }, () => { p.radius = radius; });
  const handle = p.handle;
  invalid(() => { p.handle = src.owner; }, () => { p.handle = handle; });
  invalid(() => { src.count = 2; src.rows[1]!.handle = handle; }, () => { src.count = 1; });
});


test('a reused decoder row clears the vehicle-only parking bit before reading the next actor and packet tail', () => {
  const src = snapshot(), dst = new ContactSnapshot(), w = new BitWriter(1024), r = new BitReader(); src.count = 1;
  const row = src.rows[0]!; row.parkingBrake = true;
  writeContacts(w, src, 8000); r.reset(w.bytes()); expect(readContacts(r, dst, 100)).toBe(true);
  expect(dst.rows[0]!.parkingBrake).toBe(true);
  row.vehicle = false; row.body.vehicle = false;
  w.reset(); writeContacts(w, src, 8000); w.u32(0xcafef00d); r.reset(w.bytes());
  expect(readContacts(r, dst, 101)).toBe(true); expect(dst.rows[0]!.parkingBrake).toBe(false);
  expect(r.u32()).toBe(0xcafef00d); expect(r.overflow).toBe(false);
});

test('acknowledged contacts grow past a truncated packet and survive loss and reordering', () => {
  const src = snapshot(), dst = new ContactSnapshot(), w = new BitWriter(324), r = new BitReader();
  const sent = new ContactBaseline(), received = new ContactBaseline();
  function packet(ack: boolean, tick: number) {
    w.reset();
    const count = writeContacts(w, src, 320 * 8, sent);
    w.u32(0x51de);
    if (ack) {
      r.reset(w.bytes());
      expect(readContacts(r, dst, tick, 128, 128, received)).toBe(true);
      expect(r.u32()).toBe(0x51de);
      expect(dst.count).toBe(count);
      for (let i = 0; i < count; i++) {
        const a = src.rows[i]!, b = dst.rows[i]!;
        expect([b.handle, b.parkingBrake, b.radius, b.epoch, b.hitched, b.body.vx]).toEqual(
          [a.handle, a.parkingBrake, a.radius, a.epoch, a.hitched, Math.fround(a.body.vx)]);
      }
      received.keep(dst, count);
      sent.keep(src, count);
    }
    return count;
  }
  expect(packet(true, 100)).toBeLessThan(src.count);
  src.rows[0]!.body.vx = 17;
  packet(false, 101);
  src.rows[0]!.body.vx = 7;
  for (let i = 0; i < 10 && received.count < src.count; i++) packet(true, 102 + i);
  expect(received.count).toBe(src.count);
  w.reset(); writeContacts(w, src, 320 * 8, sent);
  expect(w.pos).toBe(CONTACT_HEADER_BITS + src.count);
  const first = src.rows[0]!;
  src.rows[0] = src.rows[3]!; src.rows[3] = first;
  first.radius = .79; first.parkingBrake = false;
  src.rows[1]!.handle = makeHandle(41, 8); src.rows[1]!.epoch++; src.rows[2]!.hitched = true;
  expect(packet(true, 120)).toBe(src.count);
  src.epoch++;
  expect(packet(true, 121)).toBeLessThan(src.count);
});

test('four cars steering under power fit the contact budget as their poses change', () => {
  const src = snapshot(), dst = new ContactSnapshot(), sent = new ContactBaseline(), received = new ContactBaseline();
  const world = flatWorld(), w = new BitWriter(320), r = new BitReader();
  src.count = 4;
  for (let tick = 0; tick < 12; tick++) {
    for (let i = 0; i < src.count; i++) {
      const p = src.rows[i]!;
      for (let step = 0; step < 3; step++) stepVehicleBody(world, p.body, i % 2 ? 70 : -70, 127, 0, COMPACT_VEHICLE);
      p.grounded = p.body.grounded;
    }
    w.reset();
    const count = writeContacts(w, src, 320 * 8, sent);
    expect(w.overflow).toBe(false);
    r.reset(w.bytes());
    expect(readContacts(r, dst, tick, 256, 256, received)).toBe(true);
    if (tick >= 4) expect(count).toBe(4);
    for (let i = 0; i < count; i++) {
      for (const key of [...CONTACT_LINEAR, ...CONTACT_MECHANICAL]) expect(dst.rows[i]!.body[key]).toBe(Math.fround(src.rows[i]!.body[key]));
    }
    sent.keep(src, count); received.keep(dst, count);
  }
});
