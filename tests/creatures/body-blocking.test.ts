// Controlled movement meets only a visible, independently standing adult. Followers/AI keep ordinary movement.
import { expect, test } from "bun:test";
import { GOAL_WALK } from "../../server/behavior.ts";
import { frozenPack } from "../fixtures/pack.ts";
import { CMD_OPEN, CMD_ORDER, ORDER_RETRACT, RESULT_OK } from "../../shared/net/protocol.ts";
import { DECK_BED, DECK_FLOOR, DECK_TOP } from "../../shared/grayzer.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { suitUp } from "../fixtures/led-suit.ts";
import { Blockers, pushOut } from "../../shared/sim/blockers.ts";
import { BTN_PRONE } from "../../shared/sim/character.ts";
import { Rng } from "../../shared/rng.ts";
import { capsuleFree } from "../../shared/world/collide.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { Harness } from "../fixtures/net.ts";
import { flatMap } from "../fixtures/map.ts";

function yard(rtt = 0, pve = false) {
  const pack = frozenPack();
  const h = new Harness({}, 7, 60, { dev: true, clips: pack.clips, rigs: pack.header.rigs, wild: false, map: writeMap(flatMap(4)) });
  h.host.setSetting("serverPVE", String(pve));
  const s = h.join("rider", { latencyMs: rtt / 2, jitterMs: rtt ? 5 : 0 }); h.run(1600);
  const c = h.client(s)!, a = h.world.ents, owner = h.host.records.byPid.get(c.pid)!;
  const place = (e: number, x: number, z: number): void => { a.vx[e] = a.vy[e] = a.vz[e] = 0; a.setPosition(e, x, 0, z); h.world.history.discontinuity(e); };
  const creature = (name: string, x: number, z: number, team = 0): number => {
    const e = h.host.spawnCreature(`core:${name}`, x, z, 1), rec = h.host.records.byPid.get(a.pid[e]!)!;
    rec.team = team; rec.saddle = h.reg.index.get(`core:saddle_${name}`) ?? 0; a.yaw[e] = 0;
    h.host.refreshBody(rec); h.host.creatures.claimed(e); h.host.creatures.mind.stay(e, 0xffffffff); return e;
  };
  place(c.ent, 100, 100); h.run(300);
  const tick = (move: number, yaw = 0): void => { c.inputs.set(h.world.tick + 1, 0, move, yaw, 0, 0); h.server.tick(); };
  return { h, s, c, a, owner, place, creature, tick };
}
function position(h: Harness, e: number): number[] { const a = h.world.ents; return [a.x[e]!, a.y[e]!, a.z[e]!, a.vx[e]!, a.vy[e]!, a.vz[e]!]; }
function barrier(h: Harness, z = 110): void {
  const wall = h.reg.index.get("core:wall_stone")!, door = h.reg.index.get("core:doorframe_stone")!;
  h.world.structs.add(door, 100, 1.5, z, 0, 99, 10000);
  for (let k = 1; k <= 6; k++) for (const sign of [-1, 1]) h.world.structs.add(wall, 100 + sign * 3 * k, 1.5, z, 0, 99, 10000);
}

test("a wild dodo in a doorway and a ring of hostile bodies the walker starts inside allow escape without crossing walls", () => {
  for (const door of [true, false]) {
    const { h, c, a, creature, tick } = yard();
    try {
      const blockers: number[] = [];
      if (door) { barrier(h, 103); blockers.push(creature("dodo", 100, 103)); }
      else for (let i = 0; i < 4; i++) blockers.push(creature("raptor", 100 + Math.sin(i * Math.PI / 2) * 1.2, 100 + Math.cos(i * Math.PI / 2) * 1.2));
      h.run(350); const fixed = blockers.map(e => position(h, e)), p = h.reg.move[a.kind[c.ent]!]!;
      for (let i = 0; i < 100; i++) { tick(127); expect(capsuleFree(h.world, a.x[c.ent]!, a.y[c.ent]!, a.z[c.ent]!, p.radius, p.height)).toBe(true); }
      // Out past the door, and the bodies it pressed through gave way a little, as the walker gave way to them.
      expect(a.z[c.ent]!).toBeGreaterThan(110);
      blockers.forEach((e, i) => expect(Math.hypot(a.x[e]! - fixed[i]![0]!, a.z[e]! - fixed[i]![2]!)).toBeLessThan(1.5));
    } finally { h.host.shutdown(); }
  }
});

