// The Rex's string of cuts in play (planning/workstreams/greatsword.md, "Second pass: slices in play"): the sword a
// client draws turning over in the jaws, the rider's prediction against the server over a poor link, a sword taken
// again from the right, and what a cut chained in time shows. The whole string on a screen, the fades and a watcher's
// view are in sword-play.slow.test.ts.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { askHeavy, HEAVY_CODE } from "../../client/core/heavy-load.ts";
import type { Frame } from "../../client/core/render/pass.ts";
import type { HeavyPass } from "../../client/core/render/passes/heavy.ts";
import { SwordArcs } from "../../client/core/render/sword-arcs.ts";
import type { CombatEvent } from "../../client/core/session.ts";
import { TIMED_JOINED, TIMED_NOT, TIMED_PERFECT, cutOf, glintTicks, pathOf, swordAt, timedOf } from "../../client/core/wield-cuts.ts";
import { Pose } from "../../shared/anim/clip.ts";
import { SWORD as POSES } from "../../shared/anim/creature.ts";
import { Solved } from "../../shared/anim/skeleton.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { BTN_PRIMARY, BTN_SECONDARY, BTN_USE } from "../../shared/sim/character.ts";
import { HOLD_WIELD } from "../../shared/sim/creature-actions.ts";
import { F_HELD } from "../../shared/sim/entities.ts";
import { heldWorld } from "../../shared/sim/heavy.ts";
import { ACT_DRAW, ACT_NONE, ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { EVENT_CRESCENT } from "../../shared/net/protocol.ts";
import { CUT_JOINED, GIVE_GUARD, GIVE_WIND, POWER_HEIGHT_SHIFT, POWER_PERFECT, WIELD, wieldBits } from "../../shared/sim/wield.ts";
import { WOOD_CHUNK, WOOD_SPAWN, wood, woodNode } from "../fixtures/gather.ts";
import { lifted, swordPass } from "../fixtures/greatsword.ts";
import { swordPlay } from "../fixtures/rex-sword.ts";
import { inJaws, showOf, start, windUp } from "../fixtures/sword-effects.ts";
import { camp, pilot, press, screen, until } from "../kit/kit.ts";

const TICK_MS = 1000 / TICK_RATE;
const LEFT = 0, RIGHT = 1;
/** A cut's power bit that says it began on the join tick of the cut before. */
const JOINED = CUT_JOINED << POWER_HEIGHT_SHIFT;

test("a client draws a re-gripped sword turning over between the jaws' two sides", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await swordPass(h, view);
  const { rex } = lifted(h, ada);
  h.run(200);
  const ents = h.world.ents, show = showOf(view), t = h.reg.wield[rex.rec.kind]!.actions.wield!.string[0]!.timing, flight = t.regrip!;
  // At rest the blade is out the jaw's left, its grip on its socket.
  expect(inJaws(h, view, rex)).toEqual({ left: expect.closeTo(1, 4), up: expect.closeTo(0, 4), off: expect.closeTo(0, 4) });
  // The ways a held sword can jump, as its pass has counted them so far.
  const pass = view.app.scene!.heavyPass as HeavyPass, counted = { ...pass.stats };
  start(h, ada, rex.e, BTN_PRIMARY, ACT_SWING);
  // Each frame of the first cut: the tick of it drawn, and how the sword lies in the jaws as drawn.
  const seen: { tick: number; left: number; up: number; off: number }[] = [];
  h.run((t.frames + 4) * TICK_MS, () => {
    const tick = show.swings[0]?.tick, lies = inJaws(h, view, rex);
    if (tick !== undefined && lies) seen.push({ tick, ...lies });
  });
  const before = seen.filter((s) => s.tick <= flight.from), flying = seen.filter((s) => s.tick > flight.from && s.tick < flight.to), after = seen.filter((s) => s.tick >= flight.to);
  expect([before.length > flight.from, flying.length >= 2 * (flight.to - flight.from) - 3, after.length > 10]).toEqual([true, true, true]);
  // Through its blow it is in the jaws, blade out their left. After the re-grip it is in them again, blade out their right.
  for (const s of before) expect([s.tick, s.left > 0.9999, s.off < 0.001]).toEqual([s.tick, true, true]);
  for (const s of after) expect([s.tick, s.left < -0.9999, s.off < 0.001]).toEqual([s.tick, true, true]);
  // Between, it leaves them, stands blade up over the snout at the top, and turns on the same way with every frame.
  const top = flying.reduce((a, b) => (b.up > a.up ? b : a));
  expect([top.up > 0.95, Math.abs(top.left) < 0.3, top.off > 0.7 * Math.hypot(flight.lift, flight.ahead)]).toEqual([true, true, true]);
  const turned = [...before.slice(-1), ...flying, ...after.slice(0, 1)].map((s) => Math.atan2(Math.max(0, s.up), s.left));
  for (let k = 1; k < turned.length; k++) expect([k, turned[k]! > turned[k - 1]! - 1e-6, turned[k]! - turned[k - 1]! < 0.6]).toEqual([k, true, true]);
  // The server's blade ends out the right too, and both rest there.
  expect([ents.act[rex.e], ents.creatureSide[rex.e], ada.own.creatureSide]).toEqual([ACT_NONE, RIGHT, RIGHT]);
  expect(pass.stats).toEqual(counted);
});

