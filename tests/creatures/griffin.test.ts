// The griffin on the ground (planning/workstreams/griffin.md): ARK's numbers, spawned by an admin, with no wild spawn
// and no saddle, ridden bareback by seats of its own on its rig's sockets. Its flight is griffin-flight.test.ts, its
// attacks griffin-combat.test.ts.

import { expect } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import { GRIFFIN_RUN, GRIFFIN_WALK } from "../../content/creatures/griffin.ts";
import { SPAWNS } from "../../content/spawns.ts";
import { Pose, sampleClip } from "../../shared/anim/clip.ts";
import { CreatureAnim, creaturePose, idleOf } from "../../shared/anim/creature.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { SEAT_DROP, mountSeats } from "../../shared/anim/seat.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { BTN_SPRINT } from "../../shared/sim/character.ts";
import { GEAR_WORN } from "../../shared/sim/entities.ts";
import { posed, rig, socketAt } from "../fixtures/griffin.ts";
import { test } from "../fixtures/needs-art.ts";
import { coreRegistry } from "../fixtures/world.ts";
import { camp, find, id, pilot, pos, ride, survivor, tame, until } from "../kit/kit.ts";

const reg = coreRegistry();
const kind = id("griffin");

test("it walks and gallops at ARK's speeds, with no saddle, egg or wild spawn", () => {
  const def = reg.defs[kind]!;
  if (def.type !== "species") throw new Error("core:griffin is not a species");
  expect([def.walkSpeed, def.walkSpeed * def.sprintMul, def.breeds]).toEqual([GRIFFIN_WALK, GRIFFIN_RUN, undefined]);
  expect(reg.defs.some((d) => d?.type === "item" && d.saddle?.fits === "core:griffin")).toBe(false);
  expect(JSON.stringify(SPAWNS).includes("core:griffin")).toBe(false);
  // Its bite is the length of its clip, and lands inside it.
  expect([rig.clips.get("attack")!.frames - 1, def.bite!.lands! < def.bite!.ticks!]).toEqual([def.bite!.ticks!, true]);
});

test("each seat's anchor is where its socket is on the standing griffin", () => {
  const seats = mountSeats(reg, kind, 0)!;
  expect(seats.map((s) => [s.id, s.socket, s.driver === true])).toEqual([["rider", "seat", true], ["passenger", "seat_2", false]]);
  posed("idle", 0);
  for (const seat of seats) {
    const at = socketAt(seat.socket!);
    expect(Math.hypot(at[0] - seat.anchor[0], at[1] - seat.anchor[1], at[2] - seat.anchor[2])).toBeLessThan(0.03);
  }
  // The rider's hands, knees and feet go to sockets it has.
  const rider = seats[0]!.rider!;
  for (const name of [...rider.hands, ...rider.feet, ...rider.knees!, "mouth", "head", "carry", "fore_sole_l", "hind_sole_r"]) expect([name, rig.sockets.has(name)]).toEqual([name, true]);
});

test("with a rider on it, it plays none of the idles that would trouble one", () => {
  const anim = new CreatureAnim(rig, reg.runAt[kind]!, 3, reg.groundActions[kind]);
  const bare = reg.groundActions[kind]!.soar!.bare!;
  // The preens bring its beak to the wing by a rider's leg, and the scent tips its riders forward.
  expect([...bare].sort()).toEqual(["idle_preen_l", "idle_preen_r", "idle_scent"]);
  const st = new AnimState(), alone = new Pose(rig.bones), ridden = new Pose(rig.bones), plain = new Pose(rig.bones);
  const same = (a: Pose, b: Pose): boolean => a.rot.every((v, k) => Math.abs(v - b.rot[k]!) < 1e-6);
  let kept = 0, left = 0;
  // Every turn of its idle over an hour, 40 ticks into the turn, where an idle that plays is well under way.
  for (let turn = 0; turn < (3600 * TICK_RATE) / anim.slot; turn++) {
    const tick = turn * anim.slot + 40, which = idleOf(anim, 0, tick);
    st.ridden = false;
    creaturePose(anim, st, tick, alone);
    st.ridden = true;
    creaturePose(anim, st, tick, ridden);
    sampleClip(anim.idle!, tick, plain);
    const troubles = which >= 0 && bare.some((name) => rig.clips.get(name) === anim.idles[which]);
    // One that troubles a rider gives way to its plain idle; any other plays as it would with nobody on it.
    if (troubles) expect([turn, same(ridden, plain), same(alone, plain)]).toEqual([turn, true, false]);
    else expect([turn, same(ridden, alone)]).toEqual([turn, true]);
    if (troubles) left++;
    else if (which >= 0) kept++;
  }
  expect([left > 5, kept > 5]).toEqual([true, true]);
});

