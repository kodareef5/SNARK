// A second look at the sky eye (server/sky-eye.ts, server/may-see.ts): what its author's tests missed. A stranger lying
// under something low, a watched base the eye's centre stands beside, a watch broken up by jumps away, the names the dead
// leave, and what in an unnamed stranger could still tell who he is: his team, his look, a tame's colours.
import { expect, test } from "bun:test";
import { RemoteSample } from "../../client/core/session.ts";
import { eyeOf } from "../../client/core/uplink.ts";
import { EYE_WATCHED_TICKS } from "../../server/sky-eye.ts";
import { randomLook } from "../../shared/anim/look.ts";
import { RESULT_OK, RESULT_RATE } from "../../shared/net/protocol.ts";
import { SKY_TEAM } from "../../shared/net/view.ts";
import { Rng } from "../../shared/rng.ts";
import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { F_PROP, WORN_LENGTH } from "../../shared/sim/entities.ts";
import { STANCE_CROUCH, STANCE_PRONE } from "../../shared/sim/stance.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { house } from "../fixtures/house.ts";
import { HOME, eyeCamp, held, lookAt, stand, whoIs, type EyeCamp } from "../fixtures/sky-eye.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { id, record, ride, survivor, tame, until } from "../kit/kit.ts";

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

test("closing the eye and opening it far off waits for the jump as an open eye does", () => {
  const c = at();
  const { h, ada } = c;
  h.run(2500);
  expect(c.eye(ada, 600, 600, 200)).toBe(RESULT_OK);
  h.run(100);
  expect(c.eye(ada, 0, 0, 0)).toBe(RESULT_OK);
  expect(c.eye(ada, 900, 300, 200)).toBe(RESULT_RATE);
  h.run(100);
  expect(Math.hypot(eyeOf(ada).x - 600, eyeOf(ada).z - 600)).toBeLessThan(CHUNK_SIZE);
  expect(until(h, () => eyeOf(ada).x === 900 && eyeOf(ada).z === 300, 10)).toBe(true);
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

test("a stranger from the sky cannot be matched to one seen named by team or look", () => {
  const c = at();
  const { h, ada, bob } = c;
  const e = h.ent(bob), ents = h.world.ents;
  ents.setBodyLook(e, randomLook(new Rng(11)));
  ents.setWardrobe(e, Uint32Array.from({ length: WORN_LENGTH }, (_, k) => (k === 0 ? 1 : 0)));
  takeInHand(h, bob, id("pistol"));
  stand(h, e, HOME.x + 6, HOME.z + 6);
  h.run(800);
  const named = whoIs(ada, e)!;
  expect([named.name, named.team, named.look !== null, named.worn]).toEqual(["bob", c.blues, true, true]);
  stand(h, e, 300, 500);
  lookAt(c, 300, 500);
  const sky = whoIs(ada, e)!;
  // Anyone's stranger, in the stock body; what he holds and wears is as it was.
  expect(sky).toEqual({ name: "", level: 0, team: SKY_TEAM, look: null, worn: false, hair: -1, colors: [0, 0, 0, 0, 0, 0], gear: named.gear });
  expect(named.gear[0]).toBe(id("pistol"));
  home(c);
});

test("one body seen by the body and by the eye in turn is named or anyone's, never between", () => {
  const c = at();
  const { h, ada, bob } = c;
  const e = h.ent(bob);
  // In the body's view at home, and in the eye's square two chunks east of the body's own.
  stand(h, e, HOME.x + 90, HOME.z);
  h.run(800);
  const named = whoIs(ada, e)!;
  expect([named.name, named.team]).toEqual(["bob", c.blues]);
  const stranger = { ...named, name: "", level: 0, team: SKY_TEAM, look: null, worn: false, hair: -1, colors: [0, 0, 0, 0, 0, 0] };
  const seen: (typeof named | null)[] = [];
  const watch = (ms: number): void => {
    for (let t = 0; t < ms; t += 1000 / 30) {
      h.run(1000 / 30);
      seen.push(whoIs(ada, e));
    }
  };
  // Away, home over the body's square, away again, and shut: each tick he is one or the other, whole.
  for (const x of [HOME.x + 210, HOME.x + 20, HOME.x + 210]) {
    c.eye(ada, x, HOME.z, 200);
    watch(2000);
  }
  c.eye(ada, 0, 0, 0);
  watch(1500);
  for (const s of seen) if (s) expect(s.team === SKY_TEAM ? s : named).toEqual(s.team === SKY_TEAM ? stranger : s);
  const ends = [seen[50], seen[110], seen[170], seen.at(-1)].map((s) => s?.team);
  expect(ends).toEqual([SKY_TEAM, c.blues, SKY_TEAM, c.blues]);
  home(c);
});

test("a stranger riding his tame is anyone's from the sky, and so is the tame", () => {
  const c = at();
  const { h, ada, bob } = c;
  const e = h.ent(bob);
  stand(h, e, 400, 700);
  h.run(300);
  const raptor = tame(h, bob, "raptor", { saddled: true }).e;
  h.world.ents.setLook(raptor, 30, [3, 4, 5, 6, 7, 8], "Spike");
  ride(h, bob, raptor);
  lookAt(c, 400, 700);
  const rider = whoIs(ada, e)!, mount = whoIs(ada, raptor)!;
  expect([rider.name, rider.team, rider.look]).toEqual(["", SKY_TEAM, null]);
  expect([mount.name, mount.level, mount.team, mount.colors]).toEqual(["", 0, SKY_TEAM, [0, 0, 0, 0, 0, 0]]);
  // He is still drawn on it: his seat is sent.
  const sample = new RemoteSample();
  ada.sampleRemote(sample);
  expect(sample.seat[[...sample.id.subarray(0, sample.count)].indexOf(e)]).toBe(raptor + 1);
  c.eye(ada, 0, 0, 0);
  h.run(300);
  h.world.ents.setSeat(e, -1);
  h.world.ents.setPosition(raptor, 400, h.world.hf.heightAt(400, 760), 760);
  home(c);
});
