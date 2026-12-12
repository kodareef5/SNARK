// Review 2: the shots a watcher draws from a turret's rows. A bullet's flash is on the drawn head along its barrel, a
// heavy turret's shot is one line, the streak crosses and its strike is told at its end; a Tek lens charges before each
// bolt after the first (client/core/mounts-late.ts MountLines).
import { expect, test } from "bun:test";
import { heapStats } from "bun:jsc";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { SOURCE_MOUNT } from "../../client/core/emitters.ts";
import { CHARGE_MOST, CHARGE_TICKS, type MountLine } from "../../client/core/mounts-late.ts";
import { messages } from "../../client/core/readers.ts";
import type { Characters } from "../../client/core/render/characters.ts";
import type { ClientSession } from "../../client/core/session.ts";
import type { FramePacket } from "../../client/core/render/packet.ts";
import { FieldSight } from "../../client/core/render/field-sight.ts";
import { Shots, STRIKE_SHELL } from "../../client/core/shots.ts";
import { crossMs, streak } from "../../client/core/tracer.ts";
import { HELD_MUZZLE } from "../../shared/content/kinds/weapons.ts";
import { handleIndex, makeHandle } from "../../shared/ids.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { writeMountRow, writeMountsHead } from "../../shared/net/mounts.ts";
import { S_MOUNTS } from "../../shared/net/protocol.ts";
import { SURFACE_BODY } from "../../shared/net/rockets.ts";
import { FIELD_STOP_IN } from "../../shared/sim/field-flags.ts";
import { Fields, RULE_TEAM } from "../../shared/sim/fields.ts";
import { MOUNT_FIRING, MOUNT_IDLE } from "../../shared/sim/mount.ts";
import { BareMounts, turretLine, type MountsSession } from "../fixtures/mount-view.ts";
import { corePack } from "../fixtures/pack.ts";
import { coreRegistry } from "../fixtures/world.ts";
import { BTN_PRONE, STANCE_PRONE, stanceEye } from "../../shared/sim/character.ts";
import { pilot, pos, survivor } from "../kit/kit.ts";
import { MountView } from "../fixtures/mount-view.ts";
import { linesOf } from "../../client/core/mounts-late.ts";
import { turret, turretCamp } from "../fixtures/turrets.ts";

test("a watcher draws the shots of a turret that begins firing while it watches", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds", rules: { TurretDamageMultiplier: 0.001 } });
  turret(h, ada, 0, 3);
  const view = new MountView(ada);
  view.late.log = [];
  h.run(1000, (now) => view.step(now));
  const bob = survivor(h, "bob", { at: { x: at.x + 60, z: at.z + 3 }, tribe: "Blues", god: true });
  h.run(500, (now) => view.step(now));
  const shots = h.host.mounts.shots;
  // Bob walks into reach while the watcher draws every frame.
  const p = pilot(h, bob);
  p.yaw = -Math.PI / 2;
  p.moveZ = 1;
  h.run(6000, (now) => view.step(now));
  console.log(`server shots ${h.host.mounts.shots - shots}, drawn ${view.late.log.length / 2}`);
  expect(h.host.mounts.shots - shots).toBeGreaterThan(5);
  expect(view.late.log.length / 2).toBeGreaterThan(5);
});

