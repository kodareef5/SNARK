// A soul ball's show through the real server and two whole clients (client/core/soul-show.ts): the thrower from her
// eye and an onlooker beside her each see the ball fly, pop open, stream, shut, fly back and meet the palm at the catch,
// for a keep and a loose; a refused click blinks and comes back; changing what is in hand ends the show; four at most.

import { expect, test } from "bun:test";
import { DRAW_NEAR } from "../../client/core/render/packet.ts";
import { App } from "../../client/core/app.ts";
import type { CombatEvent } from "../../client/core/session.ts";
import type { NamePrompt } from "../../client/core/ui/tame.ts";
import { EVENT_BALL } from "../../shared/net/protocol.ts";
import { handleIndex } from "../../shared/ids.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { BALL_CATCH, BALL_OPEN, BALL_OPENED, BALL_RELEASE, BALL_SHUT, BALL_SHUT_DONE } from "../../shared/sim/balls.ts";
import "../../client/core/soul-late.ts";
import { BALL_CAUGHT, BALL_LATCH, BALL_POP, BALL_SHUTS, BALL_STREAM, LATCH_OPEN, LATCH_TICKS, REFUSE_AFTER, latchTurn } from "../../client/core/soul-show.ts";
import { flatGround } from "../fixtures/arena.ts";
import { Harness } from "../fixtures/net.ts";
import { corePackBytes } from "../fixtures/pack.ts";

const pack = parsePack(corePackBytes());
const W = 320, H = 180;

/** What a client's show of the thrower is at one frame. */
interface Seen {
  tick: number;
  shown: boolean;
  told: boolean;
  toldAt: number;
  pop: number;
  shut: boolean;
  refused: boolean;
  ghost: number;
  /** Metres from the ball's middle to the thrower's palm, and the stream's cards and balls drawn this frame. */
  gap: number;
  cards: number;
  balls: number;
  nearBall: boolean;
  /** Whether the tame's body is left out, and how far it is digitized as the frame draws it (-1 where it is not). */
  hidden: boolean;
  amount: number;
  /** How far the latch ring drawn over the ball is turned from shut, in radians, or -1 where none is drawn. */
  latch: number;
}

