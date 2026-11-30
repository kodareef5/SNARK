import { expect, test } from "bun:test";
import { Pose, sampleClip } from "../../shared/anim/clip.ts";
import { CHAINS, EMOTE_NUMBER } from "../../shared/anim/emotes.ts";
import { B_HIPS, B_TOE_L, B_TOE_R, HUMAN } from "../../shared/anim/human.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { EMOTE_START_SHIFT } from "../../shared/anim/pose.ts";
import type { StructureDef } from "../../shared/content/defs.ts";
import { RESULT_BUSY, RESULT_OBSTRUCTED, RESULT_OK } from "../../shared/net/protocol.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { MF_ROOTED } from "../../shared/sim/character.ts";
import { STRUCT_REST, STRUCT_SIT } from "../../shared/world/upkeep.ts";
import { act, bedAt, builder, foundation, setDown } from "../fixtures/beds.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const id = (name: string): number => reg.index.get(`core:${name}`)!;

artTest("taking a sleeping bag releases its occupant without consuming the bag", () => {
  const made = builder(["ada"]);
  const { h, sessions: [ada], at } = made, e = h.ent(ada!);
  const ref = setDown(made, ada!, "piece_sleeping_bag", at.x - 1, at.z + 4).ref;
  expect(act(h, ada!, ref, STRUCT_REST)).toBe(RESULT_OK);
  h.run(6000);
  expect(h.host.emotes.playingOf(e)).toBe(EMOTE_NUMBER.get("rest_sleep")!);
  expect(h.world.structs.chunks[ref >>> 16]!.kind[ref & 65535]).toBe(id("sleeping_bag"));
  h.world.structs.remove(ref);
  h.run(300);
  expect(h.host.emotes.playingOf(e)).toBe(0);
  expect(h.world.ents.mflags[e]! & MF_ROOTED).toBe(0);
  h.host.shutdown();
});

artTest("the bunk holds a sleeper on its upper deck and leaves the ladder clear", () => {
  const made = builder(["ada"]);
  const { h, sessions: [ada], at } = made, e = h.ent(ada!);
  const ref = bedAt(made, ada!, "piece_bunk_bed", at.x, at.z + 6);
  const t = h.world.structs.chunks[ref >>> 16]!, i = ref & 65535;
  expect(act(h, ada!, ref, STRUCT_REST)).toBe(RESULT_OK);
  const ents = h.world.ents, def = h.reg.defs[id("bunk_bed")] as StructureDef;
  const deck = t.y[i]! + def.rest![1], base = t.y[i]! - def.half[1];
  const pose = new Pose(HUMAN.bones), solved = new Solved(HUMAN.bones);
  let climbs = 0, descends = 0, woke = false, worstToe = 0;
  let previous: { left: number; right: number; n: number } | undefined;
  for (let k = 0; k < 1100; k++) {
    const tick = h.world.tick;
    h.run(1);
    if (h.world.tick === tick) continue;
    const n = h.host.emotes.playingOf(e), up = n === EMOTE_NUMBER.get("bed_climb"), down = n === EMOTE_NUMBER.get("bed_descend");
    if (!woke && n === EMOTE_NUMBER.get("rest_sleep")) {
      expect(ents.y[e]!).toBeCloseTo(deck, 2);
      h.pilots[0]!.moveZ = 1;
      woke = true;
    }
    if (woke && !n) break;
    if (!up && !down) { previous = undefined; continue; }
    if (up) climbs++;
    else descends++;
    const y = ents.y[e]!;
    const f = (tick - (ents.emote[e]! >>> EMOTE_START_SHIFT)) & 65535;
    sampleClip(h.world.anim.emotes[n]!, f, pose);
    solve(HUMAN, pose, solved);
    const left = solved.pos[B_TOE_L * 3 + 1]!, right = solved.pos[B_TOE_R * 3 + 1]!;
    if (previous && previous.n === n && y > base + .35 && y < deck - .05) {
      const sign = up ? 1 : -1;
      const planted = sign * (previous.left - left) > sign * (previous.right - right) ? left : right;
      const rung = base + .26 + .0255 + .014;
      const relative = y + planted - rung, spacing = def.restLadder!.spacing;
      worstToe = Math.max(worstToe, Math.abs(relative - Math.round(relative / spacing) * spacing));
    }
    previous = { left, right, n };
  }
  h.pilots[0]!.moveZ = 0;
  expect(woke).toBe(true);
  expect(climbs).toBeGreaterThan(60);
  expect(descends).toBeGreaterThan(60);
  expect(worstToe).toBeLessThan(.05);
  expect(h.host.emotes.playingOf(e)).toBe(0);
  expect(ents.y[e]!).toBeCloseTo(base, 1);
  expect(ents.x[e]! - t.x[i]!).toBeGreaterThan(def.half[0]);
  h.host.shutdown();
});

