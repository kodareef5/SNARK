import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sportBodyRebound } from "../../server/sports-balls.ts";
import { CUE_DOWN } from "../../shared/anim/pose.ts";
import { BTN_PRIMARY, BTN_USE } from "../../shared/sim/character.ts";
import { camp, survivor } from "../kit/kit.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { BOX_OPEN, BOX_SELF, CMD_DROP, CMD_MOVE, CMD_OPEN, CMD_TAKE, CMD_THROW, RESULT_DENIED, RESULT_FAR, RESULT_FULL, RESULT_INVALID, RESULT_OK, RESULT_WAIT } from "../../shared/net/protocol.ts";
import { advanceSportFlight, sportLaunch, sportWorldHit } from "../../shared/sim/sport-flight.ts";
import { SPORT_CHEST } from "../../shared/sim/sport-profile.ts";
import { FieldSet } from "../../shared/sim/field-set.ts";
import { FIELD_BAR_IN } from "../../shared/sim/field-flags.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";
import { coreRegistry, flatWorld } from "../fixtures/world.ts";

const reg = coreRegistry(), ball = reg.index.get("core:basketball")!, profile = reg.sportBall[ball]!;
const prop = reg.sportProp[ball]!;

test("a ball meets a floor, a thin wall edge and a one-way field by its radius", () => {
  const world = flatWorld(), r = .12;
  const hit = sportWorldHit(world, { x: 10, y: 3, z: 20 }, { x: 10, y: -1, z: 20 }, r);
  expect(hit?.fraction).toBeCloseTo((3 - r) / 4, 5);
  expect(hit?.ny).toBeCloseTo(1);
  world.structs.add(world.kind("core:wall"), 15, 1.5, 20, 0, 0, 1);
  const graze = sportWorldHit(world, { x: 16.55, y: 1, z: 16 }, { x: 16.55, y: 1, z: 24 }, r);
  expect(graze?.nx).toBeGreaterThan(.2);
  expect(graze?.nz).toBeLessThan(-.2);
  expect(sportWorldHit(world, { x: 16.7, y: 1, z: 16 }, { x: 16.7, y: 1, z: 24 }, r)).toBeNull();
  const fields = new FieldSet(); fields.n = 1; fields.x[0] = fields.y[0] = fields.z[0] = 10;
  fields.r[0] = 2; fields.flags[0] = FIELD_BAR_IN;
  expect(sportWorldHit(world, { x: 10, y: 10, z: 4 }, { x: 10, y: 10, z: 10 }, r, fields)?.fraction).toBeCloseTo((4 - r) / 6);
  expect(sportWorldHit(world, { x: 10, y: 10, z: 10 }, { x: 10, y: 10, z: 16 }, r, fields)).toBeNull();
});

function field(dbPath?: string) {
  const map = writeMap(flatMap(4));
  const h = new Harness({}, 1, 60, { dev: true, clips: NO_CLIPS, rigs: [], wild: false, map: map, dbPath });
  const ada = h.join("ada"); h.run(500);
  const c = h.client(ada)!, rec = h.host.records.byPid.get(c.pid)!;
  return { h, c, rec, ada };
}

test("a heavier ball rebounds more slowly from the same survivor", () => {
  const { h, c } = field();
  try {
    const light = sportBodyRebound(h.world, c.ent, profile);
    const heavy = sportBodyRebound(h.world, c.ent, { ...profile, mass: 6.4 });
    expect(light).toBeCloseTo((80 * .70 * profile.rebound - profile.mass) / (80 + profile.mass));
    expect(heavy).toBeGreaterThan(0);
    expect(heavy).toBeLessThan(light - .08);
    expect(sportBodyRebound(h.world, c.ent, { ...profile, mass: 150 })).toBe(0);
  } finally { h.host.shutdown(); }
});