test("eight following raptors get through a normal door", () => {
  for (const clustered of [false, true]) {
    const { h, c, a, owner, creature, tick } = yard();
    try {
      barrier(h); const rng = new Rng(109), followers: number[] = [];
      for (let i = 0; i < 8; i++) {
        const e = creature("raptor", clustered ? 97 + rng.float() * 6 : 100 + (rng.float() - .5) * .6, clustered ? 91 + rng.float() * 6 : 97 - i * 2, owner.team);
        h.host.creatures.mind.follow(e, c.ent); followers.push(e);
      }
      for (let i = 0; i < 600; i++) tick(a.z[c.ent]! < 125 ? 127 : 0);
      expect(followers.every(e => a.z[e]! > 111)).toBe(true);
    } finally { h.host.shutdown(); }
  }
});

test("an owner can clear a blocked alley by sending their raptors ahead", () => {
  for (const stay of [false, true]) {
    const { h, c, a, owner, creature, place, tick } = yard();
    try {
      place(c.ent, 100, 96); const wall = h.reg.index.get("core:wall_stone")!;
      for (const z of [101.5, 104.5, 107.5, 110.5]) for (const x of [98.9, 101.1]) h.world.structs.add(wall, x, 1.5, z, 16384, 99, 10000);
      h.world.structs.add(wall, 100, 1.5, 112.1, 0, 99, 10000);
      const followers = [creature("raptor", 100, 93, owner.team), creature("raptor", 100.2, 90, owner.team)];
      for (const e of followers) h.host.creatures.mind.follow(e, c.ent);
      for (let i = 0; i < 450; i++) tick(a.z[c.ent]! < 111 ? 127 : 0);
      if (stay) for (const e of followers) h.host.creatures.mind.follow(e, -1);
      for (let i = 0; i < 60; i++) tick(127, 32768);
      expect(a.z[c.ent]!).toBeGreaterThan(100);
      for (const e of followers) {
        expect(a.z[c.ent]!).toBeGreaterThan(a.z[e]!);
        h.host.creatures.mind.follow(e, -1);
        h.host.creatures.mind.goTo(e, 100, 87, GOAL_WALK);
      }
      for (let i = 0; i < 150; i++) tick(127, 32768);
      expect(a.z[c.ent]!).toBeLessThan(100);
    } finally { h.host.shutdown(); }
  }
});

/** The least distance from the walker's middle to the stadium of body `j`, less both radii: below 0 it is inside. */
function gap(h: Harness, walker: number, j: number): number {
  const a = h.world.ents, reg = h.reg, k = a.kind[j]!;
  // As the snapshot rounds it, as the walker meets it.
  const yaw = ((a.yaw[j]! >>> 6) / 1024) * Math.PI * 2, fx = Math.sin(yaw), fz = Math.cos(yaw);
  const r = reg.footRadius[k]!;
  let s0 = reg.footBack[k]! + r, s1 = reg.footFront[k]! - r;
  if (s0 > s1) s0 = s1 = (s0 + s1) / 2;
  const ax = a.x[j]! + fx * s0, az = a.z[j]! + fz * s0, sx = fx * (s1 - s0), sz = fz * (s1 - s0);
  const ss = sx * sx + sz * sz, x = a.x[walker]!, z = a.z[walker]!;
  const t = ss > 0 ? Math.min(1, Math.max(0, ((x - ax) * sx + (z - az) * sz) / ss)) : 0;
  return Math.hypot(x - (ax + sx * t), z - (az + sz * t)) - r - reg.footRadius[a.kind[walker]!]!;
}

