import { JACKED_OUT, JACK_FREE, JACK_HAUL, JACK_HELD, JACK_WIND, seatMoveOf } from "../../../shared/anim/reactions.ts";
import { strikeLunge } from "../render/strike-contact.ts";
import { seatRecoil } from "../../../shared/anim/seat-phase.ts";
import { mountSeats } from "../../../shared/anim/seat.ts";
import { isSkateboard, isWheelVehicle } from "../../../shared/sim/vehicle.ts";
// Where the camera goes, by what the view's subject is: behind or inside a vehicle the body drives, behind the mount it
// rides, with the seat it is a passenger in, or with the body on foot, where a body there is none of looks from where it
// last stood. Riding, a passenger's chase and on foot are where the orbit camera may place it instead. A survivor still
// being made is shown from the front. The last row of the director's three (director.ts).

import { makeHandle } from "../../../shared/ids.ts";
import { MODE_SWIM } from "../../../shared/sim/character.ts";
import { youngScale } from "../../../shared/sim/breeding.ts";
import { GEAR_COUNT, GEAR_WORN } from "../../../shared/sim/entities.ts";
import { DOOR_SLOT, pinned, type Seat } from "../../../shared/sim/seats.ts";
import { vehiclePoint, type VehicleFrame } from "../../../shared/sim/vehicle-frame.ts";
import type { AppFrame } from "../frame.ts";
import { bodySeed } from "../render/scene.ts";
import { remoteVehiclePose } from "../vehicle-view.ts";
import { CHASE_BOOM, CHASE_TILT, ORBIT_BACK, type VehicleCameraMotion } from "../viewpoint.ts";
import type { Director } from "./director.ts";
import { CREATOR_PREVIEW_SHARE, inCreator, type CreatorBase } from "../ui/creator-base.ts";
import { SKY_CODE } from "../sky-load.ts";

/** The road driver's resting eye leaves the hands and rim in the lower part of the windscreen. */
export const WHEEL_DIP = .22;
const shift = new Float64Array(3);
export function wheelEye(frame: VehicleFrame, eye: Float64Array, share: number): void {
  vehiclePoint(frame, [0, -.035, -.14], shift);
  eye[0]! += share * (shift[0]! - frame.x);
  eye[1]! += share * (shift[1]! - frame.y);
  eye[2]! += share * (shift[2]! - frame.z);
}

/** Metres the orbit's camera is behind the eye before the body is drawn whole; nearer than the near plane its head is not seen. */
const HEAD_CLEAR = .1;

type MountLean = (d: Director, f: AppFrame, view: Director["mount"]) => void;
/** What moves a ridden mount's view past its own framing each frame: the sword's late code (view/wield-view.ts), and a flyer with moves' (view/soar-view.ts). */
export const MOUNT_VIEW: { lean: MountLean | null; fly: MountLean | null; deck?: (d: Director, f: AppFrame) => void } = { lean: null, fly: null };

export function place(d: Director, f: AppFrame): void {
  const session = f.session;
  // The view from the sky (sky-view.ts) looks straight down over its middle, with the scene's eye on.
  f.scene.eye = f.alive && SKY_CODE.open(session);
  if (f.scene.eye) {
    SKY_CODE.place(f);
    d.own.firstPerson = false;
    return;
  }
  const air = session.airCamera.sample(session.renderClock);
  if (f.alive && air) {
    const cam = f.cam;
    cam.x = air.x; cam.y = air.y; cam.z = air.z;
    cam.yaw = air.yaw; cam.pitch = air.pitch; cam.roll = 0;
    cam.nearLimit = Infinity;
    d.own.firstPerson = false;
    return;
  }
  if (f.alive && f.car) driving(d, f);
  else if (f.alive && session.driving >= 0) riding(d, f);
  else if (f.passenger) seated(d, f);
  else onFoot(d, f);
  const doorMove = f.passenger && !f.third && !f.chase && seatMoveOf(session.own.react);
  if (doorMove === JACKED_OUT || doorMove === JACK_WIND || doorMove === JACK_HAUL) f.cam.nearLimit = Math.min(f.cam.nearLimit, .06);
  if (f.passenger && !f.chase && seatMoveOf(session.own.react) === JACK_HAUL) {
    const cam = f.cam, last = d.lastHaulEye;
    last[0] = cam.x; last[1] = cam.y; last[2] = cam.z; last[3] = cam.yaw; last[4] = cam.pitch;
    d.haulCar = session.own.seat - 1;
    d.cockpitBlendMs = 0;
  } else if (d.haulCar >= 0 && session.driving === d.haulCar && !f.third) {
    const cam = f.cam, last = d.lastHaulEye, t = Math.min(1, d.cockpitBlendMs / 140), share = 1 - t * t * (3 - 2 * t);
    cam.x += (last[0]! - cam.x) * share; cam.y += (last[1]! - cam.y) * share; cam.z += (last[2]! - cam.z) * share;
    cam.yaw += Math.atan2(Math.sin(last[3]! - cam.yaw), Math.cos(last[3]! - cam.yaw)) * share;
    cam.pitch += (last[4]! - cam.pitch) * share;
    d.cockpitBlendMs += f.dt;
    if (!share) d.haulCar = -1;
  } else d.haulCar = -1;
  if (f.fallen?.roll) f.cam.roll = f.fallen.roll;
  // The orbit shows the whole body once the camera is clear of the head.
  if (d.orbit.inUse && d.orbit.shown.back > HEAD_CLEAR) d.own.firstPerson = false;
  d.view.thirdPerson = f.third;
  if (inCreator(session)) preview(d, f);
}

