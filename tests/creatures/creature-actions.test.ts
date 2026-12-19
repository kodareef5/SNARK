import { camp, creature, press, ride, tame } from "../kit/kit.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { V_HEALTH, V_TORPOR } from "../../shared/sim/vitals.ts";
import { expect, test } from "bun:test";
import { REX_SWORD } from "../../content/creatures/rex-sword.ts";
import type { CreatureCombatFacet, SpeciesDef, WieldMovesDef } from "../../shared/content/defs.ts";
import { creatureCombatFaults } from "../../shared/content/creature-combat.ts";
import { TICK_DT } from "../../shared/coords.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { readBody, writeBody } from "../../shared/net/protocol.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { BTN_JUMP, BTN_PRIMARY, BTN_PRONE, BTN_RELOAD, BTN_SECONDARY, BTN_SPRINT, Body, MF_OUT, MODE_SWIM, STANCE_STAND } from "../../shared/sim/character.ts";
import { HOLD_WIELD, actionsOf, creatureHold, holdAfter, stepCreature, usesBite } from "../../shared/sim/creature-actions.ts";
import { ACT_COOL, ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_NONE, ACT_RELOAD, ACT_SWING, HOLD_CARRY } from "../../shared/sim/weapon.ts";
import { Rng } from "../../shared/rng.ts";
import { REX_MOVES, SPIN, movesRegistry, withMoves } from "../fixtures/sword-moves.ts";
import { flatWorld } from "../fixtures/world.ts";

const primary = { name: "sweep", clip: "attack", alternateClip: "attack_right", socket: "head", radius: .4, reach: 5, damage: 30, type: "melee" as const, ticks: 24, lands: 9, through: 14, stamina: 5 };
const charge = { minWindup: 12, windup: 30, duration: 90, recovery: 18, cooldown: 120, speed: 12, turn: 40, stamina: 10, staminaPerSecond: 15, attack: primary };
const charging: CreatureCombatFacet = { primary, charge };
const modes: CreatureCombatFacet = { primary, switchTicks: 24, modes: [
  { name: "Hardened", clip: "plate_hardened", damageTaken: .5 }, { name: "Heavy", clip: "plate_heavy", damageTaken: 1 }, { name: "Sharpened", clip: "plate_sharpened", damageTaken: 1 },
] };
function setup(c: CreatureCombatFacet = charging) {
  const w = flatWorld(), b = new Body(), p = w.reg.tamedMove[w.kind("core:parasaur")]!;
  // A fresh tame's speed stat: its 0.67 taming bonus on the tamed base.
  b.x = 64; b.z = 20; b.grounded = true; b.stamina = 100000; b.speedQ = 1670;
  let previous = 0;
  const tick = (buttons = 0, quiet = false) => { stepCreature(w, b, 0, 127, 0, 0, buttons, buttons & ~previous, p, c, TICK_DT, true, quiet); previous = buttons; };
  return { w, b, p, tick };
}
test("the parasaur brakes and holds its feet and heading through a running tail swipe", () => {
  const { w, b, p } = setup();
  const actions = w.reg.groundActions[w.kind("core:parasaur")]!, swipe = actions.secondary!;
  const drive = (yaw: number, buttons: number, pressed = 0) => stepCreature(w, b, 0, 127, yaw, 0, buttons, pressed, p, actions, TICK_DT);
  for (let tick = 0; tick < 30; tick++) drive(0, BTN_SPRINT);
  const speed = b.vz, heading = b.yaw, initialZ = b.z;
  expect(speed).toBeGreaterThan(5);
  const held = BTN_SECONDARY | BTN_SPRINT | BTN_PRONE | BTN_JUMP;
  drive(16384, held, BTN_SECONDARY);
  expect(b.act).toBe(ACT_RELOAD);
  expect(b.vz).toBeLessThan(speed);
  for (let tick = 1; tick < swipe.lands; tick++) drive(16384, held);
  expect(b.z).toBeGreaterThan(initialZ);
  expect([b.vx, b.vz]).toEqual([0, 0]);

  const planted = [b.x, b.y, b.z, heading, STANCE_STAND];
  for (let tick = swipe.lands; tick < swipe.ticks; tick++) {
    drive(16384, held);
    expect([b.x, b.y, b.z, b.yaw, b.stance]).toEqual(planted);
    expect(b.grounded).toBe(true);
  }
  drive(16384, BTN_SPRINT);
  expect(b.act).toBe(ACT_NONE);
  expect(b.yaw).toBeGreaterThan(heading);
  expect(Math.hypot(b.vx, b.vz)).toBeGreaterThan(0);
});

