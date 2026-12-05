// What a session whose eye is away from its body is sent of strangers (server/may-see.ts): nothing in a closed room of a
// stranger's base, and, for an eye looking down, nothing under a roof or in a stranger's shield. Its own tribe and its
// allies are exempt, a rider takes its carrier's answer, and trees hide nobody. One camp on the field serves every test
// there, each in its own corner of it.
import { expect, test } from "bun:test";
import { RemoteSample, type ClientSession } from "../../client/core/session.ts";
import { HIT_NODE, castWorld } from "../../shared/world/ray.ts";
import type { EyeSource } from "../../server/remote-eye.ts";
import { skyEye } from "../fixtures/eye.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";
import { house } from "../fixtures/house.ts";
import type { Harness } from "../fixtures/net.ts";
import { camp, proving, record, survivor, vehicle, type Camp } from "../kit/kit.ts";

const TRIBE = 999_005;

/** Sets entity `e` with its feet at (x, y, z), as a teleport does. */
function stand(h: Harness, e: number, x: number, z: number, y = h.world.hf.heightAt(x, z)): void {
  h.world.ents.setPosition(e, x, y, z);
  h.world.history.discontinuity(e);
}

/** Whether `s`'s client holds entity `e` in its view. */
function sees(s: ClientSession, e: number): boolean {
  const seen = new RemoteSample();
  s.sampleRemote(seen);
  return [...seen.id.subarray(0, seen.count)].includes(e);
}

/** A roof on walls of three sides at (x, z), open to the south, so what is under it stands in no room: its middle and floor. */
function shelter(h: Harness, x: number, z: number) {
  const b = house(h.world.structs, 0, x, z, TRIBE);
  b.room(0, 0, 2, { s: () => "-" });
  const floor = 2 * h.reg.halfY[h.reg.index.get("core:foundation_stone")!]!;
  return { x: x + 3, z: z + 3, floor };
}

const mod = fieldsModule();
let shared: Camp | null = null;

/** The camp, ada a stranger to everything in it, and a new survivor of TRIBE. */
function strangers(name: string) {
  const c = (shared ??= camp({ host: { modules: [mod.def] } }));
  const bob = survivor(c.h, name);
  record(c.h, bob).team = TRIBE;
  c.h.world.ents.team[c.h.ent(bob)] = TRIBE;
  c.h.client(c.ada)!.admin = false;
  return { ...c, bob, me: c.h.client(c.ada)! };
}

/** Runs `body` with `eye` holding ada's session, let go after whatever happens. */
function holding(c: ReturnType<typeof strangers>, eye: EyeSource, body: () => void): void {
  expect(c.h.server.eyes.claim(c.me, eye)).toBeNull();
  try {
    body();
  } finally {
    c.h.server.eyes.release(c.me, eye);
  }
}

test("an eye looking down is sent a stranger in the open and not one under a roof", () => {
  const c = strangers("bob");
  const { h, ada, bob, me } = c;
  const roof = shelter(h, 20, 20);
  const e = h.ent(bob);
  stand(h, e, roof.x, roof.z, roof.floor);
  stand(h, me.ent, 200, 200);
  h.run(1500);
  // Her body is sent him: he stands in no room.
  expect(sees(ada, e)).toBe(true);
  expect(h.host.sight.inStrangeRoom(me, e, h.world.tick)).toBe(false);
  holding(c, skyEye(h, { x: roof.x, y: 80, z: roof.z }), () => {
    h.run(1000);
    expect(sees(ada, e)).toBe(false);
    expect(h.host.skySight.maySee(me, e)).toBe(false);
    stand(h, e, roof.x, roof.z - 12);
    h.run(1000);
    expect(sees(ada, e)).toBe(true);
  });
  expect(h.host.skySight.skyOpenAt(roof.x, 2, roof.z - 12)).toBe(true);
  expect(h.host.skySight.skyOpenAt(roof.x, roof.floor + 1.8, roof.z)).toBe(false);
});

test("the viewer's own tribe and its allies are sent under a roof", () => {
  const c = strangers("bea");
  const { h, ada, bob, me } = c;
  const roof = shelter(h, 20, 80);
  const e = h.ent(bob);
  stand(h, e, roof.x, roof.z, roof.floor);
  const mine = record(h, ada).team;
  holding(c, skyEye(h, { x: roof.x, y: 80, z: roof.z }), () => {
    h.run(1000);
    expect(sees(ada, e)).toBe(false);
    h.world.trust.alliances.add(1, mine);
    h.world.trust.alliances.add(1, TRIBE);
    h.run(1000);
    expect(sees(ada, e)).toBe(true);
    h.world.trust.alliances.remove(1, TRIBE);
    h.world.trust.alliances.remove(1, mine);
    h.run(1000);
    expect(sees(ada, e)).toBe(false);
    record(h, bob).team = mine;
    h.world.ents.team[e] = mine;
    h.run(1000);
    expect(sees(ada, e)).toBe(true);
  });
  stand(h, e, 20, 240);
});

