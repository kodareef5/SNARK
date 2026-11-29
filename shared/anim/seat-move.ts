import { quatRotate, quatUnrotate, type Numbers } from "../math/quat.ts";
import { clamp } from "../math/scalar.ts";
import type { Seat } from "../sim/seats.ts";
import { vehicleRotation, type VehicleFrame } from "../sim/vehicle-frame.ts";
import { isJetVehicle, isWheelVehicle, type VehicleDefinition } from "../sim/vehicle.ts";
import { blendPose, Pose } from "./clip.ts";
import { HUMAN, HUMAN_BONES } from "./human.ts";
import { mountPose, type MountMotionProfile } from "./mount.ts";
import { JACK_FREE, JACK_HAUL, JACK_HELD, JACK_WIND, JACKED_OUT, reactAge, reactFrames, seatMoveOf, seatOffsetX, seatOffsetZ } from "./reactions.ts";

const q = new Float64Array(4), right = new Float64Array(3), up = new Float64Array(3), forward = new Float64Array(3);
const adjustment = new Float64Array(3), enter = new Pose(HUMAN_BONES);

function ease(t: number): number {
  const k = clamp(t, 0, 1);
  return k * k * (3 - 2 * k);
}

/** A zero-length wind word holds the grab after a pull outlasts its packed clock. */
function phase(word: number, tick: number, most = 126): number {
  const length = reactFrames(word);
  return length ? clamp(reactAge(word, tick) / Math.max(1, Math.min(most, length - 1)), 0, 1) : 1;
}

/** A driver already recoiling when grabbed or let go starts the next move there. */
export function seatRecoil(word: number, tick: number): number {
  const move = seatMoveOf(word), from = clamp(seatOffsetX(word), 0, 1);
  if (move === JACK_HELD) return from + (1 - from) * ease(phase(word, tick, 8));
  return move === JACK_FREE ? from * (1 - ease(phase(word, tick))) : 0;
}

/** The share of the thief's starting position and turn still visible on the way to the door. */
export function seatApproach(word: number, tick: number): number {
  return 1 - ease(phase(word, tick, 6));
}

/** The foot position outside the door, in the car's frame. A rolled chassis can overhang its door. */
export function doorStand(def: VehicleDefinition, seat: Seat, radius = .4, out: Numbers = [0, 0, 0], carrier?: VehicleFrame): Numbers {
  const spec = def.spec, side = seat.entry[0] >= 0 ? 1 : -1;
  out[0] = side * (isJetVehicle(def) ? Math.abs(seat.entry[0]) : Math.max(Math.abs(seat.entry[0]), spec.halfWidth + radius + .08));
  out[1] = seat.entry[1]; out[2] = seat.entry[2];
  if (!carrier || !isWheelVehicle(def)) return out;
  vehicleRotation(carrier, q);
  quatRotate(q, 0, 1, 0, 0, right, 0); quatRotate(q, 0, 0, 1, 0, up, 0); quatRotate(q, 0, 0, 0, 1, forward, 0);
  const length = Math.sqrt(right[0]! * right[0]! + right[2]! * right[2]!);
  if (length <= .7 || up[1]! <= .7) return out;
  const nx = side * right[0]! / length, nz = side * right[2]! / length;
  const lean = up[0]! * nx + up[2]! * nz, along = forward[0]! * nx + forward[2]! * nz;
  const extent = spec.halfWidth * length + spec.halfLength * Math.abs(along) + spec.height * Math.max(0, lean);
  const extra = extent + radius + .08 - (side * length * out[0]! + lean * out[1]! + along * out[2]!);
  if (extra > 0) {
    quatUnrotate(q, 0, nx * extra, -lean * extra / up[1]!, nz * extra, adjustment, 0);
    out[0]! += adjustment[0]!; out[1]! += adjustment[1]!; out[2]! += adjustment[2]!;
  }
  return out;
}

/** The move's pelvis target in the chassis frame, before the seated body's cabin fit. */
export function seatMovePlace(def: VehicleDefinition, seat: Seat, word: number, tick: number, out: Numbers = [0, 0, 0], carrier?: VehicleFrame): Numbers {
  const move = seatMoveOf(word), a = seat.anchor;
  if (move !== JACK_WIND && move !== JACK_HAUL && move !== JACKED_OUT) {
    out[0] = a[0]; out[1] = a[1]; out[2] = a[2];
    return out;
  }
  doorStand(def, seat, .4, out, carrier);
  out[1]! += HUMAN.rest[1]!;
  if (move === JACK_WIND) {
    const left = seatApproach(word, tick);
    out[0]! += seatOffsetX(word) * left; out[2]! += seatOffsetZ(word) * left;
  } else if (move === JACK_HAUL) {
    const k = ease(phase(word, tick));
    for (let i = 0; i < 3; i++) out[i]! += (a[i]! - out[i]!) * k;
  } else {
    const side = seat.entry[0] >= 0 ? 1 : -1, k = phase(word, tick);
    const outside = side * Math.max(Math.abs(out[0]!), def.spec.halfWidth + .5);
    const sill = side * def.spec.halfWidth;
    if (k < .5) {
      const t = ease(2 * k);
      out[0] = a[0] + (sill - a[0]) * t;
      out[1] = a[1] + (out[1]! - .12 - a[1]) * t;
      out[2] = a[2] + (out[2]! - a[2]) * t;
    } else {
      const t = ease(2 * k - 1);
      out[0] = sill + (outside - sill) * t;
      out[1]! -= .12 * (1 - t);
    }
  }
  return out;
}

/** Samples a door pose and returns its weight over the driver's fitted pose. */
export function seatMovePose(profile: MountMotionProfile, seat: Seat, word: number, tick: number, out: Pose): number {
  const move = seatMoveOf(word), side = seat.entry[0] >= 0 ? 1 : -1, t = phase(word, tick);
  if (move === JACK_WIND || move === JACK_HAUL) {
    mountPose(profile, { role: "carjack", side, tick: move === JACK_WIND ? t : 1, startTick: 0, durationTicks: 1 }, out);
    if (move === JACK_WIND) return 1;
    mountPose(profile, { role: "enter", side, tick: .5 + .5 * t, startTick: 0, durationTicks: 1 }, enter);
    blendPose(out, out, enter, ease(t * 2));
    return 1 - ease(t * 2 - 1);
  }
  const recoil = 1 / 3;
  mountPose(profile, { role: "displaced", side, tick: move === JACKED_OUT ? recoil + (.84 - recoil) * t : recoil, startTick: 0, durationTicks: 1 }, out);
  if (move === JACK_HELD || move === JACK_FREE) return seatRecoil(word, tick);
  return 1;
}
