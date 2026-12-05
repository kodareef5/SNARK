import { expect, test } from "bun:test";
import { Corpses as Drawn, HumanFalls } from "../../client/core/ragdoll.ts";
import { StandInBodies, type Bodies } from "../../client/core/ragdoll-load.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { CorpseReplication } from "../../server/corpse-motion.ts";
import { Past } from "../../server/history.ts";
import { SentView } from "../../shared/net/view.ts";
import { joinClips } from "../../shared/anim/clip.ts";
import { CUE_DOWN } from "../../shared/anim/pose.ts";
import { B_HEAD, ZONE_TORSO } from "../../shared/anim/human.ts";
import { DMG_BULLET } from "../../shared/sim/damage.ts";
import { solidOf } from "../../shared/sim/vehicle-movers.ts";
import { CH_RELIABLE, CH_UNRELIABLE } from "../../shared/net/transport.ts";
import { makeHandle } from "../../shared/ids.ts";
import { decodeCorpseCheckpoint } from "../../shared/net/corpse.ts";
import { CMD_CORPSE, RESULT_BUSY, RESULT_INVALID, RESULT_OK, S_CORPSE } from "../../shared/net/protocol.ts";
import { BitReader } from "../../shared/net/codec.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { BIRD, BIRD_RIG, birdSet } from "../fixtures/bird.ts";
import { Harness } from "../fixtures/net.ts";
import { flatMap } from "../fixtures/map.ts";

function camp() {
  const set = birdSet(), mesh = "core:dodo";
  const clips = joinClips([{ ...set, clips: set.clips.map(c => ({ ...c, id: c.id.replace(BIRD, mesh) })) }]);
  const h = new Harness({}, 1, 60, { dev: true, clips, rigs: [{ ...BIRD_RIG, id: mesh }], map: writeMap(flatMap(2)) });
  const s = h.join("witness", { latencyMs: 50, tcp: true }); h.run(700);
  const c = h.client(s)!, ents = h.world.ents;
  ents.setPosition(c.ent, 40, 0, 40); h.run(100);
  return { h, s, c, ents };
}
function killed(h: Harness, x = 42, z = 42, y = 0) {
  const e = h.host.spawnCreature("core:dodo", x, z, 1), ents = h.world.ents;
  if (y) ents.setPosition(e, x, y, z);
  const victim = h.host.records.byPid.get(ents.pid[e]!)!;
  h.host.survival.hurt(victim, 1e6, 0, undefined,
    { victimPid: victim.pid, victimHandle: makeHandle(e, ents.gen[e]!), vx: 8, vy: 5, vz: 1, wx: 1, wy: 2, wz: 3 });
  const b = [...h.host.corpses.bodies.values()].at(-1)!;
  expect(h.host.corpses.motionRevision(b.e)).toBe(1);
  return b;
}

