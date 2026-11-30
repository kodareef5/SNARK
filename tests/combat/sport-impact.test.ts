import { expect, test } from "bun:test";
import { sportBlow } from "../../server/sport-impact.ts";
import { FALL_UNITS_MOST } from "../../server/falls.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { ZONE_TORSO } from "../../shared/anim/human.ts";
import { CUE_DOWN } from "../../shared/anim/pose.ts";
import { reactKind, REACT_FALL } from "../../shared/anim/reactions.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { EVENT_HIT, EVENT_SPORT_CONTACT } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { BIRD_RIG } from "../fixtures/bird.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { FIELD_SAFE } from "../../shared/sim/field-flags.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";
import { listener } from "../fixtures/module.ts";
import { camp, creature, id, look, pos, press, record, survivor, until, type CampOptions } from "../kit/kit.ts";

function court(options: CampOptions = {}) {
  const { h, ada, at, me } = camp({ ...options, host: { clips: NO_CLIPS, rigs: [], wild: false, ...options.host } });
  const bob = survivor(h, "bob", { at: { x: at.x, z: at.z + 5 }, link: { latencyMs: 50 } });
  h.run(300);
  const e = h.ent(bob), p = pos(h, e), rec = record(h, bob), combat = h.host.combat;
  const sweep = (height: number, radius = 0.12, offset = 0) =>
    combat.sportSweep(h.ent(ada), p.x + offset, p.y + height, p.z - 2, 0, 0, 1, 4, radius);
  const chest = sweep(1.22)!;
  expect(chest?.target).toBe(e);
  const land = (item: string, speed: number) => combat.sportLand(me, id(item), 0, chest, -chest.nx * speed, -chest.ny * speed, -chest.nz * speed);
  return { h, ada, bob, me, e, p, rec, sweep, chest, land };
}

test("a ball's radius catches the shoulder edge and reports an outward normal", () => {
  const { h, sweep, chest, p } = court();
  try {
    expect(chest.zone).toBe(ZONE_TORSO);
    expect(chest.nz).toBeLessThan(-0.75);
    expect(chest.z).toBeCloseTo(p.z - 2 + chest.distance - chest.nz * 0.12, 6);
    const edge = sweep(1.63, 0.12, 0.19);
    expect(sweep(1.63, 0.005, 0.19)).toBeNull();
    expect(edge?.nx).toBeGreaterThan(0.3);
    expect(edge!.nz).toBeLessThan(0);
    expect(Math.hypot(edge!.nx, edge!.ny, edge!.nz)).toBeCloseTo(1, 5);
    const profile = h.reg.sportBall[id("basketball")]!;
    const direct = sportBlow(profile, chest, -18 * chest.nx, -18 * chest.ny, -18 * chest.nz, p.x, p.y, p.z)!;
    const grazing = sportBlow(profile, edge!, 0, 0, 18, p.x, p.y, p.z)!;
    expect(grazing.balance).toBeLessThan(direct.balance);
  } finally { h.host.shutdown(); }
});

test("a chest hit knocks a survivor down in both views and they rise together", () => {
  const { h, ada, bob, e, land } = court();
  try {
    land("beach_ball", 10);
    land("basketball", 4);
    expect(h.host.falls.isDown(e)).toBe(false);
    expect(h.host.combat.last.damage).toBe(0);
    land("basketball", 18);
    expect(h.host.combat.last.damage).toBeGreaterThan(0);
    expect(h.host.combat.last.damage).toBeLessThan(12);
    expect(h.host.falls.isDown(e)).toBe(true);
    const remote = new RemoteSample();
    const bothSeeFall = () => {
      ada.sampleRemote(remote);
      const at = remote.id.subarray(0, remote.count).indexOf(e);
      return at >= 0 && !!(remote.cue[at]! & CUE_DOWN) && bob.corpseMotions.has(h.world.ents.handleOf(e));
    };
    expect(until(h, bothSeeFall, 2)).toBe(true);
    expect(until(h, () => !h.host.falls.isDown(e), 12)).toBe(true);
    h.run(1100);
    ada.sampleRemote(remote);
    const at = remote.id.subarray(0, remote.count).indexOf(e);
    expect(at).toBeGreaterThanOrEqual(0);
    expect(remote.cue[at]! & CUE_DOWN).toBe(0);
    expect(h.world.ents.react[e]).toBe(0);
  } finally { h.host.shutdown(); }
});

