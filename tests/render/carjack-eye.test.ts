import { expect, test } from "bun:test";
import { COMPACT_ART } from "../../content/vehicles/compact-art.ts";
import { COMPACT_VEHICLE as car } from "../../content/vehicles/compact.ts";
import { SeatedAim } from "../../client/core/seated-aim.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { doorHandle } from "../../shared/anim/seat-move.ts";
import type { Pack } from "../../shared/pack/pack.ts";
import { DOOR_SLOT } from "../../shared/sim/seats.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import { coreRegistry, flatWorld } from "../fixtures/world.ts";
import type { AppFrame } from "../../client/core/frame.ts";
import { indexOfId, Scene } from "../../client/core/render/scene.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { DRAW_NEAR } from "../../client/core/render/packet.ts";
import { Camera, NEAR_BODY } from "../../client/core/render/camera.ts";
import { ownSeatArms } from "../../client/core/render/own-arms.ts";
import { FallenView } from "../../client/core/view/fallen.ts";
import { fallenShown } from "../../client/core/ragdoll-load.ts";
import { Director } from "../../client/core/view/director.ts";
import { place, wheelEye } from "../../client/core/view/place.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { B_FINGERS_L, B_FINGERS_R, B_HAND_L, B_HAND_R, B_HEAD, HUMAN } from "../../shared/anim/human.ts";
import { createOccupantSeat, OccupantBody, occupantSeat } from "../../shared/anim/occupant.ts";
import { AnimState, HumanAnim } from "../../shared/anim/pose.ts";
import { JACKED_OUT, JACK_FREE, JACK_HAUL, JACK_WIND, packJackHeld, packJackSettle, packSeatMove, seatMoveOf } from "../../shared/anim/reactions.ts";
import { seatEyeKeys } from "../../shared/anim/seat-eye.ts";
import { SAMPLE, S_EYE, S_JOIN, S_LEFT } from "../../shared/anim/strikes.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { quatAxis, quatMul, quatRotate } from "../../shared/math/quat.ts";
import { RESULT_OK, SESSION_ALIVE } from "../../shared/net/protocol.ts";
import { MF_DOWN } from "../../shared/sim/character.ts";
import { GEAR_COUNT } from "../../shared/sim/entities.ts";
import { corePack } from "../fixtures/pack.ts";
import { vehicleRotation } from "../../shared/sim/vehicle-frame.ts";

test("the first-person hand reaches the latch on the door clock during a long pull", () => {
  const open = car.doors[0]!.openTicks, ordinary = new Float64Array(SAMPLE), slow = new Float64Array(SAMPLE);
  seatEyeKeys(packSeatMove(JACK_WIND, 0, 30), 29 * .2, open, ordinary);
  seatEyeKeys(packSeatMove(JACK_WIND, 250, 300), 250 + open, open, slow);
  for (const i of [S_LEFT + S_EYE, S_LEFT + S_EYE + 1, S_LEFT + S_EYE + 2, S_JOIN])
    expect(slow[i]).toBeCloseTo(ordinary[i]!, 8);
});

test("the thief can see the open lever and the driver in the same glance", () => {
  const reg = coreRegistry(), compact = reg.index.get("core:compact")!;
  const aim = new SeatedAim(reg, { clips: NO_CLIPS, header: { rigs: [], meshes: [] } } as unknown as Pack);
  const remote = new RemoteSample(), st = new AnimState(), eye = new Float64Array(3), look = new Float64Array(2);
  remote.count = 1; remote.id[0] = 2; remote.gen[0] = 1; remote.kind[0] = compact;
  remote.vehicleQw[0] = 1; remote.vehicleDoors[0] = 255;
  st.react = packSeatMove(JACK_WIND, 0, 30);
  expect(aim.pose(remote, reg.index.get("core:survivor")!, 3, 1, DOOR_SLOT, st, -Math.PI / 2, 6)).toBe(true);
  aim.eye(null as unknown as CollisionWorld, eye, false);
  expect(aim.latchLook(st.react, 6, eye, look)).toBe(1);
  const cam = new Camera(), screen: number[] = [];
  cam.x = eye[0]!; cam.y = eye[1]!; cam.z = eye[2]!;
  cam.yaw = look[0]!; cam.pitch = look[1]!; cam.aspect = 1.25; cam.update();
  const seat = car.seats[0]!, lever = new Float64Array(3);
  doorHandle(car, seat, 1, lever);
  for (const p of [lever, [seat.anchor[0], seat.anchor[1] + .64, seat.anchor[2]]]) {
    expect(cam.project(p[0]!, p[1]!, p[2]!, screen)).toBe(true);
    expect(Math.max(Math.abs(screen[0]! - .5), Math.abs(screen[1]! - .5))).toBeLessThan(.49);
  }
});

