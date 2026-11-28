// Second adversarial review of the teleporter: fields at either pad. Meant to fail on the code under review.

import { expect, test } from "bun:test";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { PIECE, goTo, onPad, pad, padCamp, stand } from "../fixtures/teleport.ts";
import { pos, put, walk } from "../kit/kit.ts";

test("an arrival just past a wall field's shell does not end inside it", () => {
  // Two pads only: six in the pack weigh her down too much to walk.
  const { h, ada, at } = padCamp({ items: { [PIECE]: 2 } });
  const a = pad(h, ada, at);
  const b = pad(h, ada, { x: at.x + 60, z: at.z });
  const r = h.reg.move[h.world.ents.kind[h.ent(ada)]!]!.radius;
  // A 6 m wall field that nobody passes, its middle 6 m plus half a survivor's radius south of where she lands.
  const land = onPad(h, b, 0, -6);
  const mid = { x: land.x, y: land.y + 1, z: land.z - 6 - r / 2 };
  expect(h.say(ada, `field add ${mid.x} ${mid.y} ${mid.z} 6 wall`)[0]).toContain("raised");
  h.run(1000);
  stand(h, ada, a, 0, -6);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  h.run(5000);
  expect(h.host.teleports.moved).toBe(1);
  const there = pos(h, ada);
  // Set back to the shell's near side, as a step would be: within the band a body counts as inside.
  expect(Math.hypot(there.x - land.x, there.z - land.z)).toBeLessThan(0.3);
  // Walking at its middle, she is kept out at its shell.
  walk(h, ada, { x: mid.x, z: mid.z }, 4);
  const now = pos(h, ada);
  expect(Math.hypot(now.x - mid.x, now.z - mid.z)).toBeGreaterThan(6);
});

test("a survivor held in an arena does not teleport out of it", () => {
  const { h, ada, at } = padCamp({ items: { [PIECE]: 2 } });
  const a = pad(h, ada, at);
  pad(h, ada, { x: at.x + 60, z: at.z });
  const mid = onPad(h, a);
  // A 30 m arena round the first pad: nobody crosses its shell either way.
  expect(h.say(ada, `field add ${mid.x} ${mid.y} ${mid.z} 30 arena`)[0]).toContain("raised");
  h.run(1000);
  stand(h, ada, a);
  expect(walk(h, ada, { x: mid.x, z: mid.z + 40 }, 6)).toBe(false);
  expect(Math.hypot(pos(h, ada).x - mid.x, pos(h, ada).z - mid.z)).toBeLessThan(30);
  stand(h, ada, a);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  h.run(5000);
  expect(Math.hypot(pos(h, ada).x - mid.x, pos(h, ada).z - mid.z)).toBeLessThan(30);
});

test("a survivor who may walk into a sealed field may arrive on a pad inside it", () => {
  const { h, ada, at } = padCamp({ items: { [PIECE]: 2 } });
  const a = pad(h, ada, at);
  const b = pad(h, ada, { x: at.x + 80, z: at.z });
  const mid = onPad(h, b);
  // A sealed field over the far pad: only those holding Fields.Enter cross it, and Ada is given it.
  expect(h.say(ada, `field add ${mid.x} ${mid.y} ${mid.z} 20 sealed`)[0]).toContain("raised");
  expect(["Permissions.AddGroup Wardens", "Permissions.Grant Wardens Fields.Enter", "Permissions.Add ada Wardens"].map((line) => String(h.host.exec(line)).split(" ")[0])).toEqual(["made", "Wardens", "ada"]);
  h.run(1000);
  put(h, ada, { x: mid.x, z: mid.z - 26 });
  expect(walk(h, ada, { x: mid.x, z: mid.z - 6 }, 8)).toBe(true);
  stand(h, ada, a);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  h.run(5000);
  expect(ada.log.map((l) => l.text)).not.toContain("The teleport stopped: the far pad has no room for you.");
  expect(Math.hypot(pos(h, ada).x - mid.x, pos(h, ada).z - mid.z)).toBeLessThan(12);
});