test("a ball meets a crossing survivor between their two poses", () => {
  const { h, ada, e, p } = court();
  try {
    const { ents, history } = h.world, tick = h.world.tick;
    ents.setPosition(e, p.x - 1, p.y, p.z);
    history.record(tick - 1, h.world);
    ents.setPosition(e, p.x + 1, p.y, p.z);
    const cast = (age: number) => h.host.combat.sportSweep(h.ent(ada), p.x, p.y + 1.22, p.z - 1, 0, 0, 1, 2, 0.12, age);
    expect(cast(0)).toBeNull();
    expect(cast(1)?.target).toBe(e);
  } finally { h.host.shutdown(); }
});

test("armor absorbs ball damage and the fall budget still permits a topple", () => {
  const { h, bob, rec, e, land } = court();
  try {
    expect(h.say(bob, "armor flak")).toEqual(["wearing flak"]);
    const inv = h.host.items.inv(rec), slot = inv.armor + 1, before = inv.dur[slot]!;
    h.host.falls.units = FALL_UNITS_MOST;
    land("basketball", 18);
    expect(inv.dur[slot]).toBeLessThan(before);
    expect(h.host.combat.last.damage).toBeGreaterThan(0);
    expect(h.host.combat.last.damage).toBeLessThan(2);
    expect(h.host.falls.isDown(e)).toBe(false);
    expect(reactKind(h.world.ents.react[e]!)).toBe(REACT_FALL);
    expect(until(h, () => !h.world.ents.react[e], 5)).toBe(true);
  } finally { h.host.shutdown(); }
});

test("a protected player can fall in play while safe fields and vetoes hold", () => {
  const mod = listener("courtrules", ["damage"]), field = fieldsModule();
  const { h, bob, rec, p, e, land } = court({ rules: { serverPVE: true }, host: { modules: [mod.def, field.def] } });
  try {
    expect(h.say(bob, "armor flak")).toEqual(["wearing flak"]);
    const inv = h.host.items.inv(rec), wear = () => Array.from(inv.dur.subarray(inv.armor, inv.armor + 5));
    const first = wear(), hp = h.host.survival.value(rec, V_HEALTH);
    const friend = survivor(h, "carol", { at: { x: p.x + 3, z: p.z } }), bystander = h.ent(friend);
    const other = record(h, friend), otherHp = h.host.survival.value(other, V_HEALTH);
    const respond = h.host.combat.onSportImpact;
    let blame = -1;
    h.host.combat.onSportImpact = (who, blow, by) => {
      blame = by?.pid ?? 0;
      respond(who, blow, by);
    };
    expect(first[1]).toBeGreaterThan(0);
    mod.heard.each = (event) => event.refuse("hold");
    land("basketball", 18);
    expect(h.host.falls.isDown(e)).toBe(false);
    expect(mod.heard.lines.length).toBe(1);
    mod.heard.each = null;
    const fields = field.heard.m!.fields;
    const safe = fields.raise(strangerShell(p.x, p.y, p.z, 6, { flags: FIELD_SAFE }));
    expect(typeof safe).toBe("number");
    expect(until(h, () => h.host.combat.fields.table.safeAt(p.x, p.y + 1, p.z, h.world.tick), 1)).toBe(true);
    land("basketball", 18);
    expect(h.host.falls.isDown(e)).toBe(false);
    fields.remove(safe as number);
    land("basketball", 18);
    expect(h.host.falls.isDown(e)).toBe(true);
    expect(h.host.survival.value(rec, V_HEALTH)).toBe(hp);
    expect(wear()).toEqual(first);
    expect(blame).toBe(0);
    h.host.falls.onStrike(bystander, 20, 1, 0, 1.2, blame);
    expect(h.host.falls.isDown(bystander)).toBe(false);
    expect(h.world.ents.react[bystander]).toBe(0);
    expect(h.host.survival.value(other, V_HEALTH)).toBe(otherHp);
  } finally { h.host.shutdown(); }
});

test("a charged basketball rebounds from a survivor in play in both clients", () => {
  const { h, ada, bob, p, e, rec } = court({ rules: { serverPVE: true } });
  try {
    const hp = h.host.survival.value(rec, V_HEALTH);
    h.say(ada, "give core:basketball 1");
    takeInHand(h, ada, id("basketball"));
    h.run(500);
    look(h, ada, { ...p, y: p.y + 1.6 });
    press(h, ada, BTN_PRIMARY, 35);
    const heard = (events: typeof ada.events) => events.some(ev => ev.kind === EVENT_SPORT_CONTACT && ev.contactBody && ev.item === id("basketball"));
    const bothHeard = () => heard(ada.events) && heard(bob.events);
    expect(until(h, bothHeard, 2)).toBe(true);
    expect(h.host.falls.isDown(e)).toBe(true);
    expect(ada.events.some(ev => ev.kind === EVENT_HIT && ev.sportHit && ev.damage === 0)).toBe(true);
    expect(h.host.survival.value(rec, V_HEALTH)).toBe(hp);
    const ball = h.world.ents;
    const index = ball.kind.indexOf(id("loose_basketball"));
    expect(index).toBeGreaterThanOrEqual(0);
    const afterHit = ball.z[index]!;
    h.run(100);
    expect(ball.z[index]).toBeLessThan(afterHit);
  } finally { h.host.shutdown(); }
});