test("an admin spawns one, and it walks", () => {
  const { h, ada, at } = camp();
  expect(h.say(ada, "spawn griffin")[0]).toBe("spawned core:griffin level 1");
  const wild = find(h, "griffin");
  const from = pos(h, wild.e);
  expect([wild.rec.team, Math.abs(from.y - at.y) < 0.5]).toEqual([0, true]);
  // It hunts: it comes for her on its own feet.
  const gone = (): number => Math.hypot(pos(h, wild.e).x - from.x, pos(h, wild.e).z - from.z);
  expect(until(h, () => gone() > 2, 20)).toBe(true);
  h.host.shutdown();
});

/** Metres a second a mount covers with its rider's keys held for two seconds, once it is up to speed. */
function pace(h: ReturnType<typeof camp>["h"], s: ClientSession, e: number, buttons: number): number {
  const p = pilot(h, s);
  p.yaw = 0;
  p.pitch = 0;
  p.moveZ = 1;
  p.buttons |= buttons;
  h.run(1500);
  const from = pos(h, e), ticks = 2 * TICK_RATE;
  h.run(2000);
  const went = Math.hypot(pos(h, e).x - from.x, pos(h, e).z - from.z);
  p.moveZ = 0;
  p.buttons &= ~buttons;
  h.run(500);
  return went / (ticks / TICK_RATE);
}

test("a tribe rides a tamed griffin bareback at a walk and a gallop, two up", () => {
  const { h, ada, me } = camp({ tribe: "Riders" });
  const ents = h.world.ents, riding = h.host.riding;
  const mine = tame(h, ada, "griffin");
  expect([mine.rec.team, mine.rec.saddle, ents.gears.get(mine.e)?.[GEAR_WORN] ?? 0]).toEqual([me.team, 0, 0]);
  const bob = survivor(h, "bob", { at: { x: pos(h, mine.e).x - 3, z: pos(h, mine.e).z - 1 }, tribe: "Riders" });
  ride(h, ada, mine.e);
  ride(h, bob, mine.e);
  expect([ada.driving, ents.seatSlot[h.ent(ada)], ents.seatSlot[h.ent(bob)], bob.driving, riding.riders(mine.e).length]).toEqual([mine.e, 1, 2, -1, 2]);
  // The rider sits in the ruff, a seat's drop under its anchor, and the passenger lower and behind.
  h.run(500);
  const up = (s: ClientSession): number => ents.y[h.ent(s)]! - ents.y[mine.e]!;
  const [front, back] = mountSeats(reg, kind, 0)!.map((seat) => seat.anchor[1] - SEAT_DROP) as [number, number];
  expect([Math.abs(up(ada) - front) < 0.3, Math.abs(up(bob) - back) < 0.3, up(bob) < up(ada)]).toEqual([true, true, true]);
  // A tame's speed stat starts above a wild one's, so its paces are at least the species'.
  const walked = pace(h, ada, mine.e, 0), ran = pace(h, ada, mine.e, BTN_SPRINT);
  expect([walked > GRIFFIN_WALK * 0.9 && walked < GRIFFIN_WALK * 1.5, ran > GRIFFIN_RUN * 0.9 && ran < GRIFFIN_RUN * 1.5, ada.stats.corrections]).toEqual([true, true, 0]);
  h.host.shutdown();
});