test("a sword let go from the right is taken again from there, blade out the right", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await swordPass(h, view);
  const { rex, sword } = lifted(h, ada);
  const ents = h.world.ents, e = rex.e;
  // One cut carries the blade to the right, where the Rex's head is turned away from where its own idle has it.
  start(h, ada, e, BTN_PRIMARY, ACT_SWING);
  expect(until(h, () => ents.act[e] === ACT_NONE, 3)).toBe(true);
  expect(ents.creatureSide[e]).toBe(RIGHT);
  press(h, ada, BTN_USE);
  expect([ents.flags[sword]! & F_HELD, ents.hold[e]]).toEqual([0, 0]);
  expect(until(h, () => h.host.heavy.fallingCount === 0, 10)).toBe(true);
  h.run(300);
  // Its client offers the lift, and the key takes it: by the grip, blade out the right as it lies.
  expect(view.app.hud.prompt).toBe("E  lift the greatsword");
  press(h, ada, BTN_USE);
  expect([ents.flags[sword]! & F_HELD, ents.hold[e], ents.creatureSide[e], h.host.heavy.stats.lifted]).toEqual([F_HELD, HOLD_WIELD, RIGHT, 2]);
  expect(until(h, () => ada.mountHold === HOLD_WIELD && ada.own.creatureSide === RIGHT, 2)).toBe(true);
  h.run(300);
  const lies = inJaws(h, view, rex)!;
  expect([lies.left < -0.9999, lies.off < 0.001]).toEqual([true, true]);
});

/** A line with lag and jitter, as a far player's. */
const POOR = { latencyMs: 120, jitterMs: 20 };

test("over a poor link client and server agree through a string and a sweep", async () => {
  // The sword's late file brings the rules and the poses to a client, which runs them itself from then on.
  const late = readFileSync(join(import.meta.dir, "../../client/core/heavy-late.ts"), "utf8");
  for (const file of ["shared/sim/wield-late.ts", "shared/anim/wielded.ts"]) expect(late).toContain(`import "../../${file}";`);
  await askHeavy();
  expect([HEAVY_CODE.code !== null, WIELD.step !== null, POSES.pose !== null]).toEqual([true, true, true]);
  const { h, ada } = camp({ link: POOR });
  const ents = h.world.ents, p = pilot(h, ada);
  const { rex } = lifted(h, ada);
  const e = rex.e, string = h.reg.wield[rex.rec.kind]!.actions.wield!.string;
  expect(until(h, () => ada.mountHold === HOLD_WIELD && ada.own.creatureSide === LEFT, 2)).toBe(true);
  h.run(300);
  const word = (act: number, side: number, power: number): number => act | (wieldBits(side, power) << 3);
  const server = new Map<number, number>(), client = new Map<number, number>(), acts: number[][] = [];
  const corrected = ada.stats.corrections + ada.stats.stateCorrections;
  let last = -1;
  /** Runs `ticks`, with the buttons `keys` gives each tick for what the rider's own screen shows, and notes both sides. */
  const play = (ticks: number, keys: () => number): void => {
    for (let k = 0; k < ticks; k++) {
      h.run(TICK_MS);
      const o = ada.own, began = h.world.tick - ents.actTicks[e]!;
      server.set(h.world.tick, word(ents.act[e]!, ents.creatureSide[e]!, ents.creaturePower[e]!));
      client.set(ada.simTick, word(o.act, o.creatureSide, o.creaturePower));
      // A run of the harness may step the server twice, or not at all: an act is noted once, by the tick it began on.
      if (ents.act[e] !== ACT_NONE && began !== last) acts.push([ents.act[e]!, ents.creaturePower[e]!, ents.creatureSide[e]!]);
      if (ents.act[e] !== ACT_NONE) last = began;
      p.buttons = keys();
    }
  };
  // The string: a press to start it, then one a tick or two into the window of each cut her screen shows.
  let presses = 0;
  p.buttons = BTN_PRIMARY;
  const length = string.reduce((n, c) => n + (c.timing.join ?? c.timing.frames), 0);
  play(length + 20, () => {
    const o = ada.own, step = o.creaturePower & 3, window = string[step - 1]?.timing.press;
    const timed = o.act === ACT_SWING && window !== undefined && presses < step && o.actTicks > window[0] && o.actTicks < window[0] + 3;
    if (timed) presses++;
    return timed ? BTN_PRIMARY : 0;
  });
  expect([ents.act[e], ents.creatureSide[e]]).toEqual([ACT_NONE, RIGHT]);
  // A tap of secondary from the right: the least wind-up, then a quick sweep, which carries the blade to the left.
  const sweep = h.reg.wield[rex.rec.kind]!.actions.wield!.sweep!;
  // Looking level, so it cuts at the middle.
  p.pitch = 0;
  p.buttons = BTN_SECONDARY;
  play(sweep.min + sweep.cut.ticks + 20, () => 0);
  // Tick for tick the client's first guess was the server's answer, and nothing was corrected.
  const both = [...server.keys()].filter((tick) => client.has(tick));
  expect(both.length).toBeGreaterThan(150);
  expect(both.filter((tick) => client.get(tick) !== server.get(tick))).toEqual([]);
  expect(ada.stats.corrections + ada.stats.stateCorrections).toBe(corrected);
  // The server ran the string left, right, left, the back cut and the finisher chained in time and perfect, then the
  // wind-up and the sweep let go on the wind-up's first tick that may cut, from the right.
  expect(acts).toEqual([[ACT_SWING, 1, LEFT], [ACT_SWING, 2 | JOINED | POWER_PERFECT, RIGHT], [ACT_SWING, 3 | JOINED | POWER_PERFECT, LEFT], [ACT_DRAW, 0, RIGHT], [ACT_RELOAD, 1, RIGHT]]);
  expect([ents.act[e], ents.creatureSide[e], ada.own.act, ada.own.creatureSide]).toEqual([ACT_NONE, LEFT, ACT_NONE, LEFT]);
});

