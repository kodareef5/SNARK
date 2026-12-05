// A second look at the sky eye (server/sky-eye.ts, server/may-see.ts): what its author's tests missed. A stranger lying
// under something low, a watched base the eye's centre stands beside, a watch broken up by jumps away, and the names the
// dead leave. Left as todo: what in an unnamed stranger still tells who he is.
import { expect, test } from "bun:test";
import { RemoteSample } from "../../client/core/session.ts";
import { EYE_WATCHED_TICKS } from "../../server/sky-eye.ts";
import { LOOK_BYTES } from "../../shared/anim/look.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { F_PROP } from "../../shared/sim/entities.ts";
import { STANCE_CROUCH, STANCE_PRONE } from "../../shared/sim/stance.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { house } from "../fixtures/house.ts";
import { HOME, eyeCamp, held, lookAt, stand, type EyeCamp } from "../fixtures/sky-eye.ts";
import { record, survivor } from "../kit/kit.ts";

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

test("a stranger's body and cache seen from the sky carry no name or level", () => {
  const c = at();
  const { h, ada } = c;
  const eve = survivor(h, "eve", { tribe: "Greens", at: { x: 700, z: 900 }, gear: ["pistol"] });
  h.client(eve)!.admin = false;
  lookAt(c, 700, 900);
  h.host.survival.add(record(h, eve), V_HEALTH, -1e5);
  h.run(1500);
  const ents = h.world.ents, left: number[] = [];
  for (const [e, name] of ents.names) if ((name === "eve" || name === "eve's cache") && (ents.flags[e]! & F_PROP) !== 0) left.push(e);
  expect(left.length).toBe(2);
  for (const e of left) expect(held(ada, e)).toEqual({ name: "", level: 0 });
  home(c);
});

// A design question for the owner: the sky sends a stranger's team and look as they are, so a client that once saw him
// named matches him from the sky by either.
test.todo("a stranger from the sky cannot be matched to one seen named by team or look", () => {
  const c = at();
  const { h, ada, bob } = c;
  const e = h.ent(bob);
  const sample = (): { team: number; look: string } | null => {
    const seen = new RemoteSample();
    ada.sampleRemote(seen);
    const i = [...seen.id.subarray(0, seen.count)].indexOf(e);
    return i < 0 ? null : { team: seen.team[i]!, look: seen.look.subarray(i * LOOK_BYTES, (i + 1) * LOOK_BYTES).join(",") };
  };
  stand(h, e, HOME.x + 6, HOME.z + 6);
  h.run(800);
  const named = sample()!;
  stand(h, e, 300, 500);
  lookAt(c, 300, 500);
  const sky = sample()!;
  expect(sky.team === named.team || sky.look === named.look).toBe(false);
  home(c);
});
