import { expect, test } from "bun:test";
import { SNAP_BODIES } from "../../client/core/net-tap.ts";
import { RemoteSample, type ClientSession } from "../../client/core/session.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { JACKED_OUT, JACK_HAUL, JACK_HELD, JACK_WIND, heldRecoilOf, jackFraction, packJackHeld, packSeatMove, seatMoveOf } from "../../shared/anim/reactions.ts";
import { RESULT_OK, S_SNAPSHOT } from "../../shared/net/protocol.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { EntityView, SentView, readViewDelta, writeViewDelta } from "../../shared/net/view.ts";
import { EntityStore, F_PLAYER } from "../../shared/sim/entities.ts";
import { DOOR_SLOT } from "../../shared/sim/seats.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";

function measure(watcher: ClientSession, survivor: number, compact: number) {
  const bits = { riders: 0, seats: 0, car: 0, owner: 0, snapshots: 0, received: 0, frames: 0 };
  watcher.tap = {
    sent() {},
    received(kind, _sub, bytes) {
      bits.received += bytes;
      if (kind === S_SNAPSHOT) { bits.snapshots += bytes; bits.frames++; }
    },
    snapshot(section, op, kind, size) {
      if (section !== SNAP_BODIES || op < 0) return;
      if (kind === survivor) { bits.riders += size; if (op === 1) bits.seats += size; }
      if (kind === compact) { bits.car += size; if (op === 1) bits.owner += size; }
    },
  };
  return bits;
}

for (const slot of [1, DOOR_SLOT]) {
  test(`a capped view includes the carrier of a body at its ${slot === 1 ? "seat" : "door"}`, () => {
    const h = new Harness({ viewCap: 3 }, 1, 30, { clips: NO_CLIPS, rigs: [], map: writeMap(flatMap(2)) });
    try {
      const s = h.join("watcher"); h.run(350);
      const c = h.client(s)!, ents = h.world.ents, kind = ents.kind[c.ent]!;
      ents.setPosition(c.ent, 32, 0, 34);
      const car = h.host.spawnVehicle("core:compact", 32, 32, 0, 0);
      ents.create(kind, 32, 0, 35, F_PLAYER);
      const rider = ents.create(kind, 33, 0, 32, F_PLAYER);
      ents.setSeat(rider, car, slot);
      if (slot === DOOR_SLOT) ents.react[rider] = packSeatMove(JACK_WIND, h.world.tick, 30);
      const sample = new RemoteSample();
      let seen = false;
      h.run(450, () => {
        s.sampleRemote(sample, 0);
        const ids = sample.id.subarray(0, sample.count), at = ids.indexOf(rider);
        if (at < 0 || sample.seat[at] !== car + 1) return;
        seen = true;
        const parent = ids.indexOf(car);
        expect(parent).toBeGreaterThanOrEqual(0);
        expect(sample.gen[parent]).toBe(sample.seatGen[at]!);
      });
      expect(seen).toBe(true);
    } finally { h.host.shutdown(); }
  });
}

test("a rider waits for its carrier when the snapshot defers one of their rows", () => {
  const h = new Harness({ snapshotBytes: 100 }, 1, 30, { clips: NO_CLIPS, rigs: [], map: writeMap(flatMap(2)) });
  try {
    const s = h.join("watcher"); h.run(450);
    const ents = h.world.ents, c = h.client(s)!;
    ents.setPosition(c.ent, 32, 0, 34);
    h.host.spawnVehicle("core:compact", 40, 36, 0, 0);
    const rider = ents.create(ents.kind[c.ent]!, 33, 0, 32, F_PLAYER);
    const car = h.host.spawnVehicle("core:compact", 32, 32, 0, 0);
    for (let i = 0; i < 5; i++) h.host.spawnVehicle("core:compact", 35 + i * 4, 36, 0, 0);
    ents.setSeat(rider, car, DOOR_SLOT);
    const sample = new RemoteSample();
    let seen = false;
    h.run(1600, () => {
      s.sampleRemote(sample, 0);
      const ids = sample.id.subarray(0, sample.count), at = ids.indexOf(rider);
      if (at < 0 || !sample.seat[at]) return;
      seen = true;
      expect(ids.includes(car)).toBe(true);
    });
    expect(seen).toBe(true);
  } finally { h.host.shutdown(); }
});