test("charge winds up without moving or regenerating, scales speed, pays once and recovers on cancel", () => {
  const { b, tick } = setup();
  tick(BTN_SECONDARY); expect(b.act).toBe(ACT_DRAW); expect(b.stamina).toBe(90000);
  for (let i = 0; i < 20; i++) tick(BTN_SECONDARY);
  expect(b.z).toBe(20); expect(b.stamina).toBe(90000);
  tick(); expect(b.act).toBe(ACT_HOLD); expect(b.creaturePower).toBe(179);
  for (let i = 0; i < 30; i++) tick();
  expect(b.z).toBeGreaterThan(25); expect(b.z).toBeLessThan(31); expect(b.stamina).toBe(75000);
  tick(BTN_PRIMARY); expect(b.act).toBe(ACT_COOL); expect(b.creatureCooldown).toBe(120);
});
test("a premature release, dry stamina and vanished input cannot launch a charge", () => {
  const a = setup(); a.tick(BTN_SECONDARY); a.tick(); expect(a.b.act).toBe(ACT_NONE); expect(a.b.creatureCooldown).toBeGreaterThan(0);
  const b = setup(); b.b.stamina = 9999; b.tick(BTN_SECONDARY); expect(b.b.act).toBe(ACT_NONE);
  const c = setup(); for (let i = 0; i < 35; i++) c.tick(BTN_SECONDARY); expect(c.b.act).toBe(ACT_HOLD);
  c.tick(0, true); expect(c.b.act).toBe(ACT_NONE); expect(c.b.creaturePower).toBe(0);
});
test("a charge stops on the ordinary collision wall and never moves through it", () => {
  const { w, b, p, tick } = setup(); w.structs.add(w.kind("core:wall"), 64, 1.5, 29, 0, 0, 1);
  for (let i = 0; i < 100; i++) tick(i < 31 ? BTN_SECONDARY : 0);
  // It stops with its head at the wall's face, 28.9, not through it (MoveParams.headRadius); a head-less one at its capsule.
  const front = b.z + (p.headRadius ? p.headAhead! + p.headRadius : p.radius);
  expect(front).toBeLessThan(28.91); expect(front).toBeGreaterThan(28.2);
  expect(b.act).not.toBe(ACT_HOLD); expect(b.creatureCooldown).toBeGreaterThan(0);
});
test("knockout and water cancel committed actions without another hit phase", () => {
  for (const reason of ["out", "water"] as const) {
    const { b, tick } = setup(); for (let i = 0; i < 32; i++) tick(BTN_SECONDARY);
    if (reason === "out") b.mflags = MF_OUT; else b.mode = MODE_SWIM;
    tick(BTN_PRIMARY | BTN_SECONDARY); expect(b.act).toBe(ACT_NONE); expect(b.creaturePower).toBe(0);
  }
});
test("plate mode switches midway, cannot alter a swing, and survives the ordinary remote pose word", () => {
  const { b, tick } = setup(modes); tick(BTN_PRIMARY); expect(b.act).toBe(ACT_SWING);
  tick(BTN_RELOAD); expect(b.act).toBe(ACT_SWING); expect(b.creatureMode).toBe(0);
  for (let i = 0; i < 24; i++) tick();
  tick(BTN_RELOAD); expect(b.act).toBe(ACT_EQUIP);
  for (let i = 0; i < 11; i++) tick(); expect(b.creatureMode).toBe(0);
  tick(); expect(b.creatureMode).toBe(1);
  const st = new AnimState(), restored = new AnimState(); st.setAction(b.act, creatureHold(b), 300 - b.actTicks);
  restored.unpack(st.pack(), 0); expect((restored.action >> 4) & 3).toBe(1); expect(restored.actionStart).toBe(288 & 255);
});
test("seeded action replay remains bit-identical through owner packets and body copies", () => {
  const { w, b, p } = setup(), replay = new Body(), rng = new Rng(721), writer = new BitWriter(256), reader = new BitReader();
  replay.copy(b); let previous = 0;
  for (let i = 0; i < 900; i++) {
    const buttons = rng.int(4) === 0 ? BTN_PRIMARY : rng.int(3) === 0 ? BTN_SECONDARY : 0;
    const yaw = rng.int(65536), mx = rng.int(255) - 127, mz = rng.int(255) - 127;
    stepCreature(w, b, mx, mz, yaw, 0, buttons, buttons & ~previous, p, charging, TICK_DT);
    stepCreature(w, replay, mx, mz, yaw, 0, buttons, buttons & ~previous, p, charging, TICK_DT);
    expect(replay).toEqual(b);
    if (i % 13 === 0) { writer.reset(); writeBody(writer, b); reader.reset(writer.bytes()); readBody(reader, replay); expect(reader.overflow).toBe(false); expect(replay).toEqual(b); }
    previous = buttons;
  }
});
test("invalid combat content cannot reach the controller", () => {
  const { w } = setup(); const d = w.reg.defs[w.kind("core:parasaur")]!;
  if (d.type !== "species") throw new Error("fixture species");
  expect(creatureCombatFaults({ ...d, combat: charging }, w.reg.defs.filter(x => !!x))).toEqual([]);
  expect(creatureCombatFaults({ ...d, combat: { ...charging, charge: { ...charge, duration: 300 } } }, [])).not.toEqual([]);
  expect(creatureCombatFaults({ ...d, combat: { ...modes, modes: [] } }, [])).not.toEqual([]);
  expect(creatureCombatFaults({ ...d, camera: { height: 4, distance: 7, avoidBody: true } }, [])).toEqual([]);
  expect(creatureCombatFaults({ ...d, camera: { height: 4, distance: 7, avoidBody: 1 as unknown as boolean } }, [])).not.toEqual([]);
});


