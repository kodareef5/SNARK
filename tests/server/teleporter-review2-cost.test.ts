// Second adversarial review of the teleporter's cost: a go onto a far pad that parked cars crowd. Meant to fail on the
// code under review.

import { expect, test } from "bun:test";
import { PART } from "../../server/admin/parts.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { PIECE, goTo, onPad, pad, padCamp, stand } from "../fixtures/teleport.ts";
import { id, record } from "../kit/kit.ts";

/** The gate a go is held to, in ms. */
const GO_GATE = 1;

test("a go of three dozen bodies onto a pad crowded with parked cars costs within the gate", () => {
  const { h, ada, at } = padCamp({ items: { [PIECE]: 2 }, rules: { AllowTeleportingWildDinos: true, TeleportCooldown: 0 } });
  const a = pad(h, ada, at);
  const b = pad(h, ada, { x: at.x + 80, z: at.z });
  // Dodos on the first pad round where Ada stands, wild ones going as the rules allow.
  const dodo = h.reg.ids[id("dodo")]!;
  let n = 0;
  for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
    if ((i === 0 && j === 0) || Math.hypot(i, j) * 2.6 > 9) continue;
    const p = onPad(h, a, i * 2.6, j * 2.6);
    const e = h.host.spawnCreature(dodo, p.x, p.z, 1, "wild", p.y);
    if (e >= 0) (h.host.creatures.mind.stay(e, h.world.tick + 9000), n++);
  }
  const parts = h.host.game.parts;
  /** A trip from `from` with Ada at its middle: what its go's tick spent in deadlines past a quiet tick's, in ms. */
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
  // There and back with the far pad bare: the least of three goes, after one to warm the code. A busy machine can
  // stall one go, not all of them. The bodies end on the first pad.
  const bare = (trip(a), Math.min(trip(b), trip(a), trip(b)));
  const went = h.host.teleports.last.went;
  // Cars parked over the far pad, all but its middle, where Ada lands.
  const team = record(h, ada).team;
  let cars = 0;
  for (let i = -2; i <= 2; i++) for (let j = -1; j <= 1; j++) {
    if (i === 0 && j === 0) continue;
    const p = onPad(h, b, i * 4.2, j * 6.5);
    if (h.host.spawnVehicle(h.reg.ids[id("compact")]!, p.x, p.z, team, 0, { y: p.y }) >= 0) cars++;
  }
  h.run(2000);
  // Onto the crowded pad three times, back to the bare one between.
  const goes = [trip(a), (trip(b), trip(a)), (trip(b), trip(a))], crowded = Math.min(...goes);
  console.log(`a go onto a bare pad ${bare.toFixed(2)} ms, onto a crowded one ${goes.map((v) => v.toFixed(2)).join(", ")} ms`);
  expect([n, went, cars, h.host.teleports.moved]).toEqual([36, 37, 14, 9]);
  // Bare and warm, the go spends about 0.2 ms here at its least.
  expect(bare).toBeLessThan(GO_GATE);
  expect(Math.round(crowded * 1000) / 1000).toBeLessThan(GO_GATE);
});
