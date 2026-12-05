// A body standing apart (Client.apart, server/play.ts): while its session drives a tame, it is stepped as an idle
// player's, keeps its own surroundings awake, and finishes what it was doing; nothing of it is the session's.

import { expect, test } from "bun:test";
import { CHUNK_SIZE, chunkAt } from "../../shared/coords.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { F_AWAKE } from "../../shared/sim/entities.ts";
import { ACT_NONE, ACT_SWING } from "../../shared/sim/weapon.ts";
import { flatGround } from "../fixtures/arena.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { Harness } from "../fixtures/net.ts";

/** Ada on level ground with cheats, and a raptor of no one's beside her. */
function yard() {
  const h = new Harness({}, 1, 60, { dev: true });
  const ada = h.join("ada");
  h.run(500);
  const g = flatGround(h, 40, 40);
  const at = { x: g.x + 20, z: g.z + 10, y: g.y };
  h.say(ada, "enablecheats");
  h.say(ada, `tp ${at.x.toFixed(3)} ${at.z.toFixed(3)}`);
  h.run(300);
  const e = h.host.spawnCreature("core:raptor", at.x, at.z + 4, 10);
  expect(e).toBeGreaterThanOrEqual(0);
  return { h, ada, at, e, c: h.client(ada)!, me: h.ent(ada) };
}

/** Two places on dry land, the farthest apart in whole chunks that the map has. */
function farApart(h: Harness): [{ x: number; z: number }, { x: number; z: number }] {
  const w = h.world, dry: { x: number; z: number; cx: number; cz: number }[] = [];
  for (let cz = 0; cz < w.dims.chunksZ; cz++) {
    for (let cx = 0; cx < w.dims.chunksX; cx++) {
      const x = (cx + 0.5) * CHUNK_SIZE, z = (cz + 0.5) * CHUNK_SIZE;
      if (w.hf.heightAt(x, z) > w.hf.seaLevel + 1) dry.push({ x, z, cx, cz });
    }
  }
  let best: [typeof dry[number], typeof dry[number]] | null = null, most = 0;
  for (const p of dry) for (const q of dry) {
    const d = Math.max(Math.abs(p.cx - q.cx), Math.abs(p.cz - q.cz));
    if (d > most) { most = d; best = [p, q]; }
  }
  expect(most).toBeGreaterThan(4);
  return best!;
}

test("a body left apart falls and lands where a body left still hangs", () => {
  const { h, at, e, c, me } = yard();
  const ents = h.world.ents;
  let landed = 0;
  h.server.players.onLand.on((who) => { if (who === c) landed++; });
  ents.setPosition(me, at.x, at.y + 4, at.z);
  expect(h.server.take(c, e)).toBe(true);
  h.run(1000);
  expect(ents.y[me]).toBeCloseTo(at.y + 4, 3);
  h.server.release(c);
  h.run(1500);
  expect(ents.y[me]! - at.y).toBeLessThan(0.05);
  landed = 0;

  ents.setPosition(me, ents.x[me]!, at.y + 4, ents.z[me]!);
  expect(h.server.take(c, e, true)).toBe(true);
  expect(c.apart).toBe(true);
  h.run(1500);
  expect(ents.y[me]! - at.y).toBeLessThan(0.05);
  expect(landed).toBe(1);
  // The session is the raptor's: its chunk, and the look it is sent.
  expect(c.chunk).toBe(chunkAt(h.world.dims, ents.x[e]!, ents.z[e]!));
  h.server.release(c);
  expect(c.apart).toBe(false);
});

test("a body left apart keeps its surroundings awake with the tame far off, and lets them go as its session leaves", () => {
  const { h, ada, e, c, me } = yard();
  const ents = h.world.ents;
  const [home, far] = farApart(h);
  const ground = (p: { x: number; z: number }) => h.world.hf.heightAt(p.x, p.z);
  ents.setPosition(me, home.x, ground(home), home.z);
  ents.setPosition(e, home.x, ground(home), home.z + 4);
  h.run(300);
  const dodo = h.host.spawnCreature("core:dodo", home.x - 4, home.z, 3);
  expect(dodo).toBeGreaterThanOrEqual(0);
  h.run(300);
  expect(ents.flags[dodo]! & F_AWAKE).toBe(F_AWAKE);

  // Driven as a mount is, the raptor takes the session's focus with it and the body's ground sleeps.
  expect(h.server.take(c, e)).toBe(true);
  ents.setPosition(e, far.x, ground(far), far.z);
  h.run(600);
  expect(ents.flags[dodo]! & F_AWAKE).toBe(0);
  h.server.release(c);
  h.run(600);
  expect(ents.flags[dodo]! & F_AWAKE).toBe(F_AWAKE);

  ents.setPosition(e, home.x, ground(home), home.z + 4);
  expect(h.server.take(c, e, true)).toBe(true);
  ents.setPosition(e, far.x, ground(far), far.z);
  h.run(600);
  expect(ents.flags[dodo]! & F_AWAKE).toBe(F_AWAKE);
  expect(c.chunk).not.toBe(chunkAt(h.world.dims, ents.x[me]!, ents.z[me]!));

  // Gone, the session leaves nothing held awake.
  ada.close();
  h.run(8000);
  expect(h.client(ada)).toBeNull();
  expect(ents.flags[dodo]! & F_AWAKE).toBe(0);
});

test("a body left apart throws on a press of its own, and its strike is not the session's", () => {
  const { h, ada, e, c, me } = yard();
  const ents = h.world.ents;
  h.say(ada, "give soul_ball 1");
  h.run(200);
  takeInHand(h, ada, h.world.reg.index.get("core:soul_ball")!);
  h.run(700);
  let fired = 0, did = 0;
  h.server.players.onApartFire.on((who) => { if (who === c) fired++; });
  expect(h.server.take(c, e, true)).toBe(true);
  h.server.players.apartPress.set(c, BTN_PRIMARY);
  h.run(50);
  expect(ents.act[me]).toBe(ACT_SWING);
  for (let i = 0; i < 40; i++) {
    h.run(17);
    did |= c.did;
  }
  expect(fired).toBe(1);
  expect(did).toBe(0);
  h.run(1500);
  expect(ents.act[me]).toBe(ACT_NONE);
  // Another tick with no press starts nothing.
  h.run(500);
  expect(fired).toBe(1);
});