test("a survivor walking into a standing rex, raptor or trike stops at its body, from the side or the head, predicted with no correction", () => {
  for (const [name, yaw] of [["rex", 0], ["rex", 16384], ["raptor", 16384], ["trike", 8192]] as const) {
    const { h, s, c, a, creature, place } = yard(150);
    try {
      const e = creature(name, 100, 106);
      a.yaw[e] = yaw;
      a.pose(e);
      place(c.ent, 100, 96);
      h.run(600);
      const before = s.stats.corrections;
      const p = h.pilots[0]!;
      p.moveZ = 127;
      let least = Infinity;
      const facing = a.yaw[e]!;
      let turned = false;
      h.run(6000, () => {
        least = Math.min(least, gap(h, c.ent, e));
        if (a.yaw[e] !== facing) turned = true;
      });
      p.moveZ = 0;
      h.run(400);
      // Never more than a skin inside it: it stops at its body, or slides round it as along a wall, never through it. The
      // walker meets it as its client's snapshot showed it, so a body turning meanwhile is a few centimetres from there.
      expect(least).toBeGreaterThan(turned ? -0.25 : -0.02);
      if (a.z[c.ent]! > a.z[e]!) expect(Math.abs(a.x[c.ent]! - a.x[e]!)).toBeGreaterThan(h.reg.footRadius[a.kind[e]!]!);
      expect(s.stats.corrections - before).toBe(0);
    } finally { h.host.shutdown(); }
  }
});

for (const name of ["ankylo", "raptor", "rex", "tek_trike", "direbear"]) {
  test(`an allied ${name} blocks its owner at the flank with latency`, () => {
    const { h, s, c, a, owner, creature } = yard(150);
    try {
      const e = creature(name, 100, 105, owner.team);
      h.host.creatures.mind.face(e, 110, 105);
      a.yaw[e] = 16384;
      a.pose(e);
      h.run(600);
      const before = s.stats.corrections;
      h.pilots[0]!.moveZ = 127;
      h.run(2400);
      expect(gap(h, c.ent, e)).toBeCloseTo(0, 1);
      expect(a.z[c.ent]).toBeLessThan(a.z[e]!);
      expect(s.stats.corrections).toBe(before);
    } finally { h.host.shutdown(); }
  });
}

test("a survivor can walk under Brachio and Grayzer but stops at each leg", () => {
  const { h, c, a } = yard();
  try {
    const me = a.kind[c.ent]!, height = h.reg.bodyHeight[me]!;
    for (const [name, side, fore, hind] of [["brachio", 1, 1.6, -2], ["grayzer", 3, 6.5, -6.7]] as const) {
      const kind = h.reg.index.get("core:" + name)!, bl = new Blockers();
      bl.add(h.reg, 1, kind, 0, 0, 0, 0, false, me, 8, 0, 0, 0);
      for (const x of [-side, 0, side]) {
        expect(pushOut(bl, me, x, 0, 0, 0, height, 0)).toBe(false);
        for (const z of [fore, hind]) expect(pushOut(bl, me, x, 0, z, 0, height, 0)).toBe(x !== 0);
      }
      expect(pushOut(bl, me, 0, h.reg.bellyHeight[kind]! - height + .1, 0, 0, height, 0)).toBe(true);
    }
  } finally { h.host.shutdown(); }
});

test("the Tek Anky cannot drive through a lighter allied crawler", () => {
  const { h, c, a, owner, creature, tick } = yard();
  try {
    const tank = creature("tek_anky", 100, 102, owner.team);
    const arthro = creature("arthropluera", 100, 110, owner.team);
    expect(h.host.riding.mount(c, tank)).toBe(RESULT_OK);
    for (let i = 0; i < 350; i++) tick(127);
    expect(a.z[tank]).toBeGreaterThan(103);
    expect(a.z[arthro]).toBeCloseTo(110, 1);
    const nose = a.z[tank]! + 3.34, tail = a.z[arthro]! - (2.5 - .54);
    expect(nose).toBeLessThan(tail);
    expect(Math.hypot(tail - nose, a.x[tank]! - a.x[arthro]!)).toBeCloseTo(.66 + .54, 1);
  } finally { h.host.shutdown(); }
});