/** Ada with a soul ball in hand, seen from her eye; Bob beside her watching; a raptor of her tribe's ahead of her. Her link is `latencyMs` each way. */
function pen(latencyMs = 20) {
  const h = new Harness({}, 1, 60, { dev: true } as ConstructorParameters<typeof Harness>[3]);
  const adaS = h.join("ada", { latencyMs }, { manual: true });
  const bobS = h.join("bob", { latencyMs: 20 }, { manual: true });
  const ada = new App(adaS, h.reg, pack), bob = new App(bobS, h.reg, pack);
  ada.ui.settings.thirdPerson = false;
  const apps = [ada, bob];
  const packets = new Map<App, ReturnType<App["frame"]>>();
  const run = (ms: number, each?: () => void) => h.run(ms, (now) => {
    for (const app of apps) packets.set(app, app.frame(now, W, H));
    each?.();
  });
  run(600);
  const g = flatGround(h, 60, 40);
  const at = { x: g.x + 30, z: g.z + 8 };
  for (const [s, dx] of [[adaS, 0], [bobS, 3]] as const) {
    s.text("enablecheats");
    run(250);
    s.text(`tp ${(at.x + dx).toFixed(3)} ${(at.z - 1).toFixed(3)}`);
    run(250);
  }
  adaS.text("give soul_ball 1");
  adaS.text("give stone 5");
  run(400);
  const me = h.host.records.byPid.get(h.client(adaS)!.pid)!;
  const inv = h.host.items.inv(me);
  const BALL = h.reg.index.get("core:soul_ball")!;
  h.host.items.move(me, inv.item.indexOf(BALL), me, inv.hotbar, 0);
  run(300);
  ada.key("Digit1", true);
  run(70);
  ada.key("Digit1", false);
  run(900);
  const e = h.host.spawnCreature("core:raptor", at.x, at.z + 3, 12);
  const rec = h.host.records.byPid.get(h.world.ents.pid[e]!)!;
  h.host.taming.give(rec, me, 0.75);
  rec.stance = 0;
  run(300);
  // Her client asks the new tame's name, which takes the keys and the mouse until it is given.
  ada.ui.screen<NamePrompt>("naming").edit("Bitey");
  ada.key("Enter", true);
  run(70);
  ada.key("Enter", false);
  // Bob looks at the space between Ada and her raptor.
  bob.controls.yaw = Math.atan2(-3, 2.5);
  bob.controls.pitch = -0.1;
  run(300);
  const id = handleIndex(adaS.ownHandle);
  const ballMeshes = new Set(["core:soul_ball/dropped", "core:soul_ball_full/dropped"].map((m) => pack.header.meshes.findIndex((n) => n.id === m)));
  const latchMesh = pack.header.meshes.findIndex((n) => n.id === BALL_LATCH);
  /** One click, held a moment, and what each client's show of Ada was every frame until its act is long over. */
  const click = (during?: (frame: number) => void): Map<App, Seen[]> => {
    const seen = new Map<App, Seen[]>(apps.map((a) => [a, []]));
    let frame = 0;
    ada.mouseButton(0, true);
    run(2200, () => {
      if (frame === 12) ada.mouseButton(0, false);
      during?.(frame);
      frame++;
      for (const app of apps) {
        const s = app.souls!.showOf(id), p = packets.get(app);
        if (!s) continue;
        let balls = 0, latches = 0;
        let nearBall = false;
        for (let d = 0; p && d < p.drawCount; d++) if (ballMeshes.has(p.drawMesh[d]!)) {
          balls++;
          if (p.drawFlags[d]! & DRAW_NEAR) nearBall = true;
        }
        for (let d = 0; p && d < p.drawCount; d++) if (p.drawMesh[d] === latchMesh) latches++;
        const scene = app.scene!, digits = scene.characters.digits;
        let amount = -1;
        for (let k = 0; digits && k < digits.count; k++) if (digits.ids[k] === (s.keep ? 0 : s.tame)) amount = digits.amount[k]!;
        seen.get(app)!.push({ hidden: s.tame >= 0 && app.souls!.hidden.has(s.tame, scene.now), amount, tick: s.tick, shown: s.shown, told: s.told, toldAt: s.toldAt, pop: s.pop, shut: s.shut, refused: s.refused, ghost: s.ghost, gap: Math.hypot(s.at[0]! - s.palm[0]!, s.at[1]! - s.palm[1]!, s.at[2]! - s.palm[2]!), cards: app.scene!.soulStream!.count, balls, nearBall, latch: latches > 0 ? Math.abs(s.latch) : -1 });
      }
    });
    run(300);
    return seen;
  };
  /** Ada looks at the middle of her raptor's body, or where it stands. */
  const lookAt = (y: number) => {
    const ents = h.world.ents, mine = h.ent(adaS);
    const dx = ents.x[e]! - ents.x[mine]!, dz = ents.z[e]! - ents.z[mine]!;
    ada.controls.yaw = Math.atan2(dx, dz);
    ada.controls.pitch = Math.atan2(ents.y[e]! + y - (ents.y[mine]! + 1.62), Math.hypot(dx, dz));
  };
  return { h, ada, bob, adaS, rec, e, run, click, lookAt, id };
}