test("one watcher receives both door moves within the jack's wire budget", () => {
  const h = new Harness({}, 1, 30, { clips: NO_CLIPS, rigs: [], map: writeMap(flatMap(2)) });
  try {
    const a = h.join("Ada"), b = h.join("Bea"), watcher = h.join("Cal"), ideal = h.join("Dot");
    h.run(450);
    const driver = h.client(a)!, thief = h.client(b)!, ents = h.world.ents, urban = h.host.urban;
    const car = h.host.spawnVehicle("core:compact", 32, 32, ents.team[driver.ent]!, 0);
    const seat = h.reg.vehicle[ents.kind[car]!]!.seats[0]!, at = [0, 0, 0];
    urban.door(car, seat, .4, at);
    ents.setPosition(driver.ent, at[0]!, at[1]!, at[2]!);
    expect(urban.mount(driver, car)).toBe(RESULT_OK);
    h.run(1000);
    ents.setPosition(thief.ent, at[0]! + Math.sign(seat.entry[0]) * .5, at[1]!, at[2]! + .25);
    ents.setPosition(h.client(watcher)!.ent, 32, at[1]!, 38);
    ents.setPosition(h.client(ideal)!.ent, 35, at[1]!, 38);
    const c = h.client(ideal)!, replicate = h.server.replication, prior = replicate.onReplicate;
    replicate.onReplicate = client => {
      prior?.(client);
      if (client === c) client.ackTick = ideal.latestSnapshot;
    };
    h.run(2000);
    expect(driver.drive).toBe(car);
    const duration = 2000;
    const observe = () => [watcher, ideal].map(s => measure(s, ents.kind[thief.ent]!, ents.kind[car]!));
    const idle = observe();
    h.run(duration);
    const pull = observe();
    // Ground the driver at release so the measured exchange ends before the fall.
    urban.onJackOut = e => {
      const x = ents.x[e]!, z = ents.z[e]!;
      ents.setPosition(e, x, h.world.hf.heightAt(x, z), z);
      ents.vx[e] = ents.vy[e] = ents.vz[e] = 0;
      return true;
    };
    expect(urban.mount(thief, car)).toBe(RESULT_OK);
    const moves = new Map<number, number>(), sample = new RemoteSample();
    h.run(duration, () => {
      watcher.sampleRemote(sample, 0);
      for (let row = 0; row < sample.count; row++) {
        const move = seatMoveOf(sample.react[row]!);
        if (move) moves.set(move, sample.seatSlot[row]!);
      }
    });
    expect(thief.drive).toBe(car);
    expect(ents.vehicleDoors[ents.vrow[car]!]).toBe(0);
    expect([JACK_WIND, JACK_HELD, JACKED_OUT, JACK_HAUL].map(move => moves.get(move))).toEqual([DOOR_SLOT, 1, DOOR_SLOT, 1]);
    const costs = pull.map((count, index) => {
      const before = idle[index]!, total = Math.ceil((count.riders + count.car - before.riders - before.car) / 8);
      const rider = (count.riders - before.riders) / 8, car = (count.car - before.car) / 8;
      console.log(`Carjack, ${index ? "latest ACK" : "normal ACK"}: ${total} bytes; riders ${rider} (${(count.seats - before.seats) / 8} in creates); car ${car} (${(count.owner - before.owner) / 8} in creates).`);
      console.log(`Watcher received ${count.received} bytes against ${before.received} idle, snapshots ${count.snapshots} against ${before.snapshots} idle, ${count.frames}/${before.frames} frames.`);
      expect(count.frames).toBe(before.frames);
      return Math.max(total, count.received - before.received);
    });
    expect(Math.max(...costs)).toBeLessThan(200);
  } finally { h.host.shutdown(); }
});

test("a missed swap still delivers both links, the door and any changed gear", () => {
  const ents = new EntityStore({ chunksX: 2, chunksZ: 2 }, 8);
  const rider = ents.create(1, 4, 0, 3, 0), car = ents.create(2, 4, 0, 4, 0);
  function packet(base: SentView | null, tick: number, doors: number, word = 0) {
    const cur = new SentView(), sent = new SentView(), w = new BitWriter(512);
    for (const e of [rider, car]) cur.push(e, ents.gen[e]!, ents.kind[e]!, 100, 200, 300, 0, 0, 0, ents.rev[e]!);
    cur.react[0] = word; cur.vehiclePose[1] = 1; cur.vehicleDoors[1] = doors; cur.tick = sent.tick = tick;
    writeViewDelta(w, base, cur, sent, 4096, 0, ents);
    expect(w.overflow).toBe(false);
    return { sent, bytes: w.bytes(), tick };
  }
  function read(packet: { bytes: Uint8Array; tick: number }, old: EntityView | null) {
    const next = new EntityView(), reader = new BitReader(packet.bytes);
    next.tick = packet.tick;
    expect(readViewDelta(reader, old, next)).toBe(true);
    expect(reader.overflow).toBe(false);
    return next;
  }
  const first = packet(null, 1, 0x01234567), known = read(first, null);
  ents.setTeam(rider, 1234567); ents.setSeat(rider, car, DOOR_SLOT);
  packet(first.sent, 2, 0x21234567);
  ents.setSeat(rider, car, 1);
  const word = packSeatMove(JACK_WIND, 239, 126, -2, 31 / 16);
  const next = packet(first.sent, 3, 0xff234567, word), seen = read(next, known);
  expect([seen.team[0], seen.seat[0], seen.seatGen[0], seen.seatSlot[0], seen.vehicleDoors[1]])
    .toEqual([1234567, car + 1, ents.gen[car], 1, 0xff234567]);
  expect(seen.react[0]).toBe(word);
  expect(next.bytes.length).toBeLessThan(26);
  expect(read(packet(next.sent, 4, 0xff234567), seen).react[0]).toBe(0);
  const start = 250;
  for (const ticks of [29, 126, 127, 300]) {
    const hold = packJackHeld(start, ticks, .75);
    const heard = read(packet(next.sent, start, 0xff234567, hold), seen).react[0]!;
    expect(heard).toBe(hold);
    expect(heldRecoilOf(heard)).toBe(.75);
    expect(jackFraction(heard, start + 15)).toBe(15 / ticks);
    if (ticks <= 126) continue;
    const held = packJackHeld(start + 126, ticks, 1, true);
    const late = read(packet(next.sent, start + ticks - 1, 0xff234567, held), seen).react[0]!;
    expect(late).toBe(held);
    expect(jackFraction(packSeatMove(JACK_WIND, start + 126, 0), start + ticks - 1, late)).toBe((ticks - 1) / ticks);
  }
  ents.setGear(rider, [2, 3, 4, 5, 6, 7]); ents.setSeat(rider, -1);
  const last = read(packet(first.sent, 5, 0), known);
  expect([last.team[0], last.seat[0], Array.from(last.gear[0]!), last.vehicleDoors[1]])
    .toEqual([1234567, 0, [2, 3, 4, 5, 6, 7], 0]);
});
