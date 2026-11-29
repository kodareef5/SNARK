import { expect, test } from "bun:test";
import type { Story } from "../../shared/cast/state.ts";
import { city, type CityPiece } from "../fixtures/city.ts";

test("a car sent to a place inside a building stops at the nearest free ground", () => {
  // A building 12 m square of solid pieces, the place Cast picks in its middle; flat open ground about it.
  const mid = { x: 296, z: 286 }, pieces: CityPiece[] = [];
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) pieces.push({ shape: "zcore", finish: "concrete", x: mid.x + 4 * i, z: mid.z + 4 * j });
  const { h } = city(pieces, 8, { cast: { enabled: false, hostility: 0 }, wakeRadius: 1 }, { entityRadius: 1 });
  const ana = h.join("Ana");
  h.run(1500);
  const cast = h.host.cast!, c = h.client(ana)!;
  const spot = cast.cast.spots.add({ x: mid.x, z: mid.z, tags: ["parking", "road"], cap: 4 });
  const s: Story = { id: "pickup", scene: "cast:drive_to_meet", spot, x: mid.x, z: mid.z, region: cast.cast.spots.regionAt(mid.x, mid.z), phase: "planned", parts: [], choices: {}, slots: {}, for: [], engaged: [], importance: 0, made: 0, since: 0, planned: 0, history: [] };
  cast.cast.stories.set(s.id, s);
  const at = () => [{ name: "Ana", x: c.body.x, z: c.body.z }];
  cast.cast.wake(s, h.world.tick, at());
  // The step would be let go at 120 s; the drive is done well before, the car stopped beside the building.
  h.run(90_000, () => cast.stage.step(at()));
  expect(cast.stage.counts.cars).toBe(1);
  expect(cast.stage.counts.arrived).toBe(1);
});
