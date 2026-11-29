// Cross review of the device features: a long trip's go on a map that holds a field. Meant to fail on the code under
// review.

import { expect, test } from "bun:test";
import { PART } from "../../server/admin/parts.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { PIECE, goTo, onPad, pad, padCamp, stand } from "../fixtures/teleport.ts";
import { id } from "../kit/kit.ts";

/** The gate a go is held to, in ms, as the teleporter's own cost test holds it. */
const GO_GATE = 1;

test("a go of three dozen bodies across an 8 km map costs about the same with a field far from both pads", () => {
  const map = writeMap(flatMap(96));
  const { h, ada, at } = padCamp({ items: { [PIECE]: 2 }, rules: { AllowTeleportingWildDinos: true, TeleportCooldown: 0 }, place: { map, at: () => ({ x: 200, z: 200 }) } });
  const a = pad(h, ada, at);
  const b = pad(h, ada, { x: 5900, z: 5900 });
  const dodo = h.reg.ids[id("dodo")]!;
  let n = 0;
  for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
    if ((i === 0 && j === 0) || Math.hypot(i, j) * 2.6 > 9) continue;
    const p = onPad(h, a, i * 2.6, j * 2.6);
    const e = h.host.spawnCreature(dodo, p.x, p.z, 1, "wild", p.y);
    if (e >= 0) (h.host.creatures.mind.stay(e, h.world.tick + 90000), n++);
  }
  const parts = h.host.game.parts;
  const trip = (from: number): number => {
    stand(h, ada, from);
    expect(goTo(h, ada, from)).toBe(RESULT_OK);
    const ms: number[] = [];
    for (let k = 0; k < 300 && h.host.teleports.size > 0; k++) {
      parts.worst.fill(0);
      h.run(1000 / 30);
      ms.push(parts.worst[PART.deadlines]!);
    }
    const rest = ms.slice(0, -1).sort((x, y) => x - y);
    h.run(1000);
    return ms.at(-1)! - rest[Math.floor(rest.length / 2)]!;
  };
  // The least of four goes, after one to warm the code.
  const least = (): number => (trip(a), Math.min(trip(b), trip(a), trip(b), trip(a)));
  const bare = least();
  // One small field on the map, nowhere near either pad.
  expect(h.say(ada, "field add 3000 40 400 8 wall")[0]).toContain("raised");
  h.run(1000);
  const fielded = least();
  expect([n, h.host.teleports.last.went, h.host.teleports.moved]).toEqual([36, 37, 10]);
  // Measured on the code under review, load 6: bare 0.29 ms, fielded 1.46 ms.
  expect(bare).toBeLessThan(GO_GATE);
  expect(Math.round(fielded * 1000) / 1000).toBeLessThan(Math.max(GO_GATE, bare * 1.5));
});
