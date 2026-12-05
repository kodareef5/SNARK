// The sky eye of one seated at a desk (server/sky-eye.ts): who may open it, its limits, what drops it, and what its client
// is sent at the eye. A recording client (tests/fixtures/sky-eye.ts) proves it is sent nothing a body could not learn by
// standing outside: no stranger under a roof, in a room or in a stranger's shield; no furnishing under cover; no shot fired
// indoors; no names. One camp serves every test here, each in its own place on the map.
import { expect, test } from "bun:test";
import { eyeAt, eyeOf } from "../../client/core/uplink.ts";
import { EYE_ACQUIRING, EYE_ASKED, EYE_CLOSED, EYE_HARMED, EYE_LIVE, EYE_REFUSED, EYE_SEAT, EYE_SIGNAL, EYE_WIDE } from "../../shared/net/eye.ts";
import { CMD_EYE, EVENT_BLAST, EVENT_BOLTS, EVENT_ROCKET, EVENT_SHOT, RESULT_BUSY, RESULT_DENIED, RESULT_FAR, RESULT_FULL, RESULT_INVALID, RESULT_OK, RESULT_RATE } from "../../shared/net/protocol.ts";
import { EYE_JUMP_TICKS } from "../../server/sky-eye.ts";
import { CHUNK_SIZE, TICK_RATE, chunkAt } from "../../shared/coords.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { GONE_BLAST, GONE_TAKEN } from "../../shared/world/structures.ts";
import { skyEye } from "../fixtures/eye.ts";
import { strangerShell } from "../fixtures/fields.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { IDLE, MOUSE, deskArt, until as playing, use } from "../fixtures/desk-seat.ts";
import { house } from "../fixtures/house.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { HOME, deskAt, eyeCamp, held, holdsRow, lookAt, stand, type EyeCamp } from "../fixtures/sky-eye.ts";
import { id, look, press, record, send, survivor, until } from "../kit/kit.ts";

let shared: EyeCamp | null = null;
const at = (): EyeCamp => (shared ??= eyeCamp());

/** The eye home, bob back at his corner, and nothing recorded. */
function home(c: EyeCamp): void {
  c.eye(c.ada, 0, 0, 0);
  stand(c.h, c.h.ent(c.bob), 980, 980);
  // Past the jump's wait, which outlasts a closed eye, so the next test opens one anywhere.
  c.h.run((EYE_JUMP_TICKS * 1000) / TICK_RATE + 100);
  c.events.length = 0;
}

test("a close eye brings bodies once still; a wide one moves the far feed alone", () => {
  const c = at();
  const { h, ada, me, bob } = c;
  const eyes = h.server.eyes, e = h.ent(bob);
  stand(h, e, 700, 640);
  expect(eyeAt(ada, 700, 640, 200)).toBeGreaterThan(0);
  h.run(100);
  // Coming in: held for the feeds alone, the body's view as it was.
  expect([eyeOf(ada).state, eyes.holder(me)?.name, eyes.away(me), eyes.feedAt(me).x]).toEqual([EYE_ACQUIRING, "sky", false, 700]);
  h.run(1500);
  expect([eyeOf(ada).state, eyes.away(me), eyes.focusChunk(me)]).toEqual([EYE_LIVE, true, chunkAt(h.world.dims, 700, 640)]);
  expect(held(ada, e)).not.toBeNull();
  // Wide, the bodies go and the far feed stays at the eye; 420 m is wide still, 400 close again.
  expect(c.eye(ada, 700, 640, 600)).toBe(RESULT_OK);
  h.run(1000);
  expect([eyeOf(ada).state, eyeOf(ada).f, eyes.away(me), eyes.feedAt(me).x, held(ada, e)]).toEqual([EYE_WIDE, 600, false, 700, null]);
  c.eye(ada, 700, 640, 420);
  h.run(200);
  expect(eyeOf(ada).state).toBe(EYE_WIDE);
  c.eye(ada, 700, 640, 400);
  h.run(1500);
  expect([eyeOf(ada).state, eyes.away(me)]).toEqual([EYE_LIVE, true]);
  c.eye(ada, 700, 640, 440);
  h.run(200);
  expect(eyeOf(ada).state).toBe(EYE_LIVE);
  // Over the body's own square it holds the feeds alone: the body's view has the bodies there.
  expect(c.eye(ada, HOME.x + 40, HOME.z, 200)).toBe(RESULT_OK);
  h.run(1000);
  expect([eyeOf(ada).state, eyes.holder(me)?.name, eyes.away(me)]).toEqual([EYE_LIVE, "sky", false]);
  expect(c.eye(ada, 0, 0, 0)).toBe(RESULT_OK);
  h.run(100);
  expect([eyeOf(ada).state, eyeOf(ada).why, eyes.holder(me)]).toEqual([EYE_CLOSED, EYE_ASKED, null]);
  home(c);
});