test("a held primary respects its own cooldown without blocking the secondary ability", () => {
  const { b, tick } = setup({ ...charging, primary: { ...primary, cooldown: 60 } });
  tick(BTN_PRIMARY); expect(b.act).toBe(ACT_SWING);
  for (let i = 0; i < 30; i++) tick(BTN_PRIMARY);
  expect(b.act).toBe(ACT_NONE); expect(b.creaturePrimaryCooldown).toBe(30);
  tick(BTN_SECONDARY); expect(b.act).toBe(ACT_DRAW);
  const other = new Body(); other.copy(b); expect(other.equals(b)).toBe(true);
  other.creatureMode = 1; expect(other.equals(b)).toBe(false);
});

test("only the Rex wields, and its sword's attacks count only while it holds it", () => {
  const { w, b } = setup();
  const rex = w.kind("core:rex"), wield = w.reg.wield[rex]!;
  expect(w.reg.defs.filter((d, i) => d && w.reg.wield[i]).map(d => d!.id)).toEqual(["core:rex"]);
  expect(wield.item).toBe(w.kind("core:greatsword"));
  expect(actionsOf(w.reg, rex, HOLD_WIELD)).toBe(wield.actions);
  expect(actionsOf(w.reg, rex, 0)).toBe(w.reg.groundActions[rex] ?? null);
  expect(actionsOf(w.reg, w.kind("core:parasaur"), HOLD_WIELD)).toBeNull();
  // A step keeps the wield; any other hold follows the body.
  expect(holdAfter(HOLD_WIELD, b)).toBe(HOLD_WIELD);
  expect(holdAfter(HOLD_CARRY, b)).toBe(creatureHold(b));
});

test("wield content needs one heavy item with a blade, lying square in the grip", () => {
  const { w } = setup(); const d = w.reg.defs[w.kind("core:rex")]!, defs = w.reg.defs.filter(x => !!x);
  if (d.type !== "species" || !d.wields) throw new Error("fixture species");
  const held = d.wields[0]!;
  expect(creatureCombatFaults(d, defs)).toEqual([]);
  expect(creatureCombatFaults({ ...d, wields: [held, held] }, defs)).not.toEqual([]);
  expect(creatureCombatFaults({ ...d, wields: [{ ...held, item: "core:stone" }] }, defs)).not.toEqual([]);
  expect(creatureCombatFaults({ ...d, wields: [{ ...held, spine: held.along }] }, defs)).not.toEqual([]);
  expect(creatureCombatFaults({ ...d, wields: [{ ...held, secondary: { ...SPIN, socket: "jaw" } }] }, defs)).not.toEqual([]);
});