test("the same throw rebounds from a rigless dinosaur and applies creature damage", () => {
  const { h, ada } = court({ rules: { serverPVE: true } });
  try {
    const at = pos(h, ada), para = creature(h, "parasaur", { x: at.x + 5, z: at.z });
    const hp = h.host.survival.value(para.rec, V_HEALTH), target = pos(h, para.e);
    const cast = (height: number) => h.host.combat.sportSweep(h.ent(ada), target.x - 2, target.y + height, target.z + 0.3, 1, 0, 0, 3, 0.12);
    expect(cast(1.25)?.target).toBe(para.e);
    expect(cast(1.25)!.nz).toBeGreaterThan(0);
    h.world.ents.setYoung(para.e, 1000, h.world.tick + 999);
    expect(cast(2)).toBeNull();
    h.world.ents.setYoung(para.e, 0, 0);
    h.say(ada, "give core:basketball 1");
    takeInHand(h, ada, id("basketball"));
    h.run(500);
    look(h, ada, { ...target, y: target.y + 1.6 });
    press(h, ada, BTN_PRIMARY, 35);
    expect(until(h, () => ada.events.some(ev => ev.kind === EVENT_SPORT_CONTACT && ev.contactBody), 2)).toBe(true);
    expect(h.host.combat.last.victim).toBe(para.rec.pid);
    expect(h.host.survival.value(para.rec, V_HEALTH)).toBeLessThan(hp);
    expect(h.host.falls.isDown(para.e)).toBe(false);
    const ents = h.world.ents, ball = ents.kind.indexOf(id("loose_basketball")), x = ents.x[ball]!;
    h.run(100);
    expect(ents.x[ball]).toBeLessThan(x);
  } finally { h.host.shutdown(); }
});

test("a rotated creature rig returns the outward normal of the struck bone", () => {
  const { h, ada } = court({ host: { rigs: [{ ...BIRD_RIG, id: "core:dodo" }] } });
  try {
    const at = pos(h, ada), dodo = creature(h, "dodo", { x: at.x + 4, z: at.z });
    const p = pos(h, dodo.e), skip = h.ent(ada);
    h.world.ents.yaw[dodo.e] = 16384;
    const sweep = (pad: number) => h.host.combat.sportSweep(skip, p.x - 2, p.y + .24, p.z + .16, 1, 0, 0, 4, pad, 0);
    expect(sweep(.005)).toBeNull();
    const hit = sweep(.12)!;
    expect(hit.target).toBe(dodo.e);
    expect(hit.bone).toBeGreaterThanOrEqual(0);
    expect(hit.nx).toBeLessThan(-.2);
    expect(hit.nz).toBeGreaterThan(.2);
    expect(Math.hypot(hit.nx, hit.ny, hit.nz)).toBeCloseTo(1, 4);
  } finally { h.host.shutdown(); }
});

test("the ball hits a civilian's posed torso under ordinary creature rules", () => {
  const { h, ada, me } = court();
  try {
    const at = pos(h, ada), npc = creature(h, "civilian", { x: at.x + 4, z: at.z });
    const p = pos(h, npc.e), hit = h.host.combat.sportSweep(h.ent(ada), p.x, p.y + 1.22, p.z - 2, 0, 0, 1, 4, .12)!;
    expect(hit.target).toBe(npc.e);
    expect(hit.zone).toBe(ZONE_TORSO);
    expect(hit.bone).toBeGreaterThanOrEqual(0);
    const hp = h.host.survival.value(npc.rec, V_HEALTH);
    h.host.combat.sportLand(me, id("basketball"), 0, hit, -hit.nx * 18, -hit.ny * 18, -hit.nz * 18);
    expect(h.host.survival.value(npc.rec, V_HEALTH)).toBeLessThan(hp);
    expect(h.host.falls.isDown(npc.e)).toBe(false);
  } finally { h.host.shutdown(); }
});