test("a Tek survivor lands and walks on a bare Grayzer at 150 ms latency", () => {
  const { h, s, c, a, owner, creature } = yard(150);
  try {
    suitUp(h, s);
    const e = creature("grayzer", 100, 100, owner.team);
    a.yaw[e] = 16384;
    h.host.creatures.mind.face(e, 105, 100);
    a.pose(e);
    a.setPosition(c.ent, 90, 22, 100);
    a.flags[c.ent] &= ~F_GROUNDED;
    a.vy[c.ent] = -4;
    h.world.history.discontinuity(c.ent);
    h.run(500);
    const before = s.stats.corrections;
    h.run(1250);
    expect(a.y[c.ent]).toBeCloseTo(a.y[e]! + DECK_BED, 2);
    expect(a.flags[c.ent]! & F_GROUNDED).toBe(F_GROUNDED);
    const p = h.pilots[0]!;
    p.yaw = Math.PI / 2;
    p.moveZ = 127;
    h.run(750);
    p.moveZ = 0;
    h.run(450);
    expect(a.x[c.ent]).toBeGreaterThan(92);
    expect(s.own.y).toBeCloseTo(a.y[e]! + DECK_BED, 2);
    expect(s.stats.corrections - before).toBe(0);
    expect(h.world.structs.frames.carried.size).toBe(0);
    a.setPosition(e, 147, 0, 100);
    h.world.history.discontinuity(e);
    h.run(80);
    expect(a.flags[c.ent]! & F_GROUNDED).toBe(0);
    h.run(1200);
    expect(a.y[c.ent]).toBeCloseTo(0, 2);
    expect(s.own.y).toBeCloseTo(0, 2);
  } finally { h.host.shutdown(); }
});

test("a survivor can fly down to the stock deck and switch to walking", () => {
  const { h, s, c, a, owner, creature } = yard();
  try {
    const e = creature("grayzer", 100, 100, owner.team);
    h.host.creatures.mind.face(e, 100, 105);
    h.say(s, "enablecheats");
    expect(h.say(s, "fly")).toEqual(["flying"]);
    a.setPosition(c.ent, 102, DECK_BED + 4, 96);
    h.world.history.discontinuity(c.ent);
    const p = h.pilots[0]!;
    p.pitch = -Math.PI / 2;
    p.moveZ = 127;
    h.run(800);
    p.moveZ = 0;
    h.run(150);
    expect(a.y[c.ent]).toBeCloseTo(DECK_BED, 2);
    expect(s.own.y).toBeCloseTo(DECK_BED, 2);
    expect(h.say(s, "walk")).toEqual(["flying off"]);
    h.run(350);
    expect(a.flags[c.ent]! & F_GROUNDED).toBe(F_GROUNDED);
    expect(a.y[c.ent]).toBeCloseTo(DECK_BED, 2);
  } finally { h.host.shutdown(); }
});

test("a slab sits above the free deck, which ends at its edge", () => {
  const { h, c, a, owner, creature, tick } = yard();
  try {
    const e = creature("grayzer", 100, 100, owner.team);
    h.host.creatures.mind.face(e, 100, 105);
    const kind = h.reg.index.get(DECK_FLOOR)!;
    const ref = h.world.structs.add(kind, 100, DECK_TOP - h.reg.halfY[kind]!, 90, 0, owner.team, h.reg.maxHp[kind]!);
    a.setPosition(c.ent, 100, DECK_TOP, 90);
    tick(0);
    expect(a.y[c.ent]).toBeCloseTo(DECK_TOP, 2);
    h.world.structs.remove(ref);
    for (let i = 0; i < 10; i++) tick(0);
    expect(a.y[c.ent]).toBeCloseTo(DECK_BED, 2);
    for (let i = 0; i < 30; i++) tick(127, 32768);
    expect(a.z[c.ent]).toBeLessThan(88);
    expect(a.y[c.ent]).toBeLessThan(DECK_BED);
    a.setPosition(c.ent, 100, DECK_BED - .2, 90);
    a.vy[c.ent] = 0;
    tick(0);
    expect(a.y[c.ent]).toBeLessThan(DECK_BED - .2);
  } finally { h.host.shutdown(); }
});

test("a tame Carbonemys blocks its owner's walk at the raised neck", () => {
  const { h, s, c, a, owner, creature, place } = yard(100);
  try {
    const e = creature("carbonemys", 100, 100, owner.team);
    h.host.creatures.mind.face(e, 100, 105);
    place(c.ent, 96, 101.82);
    h.run(600);
    const before = s.stats.corrections, p = h.pilots[0]!;
    p.moveX = -127;
    h.run(1800);
    expect(a.x[c.ent]!).toBeCloseTo(100 - h.reg.footRadius[a.kind[c.ent]!]! - .29, 1);
    expect(a.z[c.ent]!).toBeCloseTo(101.82, 1);
    expect(s.stats.corrections).toBe(before);

    p.buttons = BTN_PRONE;
    h.run(2100);
    expect(a.x[c.ent]!).toBeGreaterThan(100.7);
    expect(s.stats.corrections).toBe(before);
  } finally { h.host.shutdown(); }
});