for (const hitEarly of [false, true]) test(`a watcher sees the driver's ${hitEarly ? "interrupted" : "completed"} ejection enter its fall`, () => {
  const { h, s, c, ents } = camp();
  try {
    const driver = h.join("driver"), thief = h.join("thief");
    h.run(500);
    const car = h.host.spawnVehicle("core:compact", 32, 32, 0, 0);
    const take = (who: typeof driver) => {
      const player = h.client(who)!, seat = h.reg.vehicle[ents.kind[car]!]!.seats[0]!, at = [0, 0, 0];
      h.host.urban.door(car, seat, h.reg.bodyRadius[player.kind]!, at);
      ents.setPosition(player.ent, at[0]! + Math.sign(seat.entry[0]) * .55, at[1]!, at[2]! + .35);
      h.world.history.discontinuity(player.ent);
      expect(h.host.urban.mount(player, car)).toBe(RESULT_OK);
    };
    take(driver); h.run(900);
    const body = h.ent(driver), id = makeHandle(body, ents.gen[body]!);
    expect(h.client(driver)!.drive).toBe(car);
    take(thief);
    const commit = h.host.urban.occupancy.pending(h.client(thief)!.pid)!.dueAt;
    const exit = commit + (hitEarly ? 3 : 9);
    const send = c.conn.send.bind(c.conn), held: Uint8Array[] = [];
    const admit = c.conn.admit?.bind(c.conn);
    c.conn.admit = ch => !(hitEarly && ch === CH_UNRELIABLE && h.world.tick === exit) && (admit?.(ch) ?? true);
    const replication = h.server.replication, before = replication.onReplicate;
    replication.onReplicate = client => {
      before?.(client);
      if (client === c && h.world.tick >= exit) {
        const slot = h.world.tick & 31;
        c.rowsWaiting = true; c.chunkSentAt[slot] = h.world.tick; c.chunkSent[slot] = 16384;
      }
    };
    c.conn.send = (ch, data) => {
      if (ch === CH_RELIABLE && (held.length || h.world.tick >= exit && h.world.tick < exit + 10)) held.push(data.slice());
      else send(ch, data);
    };
    let frames = 0, carried = 0, queued = 0, hurt = false, checkedLaunch = false;
    const sample = new RemoteSample(), past = new Past();
    const drawn = new HumanFalls(k => h.reg.ids[k] === "core:survivor", k => solidOf(h.reg, k));
    h.run(2000, () => {
      if (hitEarly && h.world.tick === exit - 1 && !hurt) {
        const x = ents.x[body]!, y = ents.y[body]!, z = ents.z[body]!;
        h.host.combat.land({ by: null, x: x + 2, z, item: 0, base: 4, type: DMG_BULLET, attack: 1, quality: 1, draw: 1,
          torporInstant: 0, torporOver: 0, torporSeconds: 0, buff: 0 }, body, ZONE_TORSO, x, y + 1, z, 1);
        hurt = true;
      }
      if (h.world.tick === exit) {
        expect(h.world.history.at(exit, body, past)).toBe(true);
        expect(past.cue & CUE_DOWN).toBe(CUE_DOWN);
      }
      if (h.world.tick >= exit + 10 && held.length) {
        queued += held.length;
        for (const data of held.splice(0)) send(CH_RELIABLE, data);
      }
      if (!checkedLaunch && s.latestSnapshot >= exit) {
        const motion = s.corpseMotions.atTick(id, exit)!;
        expect(motion.tick).toBe(exit);
        const pose = new HumanFalls(k => h.reg.ids[k] === "core:survivor");
        s.sampleRemote(sample, s.renderClock - exit);
        pose.update(sample, s.world!, s.corpseMotions, 0, false);
        expect(pose.of(body)).toBeDefined();
        const row = sample.id.subarray(0, sample.count).indexOf(body);
        expect(h.world.history.at(exit, body, past)).toBe(true);
        expect([sample.x[row], sample.y[row], sample.z[row]]).toEqual([past.x, past.y, past.z]);
        expect(pose.of(body)!.solved.pos).toEqual(h.host.falls.poseAt(body, exit)!.pos);
        checkedLaunch = true;
      }
      s.sampleRemote(sample);
      drawn.update(sample, s.world!, s.corpseMotions, 0, false);
      const row = sample.id.subarray(0, sample.count).indexOf(body);
      if (row < 0 || !(sample.cue[row]! & CUE_DOWN)) return;
      const motion = s.corpseMotions.atTick(id, Math.floor(sample.tick));
      expect(motion).toBeDefined();
      expect(motion!.tick).toBeLessThanOrEqual(Math.floor(sample.tick));
      const hit = h.host.falls.poseAt(body, Math.floor(sample.tick))!, seen = drawn.of(body)!;
      expect(seen?.fall).toBeTruthy();
      // It is drawn at the place it was sent, which is the server's place between ticks: its own fall shows between
      // its physics ticks, on the car and off it.
      expect(h.world.history.sample(sample.tick, body, past)).toBe(true);
      expect(Math.hypot(sample.x[row]! - past.x, sample.y[row]! - past.y, sample.z[row]! - past.z)).toBeLessThan(.004);
      expect([seen.drawn![0], seen.drawn![1], seen.drawn![2]]).toEqual([sample.x[row]!, sample.y[row]!, sample.z[row]!]);
      carried += +!!seen.fall!.ragdoll.carrier;
      const head = B_HEAD * 3;
      expect(Math.hypot(...seen.solved.pos.slice(head, head + 3).map((x, i) => x - hit.pos[head + i]!))).toBeLessThan(.04);
      frames++;
    });
    expect(queued).toBeGreaterThan(0);
    expect(checkedLaunch).toBe(true);
    expect(frames).toBeGreaterThan(4);
    // A completed ejection slides down the car's flank, carried by it for some frames; a shot driver drops clear.
    expect(carried > 4).toBe(!hitEarly);
  } finally { h.host.shutdown(); }
});

