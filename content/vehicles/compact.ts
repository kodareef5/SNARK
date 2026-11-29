// First original vehicle in the actual game's species registry. Presentation lives in its asset source.
import { COMPACT_ART } from "./compact-art.ts";
import { withRooms } from "./cabin-room.ts";
import type { SpeciesDef } from "../../shared/content/defs.ts";
import type { WheelVehicleDefinition } from "../../shared/sim/vehicle.ts";

import { COMPACT } from "../../shared/sim/compact.ts";
export { COMPACT } from "../../shared/sim/compact.ts";

// The surfaces are the ground's as well as the road pieces': one table, shared/world/vehicle-surface.ts.
export { ASPHALT, GRAVEL, MUD } from "../../shared/world/vehicle-surface.ts";

// Doors, wheels and the steering wheel name the rig's bones; each seat's anchor is its rig socket's point
// (assets/source/core/vehicles/compact/ref/DESIGN.md), and the anchor is what server and client both use.
export const ROAD_CAR: WheelVehicleDefinition = {
  id: "core:compact", frame: "car", spec: COMPACT,
  seats: withRooms("core:compact", [
    { id: "driver", driver: true, anchor: [0.42, 0.59, 0.12], entry: [1.25, 0, 0.12], door: 0 },
    { id: "passenger", anchor: [-0.42, 0.59, 0.12], entry: [-1.25, 0, 0.12], door: 1 },
  ]),
  doors: [
    { bone: "door_left", hinge: COMPACT_ART.anchors.door_left, axis: [0, 1, 0], open: -1.1, openTicks: 6, closeTicks: 10 },
    { bone: "door_right", hinge: COMPACT_ART.anchors.door_right, axis: [0, 1, 0], open: 1.1, openTicks: 6, closeTicks: 10 },
  ],
  wheels: [
    { bone: "wheel_front_left", steers: true }, { bone: "wheel_front_right", steers: true },
    { bone: "wheel_rear_left" }, { bone: "wheel_rear_right" },
  ],
  steeringWheel: { bone: "steering_wheel", axis: [0, 0, 1], ratio: -4.5 },
  actionTicks: 18,
  // The door sills: the side windows are down and the screens open in the middle (DESIGN.md).
  beltline: 0.95,
  shotPanels: COMPACT_ART.shotPanels,
};

export const COMPACT_VEHICLE: WheelVehicleDefinition = {
  ...ROAD_CAR,
  seats: ROAD_CAR.seats.map(seat => seat.driver ? { ...seat, pose: "drive",
    controls: { style: "helm", left: [.606, .89, .55], right: [.234, .89, .55],
      turn: { pivot: COMPACT_ART.anchors.steering, axis: [0, 0, 1], ratio: ROAD_CAR.steeringWheel!.ratio } } } : seat),
  doors: ROAD_CAR.doors.map((door, i) => ({ ...door, handle: [i ? -.8345 : .8345, .750, -.555] as const })),
};

/** Uses normal entity health, cargo and ownership; the vehicle controller supplies all movement. */
export const COMPACT_SPECIES: SpeciesDef = {
  type:"species", class:"vehicle", id:"core:compact", aliases:["compact", "car"],
  mesh:"core:compact", skeleton:"core:compact", color:9,
  radius:.9, height:1.5, eyeHeight:1.11,
  walkSpeed:.01, sprintMul:1, jumpSpeed:.01, still:true,
  mass:1100, slots:24, keeps:1, fists:0,
  stats:{health:[800,0,0],stamina:[40,0,0],weight:[400,0,0]},
  // Its paint, seats and wheels take colour as a creature's regions take dye (the asset paints regions 0 to 2).
  regions: [
    { name: "Paint", colors: [232, 90, 230, 233, 22, 29, 41, 136, 124, 28, 213, 226].map((c) => [c, 1] as const) },
    { name: "Upholstery", colors: [220, 230, 97, 22, 103].map((c) => [c, 1] as const) },
    { name: "Wheels", colors: [91, 84, 230, 232, 166].map((c) => [c, 1] as const) },
    null, null, null,
  ],
  vehicle:COMPACT_VEHICLE,
};