/** The slot of the seat that steers, 1 for the first; 0 where no seat does. */
function driverSlot(seats: readonly Seat[]): number {
  for (let k = 0; k < seats.length; k++) if (seats[k]!.driver) return k + 1;
  return 0;
}

/** The scratch motion as a chase camera's subject moves and how far back its boom holds it. */
export function motionOf(d: Director, vx: number, vy: number, vz: number, id: number | undefined, boom: number, anticipate?: boolean, safeY?: number, wantedY?: number): VehicleCameraMotion {
  const m = d.motion;
  m.vx = vx; m.vy = vy; m.vz = vz; m.id = id; m.boom = boom; m.anticipate = anticipate; m.safeY = safeY; m.wantedY = wantedY;
  m.carryHeight = false; m.focusY = undefined; m.waterFloor = m.waterCeiling = undefined;
  m.followAfter = m.followEase = m.kick = undefined;
  return m;
}

/** A point of the vehicle at `at`, given in its own frame, into the seat's scratch. */
function pointIn(d: Director, at: Parameters<typeof vehiclePoint>[0], x: number, y: number, z: number): void {
  const local = d.local;
  local[0] = x; local[1] = y; local[2] = z;
  vehiclePoint(at, local, d.seatSpot);
}

/** The camera eases toward travel as speed rises and stays behind the bonnet in reverse. */
export function roadChaseHeading(yaw: number, vx: number, vz: number, gear: number): number {
  const blend = Math.min(1, Math.max(0, (Math.hypot(vx, vz) - 5) / 3));
  const travel = Math.atan2(gear < 0 ? -vx : vx, gear < 0 ? -vz : vz);
  return yaw + blend * Math.atan2(Math.sin(travel - yaw), Math.cos(travel - yaw));
}