artTest("all seated takes put the hips over the bed and reserve it until exit", () => {
  const made = builder(["ada"]);
  const { h, sessions: [ada], at } = made, e = h.ent(ada!);
  const ref = bedAt(made, ada!, "piece_bed", at.x, at.z + 6);
  const t = h.world.structs.chunks[ref >>> 16]!, slot = ref & 65535;
  const def = h.reg.defs[id("bed")] as StructureDef;
  expect(act(h, ada!, ref, STRUCT_SIT)).toBe(RESULT_OK);
  h.run(6000);
  const ents = h.world.ents;
  expect(CHAINS.edge.holds).toContain(h.host.emotes.playingOf(e));
  const pose = new Pose(HUMAN.bones), solved = new Solved(HUMAN.bones);
  for (const hold of CHAINS.edge.holds) {
    sampleClip(h.world.anim.emotes[hold]!, 0, pose);
    solve(HUMAN, pose, solved);
    const x = ents.x[e]! + solved.pos[B_HIPS * 3 + 2]!;
    const above = ents.y[e]! + solved.pos[B_HIPS * 3 + 1]! - (t.y[slot]! + def.rest![1]);
    expect(x - t.x[slot]!).toBeCloseTo(def.sitEdge!, 1);
    expect(above).toBeGreaterThan(.045);
    expect(above).toBeLessThan(.11);
  }
  const c = h.client(ada!)!;
  expect(h.host.beds.act(c, ref, STRUCT_REST, "")).toBe(RESULT_BUSY);
  h.pilots[0]!.moveZ = 1;
  h.run(140);
  h.pilots[0]!.moveZ = 0;
  h.run(3000);
  expect(h.host.emotes.playingOf(e)).toBe(0);
  expect(ents.flags[e]! & F_GROUNDED).toBeTruthy();
  h.host.shutdown();
});

test("a standing survivor walks across the mattress and down onto the floor", () => {
  const made = builder(["ada"]), { h, at } = made;
  const session = made.sessions[0]!;
  const ref = bedAt(made, session, "piece_bed", at.x, at.z + 6);
  const e = h.ent(session), t = h.world.structs.chunks[ref >>> 16]!, i = ref & 65535;
  const def = h.reg.defs[id("bed")] as StructureDef, y = t.y[i]! + def.rest![1];
  const ents = h.world.ents, x = t.x[i]!, z = t.z[i]!;
  ents.setPosition(e, x, y, z - .35);
  h.world.history.discontinuity(e);
  h.run(250);
  const pilot = h.pilots[0]!;
  pilot.yaw = 0;
  pilot.moveZ = 1;
  h.run(160);
  pilot.moveZ = 0;
  h.run(140);
  expect(ents.z[e]!).toBeGreaterThan(z - .2);
  expect(ents.y[e]!).toBeCloseTo(y, 2);
  expect(ents.flags[e]! & F_GROUNDED).toBeTruthy();
  pilot.yaw = Math.PI / 2;
  pilot.moveZ = 1;
  h.run(245);
  pilot.moveZ = 0;
  h.run(300);
  expect(ents.x[e]!).toBeGreaterThan(x + .75);
  expect(ents.y[e]!).toBeCloseTo(t.y[i]! - def.half[1], 1);
  expect(ents.flags[e]! & F_GROUNDED).toBeTruthy();
  h.host.shutdown();
});


artTest("a distant interaction walks to the bed and keeps each resting phase in place", () => {
  const made = builder(["ada"]), { h, at } = made, s = made.sessions[0]!, e = h.ent(s);
  const ref = bedAt(made, s, "piece_bed", at.x, at.z + 6);
  const t = h.world.structs.chunks[ref >>> 16]!, i = ref & 65535, ents = h.world.ents;
  const side = t.x[i]! + 2.25;
  for (const [action, family] of [[STRUCT_SIT, "edge"], [STRUCT_REST, "rest"]] as const) {
    h.say(s, `tp ${side} ${t.z[i]!}`, 250);
    const c = h.client(s)!, before = [ents.x[e]!, ents.y[e]!, ents.z[e]!];
    expect(h.host.beds.act(c, ref, action, "")).toBe(RESULT_OK);
    expect([ents.x[e], ents.y[e], ents.z[e]]).toEqual(before);
    const origins = new Map<number, readonly number[]>();
    let moved = false, leaving = false, longest = 0, slip = 0, last = before;
    for (let k = 0; k < 1000; k++) {
      const tick = h.world.tick;
      h.run(1);
      if (tick === h.world.tick) continue;
      const spot = [ents.x[e]!, ents.y[e]!, ents.z[e]!], n = h.host.emotes.playingOf(e);
      longest = Math.max(longest, Math.hypot(spot[0]! - last[0]!, spot[1]! - last[1]!, spot[2]! - last[2]!));
      last = spot;
      if (n === EMOTE_NUMBER.get("bed_walk")) moved = true;
      if (n === CHAINS[family].enter || n === CHAINS[family].exit) {
        const o = origins.get(n) ?? spot;
        origins.set(n, o);
        slip = Math.max(slip, Math.hypot(spot[0]! - o[0]!, spot[1]! - o[1]!, spot[2]! - o[2]!));
      }
      if (!leaving && CHAINS[family].holds.includes(n)) {
        h.pilots[0]!.moveZ = 1;
        leaving = true;
      }
      if (leaving && !n) break;
    }
    h.pilots[0]!.moveZ = 0;
    h.run(150);
    expect(moved).toBe(true);
    expect(origins.size).toBe(2);
    expect(slip).toBeLessThan(.005);
    expect(longest).toBeLessThan(.13);
    expect(ents.mflags[e]! & MF_ROOTED).toBe(0);
  }
  h.host.shutdown();
});