test("only one seated at a desk with signal and the rank opens an eye, and bad input is a result", () => {
  const c = at();
  const { h, ada, me } = c;
  c.sit(me, -1);
  expect(c.eye(ada, 600, 600, 200)).toBe(RESULT_DENIED);
  // A desk past the dish's reach has no signal.
  const far = deskAt(h, 600, 120, c.team);
  c.sit(me, far);
  expect(c.eye(ada, 600, 600, 200)).toBe(RESULT_FAR);
  c.sit(me, c.desk);
  // Another source holds her eye.
  const drone = skyEye(h, { x: 300, y: 40, z: 300 }, { name: "drone", sky: false, keepBody: false });
  h.server.eyes.claim(me, drone);
  expect(c.eye(ada, 600, 600, 200)).toBe(RESULT_BUSY);
  h.server.eyes.release(me, drone);
  for (const write of [(w: { f32(v: number): void }) => w.f32(1)] as const) expect(send(h, ada, CMD_EYE, write)).toBe(RESULT_INVALID);
  expect(c.eye(ada, Number.NaN, 600, 200)).toBe(RESULT_INVALID);
  expect(c.eye(ada, -5, 600, 200)).toBe(RESULT_INVALID);
  expect(c.eye(ada, 600, 1e6, 200)).toBe(RESULT_INVALID);
  expect(h.client(ada)).toBe(me);
  // The dish lets only the owner look: her rank lowered while she looks drops the eye, and it opens no more.
  h.host.devices.at(c.dish)!.bag.view = 2;
  expect(c.eye(ada, 600, 600, 200)).toBe(RESULT_OK);
  h.run(100);
  record(h, ada).rank = 0;
  h.run(100);
  expect([eyeOf(ada).state, eyeOf(ada).why, h.server.eyes.holder(me)]).toEqual([EYE_CLOSED, EYE_REFUSED, null]);
  expect(c.eye(ada, 600, 600, 200)).toBe(RESULT_DENIED);
  h.host.devices.at(c.dish)!.bag.view = 0;
  record(h, ada).rank = 2;
  home(c);
});

test("a jump goes once in two seconds and a pan a chunk in six ticks", () => {
  const c = at();
  const { h, ada, me } = c;
  expect(c.eye(ada, 600, 600, 200)).toBe(RESULT_OK);
  h.run(100);
  expect(c.eye(ada, 800, 600, 200)).toBe(RESULT_RATE);
  // Panned there at a chunk in six ticks: 200 m takes 19 ticks.
  const x0 = eyeOf(ada).x;
  h.run(300);
  const moved = eyeOf(ada).x - x0;
  expect(moved).toBeGreaterThan(0);
  expect(moved).toBeLessThanOrEqual((CHUNK_SIZE / 6) * 10 + 4);
  h.run(2000);
  expect(eyeOf(ada).x).toBe(800);
  expect(c.eye(ada, 500, 900, 200)).toBe(RESULT_OK);
  h.run(50);
  expect([eyeOf(ada).x, eyeOf(ada).z, eyeOf(ada).state]).toEqual([500, 900, EYE_ACQUIRING]);
  // Two eyes for one dish are one too many; past UplinkEyesMost none opens.
  const cal = survivor(h, "cal", { tribe: "Reds", at: { x: HOME.x - 2, z: HOME.z } });
  const calc = h.client(cal)!;
  c.sit(calc, deskAt(h, HOME.x - 4, HOME.z, c.team));
  expect(c.eye(cal, 600, 300, 200)).toBe(RESULT_FULL);
  c.setting("UplinkEyesMost", 0);
  c.eye(ada, 0, 0, 0);
  expect(c.eye(ada, 600, 300, 200)).toBe(RESULT_FULL);
  c.setting("UplinkEyesMost", 16);
  expect(c.eye(cal, 600, 300, 200)).toBe(RESULT_OK);
  expect(c.eye(ada, 600, 300, 200)).toBe(RESULT_FULL);
  c.eye(cal, 0, 0, 0);
  c.sit(calc, -1);
  expect(h.server.eyes.holder(me)).toBeNull();
  home(c);
});

