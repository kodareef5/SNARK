// What the use key says at a vehicle the client sees: the prompt under the crosshair, and on a phone the button by the
// thumb (client/core/ui/touch.ts, usePrompt), which is there only while the prompt names the key. The server decides
// every seat (server/urban.ts) by the same rules: a vehicle is looked at by its hull (vehicle-look.ts), and a boat boarded
// wherever along it a body can climb over (shared/sim/boat-boarding.ts). It comes with the vehicles' code.

import type { Registry } from "../../shared/content/registry.ts";
import { BOARD_FAR, BOARD_HIGH, boatBoarding, type BoatBoard } from "../../shared/sim/boat-boarding.ts";
import { BOARD_REACH } from "../../shared/sim/skate-state.ts";
import { isSkateboard } from "../../shared/sim/vehicle.ts";
import { vehiclePoint } from "../../shared/sim/vehicle-frame.ts";
import type { VehicleRenderPose } from "./render/characters.ts";
import type { RemoteSample } from "./session.ts";
import { remoteVehiclePose } from "./vehicle-view.ts";

const pose: VehicleRenderPose = { pitch: 0, roll: 0, steering: 0, wheelAngle: 0 };
const at = [0, 0, 0];
const board: BoatBoard = { x: 0, y: 0, z: 0, top: 0 };

/**
 * The prompt for vehicle `hit` of the sample, seen by a body with its feet at (ox, oy, oz), `swimming` or not, and the
 * water's surface at `water` there. A driver on `pvpTeam` keeps the seat.
 */
export function vehiclePrompt(reg: Registry, r: RemoteSample, hit: number, ox: number, oy: number, oz: number, water: number, swimming: boolean, pvpTeam = 0): string {
  const car = reg.vehicle[r.kind[hit]!]!;
  if (car.seats.length === 0) return "";
  const frame = { ...remoteVehiclePose(r, hit, pose), x: r.x[hit]!, y: r.y[hit]!, z: r.z[hit]!, yaw: r.yaw[hit]! };
  if (car.movement === "boat") {
    // The server also asks that a body out of the water stand on something; a jump beside a boat is not refused here.
    const reach = boatBoarding(car, frame, ox, oy, oz, water, swimming, true, board);
    if (reach === BOARD_FAR) return "Come alongside to board";
    if (reach === BOARD_HIGH) return "Too high to climb aboard here";
    for (let slot = 1; slot <= car.seats.length; slot++) {
      let occupied = false;
      for (let j = 0; j < r.count; j++) if (r.seat[j] === r.id[hit]! + 1 && r.seatGen[j] === r.gen[hit] && r.seatSlot[j] === slot) occupied = true;
      if (!occupied) return car.seats[slot - 1]!.driver ? "E  take helm" : "E  board as passenger";
    }
    return "Boat full";
  }
  let slot = 0, near = Infinity;
  for (let j = 0; j < car.seats.length; j++) {
    vehiclePoint(frame, car.seats[j]!.entry, at);
    const d = Math.hypot(ox - at[0]!, oz - at[2]!);
    if (d < near) { near = d; slot = j; }
  }
  const occupant = (k: number): number => {
    for (let j = 0; j < r.count; j++) if (r.seat[j] === r.id[hit]! + 1 && r.seatGen[j] === r.gen[hit] && r.seatSlot[j] === k + 1) return j;
    return -1;
  };
  const door = car.seats[slot]!;
  if (door.pose === "skate") return occupant(slot) >= 0 ? "Skateboard occupied" : "E  ride skateboard   F  pick up";
  if (door.driver) {
    const driver = occupant(slot);
    if (driver < 0) return "E  enter driver seat";
    return pvpTeam !== 0 && r.team[driver] === pvpTeam ? "Driver seat occupied" : "E  carjack driver";
  }
  // Passenger seats may share one door, as the bus's do: the server takes the first free one behind it.
  for (let k = 0; k < car.seats.length; k++) {
    const seat = car.seats[k]!;
    if (!seat.driver && seat.door === door.door && seat.entry.every((n, i) => n === door.entry[i]) && occupant(k) < 0) return "E  enter passenger seat";
  }
  return "Passenger seat occupied";
}

/** Whether a free board of `team` lies within reach of a survivor standing at (x, y, z): E aimed at nothing rides it. */
export function nearbyBoard(reg: Registry, r: RemoteSample, team: number, x: number, y: number, z: number): boolean {
  for (let i = 0; i < r.count; i++) {
    if (r.team[i] !== team || !isSkateboard(reg.vehicle[r.kind[i]!]) || Math.abs(r.y[i]! - y) > 1.2 || Math.hypot(r.x[i]! - x, r.z[i]! - z) > BOARD_REACH) continue;
    let taken = false;
    for (let j = 0; j < r.count && !taken; j++) taken = r.seat[j] === r.id[i]! + 1 && r.seatGen[j] === r.gen[i];
    if (!taken) return true;
  }
  return false;
}