test("a survivor crawling under the beak stops at the front of the shell", () => {
  const { h, s, c, a, owner, creature, place } = yard(100);
  try {
    const e = creature("carbonemys", 100, 100, owner.team);
    h.host.creatures.mind.face(e, 100, 105);
    place(c.ent, 100, 103);
    h.run(600);
    const before = s.stats.corrections, p = h.pilots[0]!;
    p.buttons = BTN_PRONE;
    p.moveZ = -127;
    h.run(4000);
    expect(a.z[c.ent]!).toBeCloseTo(101.36 + h.reg.footRadius[a.kind[c.ent]!]!, 1);
    expect(s.stats.corrections).toBe(before);
  } finally { h.host.shutdown(); }
});

test("a closing Carbonemys clears the neck but keeps its shell solid", () => {
  const { h, s, c, a, owner, creature, place } = yard(100);
  try {
    const e = creature("carbonemys", 100, 100, owner.team);
    h.host.creatures.mind.face(e, 100, 105);
    place(c.ent, 100, 104.3);
    h.run(600);
    const before = s.stats.corrections, p = h.pilots[0]!;
    p.moveZ = -127;
    h.run(1500);
    const beak = a.z[c.ent]!;
    expect(beak).toBeCloseTo(102.25 + h.reg.footRadius[a.kind[c.ent]!]!, 1);
    let result = -1;
    s.onResult = (_seq, code) => { result = code; };
    s.command(CMD_OPEN, w => w.u32(e));
    h.run(200);
    expect(result).toBe(RESULT_OK);
    result = -1;
    s.command(CMD_ORDER, w => { w.u32(e); w.u8(ORDER_RETRACT); });
    h.run(500);
    expect(result).toBe(RESULT_OK);
    expect(a.z[c.ent]!).toBeGreaterThan(beak - .15);
    h.run(2400);
    expect(a.z[c.ent]!).toBeCloseTo(101.36 + h.reg.footRadius[a.kind[c.ent]!]!, 1);
    expect(s.stats.corrections).toBe(before);
  } finally { h.host.shutdown(); }
});

test("the client and the server gather bodies within the same reach", () => {
  const { h, s } = yard();
  try {
    h.pilots[0]!.moveZ = 127;
    h.run(200);
    const reach = h.server.players.blocking["reach"];
    expect(reach).toBeGreaterThan(0);
    expect(s["blockReach"]).toBe(reach);
  } finally { h.host.shutdown(); }
});

test("survivors block survivors, but tribemates pass through each other, and a dodo blocks nobody", () => {
  for (const mates of [false, true]) {
    const { h, c, a, owner, place } = yard();
    try {
      const b = h.join("bo");
      h.run(1600);
      const cb = h.client(b)!;
      place(cb.ent, 100, 103);
      if (mates) h.host.records.byPid.get(cb.pid)!.team = owner.team || 77, owner.team = owner.team || 77, h.host.refreshBody(owner), h.host.refreshBody(h.host.records.byPid.get(cb.pid)!);
      h.run(500);
      const p = h.pilots[0]!;
      p.moveZ = 127;
      h.run(3000);
      p.moveZ = 0;
      h.run(300);
      if (mates) expect(a.z[c.ent]!).toBeGreaterThan(106);
      else {
        expect(a.z[c.ent]!).toBeLessThan(103);
        expect(gap(h, c.ent, cb.ent)).toBeGreaterThan(-0.02);
      }
    } finally { h.host.shutdown(); }
  }
  const { h, c, a, creature, place } = yard();
  try {
    creature("dodo", 100, 103);
    place(c.ent, 100, 96);
    h.run(300);
    h.pilots[0]!.moveZ = 127;
    h.run(3000);
    expect(a.z[c.ent]!).toBeGreaterThan(106);
  } finally { h.host.shutdown(); }
});