/** The whole show as one client saw it: flight, pop, stream, shut, return, and the ball in the palm at the catch. */
function wholeShow(seen: Seen[], keep: boolean, own: boolean): void {
  const who = own ? "thrower" : "watcher";
  expect([who, seen.length > 30]).toEqual([who, true]);
  const last = seen.at(-1)!;
  expect([who, last.told, last.refused, last.shut]).toEqual([who, true, false, true]);
  expect(last.pop).toBeGreaterThanOrEqual(BALL_OPEN);
  expect(last.pop).toBeLessThan(BALL_OPEN + 5);
  const flying = seen.filter((s) => s.tick >= BALL_RELEASE + 1 && s.tick < BALL_OPEN);
  expect(flying.length).toBeGreaterThan(3);
  expect(flying.every((s) => s.shown && s.balls > 0)).toBe(true);
  // It leaves the hand and flies away from it.
  expect(flying.at(-1)!.gap).toBeGreaterThan(flying[0]!.gap + 0.5);
  expect(seen.some((s) => s.tick > BALL_OPENED + 2 && s.tick < BALL_SHUT - 2 && s.cards > 0)).toBe(true);
  // Its body digitizes from the pop on, gone or formed by two ticks before the shut.
  const going = seen.filter((s) => s.tick > BALL_OPENED + 1 && s.tick < BALL_SHUT - 3).map((s) => s.amount);
  expect(going.length).toBeGreaterThan(10);
  expect(going.every((a) => a > 0 && a < 1)).toBe(true);
  for (let k = 1; k < going.length; k++) expect(keep ? going[k]! >= going[k - 1]! : going[k]! <= going[k - 1]!).toBe(true);
  if (keep) expect(seen.some((s) => s.pop >= 0 && s.ghost >= 0)).toBe(true);
  // A loosed tame is not drawn from when it is told until its ball opens.
  else {
    expect(seen.filter((s) => s.told && s.pop < 0).every((s) => s.hidden)).toBe(true);
    expect(seen.filter((s) => s.pop >= 0).every((s) => !s.hidden)).toBe(true);
  }
  const back = seen.filter((s) => s.tick >= BALL_SHUT_DONE && s.tick < BALL_CATCH);
  expect(back.length).toBeGreaterThan(3);
  expect(back.every((s) => s.shown)).toBe(true);
  // It closes on the palm and is in it at the catch, then the hand holds it again.
  expect(back[0]!.gap).toBeGreaterThan(1);
  const caught = back.filter((s) => s.tick > BALL_CATCH - 0.6);
  expect(caught.length).toBeGreaterThan(0);
  expect(caught.every((s) => s.gap < 0.05 * back[0]!.gap)).toBe(true);
  expect(caught.every(s => s.nearBall === own)).toBe(true);
  expect(seen.filter(s => s.shown && s.gap > 0.5).every(s => !s.nearBall)).toBe(true);
  expect(seen.filter((s) => s.tick >= BALL_CATCH).every((s) => !s.shown)).toBe(true);
  // The latch ring flies with the ball, a quarter turn open while it streams; a keep turns it shut, a loose leaves it.
  expect(flying.every((s) => s.latch >= 0 && s.latch < 0.05)).toBe(true);
  const open = seen.filter((s) => s.tick > last.pop + 2 && s.tick < BALL_SHUT);
  expect(open.every((s) => Math.abs(s.latch - Math.PI / 2) < 0.05)).toBe(true);
  const after = back.filter((s) => s.tick > BALL_SHUT + LATCH_TICKS);
  expect(after.length).toBeGreaterThan(2);
  expect(after.every((s) => Math.abs(s.latch - (keep ? 0 : Math.PI / 2)) < 0.05)).toBe(true);
  const turning = seen.filter((s) => s.tick > BALL_SHUT + 0.3 && s.tick < BALL_SHUT + LATCH_TICKS - 0.3);
  if (keep) expect(turning.some((s) => s.latch > 0.1 && s.latch < Math.PI / 2 - 0.1)).toBe(true);
}

test("a keep and a loose run their whole show for the thrower and an onlooker", () => {
  const { h, ada, bob, rec, click, lookAt, run } = pen();
  lookAt(1);
  run(300);
  // Each hears the pop, the stream, the shut and the catch once, in that order, kept or not.
  const heard = new Map<App, string[]>([[ada, []], [bob, []]]);
  for (const [app, list] of heard) app.souls!.heard = (moment, keep) => void list.push(`${moment} ${keep}`);
  const kept = click();
  expect(rec.stored).not.toBe(0);
  wholeShow(kept.get(ada)!, true, true);
  wholeShow(kept.get(bob)!, true, false);
  const moments = (keep: boolean): string[] => [BALL_POP, BALL_STREAM, BALL_SHUTS, BALL_CAUGHT].map((m) => `${m} ${keep}`);
  expect([heard.get(ada), heard.get(bob)]).toEqual([moments(true), moments(true)]);
  for (const list of heard.values()) list.length = 0;
  // The thrower is told after she lets go, as her own act leads the server; the onlooker before he sees her let go.
  expect(kept.get(ada)!.at(-1)!.toldAt).toBeGreaterThan(BALL_RELEASE);
  expect(kept.get(bob)!.at(-1)!.toldAt).toBeLessThan(BALL_RELEASE);
  // Loosed on the ground ahead: hidden until the ball opens, then formed.
  ada.controls.pitch = -0.35;
  run(300);
  const loosed = click();
  expect(rec.stored).toBe(0);
  wholeShow(loosed.get(ada)!, false, true);
  wholeShow(loosed.get(bob)!, false, false);
  expect([heard.get(ada), heard.get(bob)]).toEqual([moments(false), moments(false)]);
  h.host.shutdown();
});

test("a click with nothing to keep blinks where it opens and comes back with no pop", () => {
  const { h, ada, click, run } = pen();
  ada.controls.pitch = 0.6;
  run(300);
  const seen = click().get(ada)!;
  const last = seen.at(-1)!;
  expect([last.told, last.refused, last.pop, last.shut]).toEqual([false, true, -1, false]);
  // It waits open where it flew, blinks grey and nothing else, and comes back.
  const waiting = seen.filter((s) => s.tick >= BALL_OPEN && s.tick < BALL_SHUT_DONE);
  expect(waiting.every((s) => s.shown && s.balls > 0)).toBe(true);
  expect(waiting.some((s) => s.refused && s.cards > 0)).toBe(true);
  expect(waiting.filter((s) => s.tick > BALL_OPENED + REFUSE_AFTER + 8).every((s) => s.cards === 0)).toBe(true);
  const back = seen.filter((s) => s.tick >= BALL_SHUT_DONE && s.tick < BALL_CATCH);
  expect(back.length).toBeGreaterThan(3);
  expect(back.filter((s) => s.tick > BALL_CATCH - 0.6).every((s) => s.gap < 0.05 * back[0]!.gap)).toBe(true);
  h.host.shutdown();
});