/** A vehicle the body drives: its chase camera, or the driver's eye in its cabin. */
function driving(d: Director, f: AppFrame): void {
  const session = f.session, c = f.controls, cam = f.cam, world = f.world, car = f.car!, vehiclePose = f.vehiclePose!, carYaw = f.carYaw;
  const rotor = car.movement === "rotor", boat = car.movement === "boat", jet = car.movement === "jet", at = d.carFrame, spot = d.seatSpot;
  const board = isSkateboard(car), own = session.own, speed = Math.hypot(own.vx, own.vz);
  if (f.third) {
    // The chase camera looks at two thirds of the vehicle's height from a boom one and a half times its length.
    pointIn(d, at, 0, board ? 1 : boat && !car.family ? 1.1 : rotor ? 1.65 : car.spec.height * 2 / 3, rotor || boat ? -.35 : 0);
    // A board's view follows where it travels, not the deck, which spins, slides crosswise and rides switch; a little
    // to the side, to see the rider's stance. It turns after the travel sooner than a car's, and dips as it lands.
    let travel = board && speed > .5 ? Math.atan2(own.vx, own.vz) : carYaw - (board && own.skate?.switched ? Math.PI : 0);
    const motion = motionOf(d, own.vx, own.vy, own.vz, session.driving, board ? 3.6 : rotor || boat || jet ? Math.max(boat ? 8 : 10, car.spec.halfLength * 2) : car.spec.halfLength * 3);
    motion.carryHeight = jet;
    if (board) {
      motion.followAfter = 350; motion.followEase = 650;
      if (own.grounded && !d.boardGrounded && d.boardFall > 2) motion.kick = Math.min(2.4, d.boardFall * .35);
      d.boardGrounded = own.grounded; d.boardFall = -own.vy;
    } else if (isWheelVehicle(car)) {
      motion.followAfter = 150; motion.followEase = 350;
      travel = roadChaseHeading(carYaw, own.vx, own.vz, own.vehicleGear);
    }
    // A jet's view is its aim: it is not drawn round behind the jet as a car's is.
    const free = rotor || boat || jet;
    const heading = d.view.placeVehicle(cam, world, spot[0]!, spot[1]!, spot[2]!, c.yaw, c.pitch - (board ? .09 : 0), travel + (board ? .24 : 0), speed, f.dt, !free, motion);
    if (!free) c.yaw = heading;
  } else {
    const slot = driverSlot(car.seats), ch = f.scene.characters;
    const word = session.survivorReact, move = seatMoveOf(word);
    const held = move === JACK_HELD || move === JACK_FREE;
    const driver = car.seats[slot - 1]!;
    if (held) d.mountState.unpack(0, 0, 0, word);
    ch.seat(session.bodyKind, f.bx, f.by, f.bz, carYaw, d.own.state, session.tickClock, spot, slot, vehiclePose);
    const seat = ch.seatPose(session.bodyKind, slot, vehiclePose, spot, carYaw, undefined, d.seated);
    if (!seat || !ch.seatedEye(session.ownKind, seat, spot, held ? d.mountState : undefined, session.renderClock)) {
      const anchor = driver.anchor;
      pointIn(d, at, anchor[0], anchor[1] + .76, anchor[2] + .05);
    }
    if (jet) {
      vehiclePose.cockpit = true;
      d.view.placeCockpit(cam, spot[0]!, spot[1]!, spot[2]!, at, c.yaw, c.pitch, true);
      return;
    }
    const flinch = held ? seatRecoil(word, session.renderClock) : 0;
    const roadWheel = isWheelVehicle(car) && !!car.steeringWheel;
    if (roadWheel) wheelEye(at, spot, 1 - flinch);
    if (move === JACK_HELD) {
      const side = Math.sign(driver.entry[0]), look = d.flinchLook;
      if (f.seatedAim.partnerLook(f.remote, session.driving, d.own.generation!, DOOR_SLOT + slot - 1, spot, look)) {
        const toward = look[0]! - carYaw;
        look[0] = side * Math.max(.75, Math.min(2.35, side * Math.atan2(Math.sin(toward), Math.cos(toward))));
        look[1] = Math.max(-.45, Math.min(.30, look[1]!));
      } else { look[0] = side * Math.PI / 2; look[1] = -.08; }
    }
    const yaw = (d.cockpit.active ? d.cockpit.yaw : c.yaw - carYaw) + flinch * d.flinchLook[0]!;
    const pitch = (d.cockpit.active ? d.cockpit.pitch : c.pitch) + flinch * d.flinchLook[1]!;
    d.view.placeCockpit(cam, spot[0]!, spot[1]!, spot[2]!, at, yaw, pitch - (roadWheel ? WHEEL_DIP * (1 - flinch) : 0));
    if (roadWheel && flinch < .5) cam.nearLimit = .06;
  }
}

/** Authored framing takes precedence over the default boom derived from the saddle and creature's size. */
function mountView(d: Director, f: AppFrame, kind: number, saddle: number): Director["mount"] {
  const reg = f.reg, def = reg.defs[kind], out = d.mount;
  out.turn = out.down = 0;
  if (def?.type === "species" && def.camera) {
    out.up = def.camera.height; out.boom = def.camera.distance; out.forward = def.camera.forward ?? 0;
    return out;
  }
  const seats = mountSeats(reg, kind, saddle), slot = seats ? driverSlot(seats) : 0;
  const size = Math.max(f.scene.characters.reach(kind) ?? 0, reg.bodyHeight[kind]!, 2 * reg.bodyRadius[kind]!);
  out.up = slot > 0 ? seats![slot - 1]!.anchor[1] + 0.75 : reg.bodyHeight[kind]! + 0.5; out.boom = 1.5 + 1.2 * size; out.forward = 0;
  return out;
}

