// Turrets on the wire (shared/net/mounts.ts): a row is small, a session reads every row a message holds and none of one
// cut short, and each client finds the shots from the rows alone, so one who comes while a turret fires draws the same
// shot ticks from then on as one who was there all along, each from the muzzle of the head it draws.

import { expect, test } from "bun:test";
import { mountsTold } from "../../client/core/mounts-load.ts";
import { ROW_NUMBERS, takeRows } from "../../client/core/mounts-told.ts";
import { messages } from "../../client/core/readers.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { writeMountRow, writeMountsHead } from "../../shared/net/mounts.ts";
import { S_MOUNTS } from "../../shared/net/protocol.ts";
import { MOUNT_FIRING, MOUNT_HOLDING, MOUNT_IDLE, SHOT_UNITS, periodUnits } from "../../shared/sim/mount.ts";
import { creature, survivor } from "../kit/kit.ts";
import { MountView } from "../fixtures/mount-view.ts";
import { linesOf } from "../../client/core/mounts-late.ts";
import { SOURCE_MOUNT } from "../../client/core/emitters.ts";
import { HELD_MUZZLE } from "../../shared/content/kinds/weapons.ts";
import { turret, turretCamp } from "../fixtures/turrets.ts";

test("a message's head takes 7 bytes and a firing row with its target 11", () => {
  const w = new BitWriter(64);
  writeMountsHead(w, 123456, 256, 1);
  expect(w.byteLength).toBe(7);
  writeMountRow(w, 0x12345678, MOUNT_FIRING, 0x00abcdef, 40);
  expect(w.byteLength - 7).toBeLessThanOrEqual(11);
  const idle = new BitWriter(16);
  writeMountRow(idle, 0x12345678, MOUNT_IDLE, 0, 0);
  expect(idle.byteLength).toBe(5);
});

/** A message of `rows` as the server writes it, read by `s`'s readers. `cut` bytes are left off its end. */
function told(s: ClientSession, tick: number, rows: [ref: number, state: number, target: number, since: number][], cut = 0): void {
  const w = new BitWriter(1024);
  writeMountsHead(w, tick, 256, rows.length);
  for (const [ref, state, target, since] of rows) writeMountRow(w, ref, state, target, since);
  const bytes = w.bytes();
  messages.read(S_MOUNTS, s, new BitReader(bytes.subarray(0, bytes.length - cut)));
}

test("a session keeps every row a message holds, and nothing of one cut short", () => {
  const s = {} as ClientSession;
  told(s, 900, [[65537, MOUNT_FIRING, 7, 32], [65538, MOUNT_HOLDING, 9, 0], [65539, MOUNT_IDLE, 0, 0]]);
  const t = mountsTold(s);
  expect(t.live).toBe(true);
  told(s, 901, [[65540, MOUNT_FIRING, 7, 0]], 1);
  const rows = takeRows(s, []);
  expect(rows).toEqual([900, 256, 65537, MOUNT_FIRING, 7, 32, 900, 256, 65538, MOUNT_HOLDING, 9, 0, 900, 256, 65539, MOUNT_IDLE, 0, 0]);
  expect(rows.length).toBe(3 * ROW_NUMBERS);
  expect(t.told.length).toBe(0);
});

test("a survivor who comes while a turret fires draws its shots at the ticks the server fires them", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds", rules: { TurretDamageMultiplier: 0.01 } });
  const t = turret(h, ada, 0, 3, 400);
  const views = new Map<ClientSession, MountView>([[ada, new MountView(ada)]]);
  const fired: number[] = [];
  const shotsWas = { n: 0 };
  for (const v of views.values()) v.late.log = [];
  // Each line a view starts, against the muzzle and barrel its emitter gives for the head drawn then.
  const starts: number[] = [], muzzle = [0, 0, 0], axis = [0, 0, 0];
  const run = (ms: number): void =>
    h.run(ms, (now) => {
      for (const v of views.values()) {
        v.step(now);
        // A frame that draws two shots, the head turning from one target to the next, is left out.
        const lines = linesOf(v.shots), ring = lines.ring.slice(0, lines.count).filter((l) => l.born === now);
        const l = ring[0];
        if (ring.length !== 1 || !v.late.firedFrom({ kind: SOURCE_MOUNT, id: t.ref, own: false, ammo: 0, x: 0, y: 0, z: 0 }, HELD_MUZZLE, muzzle, axis)) continue;
        starts.push(Math.hypot(l!.x - muzzle[0]!, l!.y - muzzle[1]!, l!.z - muzzle[2]!), Math.hypot(l!.dx - axis[0]!, l!.dy - axis[1]!, l!.dz - axis[2]!));
      }
      // The server's shots, by the tick each was fired at.
      if (h.host.mounts.shots > shotsWas.n) fired.push(h.world.tick);
      shotsWas.n = h.host.mounts.shots;
    });
  creature(h, "dodo", { x: at.x + 8, z: at.z + 6 });
  run(3000);
  const bob = survivor(h, "bob", { tribe: "Reds", at: { x: at.x - 3, z: at.z } });
  views.set(bob, new MountView(bob));
  views.get(bob)!.late.log = [];
  // What was fired while bob came in was not watched.
  const from = h.world.tick;
  run(4000);
  const ticks = (s: ClientSession): number[] => views.get(s)!.late.log!.filter((k, i) => i % 2 === 1 && k >= from);
  const adas = ticks(ada), bobs = ticks(bob);
  expect(views.get(ada)!.late.log![0]).toBe(t.ref);
  expect(bobs.length).toBeGreaterThan(5);
  // From bob's first, the two draw the same ticks, and every one is a tick the server fired on.
  expect(adas.filter((k) => k >= bobs[0]! && k <= bobs[bobs.length - 1]!)).toEqual(bobs);
  for (const k of bobs) expect(fired).toContain(k);
  // Every line, bob's from his first, leaves the drawn muzzle along the barrel.
  expect(starts.length).toBeGreaterThan(adas.length + bobs.length);
  expect(Math.max(...starts)).toBeLessThan(1e-4);
  // About 2.86 a second: one each 10.5 ticks.
  const period = periodUnits(10.5, 256) / SHOT_UNITS;
  expect((bobs[bobs.length - 1]! - bobs[0]!) / (bobs.length - 1)).toBeCloseTo(period, 0);
});
