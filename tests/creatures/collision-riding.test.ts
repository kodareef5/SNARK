import { expect, test } from "bun:test";
import { mountCameraHeight } from "../../client/core/mount-camera.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { Viewpoint } from "../../client/core/viewpoint.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { TICK_DT } from "../../shared/coords.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { Body, BTN_CROUCH, BTN_PRONE, BTN_ROLL, MODE_SWIM, MODE_WALK, breachLimb, stepOut, MF_OUT, STANCE_PRONE, STANCE_STAND, stepBody } from "../../shared/sim/character.ts";
import { groundUnder } from "../../shared/world/collide.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";
import { flatWorld } from "../fixtures/world.ts";


test("a low deck stops the ascent before the launch charge", () => {
  const w = flatWorld(), p = w.reg.tamedMove[w.kind("core:great_white_shark")]!, b = new Body();
  w.hf.seaLevel = 12;
  w.structs.add(w.kind("core:ceiling"), 60, 12.55, 60, 0, 0, 1);
  Object.assign(b, { x: 60, y: 10.15, z: 60, vy: 16, mode: MODE_SWIM, stamina: 280000, staminaMax: 280 });
  stepBody(w, b, 0, 0, 0, 16384, BTN_ROLL, p, TICK_DT);
  expect(stepOut.jumped).toBe(false);
  expect(b.mode).toBe(MODE_SWIM);
  expect(b.stamina).toBe(280000 - p.breach!.surgeCost);
});

test("a submerged deck can leave too little water for a shark to float", () => {
  const w = flatWorld(), p = w.reg.tamedMove[w.kind("core:great_white_shark")]!, b = new Body();
  const deck = w.kind("core:ceiling");
  w.hf.seaLevel = 12;
  const top = w.hf.seaLevel - p.swimDepth! + .05;
  w.structs.add(deck, 64, top - w.reg.halfY[deck]!, 64, 0, 0, 1);
  Object.assign(b, { x: 64, y: top, z: 64, mode: MODE_WALK, grounded: true });
  for (let i = 0; i < 12; i++) stepBody(w, b, 0, 0, 0, 0, 0, p, TICK_DT);
  expect(b.y).toBeCloseTo(top, 3);
  expect(b.mode).toBe(MODE_WALK);
  expect(b.grounded).toBe(true);
});

test("a pier at the waterline stops a descending nose before the water entry", () => {
  const w = flatWorld(), p = w.reg.tamedMove[w.kind("core:great_white_shark")]!, b = new Body();
  w.hf.seaLevel = 12;
  const pier = w.structs.add(w.kind("core:ceiling"), 64, 11.6, 68.16, 0, 0, 1);
  Object.assign(b, { x: 64, y: 10.588, z: 64.2, mode: MODE_WALK, vy: -9, vz: 14 });
  stepBody(w, b, 0, 0, 0, 0, 0, p, TICK_DT);
  expect(stepOut.breachRef).toBe(pier);
  expect(stepOut.breachHit).toBeCloseTo(14);
  expect(stepOut.waterEntrySpeed).toBe(0);
  expect(b.mode).toBe(MODE_WALK);
  expect(b.rollWait).toBe(p.breach!.tumbleTicks);
});

test("a rising nose hits the underside of a deck while the trunk stays clear", () => {
  const w = flatWorld(), p = w.reg.tamedMove[w.kind("core:great_white_shark")]!, b = new Body();
  Object.assign(b, { x: 60, y: 15, z: 60, vy: 15, tilt: 13000, mode: MODE_WALK });
  const nose = new Float64Array(4);
  breachLimb(b, p, 0, nose);
  const deck = w.structs.add(w.kind("core:ceiling"), nose[0]!, nose[1]! + nose[3]! + .31, nose[2]!, 0, 0, 1);
  stepBody(w, b, 0, 0, 0, b.tilt, 0, p, TICK_DT);
  expect(stepOut.breachRef).toBe(deck);
  expect(stepOut.breachNy).toBeLessThan(-.9);
  expect(stepOut.breachHit).toBeGreaterThan(10);
  expect(b.y + p.height).toBeLessThan(nose[1]!);
  expect(b.rollWait).toBe(p.breach!.tumbleTicks);
});

test("a falling nose lands on a thin deck even when the trunk misses it", () => {
  const w = flatWorld(), p = w.reg.tamedMove[w.kind("core:great_white_shark")]!, b = new Body();
  w.hf.seaLevel = 6;
  const kind = w.kind("core:ceiling"), deck = w.structs.add(kind, 40, 9, 40, 0, 0, 1);
  const edge = 40 - w.reg.halfZ[kind]!, top = 9 + w.reg.halfY[kind]!;
  Object.assign(b, { x: 40, z: edge - 1.3, y: 10.2, mode: MODE_WALK, tilt: -3641, vy: -4, vz: 2 });
  const nose = new Float64Array(4);
  for (let i = 0; i < 15; i++) {
    stepBody(w, b, 0, 0, 0, -3641, 0, p, TICK_DT);
    breachLimb(b, p, 0, nose);
    expect(nose[1]! - nose[3]!).toBeGreaterThanOrEqual(top - .003);
    expect(stepOut.landSpeed).toBe(0);
    if (stepOut.breachHit) {
      expect(b.z + p.radius).toBeLessThan(edge);
      expect(stepOut.breachRef).toBe(deck);
      expect(stepOut.breachNy).toBeGreaterThan(.99);
      expect(stepOut.breachHit).toBeCloseTo(7.73, 1);
      return;
    }
  }
  throw new Error("the nose missed its landing");
});