test("the eye drops when she stands, is harmed or loses signal, and does not come back", () => {
  const c = at();
  const { h, ada, me } = c;
  const drop = (cause: () => void, why: number): void => {
    lookAt(c, 600, 600);
    cause();
    h.run(100);
    expect([eyeOf(ada).state, eyeOf(ada).why, h.server.eyes.holder(me)]).toEqual([EYE_CLOSED, why, null]);
    h.run(1000);
    expect(h.server.eyes.holder(me)).toBeNull();
  };
  drop(() => c.sit(me, -1), EYE_SEAT);
  c.sit(me, c.desk);
  drop(() => h.host.survival.add(record(h, ada), V_HEALTH, -5), EYE_HARMED);
  const dish = h.host.devices.at(c.dish)!;
  let roof = -1;
  drop(() => {
    roof = h.world.structs.add(h.reg.index.get("core:ceiling")!, dish.x, 3, dish.z, 0, 0, 10000);
    h.run(300);
  }, EYE_SIGNAL);
  h.world.structs.remove(roof, GONE_TAKEN, h.world.tick);
  h.run(300);
  home(c);
});

test("from the sky a stranger shows in the open and not under a city roof, a pavilion or a shield", () => {
  const c = at();
  const { h, ada, bob } = c;
  const e = h.ent(bob);
  const k = (name: string): number => h.reg.index.get(`core:${name}`)!;
  // A city roof: the map's slab over the street, nobody's.
  for (const dx of [-1.5, 1.5]) for (const dz of [-1.5, 1.5]) h.world.structs.add(k("ceiling"), 620 + dx, 3.2, 600 + dz, 0, 0, 10000);
  // A roof of the Blues on open sides.
  const pav = house(h.world.structs, 0, 660, 600, c.blues);
  pav.room(0, 0, 2, { s: () => "-", n: () => "-", w: () => "-", e: () => "-" });
  const floor = 2 * h.reg.halfY[k("foundation_stone")]!;
  stand(h, e, 640, 640);
  lookAt(c, 640, 620);
  expect(held(ada, e)).not.toBeNull();
  for (const [x, z, y] of [[620, 600, 0], [663, 603, floor]] as const) {
    stand(h, e, x, z, y);
    h.run(800);
    expect(held(ada, e)).toBeNull();
  }
  // In the Blues' shield, in the open.
  const shield = c.fields.m!.fields.raise(strangerShell(600, 0, 660, 8, { owner: c.blues, flags: 0 })) as number;
  stand(h, e, 600, 660);
  h.run(800);
  expect(held(ada, e)).toBeNull();
  c.fields.m!.fields.remove(shield);
  h.run(800);
  expect(held(ada, e)).not.toBeNull();
  home(c);
});