test("a delayed observer receives the current authoritative corpse motion and can request a bounded refresh", () => {
  const { h, s, c, ents } = camp();
  try {
    const body = killed(h), id = makeHandle(body.e, ents.gen[body.e]!); h.run(400);
    const first = s.corpseMotions.get(id)!;
    expect(first).toBeDefined(); expect(decodeCorpseCheckpoint(first.data)).not.toBeNull();
    const drawn = new Drawn(h.world.anims), remote = new RemoteSample();
    remote.count = 1; remote.id[0] = body.e; remote.gen[0] = ents.gen[body.e]!; remote.kind[0] = body.kind; remote.yaw[0] = body.yaw; remote.span[0] = ents.span[body.e]!;
    remote.x[0] = body.x; remote.y[0] = body.y; remote.z[0] = body.z; remote.cue[0] = ents.cue[body.e]!; remote.anim[0] = ents.anim[body.e]!; remote.tick = first.tick;
    drawn.update(remote, h.world, 40, 40, new Map(), s.corpseMotions);
    expect(drawn.list[0]!.motionRevision).toBe(first.revision);
    expect(drawn.list[0]!.fall!.ragdoll.checkpoint()).toEqual(decodeCorpseCheckpoint(first.data)!.state);
    const codes: number[] = []; s.onResult = (_seq, code) => codes.push(code);
    const request = (handle: number) => s.command(CMD_CORPSE, w => { w.u8(1); w.u32(handle); });
    request(id); request(id); h.run(250);
    expect(codes).toEqual([RESULT_OK, RESULT_BUSY]); expect(s.corpseMotions.get(id)!.tick).toBeGreaterThan(first.tick);
    request(makeHandle(body.e, ents.gen[body.e]! + 1)); h.run(200);
    expect(codes.at(-1)).toBe(RESULT_INVALID);
    // A second connection arrives after the original impact. It receives the current state, not the launch again.
    const late = h.join("late-witness", { latencyMs: 80, tcp: true }); h.run(1000);
    ents.setPosition(h.client(late)!.ent, ents.x[c.ent]!, 0, ents.z[c.ent]!); h.run(400);
    expect(late.corpseMotions.get(id)!.tick).toBeGreaterThan(first.tick);
  } finally { h.host.shutdown(); }
});

test("a late client waits for an impact checkpoint's render tick and its first drawn airborne pose matches authority", () => {
  const { h, ents } = camp();
  try {
    const body = killed(h, 42, 42, 60), id = makeHandle(body.e, ents.gen[body.e]!);
    const truth = new Map<number, { x: Float64Array; q: Float64Array }>(), tick = h.server.tick.bind(h.server);
    h.server.tick = () => { tick(); const r = body.fall!.ragdoll; truth.set(h.world.tick, { x: r.x.slice(), q: r.q.slice() }); };
    h.run(1000);
    const late = h.join("first-sight", { latencyMs: 50, tcp: true }), remote = new RemoteSample(), drawn = new Drawn(h.world.anims);
    let waiting = 0, compared = 0;
    h.run(2000, () => {
      if (!late.world) return;
      late.sampleRemote(remote);
      drawn.update(remote, late.world, 42, 42, new Map(), late.corpseMotions);
      const visible = remote.id.subarray(0, remote.count).includes(body.e), motion = late.corpseMotions.get(id);
      if (!visible || !motion) return;
      const shown = drawn.list.find(c => c.id === body.e);
      if (motion.tick > Math.floor(remote.tick)) { expect(shown).toBeUndefined(); waiting++; return; }
      expect(shown?.motionRevision).toBeGreaterThan(0);
      expect(shown!.settling).toBe(false);
      const expected = truth.get(Math.floor(remote.tick))!;
      expect(shown!.fall!.ragdoll.x).toEqual(expected.x);
      expect(shown!.fall!.ragdoll.q).toEqual(expected.q);
      compared++;
    });
    expect(waiting).toBeGreaterThan(0); expect(compared).toBeGreaterThan(30);
    expect(body.y).toBeGreaterThan(30); expect(body.fall!.still).toBe(false);
  } finally { h.host.shutdown(); }
});