test.each([
  ["shore", 9, 2.2], ["deck", 9, 2.2], ["deck", 1, 1.25],
] as const)("a shark falling onto a supporting %s at %i m/s keeps its fall speed", (surface, speed, above) => {
  const w = flatWorld(), p = w.reg.tamedMove[w.kind("core:great_white_shark")]!;
  const k = w.kind("core:ceiling"), top = 9 + w.reg.halfY[k]!;
  if (surface === "deck") {
    for (const z of [37, 40, 43]) w.structs.add(k, 40, 9, z, 0, 0, 1);
  } else {
    for (let z = 0; z < w.hf.nz; z++) for (let x = 0; x < w.hf.nx; x++) {
      w.hf.setSample(x, z, Math.max(0, top + .3 * (z * w.hf.cell - 40)));
    }
  }
  const b = Object.assign(new Body(), { x: 40, y: top + above, z: 40, vz: 1.25, vy: -speed, tilt: -8500, mode: MODE_WALK });
  const nose = new Float64Array(4);
  let landed = false;
  for (let tick = 1; tick <= 15; tick++) {
    stepBody(w, b, 0, 0, 0, -8500, 0, p, TICK_DT);
    breachLimb(b, p, 0, nose);
    const floor = surface === "deck" ? top : groundUnder(w.hf, nose[0]!, nose[2]!, nose[3]!);
    expect(nose[1]! - nose[3]!).toBeGreaterThanOrEqual(floor - .003);
    expect(stepOut.breachHit).toBe(0);
    if (!landed && b.grounded) {
      expect(stepOut.landSpeed).toBeCloseTo(speed + tick * p.gravity * TICK_DT, 3);
      landed = true;
    }
    if (landed) expect(b.grounded).toBe(true);
  }
  expect(landed).toBe(true);
  expect(b.tilt).toBe(0);
});

test("an unsupported snout slips off a ledge after gentle contact", () => {
  const w = flatWorld(), p = w.reg.tamedMove[w.kind("core:great_white_shark")]!, b = new Body();
  w.hf.seaLevel = 6;
  w.structs.add(w.kind("core:ceiling"), 40, 9, 40, 0, 0, 1);
  Object.assign(b, { x: 40, z: 37.2, y: 9, mode: MODE_WALK, vy: -1 });
  let touched = false;
  for (let i = 0; i < 100 && b.mode !== MODE_SWIM; i++) {
    stepBody(w, b, 0, 0, 0, 0, 0, p, TICK_DT);
    if (stepOut.breachTime < 1) touched = true;
    expect(b.grounded).toBe(false);
    expect(stepOut.landSpeed).toBe(0);
  }
  expect(touched).toBe(true);
  expect(b.mode).toBe(MODE_SWIM);
});

test("the nose reports the first strike when the trunk meets another post", () => {
  const w = flatWorld(), p = w.reg.tamedMove[w.kind("core:great_white_shark")]!, b = new Body();
  const kind = w.kind("core:pillar");
  w.structs.add(kind, 40.95, 10.7, 40, 0, 0, 1);
  const nose = w.structs.add(kind, 40.49, 10.7, 42.24, 0, 0, 1);
  Object.assign(b, { x: 40, z: 40, y: 10, mode: MODE_WALK, vx: 18 });
  stepBody(w, b, 0, 0, 0, 0, 0, p, TICK_DT);
  expect(stepOut.breachRef).toBe(nose);
  expect(stepOut.breachTime).toBeCloseTo(.1, 2);
});

test("a sideways shark catches a post between its trunk and snout", () => {
  const w = flatWorld(), p = w.reg.tamedMove[w.kind("core:great_white_shark")]!, b = new Body();
  const kind = w.kind("core:pillar"), post = w.structs.add(kind, 41, 12, 41.52, 0, 0, 1);
  Object.assign(b, { x: 39.6, z: 40, y: 12, mode: MODE_WALK, vx: 12 });
  for (let i = 0; i < 6; i++) {
    stepBody(w, b, 0, 0, 0, 0, 0, p, TICK_DT);
    if (stepOut.breachHit) {
      expect(stepOut.breachRef).toBe(post);
      expect(stepOut.breachNx).toBeLessThan(-.9);
      expect(b.vx).toBeLessThan(.1);
      return;
    }
  }
  throw new Error("the post passed through the chest");
});