test("a stranger seen from the sky has no name or level, unless the row shows them", () => {
  const c = at();
  const { h, ada, bob } = c;
  const e = h.ent(bob);
  stand(h, e, 700, 300);
  lookAt(c, 700, 300);
  expect(held(ada, e)).toEqual({ name: "", level: 0 });
  c.setting("UplinkEyeShowsNames", true);
  h.run(800);
  expect(held(ada, e)!.name).toBe("bob");
  c.setting("UplinkEyeShowsNames", false);
  h.run(800);
  expect(held(ada, e)).toEqual({ name: "", level: 0 });
  // Home, her body walks up to him: his name is sent with him again.
  c.eye(ada, 0, 0, 0);
  stand(h, e, HOME.x + 6, HOME.z + 6);
  h.run(800);
  expect(held(ada, e)!.name).toBe("bob");
  home(c);
});

test("a stranger in a closed room is hidden until its roof is blown open over him", () => {
  const c = at();
  const { h, ada, bob } = c;
  const e = h.ent(bob);
  const b = house(h.world.structs, 0, 300, 700, c.blues);
  b.room(0, 0, 2);
  const floor = 2 * h.reg.halfY[h.reg.index.get("core:foundation_stone")!]!;
  const crate = h.reg.index.get("core:storage_box")!;
  const box = h.world.structs.add(crate, 301.5, floor + h.reg.halfY[crate]!, 701.5, 0, c.blues, 100);
  const corner = h.world.structs.add(crate, 304.5, floor + h.reg.halfY[crate]!, 704.5, 0, c.blues, 100);
  stand(h, e, 301.5, 701.5, floor);
  lookAt(c, 320, 700);
  expect([held(ada, e), holdsRow(h, ada, box), holdsRow(h, ada, corner)]).toEqual([null, false, false]);
  // The slab over his corner is blown away: the sky looks in there, not into the far corner under the roof left.
  const slab = b.at("ceiling_stone", 1, 1, 4, 0);
  h.world.structs.remove(slab, GONE_BLAST, h.world.tick);
  h.run(1500);
  expect(h.host.baseRooms.of(b.frame())!.openToSky().includes(1)).toBe(true);
  expect([held(ada, e) !== null, holdsRow(h, ada, box), holdsRow(h, ada, corner)]).toEqual([true, true, false]);
  stand(h, e, 304.5, 704.5, floor);
  h.run(800);
  expect(held(ada, e)).toBeNull();
  home(c);
});

test("a furnishing under a roof in no room is withheld from the sky and sent once the roof goes", () => {
  const c = at();
  const { h, ada } = c;
  const k = (name: string): number => h.reg.index.get(`core:${name}`)!;
  const pav = house(h.world.structs, 0, 500, 300, c.blues);
  pav.room(0, 0, 2, { s: () => "-", n: () => "-", w: () => "-", e: () => "-" });
  const floor = 2 * h.reg.halfY[k("foundation_stone")]!;
  const put = (name: string, x: number, z: number): number => h.world.structs.add(k(name), x, floor + h.reg.halfY[k(name)]!, z, 0, c.blues, 100);
  const under = [put("storage_box", 501.5, 301.5), put("bed", 504, 304)];
  const open = put("storage_box", 510, 300);
  lookAt(c, 505, 305);
  expect(under.map((r) => holdsRow(h, ada, r))).toEqual([false, false]);
  expect(holdsRow(h, ada, open)).toBe(true);
  for (const [i, j] of [[1, 1], [1, 3], [3, 1], [3, 3]] as const) h.world.structs.remove(pav.at("ceiling_stone", i, j, 4, 0), GONE_TAKEN, h.world.tick);
  h.run(1500);
  expect(under.map((r) => holdsRow(h, ada, r))).toEqual([true, true]);
  home(c);
});