// The ragdolls' code comes after the first frame (client/core/ragdoll-load.ts): until then a body lies still where the
// wire has it, and once it comes the body is laid from the server's checkpoint and moves as the server's.
for (const aloft of [true, false]) test(`a client joining beside a body ${aloft ? "falling" : "at rest"} draws it still, then as authority once the ragdoll comes`, () => {
  const { h, ents } = camp();
  try {
    const body = killed(h, 42, 42, aloft ? 60 : 0);
    const truth = new Map<number, Float64Array>(), tick = h.server.tick.bind(h.server);
    h.server.tick = () => { tick(); if (body.fall) truth.set(h.world.tick, body.fall.ragdoll.x.slice()); };
    h.run(aloft ? 1000 : 4000);
    const late = h.join("first-sight", { latencyMs: 50, tcp: true }), remote = new RemoteSample();
    let drawn: Bodies = new StandInBodies(h.world.anims, () => false, () => null), still = 0, compared = 0;
    h.run(2500, () => {
      if (!late.world) return;
      late.sampleRemote(remote);
      if (drawn instanceof StandInBodies && still === 10) drawn = drawn.come()!;
      drawn.update(remote, late.world, 42, 42, new Map(), late.corpseMotions);
      const shown = drawn.list.find(c => c.id === body.e), row = remote.id.subarray(0, remote.count).indexOf(body.e);
      if (!shown) return;
      if (drawn instanceof StandInBodies) {
        expect([shown.limp, shown.fall, shown.x, shown.z]).toEqual([false, null, remote.x[row]!, remote.z[row]!]);
        still++;
        return;
      }
      const at = shown.fall && !shown.settling ? truth.get(shown.clock) : undefined;
      if (!at) return;
      expect(shown.fall!.ragdoll.x).toEqual(at);
      compared++;
    });
    expect(still).toBe(10); expect(compared).toBeGreaterThan(30);
    expect(ents.y[body.e]! > 30).toBe(aloft);
  } finally { h.host.shutdown(); }
});

test("a visible corpse burst respects the existing reliable window and deferred bodies eventually arrive", () => {
  const { h, s, c, ents } = camp();
  try {
    const bytes = new Map<number, number>(), send = c.conn.send.bind(c.conn);
    c.conn.send = (channel, data) => { const r = new BitReader(data); if (r.u8() === S_CORPSE) bytes.set(h.world.tick, (bytes.get(h.world.tick) ?? 0) + data.length); send(channel, data); };
    const ids: number[] = [];
    for (let i = 0; i < 32; i++) { const b = killed(h, 38 + i % 8, 38 + Math.floor(i / 8)); ids.push(makeHandle(b.e, ents.gen[b.e]!)); }
    h.run(1800);
    expect(ids.every(id => s.corpseMotions.has(id))).toBe(true);
    expect(Math.max(...bytes.values())).toBeLessThanOrEqual(16384);
    expect(bytes.size).toBeGreaterThan(1);
  } finally { h.host.shutdown(); }
});

test("a watcher is sent a lost roof at once, besides its two corrections a snapshot", () => {
  const { h, c, ents } = camp();
  try {
    const other = h.join("roadside");
    h.run(600);
    const roadside = h.client(other)!, view = new SentView();
    ents.setPosition(c.ent, 40, 0, 40);
    ents.setPosition(roadside.ent, 40, 0, 40);
    const bodies = [5, 6, 12].map(distance => h.host.spawnCreature("core:dodo", 40 + distance, 40, 1));
    const roof = bodies[2]!, data = h.host.corpses.motion(killed(h).e)!.data;
    view.count = bodies.length;
    bodies.forEach((e, i) => { view.id[i] = e; view.gen[i] = ents.gen[e]!; });
    let revision = 1, carrier = makeHandle(103, 2);
    const sent: number[] = [];
    const source = {
      motionRevision: (e: number) => bodies.includes(e) ? revision : 0,
      motionCarrier: (e: number) => e === roof ? carrier : 0,
      motion: (e: number) => { sent.push(e); return { revision, tick: h.world.tick, data }; },
    };
    const stream = new CorpseReplication(h.server, [source]);
    stream.sync(c, view);
    expect(sent.splice(0)).toEqual(bodies);
    carrier = 0;
    stream.sync(roadside, view);
    expect(sent.splice(0)).toEqual(bodies);
    revision++;
    h.run(100);
    // The body whose car let go since this watcher's checkpoint goes first and is not counted among the two.
    stream.sync(c, view);
    expect(sent.splice(0)).toEqual([roof, bodies[0]!, bodies[1]!]);
    // The roadside watcher's checkpoint was already off the car: its two nearest, then the third.
    stream.sync(roadside, view);
    expect(sent.splice(0)).toEqual(bodies.slice(0, 2));
    stream.sync(roadside, view);
    expect(sent.splice(0)).toEqual([roof]);
    stream.sync(c, view);
    expect(sent.splice(0)).toEqual([]);
    expect(stream.stats.corrections).toBe(6);
  } finally { h.host.shutdown(); }
});