test("survivors build beside both beds and walk past the bunk ladder", () => {
  const made = builder(["ada"]), { h, at } = made, s = made.sessions[0]!, e = h.ent(s);
  const z = at.z + 6, x = at.x, floor = foundation(made, s, x, z);
  const bunk = setDown(made, s, "piece_bunk_bed", x - .55, z, floor);
  expect(bunk.code).toBe(RESULT_OK);
  expect(setDown(made, s, "piece_bed", x - .55, z, floor).code).toBe(RESULT_OBSTRUCTED);
  const t = h.world.structs.chunks[bunk.ref >>> 16]!, slot = bunk.ref & 65535;
  const ents = h.world.ents, pilot = h.pilots[0]!;
  const aisle = t.x[slot]! + 1.25;
  h.say(s, `tp ${aisle} ${z - 1.9}`, 250);
  pilot.yaw = 0;
  pilot.moveZ = 1;
  h.run(1200);
  pilot.moveZ = 0;
  expect(ents.z[e]!).toBeGreaterThan(z + 1);
  expect(Math.abs(ents.x[e]! - aisle)).toBeLessThan(.08);
  expect(setDown(made, s, "piece_bed", x + .85, z, floor).code).toBe(RESULT_OK);
  h.host.shutdown();
});


artTest("interrupting a climb reverses down the ladder and releases the bunk", () => {
  const made = builder(["ada"]), { h, at } = made, s = made.sessions[0]!, e = h.ent(s);
  const ref = bedAt(made, s, "piece_bunk_bed", at.x, at.z + 6);
  const t = h.world.structs.chunks[ref >>> 16]!, slot = ref & 65535, ents = h.world.ents;
  const base = t.y[slot]! - h.reg.halfY[id("bunk_bed")]!;
  expect(act(h, s, ref, STRUCT_REST)).toBe(RESULT_OK);
  let turned = false, descended = false;
  for (let i = 0; i < 900; i++) {
    h.run(1);
    const n = h.host.emotes.playingOf(e);
    if (!turned && n === EMOTE_NUMBER.get("bed_climb") && ents.y[e]! > base + 1) {
      h.pilots[0]!.moveZ = 1;
      turned = true;
    }
    if (n === EMOTE_NUMBER.get("bed_descend")) descended = true;
    if (descended && !n) break;
  }
  h.pilots[0]!.moveZ = 0;
  expect(descended).toBe(true);
  expect(ents.y[e]!).toBeCloseTo(base, 1);
  expect(ents.mflags[e]! & MF_ROOTED).toBe(0);
  expect(act(h, s, ref, STRUCT_REST)).toBe(RESULT_OK);
  h.host.shutdown();
});

artTest("a survivor stops when the route to the bed is blocked", () => {
  const made = builder(["ada"]), { h, at } = made, s = made.sessions[0]!, e = h.ent(s);
  const ref = bedAt(made, s, "piece_bed", at.x, at.z + 6);
  const t = h.world.structs.chunks[ref >>> 16]!, slot = ref & 65535, ents = h.world.ents;
  h.say(s, `tp ${t.x[slot]! + 2.3} ${t.z[slot]!}`, 200);
  expect(h.host.beds.act(h.client(s)!, ref, STRUCT_REST, "")).toBe(RESULT_OK);
  h.run(170);
  const wall = id("wall_wood"), barrier = t.x[slot]! + 1.6;
  h.world.structs.add(wall, barrier, t.y[slot]! + 1.3, t.z[slot]!, 16384, ents.team[e]!, 1000);
  h.run(1500);
  expect(h.host.emotes.playingOf(e)).toBe(0);
  expect(ents.x[e]!).toBeGreaterThan(barrier);
  expect(ents.mflags[e]! & MF_ROOTED).toBe(0);
  h.host.shutdown();
});