test("on a slow link the event comes after the blink began, and the ball still opens", () => {
  const { h, ada, rec, click, lookAt, run, id } = pen(200);
  lookAt(1);
  run(600);
  let shows = 0;
  const seen = click(() => { shows = Math.max(shows, ada.souls!.shows.filter((s) => s.live).length); }).get(ada)!;
  expect(rec.stored).not.toBe(0);
  // Her own act leads the server by the whole round trip: her show had given up waiting when the event came.
  const told = seen.find((s) => s.told)!;
  expect(told.tick).toBeGreaterThanOrEqual(BALL_OPEN + REFUSE_AFTER);
  expect(told.tick).toBeLessThan(BALL_SHUT);
  expect(seen.some((s) => s.refused && s.tick < told.tick)).toBe(true);
  // From then it is a keep like any other, in the time left: no blink, a pop, the tame's still copy, the shut.
  const after = seen.filter((s) => s.tick >= told.tick);
  expect(after.every((s) => !s.refused)).toBe(true);
  expect(after.some((s) => s.pop >= told.tick - 1 && s.ghost >= 0)).toBe(true);
  expect(seen.at(-1)!.shut).toBe(true);
  // And no second ball opened at the tame with no flight.
  expect(shows).toBe(1);
  expect(ada.souls!.showOf(id)).toBeNull();
  h.host.shutdown();
});

test("taking another item in hand mid-act ends the show", () => {
  const { h, ada, click, lookAt, run, id } = pen();
  lookAt(1);
  run(300);
  let at = -1;
  const seen = click((frame) => {
    if (frame === 30) ada.key("Digit2", true);
    if (frame === 32) ada.key("Digit2", false);
    if (frame === 30) at = ada.souls!.showOf(id)?.tick ?? -1;
  }).get(ada)!;
  expect(at).toBeGreaterThan(BALL_RELEASE);
  expect(at).toBeLessThan(BALL_SHUT);
  // It ended a few frames after: no show of hers past the swap, and none long before the catch.
  expect(seen.at(-1)!.tick).toBeLessThan(BALL_SHUT);
  expect(ada.souls!.showOf(id)).toBeNull();
  h.host.shutdown();
});

test("four shows at most are drawn, the nearest", () => {
  const { h, ada, adaS, run } = pen();
  const own = adaS.own, kind = h.reg.index.get("core:raptor")!;
  const told = (far: number): CombatEvent => ({ kind: EVENT_BALL, kill: true, sick: false, thrower: 0, tame: 0, item: kind, x: own.x + far, y: own.y, z: own.z + far, far: 0.6, vy: 1.6 }) as unknown as CombatEvent;
  for (const far of [9, 2, 4, 3, 6]) adaS.events.push(told(far));
  run(40);
  const live = ada.souls!.shows.filter((s) => s.live);
  expect(live.length).toBe(4);
  expect(live.map((s) => Math.round(s.feet[0]! - own.x)).sort((a, b) => a - b)).toEqual([2, 3, 4, 6]);
  h.host.shutdown();
});

test("a kept ball's latch clicks shut past its place and settles; a loosed one's stays open", () => {
  const pop = BALL_OPEN;
  expect(latchTurn(pop - 1, pop, true)).toBe(0);
  expect(latchTurn(BALL_SHUT - 1, pop, true)).toBeCloseTo(-LATCH_OPEN, 9);
  const turn = Array.from({ length: 31 }, (_, k) => latchTurn(BALL_SHUT + (k * LATCH_TICKS) / 30, pop, true));
  // Past shut, the other way, then back to it.
  expect(Math.max(...turn)).toBeGreaterThan(0.05);
  expect(turn.at(-1)).toBe(0);
  expect(latchTurn(BALL_SHUT + 2 * LATCH_TICKS, pop, true)).toBe(0);
  for (const t of [BALL_SHUT, BALL_SHUT + 1, BALL_SHUT + LATCH_TICKS + 1]) expect(latchTurn(t, pop, false)).toBeCloseTo(-LATCH_OPEN, 9);
  // Never told, it never opens.
  expect(latchTurn(BALL_SHUT + 1, -1, true)).toBe(0);
});