test("the arc of a cut chained in time is brighter and larger than an untimed one's, and a perfect one's more so", () => {
  const rex = swordPlay(), { anim, wield, held } = rex, blade = rex.facet.blade!, string = wield.actions.wield!.string;
  // The word says how a cut was chained: not in time, in time, or for the cut a perfect chain makes harder, perfect.
  const cutAt = (act: number, step: number, side: number) => cutOf(anim, wield, act, wieldBits(side, step))!;
  const back = cutAt(ACT_SWING, 2, RIGHT), last = cutAt(ACT_SWING, 3, LEFT), sweep = cutAt(ACT_RELOAD, 0, LEFT);
  expect([timedOf(back, ACT_SWING, wieldBits(RIGHT, 2)), timedOf(back, ACT_SWING, wieldBits(RIGHT, 2 | JOINED | POWER_PERFECT))]).toEqual([TIMED_NOT, TIMED_JOINED]);
  expect([timedOf(last, ACT_SWING, wieldBits(LEFT, 3)), timedOf(last, ACT_SWING, wieldBits(LEFT, 3 | JOINED)), timedOf(last, ACT_SWING, wieldBits(LEFT, 3 | JOINED | POWER_PERFECT))]).toEqual([TIMED_NOT, TIMED_JOINED, TIMED_PERFECT]);
  expect(timedOf(sweep, ACT_RELOAD, wieldBits(LEFT, JOINED))).toBe(TIMED_NOT);
  // A cut asked to give way keeps the move asked for beside the joined bit: it is as timed as it was.
  expect([timedOf(back, ACT_SWING, wieldBits(RIGHT, 2 | GIVE_WIND)), timedOf(back, ACT_SWING, wieldBits(RIGHT, 2 | JOINED | GIVE_WIND)), timedOf(last, ACT_SWING, wieldBits(LEFT, 3 | JOINED | POWER_PERFECT | GIVE_GUARD))]).toEqual([TIMED_NOT, TIMED_JOINED, TIMED_PERFECT]);
  const arcs = new SwordArcs(), tier = { name: "high", details: { pool: 3072 } };
  // An eye 14 m to the Rex's right and 5 m up, looking at it.
  const cam = { x: -14, y: 5, z: 4, fovY: 1 }, pose = new Pose(anim.rig.bones), solved = new Solved(anim.rig.bones), sword = new Float64Array(12), place = Float64Array.of(0, 0, 0, 0, 1);
  for (const [step, side] of string.map((_, k) => [k + 1, k & 1] as const)) {
    const cut = cutOf(anim, wield, ACT_SWING, wieldBits(side, step))!, path = pathOf(anim, cut, held, blade), tick = cut.timing.hit![1];
    swordAt(anim, cut, held, tick, pose, solved, sword);
    const root = Float64Array.of(solved.pos[0]!, solved.pos[1]!, solved.pos[2]!, solved.rot[0]!, solved.rot[1]!, solved.rot[2]!, solved.rot[3]!);
    heldWorld(sword, 1, 0, 0, 0, 0, sword);
    const drawn = [TIMED_NOT, TIMED_JOINED, TIMED_PERFECT].map((timed) => {
      arcs.start({ tier, cam, viewHeight: 900, now: 0, world: { hf: null } } as unknown as Frame);
      const cards = arcs.swing(anim, held, blade, cut, tick, timed, sword, root, place);
      return { cards, shine: arcs.shine };
    });
    expect(path.peak).toBeLessThanOrEqual(tick);
    expect([step, drawn[0]!.shine > 5, drawn[1]!.shine > 1.25 * drawn[0]!.shine, drawn[2]!.shine > 1.1 * drawn[1]!.shine]).toEqual([step, true, true, true]);
    expect([step, drawn[1]!.cards > drawn[0]!.cards]).toEqual([step, true]);
    // On a phone's tier too a cut chained in time has its second line, which takes cards of its own.
    const phone = [TIMED_NOT, TIMED_JOINED].map((timed) => {
      arcs.start({ tier: { name: "lowpoly", details: { pool: 384 } }, cam, viewHeight: 900, now: 0, world: { hf: null } } as unknown as Frame);
      return arcs.swing(anim, held, blade, cut, tick, timed, sword, root, place);
    });
    expect([step, phone[1]! > phone[0]!]).toEqual([step, true]);
  }
});