test("the thief's hands stay on the driver through the rearward pull", () => {
  const reg = coreRegistry(), compact = reg.index.get("core:compact")!, survivor = reg.index.get("core:survivor")!;
  const body = new OccupantBody(), st = new AnimState(), anim = new HumanAnim(NO_CLIPS);
  const at = { x: 24, y: 3, z: 12, yaw: .71, pitch: .06, roll: .08 };
  const slot = createOccupantSeat(), def = car.seats[0]!, rot = new Float64Array(4), eye = new Float64Array(3), look = new Float64Array(2);
  const p = new Float64Array(3), cam = new Camera(), origin = new Float64Array(3);
  const remote = new RemoteSample();
  vehicleRotation(at, rot);
  remote.count = 1; remote.id[0] = 2; remote.gen[0] = 1; remote.kind[0] = compact;
  remote.x[0] = at.x; remote.y[0] = at.y; remote.z[0] = at.z; remote.yaw[0] = at.yaw;
  remote.vehicleQx[0] = rot[0]!; remote.vehicleQy[0] = rot[1]!; remote.vehicleQz[0] = rot[2]!; remote.vehicleQw[0] = rot[3]!;
  cam.near = NEAR_BODY;
  for (const side of [-1, 1]) {
    const seat = { ...def, anchor: [side * def.anchor[0], def.anchor[1], def.anchor[2]] as const,
      entry: [side * def.entry[0], def.entry[1], def.entry[2]] as const, door: side > 0 ? 0 : 1 };
    const vehicle = reg.vehicle.slice();
    vehicle[compact] = { ...car, seats: [seat] };
    const aim = new SeatedAim({ ...reg, vehicle }, { clips: NO_CLIPS, header: { rigs: [], meshes: [] } } as unknown as Pack);
    const yaw = at.yaw - side * Math.PI / 2;
    occupantSeat(car, seat, at, yaw, slot);
    const haul = packSeatMove(JACK_HAUL, 280, 22), clipped = packJackSettle(284, 4);
    for (const [word, tick] of [[packSeatMove(JACK_WIND, 250, 30), 279], [haul, 280], [haul, 284], [haul, 286], [clipped, 284]] as const) {
      st.react = word;
      body.vehicle(anim, st, tick, slot, HUMAN.rest);
      expect(aim.pose(remote, survivor, 3, 1, DOOR_SLOT, st, yaw, tick)).toBe(true);
      aim.eye(null as unknown as CollisionWorld, eye, false);
      const before = eye.slice();
      expect(aim.pullLook(word, tick, eye, look, cam.fovY)).toBeCloseTo(1);
      expect(Math.hypot(eye[0]! - before[0]!, eye[1]! - before[1]!, eye[2]! - before[2]!)).toBeLessThan(.17);
      const shared = body.pose.rot.slice();
      for (const aspect of [16 / 9, .65]) {
        cam.x = eye[0]!; cam.y = eye[1]!; cam.z = eye[2]!; cam.yaw = look[0]!; cam.pitch = look[1]!; cam.aspect = aspect; cam.update();
        for (const bone of [B_HAND_L, B_HAND_R]) {
          const i = bone * 3, screen: number[] = [];
          quatRotate(rot, 0, body.solved.pos[i]!, body.solved.pos[i + 1]!, body.solved.pos[i + 2]!, p, 0);
          expect(cam.project(body.frame[0]! + p[0]!, body.frame[1]! + p[1]!, body.frame[2]! + p[2]!, screen)).toBe(true);
          expect(Math.max(Math.abs(screen[0]! - .5), Math.abs(screen[1]! - .5))).toBeLessThan(.48);
        }
        cam.yaw += 1.2; cam.update();
        for (let j = 0; j < 3; j++) origin[j] = body.frame[j]! - eye[j]!;
        ownSeatArms(body.pose, word, tick, side, car.doors[seat.door]!.openTicks, cam, rot, origin);
        expect(body.pose.rot).toEqual(shared);
      }
    }
  }
});