test("a shot fired indoors is not shown to the eye, and one fired in the open is", () => {
  const c = at();
  const { h, bob } = c;
  takeInHand(h, bob, id("pistol"));
  expect(until(h, () => bob.own.rounds > 0, 10)).toBe(true);
  const shots = (): number => c.events.filter((k) => k === EVENT_SHOT || k === EVENT_BOLTS || k === EVENT_ROCKET).length;
  const b = house(h.world.structs, 0, 800, 300, c.blues);
  b.room(0, 0, 3);
  const floor = 2 * h.reg.halfY[h.reg.index.get("core:foundation_stone")!]!;
  lookAt(c, 800, 320);
  const fire = (x: number, z: number, y: number): number => {
    h.say(bob, `tp ${x} ${z}`);
    stand(h, h.ent(bob), x, z, y);
    h.run(300);
    look(h, bob, { x: x + 1, y: y + 1.2, z: z + 1 });
    c.events.length = 0;
    press(h, bob, BTN_PRIMARY);
    return shots();
  };
  expect(fire(803, 303, floor)).toBe(0);
  expect(fire(780, 330, 0)).toBeGreaterThan(0);
  // A blast under the roof is not shown either; one in the open is.
  c.events.length = 0;
  h.host.projectiles.boom(804, floor + 0.5, 304, 3);
  h.run(100);
  expect(c.events.filter((k) => k === EVENT_BLAST).length).toBe(0);
  h.host.projectiles.boom(780, 0.5, 330, 3);
  h.run(100);
  expect(c.events.filter((k) => k === EVENT_BLAST).length).toBe(1);
  home(c);
});

test("a close eye wakes the chunks under it within the gazes' cap, unless the row says not", () => {
  const c = at();
  const { h } = c;
  const gaze = h.host.gaze, before = gaze.awake;
  lookAt(c, 400, 500);
  expect(gaze.awake - before).toBe(9);
  c.setting("UplinkEyeWakes", false);
  h.run(200);
  expect(gaze.awake).toBe(before);
  c.setting("UplinkEyeWakes", true);
  h.run(200);
  expect(gaze.awake - before).toBe(9);
  home(c);
  expect(gaze.awake).toBe(before);
});

test("her base is whole on the eye's return, and none of its chunks is sent again", () => {
  const c = at();
  const { h, ada, me } = c;
  const structs = h.world.structs, dims = h.world.dims;
  const k = h.reg.index.get("core:storage_box")!;
  for (let i = 0; i < 6; i++) structs.add(k, HOME.x - 10 + i * 4, h.reg.halfY[k]!, HOME.z - 8, 0, c.team, 100);
  h.run(1500);
  const square: number[] = [];
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) square.push(chunkAt(dims, HOME.x + dx * CHUNK_SIZE, HOME.z + dz * CHUNK_SIZE));
  const current = (): boolean => square.every((q) => (structs.chunks[q]?.version ?? 0) === me.known[q]);
  expect(current()).toBe(true);
  lookAt(c, 800, 800);
  // A box set at home meanwhile reaches her.
  const late = structs.add(k, HOME.x - 12, h.reg.halfY[k]!, HOME.z - 4, 0, c.team, 100);
  h.run(1000);
  expect([current(), holdsRow(h, ada, late)]).toEqual([true, true]);
  c.eye(ada, 0, 0, 0);
  const sent = h.server.stats.chunkBytes;
  h.run(3000);
  expect([current(), h.server.stats.chunkBytes - sent]).toEqual([true, 0]);
  home(c);
});

artTest("seated at the desk for real, her eye moves her mouse hand, and standing up shuts it", () => {
  const c = eyeCamp({ host: deskArt });
  const { h, ada, me } = c;
  try {
    c.realSeats();
    expect(c.eye(ada, 600, 600, 200)).toBe(RESULT_DENIED);
    expect(use(h, ada, c.desk)).toBe(RESULT_OK);
    expect(playing(h, h.ent(ada), IDLE)).toBe(true);
    expect(c.eye(ada, 600, 600, 200)).toBe(RESULT_OK);
    expect(playing(h, h.ent(ada), MOUSE)).toBe(true);
    h.run(1500);
    expect([eyeOf(ada).state, h.server.eyes.away(me)]).toEqual([EYE_LIVE, true]);
    h.pilots[0]!.moveZ = 127;
    h.run(200);
    h.pilots[0]!.moveZ = 0;
    h.run(100);
    expect([eyeOf(ada).state, eyeOf(ada).why, h.server.eyes.holder(me)]).toEqual([EYE_CLOSED, EYE_SEAT, null]);
  } finally {
    h.host.shutdown();
  }
});
