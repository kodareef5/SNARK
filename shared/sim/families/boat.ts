// Boats: a hull that floats, driven by one or two propellers (shared/sim/boat.ts). Their step is in family-steps.ts.

import { boatMeetsCapsule, boatMeetsKind, boatMeetsVehicle, boatPlacement } from "../../world/boat.ts";
import { boatJoints, boatMounts, boatShapes } from "../../world/vehicle-shapes.ts";
import type { VehicleFamily } from "../families.ts";
import { boatDrives, type BoatVehicleDefinition, type VehicleDefinition } from "../vehicle.ts";
import { validateBoatSpec } from "../vehicle-checks.ts";

const vec = (v: unknown): boolean => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
const bone = (n: unknown): boolean => typeof n === "string" && n.length > 0 && n.length <= 64;

export const BOAT: VehicleFamily<BoatVehicleDefinition> = {
  name: "boat",
  is: (d: VehicleDefinition): d is BoatVehicleDefinition => d.movement === "boat",
  validateSpec(d) {
    validateBoatSpec(d.spec);
    if (d.family !== undefined && !["offshore", "jon", "pwc", "yacht", "catamaran"].includes(d.family)) throw new Error("invalid boat family");
  },
  validateRig(d) {
    if (d.wheels.length) throw new Error("invalid boat rig");
    if (d.boarding && ![d.boarding.water, d.boarding.ladder, d.boarding.deck].every(vec)) throw new Error("invalid boat boarding route");
    if (d.secondDrive && !d.spec.secondDrive) throw new Error("second boat drive rig has no physical drive");
    for (const p of [d.propeller, d.outboard, d.secondDrive?.propeller, d.secondDrive?.outboard]) if (p && (!bone(p.bone) || !vec(p.axis) || Math.abs(p.axis[0] * p.axis[0] + p.axis[1] * p.axis[1] + p.axis[2] * p.axis[2] - 1) > 1e-6 ||
      !Number.isFinite(p.ratio) || p.ratio === 0 || Math.abs(p.ratio) > 16)) throw new Error("invalid boat propulsion rig");
  },
  parts: (def) => boatShapes(def),
  mounts: (def, frame) => boatMounts(frame, def.spec),
  joints: (def, from, to) => boatJoints(from, to, def.spec),
  jointPivot: (def, joint) => boatDrives(def.spec)[joint]?.outboard?.pivot,
  hazard: "propeller",
  clearSlack: 0,
  supports: (world, x, y, z, yaw, def) => boatPlacement(world, x, y, z, yaw, def),
  movers(def) {
    const s = def.spec, low = s.clearance > 0 ? s.clearance : 0;
    return [0, (low + s.height) / 2, 0, s.halfWidth, (s.height - low) / 2, s.halfLength];
  },
  meetsCapsule: (def, frame, x, y, z, radius, height) => boatMeetsCapsule(def, frame, x, y, z, radius, height),
  meetsVehicle: (def, frame, other, otherFrame) => boatMeetsVehicle(def, frame, other, otherFrame),
  meetsKind: (def, parts, kind, sx, sy, sz, syaw, stw, frame, slack) => boatMeetsKind(parts, kind, sx, sy, sz, syaw, stw, def, frame, slack),
};