test("a resting ball is a single recoverable prop after an inventory drop", () => {
  const { h, c, rec, ada } = field();
  const { items, records, sportsBalls } = h.host, inv = items.inv(rec);
  expect(items.mint(rec, ball, 1)).toBe(1);
  h.run(150);
  takeInHand(h, ada, ball);
  let result = -1;
  ada.onResult = (_seq, code) => { result = code; };
  ada.command(CMD_DROP, w => { w.varint(inv.hotbar + rec.held); w.u16(1); w.u16(ball); }); h.run(200);
  expect(result).toBe(RESULT_OK);
  expect(inv.total(ball)).toBe(0);
  const worldBall = [...records.byPid.values()].find(row => row.kind === prop)!;
  const e = records.entOf.get(worldBall.pid)!;
  expect(worldBall.inv!.total(ball)).toBe(1);
  h.run(4500);
  expect(sportsBalls.awake).toBe(0);
  expect(Math.abs(worldBall.y - h.world.hf.heightAt(worldBall.x, worldBall.z))).toBeLessThan(.01);
  const handle = h.world.ents.handleOf(e);
  const me = h.ent(ada), ents = h.world.ents, reg = h.world.reg;
  const wall = h.world.structs.add(reg.index.get("core:wall")!, ents.x[me]!, ents.y[me]! + 1.5, (ents.z[me]! + worldBall.z) * .5, 0, 0, 1);
  expect(sportsBalls.take(c, handle)).toBe(RESULT_FAR);
  h.world.structs.remove(wall);
  const spare = reg.index.get("core:bowling_ball")!;
  expect(items.mint(rec, spare, inv.cap)).toBeGreaterThan(0);
  expect(sportsBalls.take(c, handle)).toBe(RESULT_FULL);
  expect(worldBall.inv!.total(ball)).toBe(1);
  expect(items.burn(rec, inv.item.indexOf(spare), 1)).toBe(true);
  ada.command(CMD_TAKE, w => w.u32(e)); h.run(150);
  expect(result).toBe(RESULT_INVALID);
  ada.command(CMD_TAKE, w => w.u32(handle)); h.run(150);
  expect(result).toBe(RESULT_OK);
  expect(sportsBalls.take(c, handle)).toBeNull();
  expect(records.byPid.has(worldBall.pid)).toBe(false);
  expect(inv.total(ball)).toBe(1);
  h.host.shutdown();
});

test("a ball keeps its item when someone tries to open or empty it", () => {
  const { h, c, rec, ada } = field();
  try {
    const { items, records, containers } = h.host, inv = items.inv(rec);
    items.mint(rec, ball, 1); h.run(150); takeInHand(h, ada, ball);
    let result = -1;
    ada.onResult = (_seq, code) => { result = code; };
    const slot = inv.hotbar + rec.held;
    ada.command(CMD_DROP, w => { w.varint(slot); w.u16(1); w.u16(ball); }); h.run(1800);
    const placed = [...records.byPid.values()].find(row => row.kind === prop)!;
    const e = records.entOf.get(placed.pid)!, me = c.ent, ents = h.world.ents;
    h.say(ada, `tp ${placed.x.toFixed(3)} ${(placed.z - 1.5).toFixed(3)}`, 300);
    const dx = placed.x - ents.x[me]!, dz = placed.z - ents.z[me]!, pilot = h.pilots[0]!;
    pilot.yaw = Math.atan2(dx, dz);
    pilot.pitch = Math.atan2(placed.y + profile.radius - ents.y[me]! - reg.move[rec.kind]!.eyeHeight, Math.sqrt(dx * dx + dz * dz));
    h.run(200);
    expect(containers.target(c, 3.5)).toBe(e);
    pilot.buttons |= BTN_USE; h.run(100); pilot.buttons &= ~BTN_USE; h.run(100);
    expect(c.open).toBe(0);
    ada.command(CMD_OPEN, w => w.u32(e)); h.run(150);
    expect(result).toBe(RESULT_INVALID);
    c.open = placed.pid;
    ada.command(CMD_MOVE, w => { w.bits(BOX_OPEN, 1); w.varint(0); w.bits(BOX_SELF, 1); w.varint(slot); w.u16(1); w.u16(ball); }); h.run(150);
    expect(result).toBe(RESULT_DENIED);
    expect(c.open).toBe(0);
    expect(placed.inv!.total(ball)).toBe(1);
    expect(inv.total(ball)).toBe(0);
  } finally { h.host.shutdown(); }
});