test("a watcher's turret tracers run to the height the server aims at a prone survivor", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds", rules: { TurretDamageMultiplier: 0.001 } });
  const bob = survivor(h, "bob", { at: { x: at.x + 10, z: at.z + 3 }, tribe: "Blues", god: true });
  pilot(h, bob).buttons = BTN_PRONE;
  h.run(1500);
  const ents = h.world.ents, e = h.ent(bob);
  expect(ents.stance[e]).toBe(STANCE_PRONE);
  turret(h, ada, 0, 3);
  h.run(1000);
  // Cara comes while the turret fires, as a late joiner whose rows are drawn.
  const cara = survivor(h, "cara", { at: { x: at.x - 2, z: at.z }, tribe: "Reds" });
  const view = new MountView(cara);
  view.late.log = [];
  const ends: number[] = [];
  h.run(3000, (now) => {
    view.step(now);
    const lines = linesOf(view.shots), ring = lines.ring;
    for (let i = 0; i < lines.count; i++) {
      const t = ring[i]!;
      if (t.born !== now || !(t.length > 0)) continue;
      const b = pos(h, bob), flat = t.dx * t.dx + t.dz * t.dz;
      const k = ((b.x - t.x) * t.dx + (b.z - t.z) * t.dz) / flat;
      ends.push(t.y + t.dy * k);
    }
  });
  const aimed = pos(h, bob).y + stanceEye(h.reg.move[ents.kind[e]!]!, STANCE_PRONE) * 0.6;
  console.log(`drawn ${view.late.log.length / 2}; server aims at ${aimed.toFixed(2)}, tracers at ${ends.slice(0, 3).map((y) => y.toFixed(2)).join(" ")}`);
  expect(ends.length).toBeGreaterThan(3);
  for (const y of ends) expect(Math.abs(y - aimed)).toBeLessThan(0.3);
});

const reg = coreRegistry(), pack = corePack();
const FLASH = pack.meshIndex.get("core:muzzle_flash")!, TRACER = pack.meshIndex.get("core:tracer")!, GLOW = pack.meshIndex.get("core:plasma_flash")!;
const ROUND = reg.index.get("core:round_advanced_rifle")!;
const OWN = makeHandle(3, 1);

/** `refs` told to fire at `target` from tick `tick`, or to go idle. */
function told(s: MountsSession, tick: number, refs: number[], target: number, state = MOUNT_FIRING): void {
  const w = new BitWriter(4096);
  writeMountsHead(w, tick, 256, refs.length);
  for (const ref of refs) writeMountRow(w, ref, state, target, 0);
  messages.read(S_MOUNTS, s as unknown as ClientSession, new BitReader(w.bytes()));
}

/** Turrets of `kind` in a line, the own body standing 20 m north of them to be fired on, at 60 frames a second. */
function range(kind: string, n = 1) {
  const { scene, world, cam, refs } = turretLine(reg.index.get(kind)!, n);
  scene.assets.tier = tierOf("high");
  const shots = new Shots(reg, pack);
  scene.shots = shots;
  const session: MountsSession = { shown: 0, renderClock: 0, own: { x: 512, z: 530, mode: 0, stance: 0 }, ownHandle: OWN, bodyKind: reg.index.get("core:survivor")! };
  const mounts = new BareMounts(reg, world, shots, scene, session);
  Object.assign(mounts.frame, { alive: true, bx: 512, by: 0, bz: 530 });
  let f = 0;
  /** A frame: the clocks a frame on, the turrets' turn; the frame's time. */
  const frame = (clock?: number): number => {
    f++;
    session.renderClock = clock ?? f / 2;
    session.shown = session.renderClock - 3;
    mounts.step(f * (1000 / 60));
    return f * (1000 / 60);
  };
  const calls: number[][] = [];
  const ch = { loose: (_p: FramePacket, mesh: number, x: number, y: number, z: number, dx: number, dy: number, dz: number, long: number, wide: number, _row = 0, roll = 0) => (calls.push([mesh, x + cam.x, y + cam.y, z + cam.z, dx, dy, dz, long, wide, roll]), true) } as unknown as Characters;
  /** What the mounts' lines draw at `now`: each call's mesh, world place, way, metres along and across, and roll. */
  const draw = (now: number): number[][] => {
    calls.length = 0;
    shots.mountLines!.draw(ch, {} as FramePacket, cam, TRACER, FLASH, now);
    return calls;
  };
  return { refs, shots, session, mounts, late: mounts.late, frame, draw };
}

const close = (a: ArrayLike<number>, b: ArrayLike<number>, digits = 4): void => {
  for (let k = 0; k < 3; k++) expect(a[k]!).toBeCloseTo(b[k]!, digits);
};

