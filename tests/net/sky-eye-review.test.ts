// A second look at the sky eye (server/sky-eye.ts, server/may-see.ts): what its author's tests missed. A stranger lying
// under something low, a watched base the eye's centre stands beside, and a watch broken up by jumps away.
import { expect, test } from "bun:test";
import { EYE_WATCHED_TICKS } from "../../server/sky-eye.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { STANCE_CROUCH, STANCE_PRONE } from "../../shared/sim/stance.ts";
import { house } from "../fixtures/house.ts";
import { eyeCamp, held, lookAt, stand, type EyeCamp } from "../fixtures/sky-eye.ts";

let shared: EyeCamp | null = null;
const at = (): EyeCamp => (shared ??= eyeCamp());

/** The eye home and bob back at his corner. */
function home(c: EyeCamp): void {
  c.eye(c.ada, 0, 0, 0);
  const e = c.h.ent(c.bob);
  c.h.world.ents.stance[e] = 0;
  stand(c.h, e, 980, 980);
  c.h.run(300);
}

/** The lines in `team`'s log about a far eye. */
const notices = (c: EyeCamp, team: number): string[] => c.h.host.tribes.logOf(team).map((l) => l.text).filter((t) => t.startsWith("A far eye"));

test("a stranger lying or crouched under a low slab is hidden from the sky", () => {
  const c = at();
  const { h, ada, bob } = c;
  const e = h.ent(bob), slab = h.reg.index.get("core:ceiling")!;
  // Slabs of nobody's, their undersides 0.9 m and 1.3 m over the ground: room under them to lie, and to crouch.
  for (const [x, y] of [[500, 1], [520, 1.4]] as const) for (const dx of [-1.5, 1.5]) for (const dz of [-1.5, 1.5]) h.world.structs.add(slab, x + dx, y, 500 + dz, 0, 0, 10000);
  stand(h, e, 540, 500);
  lookAt(c, 520, 500);
  expect(held(ada, e)).not.toBeNull();
  for (const [x, stance] of [[500, STANCE_PRONE], [520, STANCE_CROUCH]] as const) {
    h.world.ents.stance[e] = stance;
    stand(h, e, x, 500);
    h.run(800);
    expect([x, held(ada, e)]).toEqual([x, null]);
  }
  home(c);
});

test("a base beside the chunk the eye is over is told it was watched", () => {
  const c = at();
  const { h } = c;
  house(h.world.structs, 0, 300, 900, c.blues).room(0, 0, 2);
  // Its middle two chunks east of the base: every body and row of the base is still sent.
  lookAt(c, 303 + 128, 903);
  h.run(((EYE_WATCHED_TICKS + 60) / TICK_RATE) * 1000);
  expect(notices(c, c.blues)).toEqual(["A far eye watched your base at 300, 900 from the sky."]);
  home(c);
});

test("jumping away now and then does not keep a watch from being told", () => {
  const c = at();
  const { h } = c;
  house(h.world.structs, 0, 900, 120, c.blues).room(0, 0, 2);
  const before = notices(c, c.blues).length;
  // Twenty seconds on the base and three away, four times: eighty seconds of watching.
  for (let k = 0; k < 4; k++) {
    lookAt(c, 903, 123);
    h.run(20_000);
    lookAt(c, 600, 600);
    h.run(1000);
  }
  expect(notices(c, c.blues).length).toBe(before + 1);
  home(c);
});