/**
 * Riding, the camera is behind where the rider looks, which the mount turns to and flies along: at the rider's head,
 * on a boom as long as the mount is big, and drawn in by whatever is in the way.
 */
function riding(d: Director, f: AppFrame): void {
  const session = f.session, world = f.world, dt = f.dt, lookYaw = f.lookYaw, lookPitch = f.lookPitch, body = d.own;
  const o = session.own, def = f.reg.defs[session.bodyKind];
  if (def?.id === "core:grayzer" && MOUNT_VIEW.deck) return MOUNT_VIEW.deck(d, f);
  const move = f.reg.tamedMove[body.kind], rows = move?.breach?.raw;
  const breaching = rows && (d.view.surgeView > .02 || d.view.breachView > .02);
  const obstruction = !breaching && def?.type === "species" && def.camera?.avoidBody ? f.scene.prepareCameraBody(body) : null;
  const view = mountView(d, f, body.kind, body.gear[GEAR_WORN]!);
  if (breaching && move) {
    view.boom += rows.surgeViewBack * d.view.surgeView + rows.viewBack * d.view.breachView;
    view.up = move.height * .5 + rows.viewUp * d.view.breachView;
    view.forward = 0;
  }
  MOUNT_VIEW.lean?.(d, f, view);
  MOUNT_VIEW.fly?.(d, f, view);
  const identity = makeHandle(body.id, body.generation!);
  const px = f.bx + Math.sin(body.yaw) * view.forward, pz = f.bz + Math.cos(body.yaw) * view.forward;
  // A posed dinosaur solves body clearance and roof height together. Other mounts anticipate the roof from inside their capsule.
  const pivot = obstruction || breaching ? f.by + view.up : d.mountCamera.height(world, identity, px, pz, f.by + (f.reg.move[body.kind]?.height ?? 1) * .5, f.by + view.up, o.vx, o.vz, dt);
  const yaw = lookYaw + view.turn, pitch = lookPitch - view.down, orbit = d.orbit.place(d.chaseRig(yaw, pitch, view.boom), view.boom, dt);
  const motion = motionOf(d, o.vx, o.vy, o.vz, identity, orbit ? orbit.back : view.boom, !obstruction && !breaching, d.mountCamera.safeY, d.mountCamera.wantedY);
  if (breaching) {
    motion.carryHeight = true;
    motion.focusY = f.by + move!.height * .5;
    const surface = world.hf.waterTop(px, f.by + move!.height * .5, pz);
    if (Number.isFinite(surface)) {
      const crossing = f.by + move!.height * .5 - 1;
      // The camera's height range narrows continuously to the surface as the centre clears a metre.
      const span = .85 * Math.abs(crossing - surface);
      motion.waterFloor = crossing - span;
      motion.waterCeiling = crossing + span;
    }
  } else if (o.mode === MODE_SWIM && (def?.id === "core:baryonyx" || def?.id === "core:basilosaurus")) {
    // Keep the camera with the rider as the saddle goes under, even on a steep dive.
    const surface = world.hf.waterTop(px, f.by + view.up, pz);
    if (Number.isFinite(surface)) {
      const crossing = def.id === "core:basilosaurus" ? pivot - .65 : pivot;
      const height = crossing - surface;
      motion.carryHeight = true;
      motion.focusY = pivot - .95;
      motion.waterCeiling = crossing + (height < 0 ? -.5 : 3) * height;
    }
  }
  d.view.placeVehicle(f.cam, world, px, pivot, pz, orbit ? orbit.yaw : yaw, orbit ? orbit.pitch + CHASE_TILT : pitch, lookYaw, Math.hypot(o.vx, o.vy, o.vz), dt, false,
    motion, obstruction);
}