test("the door and driver share depth with the thief's hands during a pull", () => {
  const reg = coreRegistry(), pack = corePack(), world = flatWorld(4), cam = new Camera();
  const scene = new Scene({ dims: world.dims, hf: world.hf, structs: world.structs }, reg, pack);
  const remote = new RemoteSample(), state = new AnimState();
  cam.x = 100; cam.y = 1.5; cam.z = 98; cam.update();
  remote.count = 1; remote.id[0] = 2; remote.gen[0] = 1; remote.kind[0] = reg.index.get("core:compact")!;
  remote.x[0] = 100; remote.z[0] = 100; remote.vehicleQw[0] = 1;
  scene.own = { id: 8, kind: reg.index.get("core:survivor")!, x: 100, y: 0, z: 100, yaw: 0, tick: 30, firstPerson: true, state,
    gear: new Uint16Array(GEAR_COUNT), look: null, colors: new Uint8Array(6), attachment: { host: 2, slot: DOOR_SLOT, generation: 1 } };
  const mesh = pack.header.meshes.findIndex(m => m.id === "core:human_m/hands");
  for (const word of [packSeatMove(JACK_WIND, 5, 30), packSeatMove(JACK_HAUL, 26, 22), 0]) {
    state.react = word;
    const packet = scene.build(cam, remote);
    const draw = packet.drawMesh.subarray(0, packet.drawCount).indexOf(mesh);
    expect(draw).toBeGreaterThanOrEqual(0);
    expect(!!(packet.drawFlags[draw]! & DRAW_NEAR)).toBe(word === 0);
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
    const before = Array.from(body.solved.pos.slice(hand, hand + 3), (x, i) => x + origin[i]!);
    ownSeatArms(body.pose, st.react, 6, side, 6, cam, rot, origin);
    solve(HUMAN, body.pose, body.solved);
    const after = Array.from(body.solved.pos.slice(hand, hand + 3), (x, i) => x + origin[i]!);
    for (let i = 0; i < 3; i++) expect(after[i]!).toBeCloseTo(before[i]!, 4);
    const knuckle = (side > 0 ? B_FINGERS_L : B_FINGERS_R) * 3;
    expect(body.solved.pos[knuckle + 1]! - body.solved.pos[hand + 1]!).toBeGreaterThan(.09);
    const fingers = (side > 0 ? B_FINGERS_L : B_FINGERS_R) * 4;
    expect(Math.abs(body.pose.rot[fingers + 3]!)).toBeGreaterThan(Math.cos(.14));
  }
});

