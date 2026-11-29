import { expect, test } from "bun:test";
import { sportAimScore, guideSportThrow } from "../../shared/sim/sport-aim.ts";
import { advanceSportFlight, sportLaunch } from "../../shared/sim/sport-flight.ts";
import { SPORT_CHEST } from "../../shared/sim/sport-profile.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { CMD_SPORT_AIM, RESULT_DENIED, RESULT_OK } from "../../shared/net/protocol.ts";
import { camp, pilot, send, survivor } from "../kit/kit.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { flatWorld } from "../fixtures/world.ts";

const world = flatWorld(),
  ball = world.reg.sportBall[world.kind("core:basketball")]!;
const look = { x: 20, y: 1.62, z: 20, dx: 0, dy: 0, dz: 1 };
const target = { x: 20.25, y: 0, z: 25, vx: 0.8, vy: 0, vz: 0, height: 1.8, radius: 0.3 };
const launch = (charge: number) => sportLaunch(ball, SPORT_CHEST, charge, 20, 0, 20, 1.62, 0, 0);

test("assisted flight leads a moving survivor and preserves release speed", () => {
  const f = launch(1),
    speed = Math.hypot(f.vx, f.vy, f.vz);
  expect(guideSportThrow(f, look, target, ball.drag, ball.radius, world, null)).toBe(true);
  expect(Math.hypot(f.vx, f.vy, f.vz)).toBeCloseTo(speed, 9);
  let t = 0,
    closest = Infinity;
  while (f.z < 26) {
    advanceSportFlight(f, ball.drag, 1 / 30);
    t += 1 / 30;
    closest = Math.min(closest, Math.hypot(f.x - target.x - t * target.vx, f.y - look.y, f.z - target.z));
  }
  expect(closest).toBeLessThan(0.3);
});

test("the wider cone keeps a lock and an unreachable target leaves the throw alone", () => {
  const wider = { ...target, x: look.x + Math.tan((10 * Math.PI) / 180) * 5 };
  expect(sportAimScore(look, wider)).toBe(-Infinity);
  expect(Number.isFinite(sportAimScore(look, wider, true))).toBe(true);
  const f = launch(0),
    original = { ...f };
  expect(guideSportThrow(f, look, target, ball.drag, ball.radius, world, null)).toBe(false);
  expect(f).toEqual(original);
});

test("the server checks target generation, cone and line of sight on release", () => {
  const { h, ada, me, at } = camp({ host: { clips: NO_CLIPS, rigs: [], wild: false } });
  try {
    const bob = survivor(h, "bob", { at: { x: at.x + 0.35, z: at.z + 5 } });
    const item = h.reg.index.get("core:basketball")!;
    h.host.items.mint(me, item, 1);
    h.run(200);
    takeInHand(h, ada, item);
    const c = h.client(ada)!,
      controls = pilot(h, ada),
      ent = h.ent(bob);
    const handle = h.world.ents.handleOf(ent),
      hint = (v: number) => send(h, ada, CMD_SPORT_AIM, (w) => w.u32(v));
    controls.yaw = Math.PI;
    h.run(200);
    expect(hint(handle)).toBe(RESULT_DENIED);
    controls.yaw = 0;
    h.run(200);
    expect(hint(ent)).toBe(RESULT_DENIED);
    expect(hint(ada.ownHandle)).toBe(RESULT_DENIED);
    expect(hint(handle)).toBe(RESULT_OK);
    const def = h.reg.sportBall[item]!;
    const release = () => sportLaunch(def, SPORT_CHEST, 1, at.x, at.y, at.z, 1.62, 0, 0);
    const free = release();
    h.host.sportsBalls.assist!(c, def, free);
    expect(free.vx).toBeGreaterThan(0.5);
    const wall = h.reg.index.get("core:wall")!;
    h.world.structs.add(wall, at.x, at.y + 1.5, at.z + 2.5, 0, 0, 1);
    const blocked = release();
    h.host.sportsBalls.assist!(c, def, blocked);
    expect(blocked).toEqual(release());
    expect(hint(0)).toBe(RESULT_OK);
  } finally {
    h.host.shutdown();
  }
});