test("a room a body saw into is shut to its eye away, and open again once the eye is home", () => {
  const c = strangers("cid");
  const { h, ada, bob: cid, me } = c;
  const b = house(h.world.structs, 0, 140, 140, TRIBE);
  b.room(0, 0, 3, { s: (k) => (k === 1 ? "doorframe_stone" : null) });
  b.put("door_open_stone", 3, 0, 0, 0);
  const floor = 2 * h.reg.halfY[h.reg.index.get("core:foundation_stone")!]!;
  stand(h, h.ent(cid), 143, 146, floor + 0.01);
  stand(h, me.ent, 144.5, 128);
  h.run(2000);
  expect(sees(ada, h.ent(cid))).toBe(true);
  const crate = h.reg.index.get("core:storage_box")!;
  let box = -1;
  const holds = (): boolean => ada.world!.structs.chunks[Math.floor(box / 65536)]?.kind[box & 0xffff] === crate;
  // A drone's kind of eye, over the house: no sky rule, only the rooms.
  holding(c, skyEye(h, { x: 144.5, y: 40, z: 144.5 }, { name: "drone", sky: false, keepBody: false }), () => {
    h.run(1000);
    expect(sees(ada, h.ent(cid))).toBe(false);
    // A box set inside meanwhile is withheld and owed.
    box = h.world.structs.add(crate, 146, floor + h.reg.halfY[crate]!, 146, 0, TRIBE, 100);
    h.run(1500);
    expect(holds()).toBe(false);
  });
  h.run(1500);
  expect([sees(ada, h.ent(cid)), holds()]).toEqual([true, true]);
  stand(h, h.ent(cid), 100, 240);
});

test("a stranger's standing shield hides what is in it from the sky, a shield of the viewer's tribe does not", () => {
  const c = strangers("dot");
  const { h, ada, bob, me } = c;
  const e = h.ent(bob);
  stand(h, e, 220, 40);
  holding(c, skyEye(h, { x: 220, y: 80, z: 40 }), () => {
    h.run(1000);
    expect(sees(ada, e)).toBe(true);
    const id = mod.heard.m!.fields.raise(strangerShell(220, 0, 40, 8, { flags: 0 })) as number;
    h.run(1500);
    expect(sees(ada, e)).toBe(false);
    mod.heard.m!.fields.set(id, { owner: record(h, ada).team });
    h.run(1500);
    expect(sees(ada, e)).toBe(true);
    mod.heard.m!.fields.remove(id);
  });
});

test("a rider takes its carrier's answer from the sky", () => {
  const c = strangers("eve");
  const { h, ada, bob, me } = c;
  const car = vehicle(h, bob, "compact", { at: { x: 220, z: 180 }, drive: true });
  const rider = h.ent(bob), ents = h.world.ents, sky = h.host.skySight;
  expect(ents.seat[rider]).toBe(car.e + 1);
  holding(c, skyEye(h, { x: 220, y: 80, z: 180 }), () => {
    h.run(1000);
    expect([sees(ada, car.e), sees(ada, rider)]).toEqual([true, true]);
    // A slab over the car's middle and not over its driver: he is hidden with it.
    const cx = ents.x[car.e]!, rx = ents.x[rider]!;
    expect(Math.abs(cx - rx)).toBeGreaterThan(0.2);
    const slab = h.reg.index.get("core:ceiling_stone")!;
    const edge = (cx + rx) / 2, side = Math.sign(cx - rx);
    h.world.structs.add(slab, edge + side * h.reg.halfX[slab]!, 4, ents.z[car.e]!, 0, TRIBE, 1000);
    h.run(1000);
    expect(sky.skyOpenAt(rx, ents.y[rider]! + 1.8, ents.z[rider]!)).toBe(true);
    expect(sky.skyOpenAt(cx, ents.y[car.e]! + 1, ents.z[car.e]!)).toBe(false);
    expect([sky.maySee(me, car.e), sky.maySee(me, rider)]).toEqual([false, false]);
    expect([sees(ada, car.e), sees(ada, rider)]).toEqual([false, false]);
  });
});

test("what is over a body is asked again only after it moves a metre or half a second passes", () => {
  const { h, bob, me } = strangers("fay");
  const roof = shelter(h, 20, 160);
  const e = h.ent(bob), sky = h.host.skySight;
  stand(h, e, roof.x, roof.z, roof.floor);
  h.run(100);
  const t = h.world.tick, asked = (): number => sky.stats.asked;
  const before = asked();
  expect([sky.skyHides(me, e, t), sky.skyHides(me, e, t), sky.skyHides(me, e, t + 14)]).toEqual([true, true, true]);
  expect(asked() - before).toBe(1);
  expect(sky.skyHides(me, e, t + 15)).toBe(true);
  expect(asked() - before).toBe(2);
  // Half a metre is not enough to ask again; out from under the roof's south edge, it is.
  stand(h, e, roof.x, roof.z - 0.5, roof.floor);
  expect(sky.skyHides(me, e, t + 16)).toBe(true);
  expect(asked() - before).toBe(2);
  stand(h, e, roof.x, roof.z - 4.5);
  expect(sky.skyHides(me, e, t + 17)).toBe(false);
  expect(asked() - before).toBe(3);
});

test("a tree over a body hides nobody from the sky", () => {
  const { h } = camp({ place: proving() });
  const nodes = h.world.nodes!;
  const sky = h.host.skySight;
  // A point beside a trunk with its crown over it.
  let found: { x: number; z: number } | null = null;
  for (const chunk of nodes.held) {
    const t = nodes.chunks[chunk]!;
    for (let s = 0; s < t.kind.length && !found; s++) {
      if (t.kind[s] === 0) continue;
      const x = t.x[s]! + 1.2, z = t.z[s]!, y = h.world.hf.heightAt(x, z) + 1.8;
      if (castWorld(h.world, x, y, z, 0, 1, 0, 40) === HIT_NODE) found = { x, z };
    }
    if (found) break;
  }
  expect(found).not.toBeNull();
  const { x, z } = found!;
  expect(sky.skyOpenAt(x, h.world.hf.heightAt(x, z) + 1.8, z)).toBe(true);
});
