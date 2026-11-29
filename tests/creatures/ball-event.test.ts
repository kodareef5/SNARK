// What a soul ball's click tells those near (EVENT_BALL), and that the thrower's act runs on past the strike, as the show
// needs (planning/workstreams/soul-show.md).

import { expect, test } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import type { EntityRecord } from "../../server/records.ts";
import { EVENT_BALL } from "../../shared/net/protocol.ts";
import { BALL_RELEASE, BALL_TICKS } from "../../shared/sim/balls.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { ACT_EQUIP, ACT_NONE, ACT_SWING } from "../../shared/sim/weapon.ts";
import { flatGround } from "../fixtures/arena.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { Harness } from "../fixtures/net.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const id = (name: string): number => reg.index.get(`core:${name}`)!;
const BALL = id("soul_ball");
const FULL = id("soul_ball_full");

/** Ada with a soul ball in hand on level ground, Bob beside her, and a raptor of her tribe's three metres ahead. */
function pen() {
  const h = new Harness({}, 1, 60, { dev: true } as ConstructorParameters<typeof Harness>[3]);
  const ada = h.join("ada");
  const bob = h.join("bob");
  h.run(500);
  const g = flatGround(h, 60, 40);
  const at = { x: g.x + 30, z: g.z + 8 };
  h.say(ada, "enablecheats");
  h.say(ada, `tp ${at.x.toFixed(3)} ${at.z.toFixed(3)}`);
  const me = h.host.records.byPid.get(h.client(ada)!.pid)!;
  const pilot = h.pilots[0]!;
  pilot.yaw = 0;
  pilot.pitch = 0;
  h.say(ada, "give soul_ball 1");
  h.run(200);
  takeInHand(h, ada, BALL);
  h.run(700);
  const e = h.host.spawnCreature("core:raptor", at.x, at.z + 3, 12);
  const rec = h.host.records.byPid.get(h.world.ents.pid[e]!)!;
  h.host.taming.give(rec, me, 0.75);
  rec.stance = 0;
  h.run(100);
  return { h, ada, bob, me, pilot, e, rec };
}

/** Looks at the middle of the body `e`. */
function lookAt(h: Harness, s: ClientSession, pilot: Harness["pilots"][number], e: number): void {
  const ents = h.world.ents;
  const me = h.ent(s);
  const dx = ents.x[e]! - ents.x[me]!;
  const dz = ents.z[e]! - ents.z[me]!;
  pilot.yaw = Math.atan2(dx, dz);
  pilot.pitch = Math.atan2(ents.y[e]! + reg.bodyHeight[ents.kind[e]!]! / 2 - (ents.y[me]! + 1.62), Math.hypot(dx, dz));
  h.run(200);
}

/** One click, held down through the act. Returns the thrower's act and its ticks each server tick, and the client's each frame. */
function click(h: Harness, ada: ClientSession, pilot: Harness["pilots"][number]): { server: [number, number][]; client: [number, number][] } {
  const server: [number, number][] = [];
  const client: [number, number][] = [];
  let tick = h.world.tick;
  pilot.buttons |= BTN_PRIMARY;
  h.run(2200, () => {
    const me = h.ent(ada);
    if (h.world.tick !== tick) server.push([h.world.ents.act[me]!, h.world.ents.actTicks[me]!]);
    tick = h.world.tick;
    client.push([ada.own.act, ada.own.actTicks]);
  });
  pilot.buttons &= ~BTN_PRIMARY;
  h.run(300);
  return { server, client };
}

/** The act seen, from its start: one swing that counts up through BALL_TICKS with no equip in it, and nothing after. */
function oneAct(seen: [number, number][]): void {
  const from = seen.findIndex(([act]) => act === ACT_SWING);
  expect(from).toBeGreaterThanOrEqual(0);
  const act = seen.slice(from, seen.findIndex(([act], k) => k > from && act !== ACT_SWING));
  expect(act.every(([a], k) => a === ACT_SWING && (k === 0 || act[k]![1] >= act[k - 1]![1]))).toBe(true);
  expect(act.at(-1)![1]).toBe(BALL_TICKS - 1);
  expect(seen.slice(from).some(([a]) => a === ACT_EQUIP)).toBe(false);
  expect(seen.at(-1)![0]).toBe(ACT_NONE);
}