test("a wield's moves make its attacks: the first cut on primary, the sweep's on secondary", () => {
  const { w } = setup();
  const rex = w.kind("core:rex"), plain = movesRegistry(null).wield[rex]!, moved = movesRegistry().wield[rex]!.actions;
  // With no moves a wield is its two attacks, and nothing for the sword play's step to read.
  expect(Object.keys(plain.actions).sort()).toEqual(["ai", "primary", "secondary"]);
  expect(plain.actions.secondary!.name).toBe("Spin");
  // The game's Rex has every move: its first cut on primary, its sweep's cut on secondary, a toss and a guard.
  const own = w.reg.wield[rex]!.actions;
  expect([own.primary === own.wield!.string[0], own.secondary === own.wield!.sweep?.cut, !!own.wield!.toss, !!own.wield!.guard]).toEqual([true, true, true, true]);
  // A cut's ticks and blow are its clip's timing, and its socket the grip's, so the jaws never bite in its place.
  const slice = REX_SWORD.sword_slice_1, sweep = REX_SWORD.sword_sweep;
  expect(moved.primary).toBe(moved.wield!.string[0]!);
  expect(moved.primary).toMatchObject({ name: "Slice", clip: "sword_slice_1_l", alternateClip: "sword_slice_1_r", socket: "grip", ticks: slice.frames, lands: slice.hit[0], through: slice.hit[1] });
  expect(moved.secondary).toBe(moved.wield!.sweep!.cut);
  expect(moved.secondary).toMatchObject({ name: "Sweep", ticks: sweep.frames, lands: sweep.hit[0], through: sweep.hit[1], cooldown: 150 });
  expect(moved.wield!.string.map((c) => c.name)).toEqual(["Slice", "Back cut", "Finisher"]);
  expect([usesBite(moved, ACT_NONE), usesBite(moved, ACT_SWING), usesBite(plain.actions, ACT_NONE)]).toEqual([false, false, false]);
});