test("with SurvivorsBlock off, survivors of different tribes pass through one another, predicted with no correction", () => {
  const { h, s, c, a, place } = yard(100);
  try {
    h.host.setSetting("SurvivorsBlock", "false");
    const b = h.join("bo");
    h.run(1600);
    place(h.client(b)!.ent, 100, 103);
    h.run(500);
    expect(s.survivorsPass).toBe(true);
    const before = s.stats.corrections;
    h.pilots[0]!.moveZ = 127;
    h.run(3000);
    expect(a.z[c.ent]!).toBeGreaterThan(106);
    expect(s.stats.corrections - before).toBe(0);
  } finally { h.host.shutdown(); }
});

test("a body that turns from a wall into a tribemate while pressed against is met as each snapshot showed it, with no correction", () => {
  const { h, s, c, a, owner, place } = yard(150);
  try {
    const b = h.join("bo");
    h.run(1600);
    const cb = h.client(b)!, bo = h.host.records.byPid.get(cb.pid)!;
    place(cb.ent, 100, 103);
    h.run(600);
    const before = s.stats.corrections;
    h.pilots[0]!.moveZ = 127;
    h.run(1500);
    // Held at bo's body, then bo joins the walker's tribe mid-press and the walker goes on through.
    expect(a.z[c.ent]!).toBeLessThan(103);
    expect(h.host.tribes.create(owner, "Walkers")).toBe("");
    expect(h.host.tribes.invite(owner, bo, true)).toBe("");
    expect(h.host.tribes.accept(bo)).toBe("");
    h.run(2500);
    expect(a.z[c.ent]!).toBeGreaterThan(106);
    expect(s.stats.corrections - before).toBe(0);
  } finally { h.host.shutdown(); }
});

test("a young body turning beside a survivor is not pushed or held: only a grown body has its species' stadium", () => {
  const { h, c, a, creature, place } = yard();
  try {
    const e = creature("parasaur", 100, 104), rec = h.host.records.byPid.get(a.pid[e]!)!, mind = h.host.creatures.mind;
    rec.span = 100000; rec.grown = h.world.tick + 95000; a.setYoung(e, rec.span, rec.grown);
    // 1.9 m off and a sixth of a turn round: clear of a grown parasaur facing +Z, inside one turned to face it.
    const [sx, sz] = [100 + 1.9 * Math.sin(Math.PI / 3), 104 + 1.9 * Math.cos(Math.PI / 3)];
    place(c.ent, sx, sz); h.run(300);
    const at = [a.x[e], a.z[e]];
    mind.face(e, sx, sz); h.run(2000);
    expect([a.x[e], a.z[e], a.yaw[e]]).toEqual([...at, mind.look[e]]);
  } finally { h.host.shutdown(); }
});

test("a survivor walking into a parasaur that walks toward it is held off its body, predicted with no correction", () => {
  const { h, s, c, a, place } = yard(150);
  try {
    const e = h.host.spawnCreature("core:parasaur", 100, 112, 1);
    place(c.ent, 100, 96);
    h.run(600);
    const before = s.stats.corrections;
    let least = Infinity, moving = 0;
    h.pilots[0]!.moveZ = 127;
    h.run(5000, () => {
      // It walks on toward where the survivor came from, through where the survivor walks.
      h.host.creatures.mind.goTo(e, 100, 80, 1);
      if ((a.anim[e]! & 15) !== 0) moving++;
      least = Math.min(least, gap(h, c.ent, e));
    });
    expect(moving).toBeGreaterThan(30);
    // It is pushed out softly, so it may be a little inside as they meet, but never through.
    expect(least).toBeGreaterThan(-0.3);
    expect(s.stats.corrections - before).toBe(0);
  } finally { h.host.shutdown(); }
});

test("the club blocks a standing survivor while a prone one fits below", () => {
  const { h, c, a, owner, creature, place, tick } = yard();
  try {
    const e = creature("ankylo", 103, 105, owner.team);
    h.host.creatures.mind.face(e, 113, 105);
    a.yaw[e] = 16384;
    a.pose(e);
    h.run(600);
    for (let i = 0; i < 80; i++) tick(127);
    expect(a.z[c.ent]).toBeCloseTo(104.29, 1);
    place(c.ent, 100, 100);
    for (let i = 0; i < 220; i++) {
      c.inputs.set(h.world.tick + 1, 0, 127, 0, 0, BTN_PRONE);
      h.server.tick();
    }
    expect(a.z[c.ent]).toBeGreaterThan(106);
  } finally { h.host.shutdown(); }
});