const balls = (s: ClientSession) => s.events.filter((ev) => ev.kind === EVENT_BALL).map((ev) => ({ kill: ev.kill, sick: ev.sick, thrower: ev.thrower, tame: ev.tame, kind: ev.item, far: ev.far, height: ev.vy }));

test("a keep tells the thrower, the tame, its kind and size, and the swing runs on", () => {
  const { h, ada, bob, me, pilot, e, rec } = pen();
  lookAt(h, ada, pilot, e);
  const tame = h.world.ents.handleOf(e);
  const thrower = h.world.ents.handleOf(h.ent(ada));
  const seen = click(h, ada, pilot);
  expect(h.host.items.inv(me).item[h.host.items.inv(me).hotbar]).toBe(FULL);
  const told = { kill: true, sick: false, thrower, tame, kind: rec.kind, far: reg.bodyRadius[rec.kind]!, height: reg.bodyHeight[rec.kind]! };
  expect([balls(ada), balls(bob)]).toEqual([[told], [told]]);
  // The ball turned at its release and the act went on to its end, on the server and in her client's own prediction.
  const turned = seen.server.findIndex(([act, ticks]) => act === ACT_SWING && ticks === BALL_RELEASE);
  expect(turned).toBeGreaterThanOrEqual(0);
  oneAct(seen.server);
  oneAct(seen.client);
  h.host.shutdown();
});

test("a thrower who takes a mount's reins in the act ends the throw", () => {
  const { h, ada, pilot, e } = pen();
  lookAt(h, ada, pilot, e);
  const ents = h.world.ents, me = h.ent(ada);
  const other = h.host.spawnCreature("core:raptor", ents.x[e]! + 4, ents.z[e]!, 12);
  h.run(100);
  pilot.buttons |= BTN_PRIMARY;
  for (let k = 0; k < 200 && !(ents.act[me] === ACT_SWING && ents.actTicks[me]! >= 20); k++) h.run(20);
  pilot.buttons &= ~BTN_PRIMARY;
  expect([ents.act[me], ents.actTicks[me]! >= 20, ents.actTicks[me]! < BALL_TICKS]).toEqual([ACT_SWING, true, true]);
  // Her own body is not stepped while she drives: left in its act it would hang mid-throw for the whole ride.
  expect(h.host.game.take(h.client(ada)!, other)).toBe(true);
  expect([ents.act[me], ents.actTicks[me]]).toEqual([ACT_NONE, 0]);
  h.run(600);
  expect([ents.act[me], ents.actTicks[me]]).toEqual([ACT_NONE, 0]);
  h.host.shutdown();
});

test("a loose within the chill tells that the tame came out ball sick", () => {
  const { h, ada, bob, me, pilot, e, rec } = pen();
  lookAt(h, ada, pilot, e);
  click(h, ada, pilot);
  ada.events.length = bob.events.length = 0;
  h.host.buffs.give(me, id("ball_chill"), me.pid);
  pilot.yaw = 0;
  pilot.pitch = -0.3;
  h.run(200);
  const seen = click(h, ada, pilot);
  const body = h.host.records.entOf.get(rec.pid)!;
  expect([body >= 0, rec.out, h.host.items.inv(me).item[h.host.items.inv(me).hotbar]]).toEqual([true, true, BALL]);
  const told = { kill: false, sick: true, thrower: h.world.ents.handleOf(h.ent(ada)), tame: h.world.ents.handleOf(body), kind: rec.kind, far: reg.bodyRadius[rec.kind]!, height: reg.bodyHeight[rec.kind]! };
  expect([balls(ada), balls(bob)]).toEqual([[told], [told]]);
  oneAct(seen.server);
  oneAct(seen.client);
  h.host.shutdown();
});

test("a body stowed with no thrower tells a thrower of 0", () => {
  const { h, ada, e, rec } = pen();
  const tame = h.world.ents.handleOf(e);
  h.host.balls.stow(rec as EntityRecord, e);
  h.run(300);
  expect(balls(ada).map((b) => [b.kill, b.thrower, b.tame])).toEqual([[true, 0, tame]]);
  h.host.shutdown();
});