test("the client's crescent and the server's fly the same reach through trees", async () => {
  // North of where the Rex stands, past its blade's reach: three upright palms in the crescent's way, then a tall rock.
  const rex0 = { x: WOOD_SPAWN.x, z: WOOD_SPAWN.z + 3 };
  const palms = [[-1.2, 13.5], [-1.2, 16], [0.8, 18]].map(([dx, dz]) => ({ kind: "core:palm", variant: 0, x: rex0.x + dx!, z: rex0.z + dz! }));
  const { h, ada } = camp({ screen: true, place: { map: wood([...palms, { kind: "core:rock", variant: 5, x: rex0.x - 1.2, z: rex0.z + 20.5 }]), at: () => WOOD_SPAWN } });
  const view = screen(h, ada);
  await swordPass(h, view);
  const { rex } = lifted(h, ada);
  // A low sweep: its crescent flies a metre and a half up.
  pilot(h, ada).pitch = -0.5;
  h.run(200);
  const show = showOf(view), s = view.app.session, ents = h.world.ents, harvest = h.host.harvest!;
  const sweep = h.reg.wield[rex.rec.kind]!.actions.wield!.sweep!, crescent = sweep.crescent!;
  windUp(h, ada, rex.e, glintTicks(sweep)[0]! + 2);
  expect(ents.creaturePower[rex.e]! & POWER_PERFECT).toBe(POWER_PERFECT);
  // Her own crescent as it leaves, and the server's word of it as her session reads it.
  let own: { z: number; reach: number } | null = null, told: CombatEvent | null = null;
  const read = s.events.push.bind(s.events);
  s.events.push = (...events: CombatEvent[]): number => {
    told ??= events.find((e) => e.kind === EVENT_CRESCENT) ?? null;
    return read(...events);
  };
  h.run(1500, () => {
    const fl = show.flights[0];
    if (fl && !own) own = { z: fl.z, reach: fl.reach };
  });
  expect([show.stats.owned, show.stats.crescents, own !== null, told !== null]).toEqual([1, 1, true, true]);
  // Both flew past every palm and ended at the rock, within a stride of each other.
  const last = woodNode(h, 2).z, stone = woodNode(h, 3).z;
  for (const [from, reach] of [[own!.z, own!.reach], [told!.z, told!.far]] as const) {
    expect(from + reach).toBeWithin(last + 0.5, stone);
    expect(reach).toBeLessThan(crescent.reach - 2);
  }
  expect(Math.abs(own!.z + own!.reach - told!.z - told!.far)).toBeLessThan(0.5);
  // The server's felled the palms on its way, and her field has them cut.
  expect([0, 1, 2].map((slot) => harvest.cut(WOOD_CHUNK, slot) !== 0 && s.nodeField!.cutAt(WOOD_CHUNK, slot) === harvest.cut(WOOD_CHUNK, slot))).toEqual([true, true, true]);
});