test("the ejected eye clears the arms and settles facing the car", () => {
  const view = new FallenView(), out = fallenShown(), controls = { yaw: 0, pitch: 0 };
  const fall = { down: true, x: 3, y: .6, z: 0, yaw: 0, solved: new Solved(HUMAN.bones) };
  const frame = {
    fallen: out, session: { sessionState: SESSION_ALIVE, renderClock: 10, own: { react: packSeatMove(JACKED_OUT, 10, 9), mflags: 0 } },
    alive: true, passenger: true, bx: 3, by: 0, bz: 0, eye: 1.5, cam: { x: 2, y: 1.5, z: 0, yaw: 0, pitch: 0 },
    controls, body: { id: 1, tick: 10, state: new AnimState() }, scene: { characters: { humanFall: () => onGround ? fall : undefined } },
    seatEye: (_w: unknown, _r: unknown, _t: number, _y: number, _p: number, eye: Float64Array) => { eye.set([3, 1, 0]); return true; },
    cockpitFrame: { x: 4, y: 0, z: 2, yaw: 0, pitch: 0, roll: 0 },
    seatedAim: { facing: (look: Float64Array) => look.set([1.4, -.3, 0]), partnerLook: () => false }, dt: 16,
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
  expect(out.z).toBeLessThan(-.42);
  expect(frame.scene.characters.doorFallActor).toBe(1);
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
  for (let i = 0; i < 10; i++) view.step(frame);
  expect(Math.abs(out.roll)).toBeGreaterThan(.4);
  expect(Math.abs(out.roll)).toBeLessThanOrEqual(.7);
  for (let i = 0; i < 36; i++) view.step(frame);
  expect(Math.abs(out.roll)).toBeLessThan(.27);
  expect(Math.abs(controls.pitch)).toBeLessThan(.40);
  expect(Math.cos(controls.yaw - Math.atan2(4 - out.x, 2 - out.z))).toBeGreaterThan(.83);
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

test("a shortened haul keeps the current eye and ends at the driving eye", () => {
  const st = new AnimState(), body = new OccupantBody(), anim = new HumanAnim(NO_CLIPS);
  const seat = createOccupantSeat(), at = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
  occupantSeat(car, car.seats[0]!, at, 0, seat);
  const haul = packSeatMove(JACK_HAUL, 250, 22), clipped = packJackSettle(254, 4);
  function atEye(word: number, tick: number) {
    st.react = word;
    body.vehicle(anim, st, tick, seat, HUMAN.rest);
    const eye = fallenShown(), controls = { yaw: 0, pitch: 0 };
    const f = { fallen: eye, session: { sessionState: SESSION_ALIVE, own: { react: word, mflags: 0 } },
      alive: true, passenger: true, bx: 0, by: 0, bz: 0, eye: 1.5, cam: new Camera(), controls,
      body: { id: 1, tick, state: st }, scene: { characters: { humanFall: () => undefined } }, cockpitFrame: at,
      seatEye: (_w: unknown, _r: unknown, _t: number, _y: number, _p: number, target: Float64Array) => { body.eye(target); return true; },
      seatedAim: { facing: (look: Float64Array) => look.fill(0), partnerLook: () => false, pullLook: () => 0 }, dt: 16 } as unknown as AppFrame;
    new FallenView().step(f);
    expect(eye.on).toBe(true);
    return [eye.x, eye.y, eye.z, f.lookYaw, f.lookPitch];
  }
  expect(atEye(clipped, 254)).toEqual(atEye(haul, 254));
  const end = atEye(clipped, 259);
  const driving = new Float64Array(3);
  st.react = 0;
  body.vehicle(anim, st, 259, seat, HUMAN.rest);
  body.eye(driving);
  wheelEye(at, driving, 1);
  for (let i = 0; i < 3; i++) expect(end[i]).toBeCloseTo(driving[i]!, 8);
  expect(end.slice(3)).toEqual(atEye(haul, 271).slice(3));
});

test("the haul hands the eye to a cockpit showing both hands and the wheel", () => {
  const d = new Director(), cam = new Camera(), st = new AnimState(), body = new OccupantBody();
  const seat = createOccupantSeat(), at = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
  occupantSeat(car, car.seats[0]!, at, 0, seat);
  body.vehicle(new HumanAnim(NO_CLIPS), st, 0, seat, HUMAN.rest);
  const chars = { seat() {}, seatPose: () => seat, seatedEye: (_kind: number, _seat: unknown, eye: Float64Array) => { body.eye(eye); return true; } };
  const session = { driving: 3, own: { vx: 0, vz: 0 }, survivorReact: 0, airCamera: { sample: () => null } };
  const f = { alive: true, car, carYaw: 0, vehiclePose: at, cam, controls: { yaw: 0, pitch: 0 }, session,
    scene: { characters: chars }, dt: 16 } as unknown as AppFrame;
  d.haulCar = session.driving;
  d.lastHaulEye.set([.45, 1.3, -.05, .15, -.4]);
  place(d, f);
  for (const [i, value] of [cam.x, cam.y, cam.z, cam.yaw, cam.pitch].entries()) expect(value).toBeCloseTo(d.lastHaulEye[i]!, 10);
  for (let i = 0; i < 10; i++) place(d, f);
  cam.update();
  const wheel = COMPACT_ART.anchors.steering, screen: number[] = [];
  expect(cam.project(wheel[0], wheel[1], wheel[2], screen)).toBe(true);
  expect(screen[1]!).toBeLessThan(.93);
  for (const hand of [B_HAND_L, B_HAND_R]) {
    const pos = body.solved.pos, i = hand * 3;
    expect(cam.project(body.frame[0]! + pos[i]!, body.frame[1]! + pos[i + 1]!, body.frame[2]! + pos[i + 2]!, screen)).toBe(true);
    expect(Math.max(Math.abs(screen[0]! - .5), Math.abs(screen[1]! - .5))).toBeLessThan(.50);
  }
});

test("the cockpit keeps its driver in every frame as control changes hands", () => {
  const h = new Harness({}, 1, 60, { dev: true, clips: NO_CLIPS, rigs: [], map: writeMap(flatMap(2)) });
  try {
    const first = h.join("Driver"), second = h.join("Thief");
    h.run(450);
    const urban = h.host.urban, ents = h.world.ents, driver = h.client(first)!, thief = h.client(second)!;
    const host = h.host.spawnVehicle("core:compact", 32, 32, ents.team[driver.ent]!, 0);
    const enter = (client: typeof driver) => {
      const at = [0, 0, 0];
      urban.door(host, car.seats[0]!, .4, at);
      ents.setPosition(client.ent, at[0]! + .55, at[1]!, at[2]! + .35);
      h.world.history.discontinuity(client.ent);
      expect(urban.mount(client, host)).toBe(RESULT_OK);
    };
    enter(driver); h.run(900); enter(thief); h.run(950);
    const remote = new RemoteSample(), cockpit = new Director(), chase = new Director();
    cockpit.view.thirdPerson = false; chase.view.thirdPerson = true;
    const frame = { session: second, reg: h.reg, remote, dt: 1000 / 60, settings: { thirdPerson: false },
      controls: { yaw: 0, pitch: 0 }, scene: { characters: { eye: { verticalSpeed: 0 } } }, holding: -1 } as unknown as AppFrame;
    let take = -1, bridged = false, ordinary = false, paired = false;
    h.run(1270, () => {
      second.sampleRemote(remote);
      for (const d of [cockpit, chase]) {
        frame.settings.thirdPerson = d === chase;
        d.step(frame); d.body.step(frame);
        const other = indexOfId(remote, driver.ent);
        if (seatMoveOf(second.own.react) === JACK_HAUL && other >= 0 && seatMoveOf(remote.react[other]!) === JACKED_OUT) {
          expect(second.renderClock - remote.tick).toBeGreaterThan(1);
          expect(frame.body.tick).toBeCloseTo(remote.tick, 5);
          if (!paired) {
            const fresh = new Director(), gen = remote.seatGen[other]!;
            remote.seatGen[other] = gen + 1;
            fresh.step(frame); fresh.body.step(frame);
            expect(frame.body.tick).toBeCloseTo(second.renderClock, 5);
            remote.seatGen[other] = gen;
            paired = true;
          }
        }
        if (second.driving !== host) continue;
        if (take < 0) take = second.latestSnapshot;
        if (remote.tick < take) bridged = true;
        else ordinary = true;
        const actor = indexOfId(remote, thief.ent);
        expect(actor).toBeGreaterThanOrEqual(0);
        expect(remote.seat[actor]).toBe(host + 1);
        expect(remote.seatSlot[actor]).toBe(1);
        expect(d.own.generation).toBe(remote.seatGen[actor]!);
        expect(frame.third).toBe(d === chase);
        expect(d.own.cockpitActor).toBe(d === cockpit ? thief.ent : undefined);
      }
    });
    expect([paired, bridged, ordinary]).toEqual([true, true, true]);
  } finally { h.host.shutdown(); }
});