test("a turret lights a shield before its target and leaves one behind it dark", () => {
  for (const z of [550, 520]) {
    const r = range("core:turret_auto"), sight = new FieldSight();
    sight.table = new Fields(4, 4);
    sight.table.add(512, 1, z, 4, 7, RULE_TEAM, FIELD_STOP_IN, -100);
    r.shots.fieldsSeen = sight;
    told(r.session, 0, r.refs, OWN);
    const lines = linesOf(r.shots);
    for (let k = 0; k < 30 && !lines.count; k++) r.frame();
    expect(lines.ring[0]!.surface).toBe(z < 530 ? STRIKE_SHELL : SURFACE_BODY);
    expect(sight.struck).toBe(z < 530 ? 1 : 0);
  }
});

test("a turret's bullet flashes on its drawn head along the barrel, and a heavy's shot is one larger line", () => {
  const thick: number[] = [];
  for (const [kind, flash] of [["core:turret_auto", 0.2 * 1.5], ["core:turret_heavy", 0.2 * 1.5 * 2]] as const) {
    const r = range(kind), source = { kind: SOURCE_MOUNT, id: r.refs[0]!, own: false, ammo: ROUND, x: 0, y: 0, z: 0 };
    r.late.log = [];
    told(r.session, 0, r.refs, OWN);
    let now = 0, line: MountLine | undefined;
    for (let k = 0; k < 120 && !line; k++) {
      now = r.frame();
      const lines = linesOf(r.shots);
      line = lines.ring.slice(0, lines.count).find((l) => l.born === now);
    }
    expect(line).toBeDefined();
    // One line a shot, though a heavy's spends four rounds.
    expect(r.late.log.length / 2).toBe(linesOf(r.shots).count);
    expect([line!.ref, line!.ammo]).toEqual([r.refs[0]!, ROUND]);
    expect(line!.long / flash).toBeGreaterThanOrEqual(0.8);
    expect(line!.long / flash).toBeLessThanOrEqual(1.25);
    thick.push(line!.thick);
    const muzzle = [0, 0, 0], axis = [0, 0, 0];
    expect(r.late.firedFrom(source, HELD_MUZZLE, muzzle, axis)).toBe(true);
    const lit = r.draw(now).find((c) => c[0] === FLASH)!;
    close(lit.slice(1, 4), muzzle);
    close(lit.slice(4, 7), axis);
    expect([lit[7], lit[8], lit[9]]).toEqual([line!.long, line!.wide, line!.roll]);
    // A frame on, the head has come forward out of its kick and the flash with it, shrinking.
    now = r.frame();
    r.late.firedFrom(source, HELD_MUZZLE, muzzle, axis);
    const later = r.draw(now).find((c) => c[0] === FLASH)!;
    close(later.slice(1, 4), muzzle);
    expect(Math.hypot(later[1]! - line!.x, later[2]! - line!.y, later[3]! - line!.z)).toBeGreaterThan(0.001);
    expect(later[7]!).toBeLessThan(line!.long);
  }
  expect(thick[1]! / thick[0]!).toBeCloseTo(1.6, 6);
});

test("a turret's streak crosses its line and ends, and its strike is told once as its head arrives", () => {
  const r = range("core:turret_auto"), strikes: number[][] = [];
  r.shots.onStrike = (x, y, z, nx, ny, nz, surface, ref, ammo, atMs) => void strikes.push([x, y, z, nx, ny, nz, surface, ref, ammo, atMs]);
  told(r.session, 0, r.refs, OWN);
  let now = 0, line: MountLine | undefined;
  for (let k = 0; k < 120 && !line; k++) {
    now = r.frame();
    const lines = linesOf(r.shots);
    line = lines.ring.slice(0, lines.count).find((l) => l.born === now);
  }
  const { x, y, z, dx, dy, dz, length, born } = line!;
  const heads: number[] = [], span = [0, 0];
  for (; streak(length, now - born, span); now = r.frame()) {
    const drawn = r.draw(now).find((c) => c[0] === TRACER && Math.abs((c[1]! - x) * dz - (c[3]! - z) * dx) < 1e-3)!;
    heads.push(Math.hypot(drawn[1]! - x, drawn[2]! - y, drawn[3]! - z) + drawn[7]!);
  }
  // Its head goes out to within a frame of the line's end, never past it, and it is gone in a few frames.
  for (let k = 1; k < heads.length; k++) expect(heads[k]!).toBeGreaterThan(heads[k - 1]!);
  expect(heads[heads.length - 1]!).toBeGreaterThan(length * (1 - 1000 / 60 / crossMs(length)));
  expect(heads[heads.length - 1]!).toBeLessThanOrEqual(length + 1e-6);
  expect(heads.length).toBeLessThan(6);
  const mine = strikes.filter((s) => s[9] === born + crossMs(length));
  expect(mine.length).toBe(1);
  const [sx, sy, sz, nx, ny, nz, surface, ref, ammo] = mine[0]!;
  close([sx!, sy!, sz!], [x + dx * length, y + dy * length, z + dz * length], 6);
  close([nx!, ny!, nz!], [-dx, -dy, -dz], 6);
  expect([surface, ref, ammo]).toEqual([SURFACE_BODY, handleIndex(OWN), ROUND]);
});