test("a charged pass knocks down a survivor and rebounds as the same basketball", () => {
  const { h, ada, at, me } = camp({ host: { clips: NO_CLIPS, rigs: [], wild: false } });
  try {
    const bob = survivor(h, "bob", { at: { x: at.x, z: at.z + 4 } });
    const victim = h.ent(bob), inv = h.host.items.inv(me);
    expect(h.host.items.mint(me, ball, 1)).toBe(1);
    h.run(200); takeInHand(h, ada, ball);
    const pilot = h.pilots[0]!;
    pilot.yaw = 0; pilot.pitch = 0.025; h.run(400);
    pilot.buttons |= BTN_PRIMARY; h.run(1100); pilot.buttons &= ~BTN_PRIMARY;
    let hit = 0, down = false, nearest = -Infinity, rolledBack = false;
    h.host.sportsBalls.onBounce = (_e, _x, _y, z, _speed, body) => { if (body && z > at.z + 3) hit++; };
    h.run(1300, () => {
      down ||= !!(h.world.ents.cue[victim]! & CUE_DOWN);
      const placed = [...h.host.records.byPid.values()].find(r => r.kind === prop);
      if (!placed) return;
      nearest = Math.max(nearest, placed.z);
      if (hit && placed.z < nearest - .25) rolledBack = true;
    });
    expect(hit).toBe(1);
    expect(down).toBe(true);
    expect(rolledBack).toBe(true);
    expect(inv.total(ball)).toBe(0);
    expect([...h.host.records.byPid.values()].filter(r => r.kind === prop)).toHaveLength(1);
  } finally { h.host.shutdown(); }
});

test("quick throw releases a single ball on the usual marker", () => {
  const { h, rec, ada } = field();
  try {
    const { items, records } = h.host;
    expect(items.mint(rec, ball, 1)).toBe(1); h.run(150);
    takeInHand(h, ada, ball); h.run(450);
    const inv = items.inv(rec), start = h.world.ents.z[h.ent(ada)]!;
    ada.command(CMD_THROW); ada.command(CMD_THROW); h.run(700);
    const placed = [...records.byPid.values()].filter(r => r.kind === prop);
    expect(inv.total(ball)).toBe(0);
    expect(placed).toHaveLength(1);
    expect(placed[0]!.z).toBeGreaterThan(start + 2);
    expect(placed[0]!.expiresAt).toBeGreaterThan(h.world.tick);
  } finally { h.host.shutdown(); }
});

test("a saved basketball continues its throw on the same arc and keeps its item", () => {
  const dir = mkdtempSync(join(tmpdir(), "sports-ball-")), path = join(dir, "world.db");
  try {
    const { h, rec, c, ada } = field(path);
    const { items, sportsBalls, records } = h.host, inv = items.inv(rec);
    expect(items.mint(rec, ball, 1)).toBe(1);
    h.run(150);
    takeInHand(h, ada, ball);
    const ents = h.world.ents, e = c.ent, slot = inv.hotbar + rec.held;
    ents.yaw[e] = 0; ents.pitch[e] = 4800;
    expect(sportsBalls.release(c, rec, slot, SPORT_CHEST, .8)).toBe(true);
    const ballRec = [...records.byPid.values()].find(row => row.kind === prop)!;
    const handle = ents.handleOf(records.entOf.get(ballRec.pid)!);
    expect(sportsBalls.take(c, handle)).toBe(RESULT_WAIT);
    c.open = ballRec.pid;
    expect(h.host.containers.openOf(c)).toBeNull();
    expect(c.open).toBe(0);
    const f = sportLaunch(profile, SPORT_CHEST, .8, ents.x[e]!, ents.y[e]!, ents.z[e]!, reg.move[rec.kind]!.eyeHeight, 0, 4800, ents.vx[e]!, ents.vy[e]!, ents.vz[e]!);
    advanceSportFlight(f, profile.drag, 1 / 30); h.server.tick();
    expect(ballRec.x).toBeCloseTo(f.x, 3);
    expect(ballRec.z).toBeCloseTo(f.z, 3);
    const y = ballRec.y, z = ballRec.z;
    h.host.shutdown();
    const again = new Harness({}, 1, 60, { dev: true, clips: NO_CLIPS, rigs: [], wild: false, dbPath: path, map: writeMap(flatMap(4)) });
    const same = again.host.records.byPid.get(ballRec.pid)!;
    expect(again.host.sportsBalls.awake).toBe(1);
    expect(same.inv!.total(ball)).toBe(1);
    expect(same.y).toBeCloseTo(y, 3);
    advanceSportFlight(f, profile.drag, 1 / 30); again.server.tick();
    expect(same.z).toBeGreaterThan(z);
    expect(same.z).toBeCloseTo(f.z, 3);
    again.host.shutdown();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
