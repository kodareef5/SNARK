// What refuses a play throw, what ends play besides the ways back (server/play.ts), and who a played tame's bite is for.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { F_ALIVE } from "../../shared/sim/entities.ts";
import { IMPALE_SLOT } from "../../shared/sim/seats.ts";
import { Harness } from "../fixtures/net.ts";
import { PLAY_IDLE_TICKS, PLAY_PASS_TICKS, PLAY_REFUSED_CHILLED } from "../../server/play.ts";
import { BTN_RELOAD } from "../../shared/sim/character.ts";
import { BALL, FULL, click, entOf, inHand, kept, notices, press, runTo, throwToPlay } from "../fixtures/tame-play.ts";

const dir = mkdtempSync(join(tmpdir(), "snark-play-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("a play throw while ball chilled is refused and the tame stays in its ball", () => {
  const { h, ada, rec, me, pilot, c } = kept();
  h.say(ada, "setting EnableCryoSicknessPVE true");
  const chill = h.world.reg.index.get("core:ball_chill")!;
  h.host.buffs.give(me, chill, me.pid, 300);
  expect(h.host.balls.chilled(me)).toBe(true);
  const from = ada.logVersion;
  click(h, pilot);
  h.run((PLAY_PASS_TICKS / 30) * 1000);
  expect(notices(ada, from)).toContain(PLAY_REFUSED_CHILLED);
  expect(rec.stored).toBeGreaterThan(0);
  expect(c.drive).toBe(-1);
});

test("R with the tame out of reach throws nothing and play goes on", () => {
  const { h, pilot, c, me } = kept();
  const e = throwToPlay(h, pilot, c);
  pilot.pitch = 0;
  pilot.yaw = 0;
  pilot.moveZ = 1;
  h.run(2000);
  pilot.moveZ = 0;
  h.run(300);
  press(h, pilot, BTN_RELOAD);
  h.run(1800);
  expect(h.host.play.plays(c)).toBe(true);
  expect(c.drive).toBe(e);
  expect(inHand(h, me)).toBe(BALL);
});

test("idleness, a change of tribe and a closed connection each end play", () => {
  const { h, ada, rec, me, pilot, c } = kept({ mates: ["bob"] });
  let e = throwToPlay(h, pilot, c);
  let from = ada.logVersion;
  c.activeAt = h.world.tick - PLAY_IDLE_TICKS - 1;
  h.run(200);
  expect(h.host.play.plays(c)).toBe(false);
  expect(notices(ada, from).some((t) => t.includes("idle"))).toBe(true);
  expect(entOf(h, rec)).toBe(e);

  // Credit: while played, the tame's blows are its player's.
  expect(h.host.game.take(c, e, true)).toBe(true);
  h.host.play.adopt(c, e);
  expect(h.host.combat.riderOf?.(rec)?.pid).toBe(me.pid);

  from = ada.logVersion;
  expect(h.host.tribes.leave(me)).toBe("");
  h.run(200);
  expect(h.host.play.plays(c)).toBe(false);
  expect(notices(ada, from)).toContain("Bitey is no longer your tribe's.");

  // Back in one tribe, a closed connection ends play at once.
  e = entOf(h, rec);
  rec.team = me.team;
  expect(h.host.game.take(c, e, true)).toBe(true);
  h.host.play.adopt(c, e);
  ada.close();
  h.run(300);
  expect(h.world.ents.driven[e]).toBe(0);
  expect(h.host.play.plays(c)).toBe(false);
});

test("a restart mid-play loads the tame out and the ball empty; after a recall, the reverse", () => {
  const dbPath = join(dir, "play.db");
  let { h, ada, rec, me, pilot, c } = kept({ dbPath });
  throwToPlay(h, pilot, c);
  pilot.pitch = 0;
  pilot.moveZ = 1;
  h.run(1500);
  pilot.moveZ = 0;
  h.run(300);
  h.host.shutdown();

  const reload = () => {
    h = new Harness({}, 1, 60, { dev: true, dbPath, config: h.host.rules });
    ada = h.join("ada");
    pilot = h.pilots[0]!;
    h.run(1000);
    c = h.client(ada)!;
    me = h.host.records.byPid.get(me.pid)!;
    rec = h.host.records.byPid.get(rec.pid)!;
  };
  const bodies = () => {
    let n = 0;
    for (let i = 0; i < h.world.ents.cap; i++) if ((h.world.ents.flags[i]! & F_ALIVE) !== 0 && h.world.ents.pid[i] === rec.pid) n++;
    return n;
  };
  reload();
  expect([c.drive, c.apart, h.host.play.plays(c), rec.stored, bodies(), inHand(h, me), h.host.balls.mended, h.host.items.audit()]).toEqual([-1, false, false, 0, 1, BALL, 0, []]);

  // Played again and recalled by the body; a restart then finds it in the ball and nowhere else.
  const e = entOf(h, rec);
  expect(h.host.game.take(c, e, true)).toBe(true);
  h.host.play.adopt(c, e);
  const body = h.ent(ada);
  runTo(h, pilot, e, h.world.ents.x[body]!, h.world.ents.z[body]!, 3);
  press(h, pilot, BTN_RELOAD);
  h.run(1800);
  expect([h.host.play.plays(c), inHand(h, me)]).toEqual([false, FULL]);
  h.host.shutdown();
  reload();
  expect([c.drive, rec.stored > 0, bodies(), inHand(h, me), h.host.balls.mended, h.host.items.audit()]).toEqual([-1, true, 0, FULL, 0, []]);
  h.host.shutdown();
});

test("a tame held on a horn ends play", () => {
  const { h, ada, rec, pilot, c } = kept();
  throwToPlay(h, pilot, c);
  const e = entOf(h, rec), ents = h.world.ents;
  const stego = h.host.spawnCreature("core:stego", ents.x[e]! + 3, ents.z[e]!, 10);
  const from = ada.logVersion;
  ents.setSeat(e, stego, IMPALE_SLOT);
  h.run(200);
  expect(h.host.play.plays(c)).toBe(false);
  expect(c.drive).toBe(-1);
  expect(notices(ada, from)).toContain("Something has hold of Bitey.");
});

test("a stego's R changes its stance away from the body and recalls it beside it", () => {
  const { h, ada, rec, pilot, c, me } = kept({ species: "stego" });
  const e = throwToPlay(h, pilot, c), ents = h.world.ents, body = h.ent(ada);
  pilot.pitch = 0;
  pilot.yaw = 0;
  pilot.moveZ = 1;
  h.run(3000);
  pilot.moveZ = 0;
  h.run(500);
  const mode = ents.creatureMode[e]!;
  press(h, pilot, BTN_RELOAD);
  h.run(1500);
  expect(ents.creatureMode[e]).not.toBe(mode);
  expect(h.host.play.plays(c)).toBe(true);

  runTo(h, pilot, e, ents.x[body]!, ents.z[body]!, h.world.reg.bodyRadius[ents.kind[e]!]! + 2.5);
  const before = ents.creatureMode[e]!, corrections = ada.stats.corrections + ada.stats.stateCorrections;
  press(h, pilot, BTN_RELOAD);
  h.run(300);
  expect(ents.creatureMode[e]).toBe(before);
  h.run(1500);
  expect([h.host.play.plays(c), inHand(h, me), entOf(h, rec)]).toEqual([false, FULL, -1]);
  expect(ada.stats.corrections + ada.stats.stateCorrections - corrections).toBeLessThanOrEqual(1);
});