/** A passenger: behind its host, in its host's cabin, or at its own eye where it sits. */
function seated(d: Director, f: AppFrame): void {
  const session = f.session, c = f.controls, cam = f.cam, world = f.world, r = f.remote, reg = f.reg, dt = f.dt, eye = f.eye, spot = d.seatSpot;
  const passengerVehicle = f.passengerVehicle, cockpitFrame = f.cockpitFrame, chase = f.chase, lookYaw = f.lookYaw, lookPitch = f.lookPitch;
  if (!chase && f.fallen.on) {
    d.view.place(cam, world, f.fallen.x, f.fallen.y, f.fallen.z, lookYaw, lookPitch, dt);
    return;
  }
  let px = f.bx, py = f.by + eye, pz = f.bz, heading = c.yaw, boom: number | undefined, chaseVx = 0, chaseVz = 0;
  if (!chase && passengerVehicle && cockpitFrame) {
    let host = -1;
    for (let i = 0; i < r.count && host < 0; i++) if (r.id[i] === session.own.seat - 1) host = i;
    const anchor = reg.vehicle[r.kind[host] ?? 0]?.seats[session.own.seatSlot - 1]?.anchor;
    if (anchor) {
      pointIn(d, cockpitFrame, anchor[0], anchor[1] + .76, anchor[2] + .05);
      px = spot[0]!; py = spot[1]!; pz = spot[2]!;
    }
  }
  for (let i = 0; i < r.count; i++) {
    const ch = f.scene.characters;
    if (r.id[i] !== session.own.seat - 1 || r.gen[i] !== session.own.seatGen) continue;
    heading = r.yaw[i]!;
    const vehicle = ch.vehicle(r.kind[i]!);
    if (chase) {
      const view = vehicle ? null : mountView(d, f, r.kind[i]!, r.gear[i * GEAR_COUNT + GEAR_WORN]!);
      px = r.x[i]! + Math.sin(heading) * (view?.forward ?? 0); py = r.y[i]! + (view?.up ?? 1); pz = r.z[i]! + Math.cos(heading) * (view?.forward ?? 0);
      if (view) {
        py = d.mountCamera.height(world, makeHandle(r.id[i]!, r.gen[i]!), px, pz, r.y[i]! + (reg.move[r.kind[i]!]?.height ?? 1) * .5, py, undefined, undefined, dt);
        chaseVx = d.mountCamera.vx; chaseVz = d.mountCamera.vz;
      }
      boom = vehicle ? Math.max(6, (reg.vehicle[r.kind[i]!]!.spec.halfLength) * (passengerVehicle ? 2 : 3)) : view?.boom;
    } else if (vehicle) {
      const pose = remoteVehiclePose(r, i, d.hostPose);
      if (ch.seat(r.kind[i]!, r.x[i]!, r.y[i]!, r.z[i]!, heading, d.own.state, r.tick, spot, session.own.seatSlot, pose)) {
        const moving = seatMoveOf(d.own.state.react) ? d.own.state : undefined;
        const seat = ch.seatPose(r.kind[i]!, session.own.seatSlot, pose, spot, heading, moving ? d.own.yaw : undefined, d.seated)!;
        const found = passengerVehicle ? ch.seatedEye(session.ownKind, seat, spot, moving, session.tickClock) : ch.seatedOrigin(session.ownKind, seat, spot, moving, session.tickClock);
        if (found) { px = spot[0]!; py = spot[1]! + (passengerVehicle ? 0 : eye); pz = spot[2]!; }
      }
    } else {
      // On a saddle, the eye is over the seat's origin as the server has it, posed as its creature is drawn.
      const ms = d.mountState;
      r.pose(ms, i);
      ms.seed = bodySeed(r.id[i]!);
      if (ch.seat(r.kind[i]!, r.x[i]!, r.y[i]!, r.z[i]!, heading, ms, r.tick, spot, session.own.seatSlot, undefined, r.gear[i * GEAR_COUNT + GEAR_WORN]!, -1, false, r.grown[i] ? youngScale(reg.birthScale[r.kind[i]!]!, r.span[i]!, r.grown[i]!, r.tick) : 1)) {
        if (pinned(session.own.seatSlot)) spot[1]! -= ch.impaleDrop(session.ownKind);
        px = spot[0]!; py = spot[1]! + eye; pz = spot[2]!;
      }
    }
    break;
  }
  if (!chase && f.seatEye(world, r, session.tickClock, c.yaw, c.pitch, d.posedEye, false)) { px = d.posedEye[0]!; py = d.posedEye[1]!; pz = d.posedEye[2]!; }
  if (chase) {
    const orbit = d.orbit.place(d.chaseRig(lookYaw, lookPitch, boom ?? CHASE_BOOM), boom ?? CHASE_BOOM, dt);
    const motion = boom === undefined ? (orbit ? motionOf(d, 0, 0, 0, undefined, orbit.back) : undefined)
      : motionOf(d, chaseVx, 0, chaseVz, makeHandle(session.own.seat - 1, session.own.seatGen), orbit ? orbit.back : boom, !passengerVehicle, d.mountCamera.safeY, d.mountCamera.wantedY);
    d.view.placeVehicle(cam, world, px, py, pz, orbit ? orbit.yaw : lookYaw, orbit ? orbit.pitch + CHASE_TILT : lookPitch, heading, 0, dt, false, motion);
  } else if (f.passengerCockpit && cockpitFrame) d.view.placeCockpit(cam, px, py, pz, cockpitFrame, d.cockpit.yaw, d.cockpit.pitch);
  else d.view.place(cam, world, px, py, pz, lookYaw, lookPitch, dt);
}

