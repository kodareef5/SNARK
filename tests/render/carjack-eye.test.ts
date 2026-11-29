import { expect, test } from "bun:test";
import { COMPACT_VEHICLE as car } from "../../content/vehicles/compact.ts";
import type { AppFrame } from "../../client/core/frame.ts";
import { Camera, NEAR_BODY } from "../../client/core/render/camera.ts";
import { ownSeatArms } from "../../client/core/render/own-arms.ts";
import { FallenView, fallenShown } from "../../client/core/view/fallen.ts";
import { Director } from "../../client/core/view/director.ts";
import { place } from "../../client/core/view/place.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { B_HAND_L, B_HAND_R, B_HEAD, HUMAN } from "../../shared/anim/human.ts";
import { createOccupantSeat, OccupantBody, occupantSeat } from "../../shared/anim/occupant.ts";
import { AnimState, HumanAnim } from "../../shared/anim/pose.ts";
import { JACKED_OUT, JACK_FREE, JACK_HAUL, JACK_WIND, packJackHeld, packSeatMove } from "../../shared/anim/reactions.ts";
import { seatEyeKeys } from "../../shared/anim/seat-eye.ts";
import { SAMPLE, S_EYE, S_JOIN, S_LEFT } from "../../shared/anim/strikes.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { quatAxis, quatMul, quatRotate } from "../../shared/math/quat.ts";
import { SESSION_ALIVE } from "../../shared/net/protocol.ts";
import { MF_DOWN } from "../../shared/sim/character.ts";
import { vehicleRotation } from "../../shared/sim/vehicle-frame.ts";

test("the first-person hand reaches the latch on the door clock during a long pull", () => {
  const open = car.doors[0]!.openTicks, ordinary = new Float64Array(SAMPLE), slow = new Float64Array(SAMPLE);
  seatEyeKeys(packSeatMove(JACK_WIND, 0, 30), 29 * .2, open, ordinary);
  seatEyeKeys(packSeatMove(JACK_WIND, 250, 300), 250 + open, open, slow);
  for (const i of [S_LEFT + S_EYE, S_LEFT + S_EYE + 1, S_LEFT + S_EYE + 2, S_JOIN])
    expect(slow[i]).toBeCloseTo(ordinary[i]!, 8);
});

test("the thief sees both gripping wrists from either side on wide and narrow screens", () => {
  const body = new OccupantBody(), st = new AnimState(), anim = new HumanAnim(NO_CLIPS);
  const at = { x: 24, y: 3, z: 12, yaw: .71, pitch: .06, roll: .08 };
  const slot = createOccupantSeat(), def = car.seats[0]!;
  const p = new Float64Array(3), rot = new Float64Array(4), origin = new Float64Array(3), cam = new Camera();
  vehicleRotation(at, rot);
  cam.near = NEAR_BODY;
  for (const side of [-1, 1]) {
    const seat = { ...def, anchor: [side * def.anchor[0], def.anchor[1], def.anchor[2]] as const,
      entry: [side * def.entry[0], def.entry[1], def.entry[2]] as const, door: side > 0 ? 0 : 1 };
    occupantSeat(car, seat, at, at.yaw - side * Math.PI / 2, slot);
    for (const [word, tick] of [[packSeatMove(JACK_WIND, 250, 30), 279], [packSeatMove(JACK_HAUL, 280, 22), 280]] as const) {
      st.react = word;
      for (const aspect of [16 / 9, .65]) {
        body.vehicle(anim, st, tick, slot, HUMAN.rest);
        body.eye(p);
        cam.x = p[0]!; cam.y = p[1]!; cam.z = p[2]!;
        quatRotate(body.solved.rot, B_HEAD * 4, 0, 0, 1, p, 0);
        quatRotate(rot, 0, p[0]!, p[1]!, p[2]!, p, 0);
        cam.yaw = Math.atan2(p[0]!, p[2]!); cam.pitch = Math.asin(p[1]!);
        cam.aspect = aspect; cam.update();
        origin[0] = body.frame[0]! - cam.x; origin[1] = body.frame[1]! - cam.y; origin[2] = body.frame[2]! - cam.z;
        expect(ownSeatArms(body.pose, word, tick, side, car.doors[seat.door]!.openTicks, cam, rot, origin)).toBe(true);
        solve(HUMAN, body.pose, body.solved);
        for (const bone of [B_HAND_L, B_HAND_R]) {
          const pos = body.solved.pos, i = bone * 3, screen: number[] = [];
          quatRotate(rot, 0, pos[i]!, pos[i + 1]!, pos[i + 2]!, p, 0);
          expect(cam.project(body.frame[0]! + p[0]!, body.frame[1]! + p[1]!, body.frame[2]! + p[2]!, screen)).toBe(true);
          expect(Math.max(Math.abs(screen[0]! - .5), Math.abs(screen[1]! - .5))).toBeLessThan(.49);
        }
      }
    }
  }
});