test("a Tek lens charges toward each bolt after the first, peaks as it leaves, and fades when none comes", () => {
  const r = range("core:turret_tek"), source = { kind: SOURCE_MOUNT, id: r.refs[0]!, own: false, ammo: 0, x: 0, y: 0, z: 0 };
  // A bolt each 30 ticks from tick 100; the target is not drawn, so the head rests.
  r.frame(99);
  told(r.session, 100, r.refs, 77);
  const charge = (clock: number): number => (r.frame(clock), r.late.mounts.get(r.refs[0]!)?.charge ?? 0);
  // None before the first bolt, nor over most of its period.
  for (const clock of [99.5, 100, 105, 111.9]) expect(charge(clock)).toBe(0);
  let last = 0;
  for (let clock = 112.5; clock <= 130; clock += 0.5) {
    const c = charge(clock);
    expect(c).toBeCloseTo(1 - (130 - clock) / CHARGE_TICKS, 6);
    expect(c).toBeGreaterThan(last);
    last = c;
  }
  expect(last).toBe(1);
  // Drawn as the bolt's own flash on the lens, never wider than the lens.
  const muzzle = [0, 0, 0], axis = [0, 0, 0];
  r.late.firedFrom(source, HELD_MUZZLE, muzzle, axis);
  const glow = r.draw(0).find((c) => c[0] === GLOW)!;
  expect([glow[7], glow[8]]).toEqual([CHARGE_MOST, CHARGE_MOST]);
  close(glow.slice(1, 4), muzzle.map((v, k) => v - axis[k]! * CHARGE_MOST * 0.5));
  // Gone as it leaves, and gathering again for the next.
  expect(charge(130.5)).toBe(0);
  expect(r.draw(0).some((c) => c[0] === GLOW)).toBe(false);
  expect(charge(154)).toBeCloseTo(1 - 6 / CHARGE_TICKS, 6);
  // The row goes idle before the next bolt: its charge fades over a fifth of a second.
  told(r.session, 154, r.refs, 0, MOUNT_IDLE);
  const fading: number[] = [];
  for (let k = 0; k < 15; k++) fading.push(charge(154.5 + k * 0.5));
  for (let k = 1; k < fading.length; k++) expect(fading[k]!).toBeLessThanOrEqual(fading[k - 1]!);
  expect(fading[0]!).toBeGreaterThan(0.5);
  expect(fading[fading.length - 1]!).toBe(0);
});

test("frames of a hundred Tek lenses charging make nothing new", () => {
  const r = range("core:turret_tek", 100);
  r.frame(99);
  told(r.session, 100, r.refs, 77);
  let lit = 0;
  const frame = (k: number): void => {
    const now = r.frame(100 + k / 2);
    lit += r.draw(now).length;
  };
  for (let k = 0; k < 200; k++) frame(k);
  Bun.gc(true);
  const before = heapStats().objectCount;
  for (let k = 200; k < 500; k++) frame(k);
  Bun.gc(true);
  expect(heapStats().objectCount - before).toBeLessThan(40);
  expect(lit).toBeGreaterThan(100 * 100);
});
