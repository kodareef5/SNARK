import { expect } from "bun:test";
import { Corpses as Drawn } from "../../client/core/ragdoll.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { Fall } from "../../shared/anim/corpse.ts";
import { kill, notch } from "../fixtures/crack-drop.ts";
import { test } from "../fixtures/needs-art.ts";

test("opposed steep terrain faces put ordinary and impact corpses to sleep without a continuing save loop", () => {
  const h = notch();
  try {
    const bodies = [kill(h, "raptor", 38, false), kill(h, "raptor", 52, true), kill(h, "parasaur", 68, false), kill(h, "parasaur", 90, true)];
    for (let tick = 0; tick < 900; tick++) h.server.tick();
    const states = bodies.map(b => b.fall!.ragdoll.checkpoint());
    for (const b of bodies) {
      expect(b.drop).toBeNull(); expect(b.moving).toBe(false); expect(b.fall!.still).toBe(true);
      // Each went limp where its pose first met the walls, not where its capsule wedged, and fell on as its ragdoll.
      expect(b.fall!.ragdoll.deepest(h.world)).toBeLessThan(.03);
      expect(b.motion).not.toBeNull();
      expect(h.host.items.inv(b.rec).total(h.reg.index.get("core:fiber")!)).toBe(7);
    }
    const revisions = bodies.map(b => b.motionRevision), checkpoints = bodies.map(b => b.motion);
    const dirty = h.host.records.dirty, original = dirty.add.bind(dirty); let marks = 0;
    dirty.add = pid => { if (bodies.some(b => b.rec.pid === pid)) marks++; return original(pid); };
    try { for (let tick = 0; tick < 300; tick++) h.server.tick(); } finally { dirty.add = original; }
    expect(marks).toBe(0);
    bodies.forEach((b, i) => { expect(b.fall!.ragdoll.checkpoint()).toEqual(states[i]); expect(b.motion).toBe(checkpoints[i]); });
    expect(bodies.map(b => b.motionRevision)).toEqual(revisions);
  } finally { h.host.shutdown(); }
});

test("an ordinary death that falls onto flat ground goes limp as it lands, and nothing of its motion is sent", () => {
  const h = notch();
  try {
    const bodies = [kill(h, "raptor", 38, false, 40), kill(h, "parasaur", 68, false, 40), kill(h, "rex", 100, false, 40)];
    for (let tick = 0; tick < 600; tick++) h.server.tick();
    for (const b of bodies) {
      expect(b.fall!.still).toBe(true);
      expect(b.fall!.ragdoll.deepest(h.world)).toBeLessThan(.03);
      expect([b.motion, b.motionRevision]).toEqual([null, 0]);
    }
  } finally { h.host.shutdown(); }
});

test("first-seen ordinary corpses share bounded settling work and converge to the server's supported pose", () => {
  const h = notch();
  try {
    // Each dies standing wedged down in the crack, already touching its walls, so it goes limp where it is and no
    // motion is sent: a client lays and settles it by itself.
    const bodies = Array.from({ length: 16 }, (_, i) => kill(h, "raptor", 34 + i * 4, false, 64.2, -11));
    expect(bodies.every(b => b.motionRevision === 0)).toBe(true);
    for (let tick = 0; tick < 900; tick++) h.server.tick();
    const a = h.world.ents, remote = new RemoteSample(), drawn = new Drawn(h.world.anims);
    remote.count = bodies.length; remote.tick = h.world.tick;
    bodies.forEach((b, i) => {
      remote.id[i] = b.e; remote.gen[i] = a.gen[b.e]!; remote.kind[i] = b.kind;
      remote.x[i] = b.x; remote.y[i] = b.y; remote.z[i] = b.z; remote.yaw[i] = b.yaw;
      remote.anim[i] = a.anim[b.e]!; remote.cue[i] = a.cue[b.e]!; remote.span[i] = a.span[b.e]!;
    });
    const original = Fall.prototype.tick; let steps = 0;
    Fall.prototype.tick = function (world) { if (this.ragdoll.awake) steps++; return original.call(this, world); };
    try {
      for (let frame = 0; frame < 240; frame++) {
        steps = 0; remote.tick += .5;
        drawn.update(remote, h.world, 64, 34, new Map());
        expect(steps).toBeLessThanOrEqual(60);
        if (frame === 1) expect(drawn.list.every(c => c.settledTicks > 0)).toBe(true);
      }
    } finally { Fall.prototype.tick = original; }
    for (const b of bodies) {
      const c = drawn.list.find(c => c.id === b.e)!;
      expect(c.settling).toBe(false); expect(c.fall!.still).toBe(true);
      expect(c.fall!.ragdoll.x).toEqual(b.fall!.ragdoll.x);
      expect(c.fall!.ragdoll.q).toEqual(b.fall!.ragdoll.q);
      expect(c.settledTicks).toBeLessThanOrEqual(300);
    }
  } finally { h.host.shutdown(); }
});
