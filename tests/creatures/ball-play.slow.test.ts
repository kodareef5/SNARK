// Every playable species through the loop (server/play.ts): kept, thrown to play, driven, and recalled by the body. A
// water species is played in the sea and recalled from the shore.

import { expect, test } from "bun:test";
import { YAW_UNITS } from "../../shared/coords.ts";
import { BTN_RELOAD } from "../../shared/sim/character.ts";
import { BALL, FULL, entOf, inHand, kept, press, runTo, throwToPlay } from "../fixtures/tame-play.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { Harness } from "../fixtures/net.ts";
import { coreRegistry } from "../fixtures/world.ts";
import { flatMap } from "../fixtures/map.ts";
import type { MapData } from "../../shared/world/mapfile.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { TERRAIN_CELL } from "../../shared/world/heightfield.ts";

const reg = coreRegistry();
const playable = reg.defs.flatMap((d) => (d?.type === "species" && d.playable === true ? [d] : []));
const land = playable.filter((d) => d.aquatic !== true).map((d) => d.id.slice("core:".length));
const water = playable.filter((d) => d.aquatic === true).map((d) => d.id.slice("core:".length));

test("the raptor is not the only species a survivor may play", () => {
  expect(land.length).toBeGreaterThan(5);
  expect(water.length).toBeGreaterThan(0);
});

for (const species of land) {
  test(`a ${species} is played from its ball, driven and recalled`, () => {
    const { h, rec, pilot, c, me, ada } = kept({ species });
    const e = throwToPlay(h, pilot, c);
    const ents = h.world.ents, body = h.ent(ada), [x0, z0] = [ents.x[e]!, ents.z[e]!];
    pilot.pitch = 0;
    pilot.yaw = 0;
    pilot.moveZ = 1;
    h.run(1500);
    pilot.moveZ = 0;
    h.run(300);
    expect(Math.hypot(ents.x[e]! - x0, ents.z[e]! - z0)).toBeGreaterThan(0.3);
    // A wide turn can take a slow walker out of reach while it turns back.
    if (!h.host.play.mayRecall(c)) runTo(h, pilot, e, ents.x[body]!, ents.z[body]!, reg.bodyRadius[ents.kind[e]!]! + 2.5);
    expect(h.host.play.mayRecall(c)).toBe(true);
    press(h, pilot, BTN_RELOAD);
    h.run(1800);
    expect([h.host.play.plays(c), c.drive, inHand(h, me), entOf(h, rec)]).toEqual([false, -1, FULL, -1]);
    expect(h.host.items.audit()).toEqual([]);
    h.host.shutdown();
  });
}

/** Three chunks of flat sea floor 12 m under, with the land south of z = 96 raised 2 m out of it. */
function coast(): MapData {
  const map = flatMap(3, { seaLevel: 12 });
  const side = Math.sqrt(map.heights.length);
  for (let j = 0; j < side; j++) if (j * TERRAIN_CELL < 96) for (let i = 0; i < side; i++) map.heights[j * side + i] = Math.round((14 - map.minY) / map.stepY);
  return map;
}

for (const species of water) {
  test(`a ${species} is played in the sea and recalled from the shore`, () => {
    const h = new Harness({}, 1, 60, { dev: true, wild: false, map: writeMap(coast()) });
    const ada = h.join("ada");
    h.run(500);
    h.say(ada, "enablecheats");
    const s = { x: 96, z: 93, dx: 0, dz: 1 };
    h.say(ada, `tp ${s.x.toFixed(3)} ${s.z.toFixed(3)}`);
    h.say(ada, "give soul_ball 1");
    h.run(300);
    takeInHand(h, ada, BALL);
    h.run(700);
    const c = h.client(ada)!, me = h.host.records.byPid.get(c.pid)!, pilot = h.pilots[0]!;
    let e = -1;
    for (let k = 0; k < 9 && e < 0; k++) e = h.host.spawnCreature(`core:${species}`, s.x + s.dx * (9 + k), s.z + s.dz * (9 + k), 12);
    expect(e).toBeGreaterThanOrEqual(0);
    const rec = h.host.records.byPid.get(h.world.ents.pid[e]!)!;
    h.host.taming.give(rec, me, 0.75);
    h.run(300);
    expect(h.server.take(c, e, true)).toBe(true);
    h.host.play.adopt(c, e);
    const ents = h.world.ents, [x0, z0] = [ents.x[e]!, ents.z[e]!];
    pilot.yaw = Math.atan2(s.dx, s.dz);
    pilot.pitch = 0;
    pilot.moveZ = 1;
    h.run(1500);
    pilot.moveZ = 0;
    h.run(300);
    expect(Math.hypot(ents.x[e]! - x0, ents.z[e]! - z0)).toBeGreaterThan(1);
    // Out of the ball's keeping reach but within a loose's: the body on the shore still throws it back.
    for (let i = 0; i < 60; i++) {
      const d = Math.hypot(ents.x[e]! - s.x, ents.z[e]! - s.z);
      if (d < 9) break;
      pilot.yaw = Math.atan2(s.x - ents.x[e]!, s.z - ents.z[e]!);
      // Turn toward shore before swimming so a wide turn cannot strand a long body in the shallows.
      const facing = ents.yaw[e]! * 2 * Math.PI / YAW_UNITS;
      pilot.moveZ = Math.cos(pilot.yaw - facing) > Math.cos(Math.PI / 12) ? 1 : 0;
      h.run(100);
    }
    pilot.moveZ = 0;
    h.run(500);
    expect(h.host.play.mayRecall(c)).toBe(true);
    press(h, pilot, BTN_RELOAD);
    h.run(1800);
    expect([h.host.play.plays(c), c.drive, inHand(h, me), entOf(h, rec)]).toEqual([false, -1, FULL, -1]);
    expect(h.host.items.audit()).toEqual([]);
    h.host.shutdown();
  });
}