/** On foot, and with no living body: at the eye, over the shoulder, or round the body in the orbit. */
function onFoot(d: Director, f: AppFrame): void {
  // Knocked down or dying, the view rides the ragdoll (fallen.ts).
  const k = f.fallen, body = d.own, eye = d.posedEye;
  const resting = !k.on && f.alive && body.state.emote !== 0 && f.scene.characters.restingEye(body.kind, body.look, body.state, body.tick, body.id, body.yaw, eye);
  const lunge = body.firstPerson && f.alive && !k.on && !resting && !d.orbit.inUse && f.ui.settings.viewKick
    ? strikeLunge(body.state, body.tick) : 0;
  const forward = lunge * Math.cos(f.lookPitch);
  const x = k.on ? k.x : f.bx + (resting ? eye[0]! : forward * Math.sin(f.lookYaw));
  const y = k.on ? k.y : f.by + (resting ? eye[1]! : f.eye + lunge * Math.sin(f.lookPitch));
  const z = k.on ? k.z : f.bz + (resting ? eye[2]! : forward * Math.cos(f.lookYaw));
  const pitch = resting && !f.third ? Math.min(1.5, f.lookPitch + eye[3]!) : f.lookPitch;
  const orbit = d.orbit.place(d.view.own(d.viewRig, f.lookYaw, pitch), ORBIT_BACK, f.dt);
  if (orbit) d.view.placeRig(f.cam, f.world, x, y, z, orbit, f.dt);
  else d.view.place(f.cam, f.world, x, y, z, f.lookYaw, pitch, f.dt);
}

/** The camera faces the survivor beside the desktop card or above the portrait controls. */
function preview(d: Director, f: AppFrame): void {
  const session = f.session, cam = f.cam, body = d.own, creator = f.ui.screen<CreatorBase>("creator"), aspect = f.aspect;
  cam.nearLimit = Infinity;
  body.kind = session.ownKind;
  body.x = session.own.x;
  body.y = session.own.y;
  body.z = session.own.z;
  body.yaw = creator.turn;
  body.turntable = true;
  body.tick = f.nowMs / (1000 / 30);
  body.firstPerson = false;
  body.id = 0;
  body.look = creator.look;
  body.gear.fill(0);
  body.state.unpack(0);
  body.state.seed = 0;
  f.scene.own = body;
  f.scene.hour = 12;
  const face = creator.faceTab;
  cam.yaw = Math.PI;
  cam.roll = 0;
  if (aspect <= 1) {
    const ui = f.ui.frame, safeTop = ui.top * ui.unit / f.height, safeBottom = ui.bottom * ui.unit / f.height;
    const stage = (1 - safeTop - safeBottom) * CREATOR_PREVIEW_SHARE;
    const upper = safeTop + .07 * stage, lower = safeTop + .93 * stage;
    const tangent = Math.tan(cam.fovY / 2);
    const highRay = Math.atan((1 - 2 * upper) * tangent), lowRay = Math.atan((1 - 2 * lower) * tangent);
    // Equal angles above and below the subject's midpoint put both ends inside the preview.
    const high = face ? 1.97 : 2.02, low = face ? 1.30 : -.03;
    cam.x = body.x;
    cam.y = body.y + (high + low) / 2;
    cam.z = body.z + (high - low) / (2 * Math.tan((highRay - lowRay) / 2));
    cam.pitch = -(highRay + lowRay) / 2;
    return;
  }
  const back = face ? .7 : 3.3;
  const side = back * Math.tan(cam.fovY / 2) * aspect * Math.min(0.42, 190 / (360 * aspect));
  cam.x = body.x + side;
  cam.y = body.y + (face ? 1.6 : 1.15);
  cam.z = body.z + back;
  cam.pitch = face ? 0 : -0.06;
}