test("a shark slides off a steep bank without storing fall speed", () => {
  const w = flatWorld(), p = w.reg.tamedMove[w.kind("core:great_white_shark")]!, b = new Body();
  w.hf.seaLevel = 8;
  for (let z = 0; z < w.hf.nz; z++) for (let x = 0; x < w.hf.nx; x++) {
    w.hf.setSample(x, z, Math.min(64, Math.max(0, (z * w.hf.cell - 52) * 3)));
  }
  Object.assign(b, { x: 40, z: 48, y: 12, vz: 15, tilt: -7282, mode: MODE_WALK });
  for (let i = 0; i < 100; i++) {
    const previous = b.y;
    stepBody(w, b, 0, 0, 0, 0, 0, p, TICK_DT);
    expect(b.vy).toBeGreaterThan(-18);
    if (b.mode === MODE_SWIM) return;
    if (i > 20) expect(b.y).toBeLessThan(previous);
  }
  throw new Error("the bank held the shark out of the water");
});

test("creature ground stance ignores rider crouch/prone in shared simulation; unconsciousness and survivor stance still work", () => {
  const world = flatWorld();
  for (const species of ["raptor", "parasaur", "pteranodon"]) {
    const body = new Body(), params = world.reg.tamedMove[world.kind(`core:${species}`)]!;
    body.x = body.z = 60; body.grounded = true;
    for (const buttons of [BTN_CROUCH, BTN_PRONE, BTN_CROUCH | BTN_PRONE]) {
      stepBody(world, body, 0, 0, 0, 0, buttons, params, TICK_DT);
      expect(body.stance).toBe(STANCE_STAND);
    }
    body.mflags |= MF_OUT;
    stepBody(world, body, 0, 0, 0, 0, 0, params, TICK_DT);
    expect(body.stance).toBe(STANCE_PRONE);
  }
  const body = new Body(); body.x = body.z = 60; body.grounded = true;
  stepBody(world, body, 0, 0, 0, 0, BTN_PRONE, world.reg.move[world.kind("core:survivor")]!, TICK_DT);
  expect(body.stance).toBe(STANCE_PRONE);
});

test("a clipping mount camera starts below the roof for every look direction and regains its desired height outdoors", () => {
  const world = flatWorld(), ceiling = world.kind("core:ceiling"), view = new Viewpoint(), cam = new Camera();
  for (let x = 50; x <= 80; x += 3) for (let z = 50; z <= 80; z += 3) world.structs.add(ceiling, x, 3.1, z, 0, 0, 1);
  const pivot = mountCameraHeight(world, 65, 65, 1.1, 4);
  expect(pivot).toBeCloseTo(2.7, 3);
  for (let bearing = 0; bearing < 16; bearing++) for (const pitch of [-1.3, -.6, 0, .6, 1.1]) {
    view.placeVehicle(cam, world, 65, pivot, 65, bearing * Math.PI / 8, pitch, 0, 0, 16, false, { vx: 0, vy: 0, vz: 0, boom: 10 });
    expect(cam.y).toBeLessThan(3);
  }
  expect(mountCameraHeight(world, 90, 90, 1.1, 4)).toBe(4);
});

test("a rider's oxygen eye follows the current posed mount before pin, and post-contact pin preserves its occupied seat", () => {
  const h = new Harness({}, 1, 60, { dev: true, clips: NO_CLIPS, rigs: [], map: writeMap(flatMap(2)) });
  try {
    const session = h.join("collision-rider"); h.run(400);
    const c = h.client(session)!, { ents, reg } = h.world, rider = h.host.records.byPid.get(c.pid)!;
    const e = h.host.spawnCreature("core:parasaur", 70, 65, 1), rec = h.host.records.byPid.get(ents.pid[e]!)!;
    rec.team = rider.team; rec.saddle = reg.index.get("core:saddle_parasaur")!;
    h.host.refreshBody(rec); h.host.creatures.claimed(e); h.host.creatures.mind.stay(e, 0xffffffff);
    ents.setPosition(c.ent, 68, 0, 65);
    expect(h.host.riding.mount(c, e)).toBe(RESULT_OK);
    h.run(180);
    expect(h.host.riding.riding(c)).toBe(true);
    const eye = new Float64Array(3);
    expect(h.host.riding.eye(c.ent, eye)).toBe(true);
    const oldEye = eye[1]!, oldFeet = ents.y[c.ent]!, oldX = ents.x[c.ent]!;
    ents.setPosition(e, ents.x[e]! + 3, ents.y[e]! + 2, ents.z[e]!);
    ents.vx[e] = 7;
    expect(h.host.riding.eye(c.ent, eye)).toBe(true);
    expect(eye[1]! - oldEye).toBeCloseTo(2, 5);
    expect(ents.y[c.ent]).toBe(oldFeet);
    h.host.riding.syncAfterContact(e);
    expect(ents.y[c.ent]! - oldFeet).toBeCloseTo(2, 5);
    expect(ents.x[c.ent]! - oldX).toBeCloseTo(3, 5);
    expect(ents.vx[c.ent]).toBe(7);
    expect(ents.seat[c.ent]).toBe(e + 1);
    expect(h.host.riding.occupancy.pending(c.pid)).toBeNull();
  } finally { h.host.shutdown(); }
});