test("wield moves need a string, clips for both sides and timings in order", () => {
  const defs = withMoves(), d = defs.find((x) => x.id === "core:rex") as SpeciesDef, held = d.wields![0]!;
  const faults = (moves: WieldMovesDef, species: Partial<SpeciesDef> = {}): string[] => creatureCombatFaults({ ...d, ...species, wields: [{ ...held, moves }] }, defs);
  const [slice, back, finisher] = REX_MOVES.string, sweep = REX_MOVES.sweep!, t = slice!.timing;
  const cut1 = (timing: object): WieldMovesDef => ({ ...REX_MOVES, string: [{ ...slice!, timing: { ...t, ...timing } }, back!, finisher!] });
  expect(faults(REX_MOVES)).toEqual([]);
  expect(faults({ ...REX_MOVES, string: [finisher!] })).toEqual([]);
  // One to three cuts, each with a clip for the right, and no window on the last.
  expect(faults({ ...REX_MOVES, string: [] })).toContain("core:rex: wield string is out of order");
  expect(faults({ ...REX_MOVES, string: [slice!, back!, back!, finisher!] })).toContain("core:rex: wield string is out of order");
  expect(faults({ ...REX_MOVES, string: [{ ...slice!, alternateClip: "" }, back!, finisher!] })).toContain("core:rex: wield sword_slice_1_l is out of order");
  expect(faults({ ...REX_MOVES, string: [slice!, back!] })).toContain("core:rex: wield sword_slice_2_l is out of order");
  // A window lies after the blow and before the join, and comes with one. The sword is back in the jaws by the join.
  for (const wrong of [{ press: [t.hit![1], t.press![1]] }, { join: t.press![1] }, { join: undefined }, { press: undefined }, { join: t.frames }, { regrip: { ...t.regrip!, to: t.join! + 1 } }]) {
    expect(faults(cut1(wrong))).toContain("core:rex: wield sword_slice_1_l is out of order");
  }
  // A cut ends on the other side by an odd count of half turns, after its blow. A move's ticks fit a byte.
  for (const wrong of [{ crosses: false }, { regrip: { ...t.regrip!, turns: 2 } }, { regrip: undefined }, { regrip: { ...t.regrip!, from: t.hit![1] } }, { frames: 251, join: undefined, press: undefined }]) {
    expect(faults(cut1(wrong))).toContain("core:rex: wield sword_slice_1_l is out of order");
  }
  // A cut is checked as any attack is.
  expect(faults({ ...REX_MOVES, string: [{ ...slice!, radius: 0 }, back!, finisher!] }).some((e) => e.includes("attack.radius"))).toBe(true);
  // A sweep: the least wind-up within the wind-up, a glint after it, an end within a byte, and no window.
  const wound = sweep.wound;
  for (const wrong of [{ min: sweep.wind.timing.frames + 1 }, { min: 0 }, { most: 251 }, { most: sweep.wind.timing.frames }, { glint: 0 }, { quick: -1 }, { look: { high: -20, low: 4 } },
    { wound: { ...wound, timing: { ...wound.timing, glints: undefined } } }, { crescent: { ...sweep.crescent!, at: sweep.cut.timing.frames } }]) {
    expect(faults({ ...REX_MOVES, sweep: { ...sweep, ...wrong } })).toContain("core:rex: wield sweep is out of order");
  }
  expect(faults({ ...REX_MOVES, sweep: { ...sweep, cut: { ...sweep.cut, timing: { ...sweep.cut.timing, press: [30, 31], join: 40 } } } })).toContain("core:rex: wield sword_sweep_l is out of order");
  expect(faults({ ...REX_MOVES, sweep: { ...sweep, wind: { ...sweep.wind, timing: { ...sweep.wind.timing, crosses: true } } } })).toContain("core:rex: wield sword_wind_l is out of order");
  // The toss crosses, the guard's ticks are in order, and there are four recoveries.
  expect(faults({ ...REX_MOVES, toss: { ...REX_MOVES.toss!, timing: { frames: 30 } } })).toContain("core:rex: wield sword_toss_l is out of order");
  expect(faults({ ...REX_MOVES, toss: { ...REX_MOVES.toss!, stamina: Number.NaN } })).toContain("core:rex: wield toss is out of order");
  expect(faults({ ...REX_MOVES, guard: { ...REX_MOVES.guard!, most: 3 } })).toContain("core:rex: wield guard is out of order");
  expect(faults({ ...REX_MOVES, guard: { ...REX_MOVES.guard!, parry: { ...REX_MOVES.guard!.parry!, cooldown: 1024 } } })).toContain("core:rex: wield guard is out of order");
  expect(faults({ ...REX_MOVES, recover: REX_MOVES.recover.slice(0, 3) as unknown as WieldMovesDef["recover"] })).toContain("core:rex: wield recover is out of order");
  expect(faults({ ...REX_MOVES, recover: [{ ticks: 0 }, ...REX_MOVES.recover.slice(1)] as unknown as WieldMovesDef["recover"] })).toContain("core:rex: wield recover is out of order");
  // A swimmer's pose reads the look bits a wielder's word takes.
  expect(faults(REX_MOVES, { aquatic: true })).toEqual(["core:rex: wields is for a ground creature"]);
});

artTest("a mounted Equus bucks behind it for three torpor per damage", () => {
  const { h, ada } = camp();
  try {
    const { e } = tame(h, ada, "equus");
    ride(h, ada, e);
    const { ents } = h.world, yaw = ents.yaw[e]! * Math.PI / 32768;
    const target = (d: number) => creature(h, "parasaur", {
      x: ents.x[e]! + Math.sin(yaw)*d, z: ents.z[e]! + Math.cos(yaw)*d,
    }).rec;
    const back = target(-2.55), front = target(2.55);
    const hp = () => h.host.survival.value(back, V_HEALTH);
    const before = hp();
    press(h, ada, BTN_SECONDARY);
    h.run(480);
    const dealt = before - hp();
    expect(dealt).toBeGreaterThan(0);
    expect(Math.abs(h.host.survival.value(back, V_TORPOR) - 3 * dealt)).toBeLessThan(.3);
    expect(h.host.survival.value(front, V_TORPOR)).toBe(0);
  } finally { h.host.shutdown(); }
});