test("turning the thief's eye leaves the near hand on the moving door handle", () => {
  const body = new OccupantBody(), st = new AnimState(), anim = new HumanAnim(NO_CLIPS), cam = new Camera();
  const at = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 }, slot = createOccupantSeat(), p = new Float64Array(3);
  const rot = new Float64Array(4), origin = new Float64Array(3);
  vehicleRotation(at, rot);
  for (const seat of car.seats.slice(0, 2)) {
    const side = Math.sign(seat.entry[0]), hand = (side > 0 ? B_HAND_L : B_HAND_R) * 3;
    occupantSeat(car, { ...seat, driver: true }, at, -side * Math.PI / 2, slot);
    st.react = packSeatMove(JACK_WIND, 0, 30);
    body.vehicle(anim, st, 6, slot, HUMAN.rest);
    body.eye(p);
    cam.x = p[0]!; cam.y = p[1]!; cam.z = p[2]!; cam.yaw = side * Math.PI / 2; cam.update();
    for (let i = 0; i < 3; i++) origin[i] = body.frame[i]! - p[i]!;
    const before = body.solved.pos.slice(hand, hand + 3);
    ownSeatArms(body.pose, st.react, 6, side, 6, cam, rot, origin);
    solve(HUMAN, body.pose, body.solved);
    expect(body.solved.pos.slice(hand, hand + 3)).toEqual(before);
  }
});

test("the ejected driver eases from the previous eye and stays facing the pull", () => {
  const view = new FallenView(), out = fallenShown(), controls = { yaw: 0, pitch: 0 };
  const fall = { down: true, x: 3, y: .6, z: 0, yaw: 0, solved: new Solved(HUMAN.bones) };
  const frame = {
    fallen: out, session: { sessionState: SESSION_ALIVE, renderClock: 10, own: { react: packSeatMove(JACKED_OUT, 10, 9), mflags: 0 } },
    alive: true, passenger: true, cam: { x: 2, y: 1.5, z: 0, yaw: 0, pitch: 0 },
    controls, body: { id: 1, tick: 10, state: new AnimState() }, scene: { characters: { humanFall: () => onGround ? fall : undefined } },
    seatEye: (_w: unknown, _r: unknown, _t: number, _y: number, _p: number, eye: Float64Array) => { eye.set([3, 1, 0]); return true; },
    seatedAim: { facing: (look: Float64Array) => look.set([1.4, -.3, 0]) }, dt: 16,
  } as unknown as AppFrame;
  let onGround = false;
  view.step(frame);
  expect(out.on).toBe(true);
  expect(out.x).toBeGreaterThan(2);
  expect(out.x).toBeLessThan(2.1);
  frame.session.renderClock += 2;
  frame.body.tick = frame.session.renderClock;
  view.step(frame);
  expect(out.x).toBeGreaterThanOrEqual(3 - .045);
  controls.yaw = Math.PI;
  for (let i = 0; i < 16; i++) view.step(frame);
  expect(out.x).toBeCloseTo(3, 1);
  expect(Math.abs(controls.yaw - 1.4)).toBeLessThan(.64);
  onGround = true;
  frame.passenger = false;
  frame.session.own.react = 0;
  frame.session.own.mflags = MF_DOWN;
  const pitch = new Float64Array(4), roll = new Float64Array(4);
  quatAxis(pitch, 0, 1, 0, 0, .65); quatAxis(roll, 0, 0, 0, 1, 1.05);
  quatMul(fall.solved.rot, B_HEAD * 4, pitch, 0, roll, 0);
  for (let i = 0; i < 24; i++) view.step(frame);
  expect(Math.abs(out.roll)).toBeGreaterThan(.5);
  expect(Math.abs(out.roll)).toBeLessThanOrEqual(.7);
  expect(controls.pitch).toBeLessThan(-.48);
});

test("the driving eye turns to the opening and comes back after a failed pull", () => {
  const d = new Director(), cam = new Camera(), controls = { yaw: .12, pitch: 0 };
  const session = { survivorReact: 0, renderClock: 10, own: { vx: 0, vz: 0 }, airCamera: { sample: () => null } };
  let sampled = 0;
  const characters = { seat() {}, seatPose: () => ({}),
    seatedEye: (_kind: number, _seat: unknown, at: Float64Array, st?: AnimState) => {
      sampled = st?.react ?? 0; at.set([0, 1.4, 0]); return true;
    },
  };
  for (const side of [-1, 1]) {
    const seat = { ...car.seats[0]!, entry: [side, 0, 0] };
    const f = { alive: true, car: { ...car, seats: [seat] }, carYaw: 0, vehiclePose: {}, cam, controls,
      seatedAim: { partnerLook: (_a: unknown, _b: number, _c: number, _d: number, _e: unknown, look: Float64Array) => { look.set([side * 2.1, -.17]); return true; } },
      scene: { characters }, session } as unknown as AppFrame;
    session.survivorReact = packJackHeld(10, 30);
    session.renderClock = 10; place(d, f);
    expect(cam.yaw).toBeCloseTo(controls.yaw, 5);
    session.renderClock = 20; place(d, f);
    expect(sampled).toBe(session.survivorReact);
    expect((cam.yaw - controls.yaw) * side).toBeCloseTo(2.1, 5);
    expect(cam.pitch).toBeCloseTo(-.17, 5);
    session.survivorReact = packSeatMove(JACK_FREE, 20, 8, 1);
    session.renderClock = 27; place(d, f);
    expect(cam.yaw).toBeCloseTo(controls.yaw, 5);
    expect(controls.yaw).toBe(.12);
  }
});
