// Rotor craft: helicopters, the air carrier and the survey drone (shared/sim/helicopter.ts). Their steps are in
// family-steps.ts.

import { helicopterMeetsCapsule, helicopterMeetsKind, helicopterMeetsVehicle, helicopterPlacement } from "../../world/helicopter.ts";
import { helicopterShapes } from "../../world/vehicle-shapes.ts";
import type { VehicleFamily } from "../families.ts";
import { type RotorVehicleDefinition, type VehicleDefinition } from "../vehicle.ts";
import { validateHelicopterSpec } from "../vehicle-checks.ts";

const vec = (v: unknown): boolean => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
const bone = (n: unknown): boolean => typeof n === "string" && n.length > 0 && n.length <= 64;

export const ROTOR: VehicleFamily<RotorVehicleDefinition> = {
  name: "rotor",
  is: (d: VehicleDefinition): d is RotorVehicleDefinition => d.movement === "rotor",
  validateSpec(d) {
    validateHelicopterSpec(d.spec);
  },
  validateRig(d) {
    if (d.wheels.length || d.steeringWheel || !Array.isArray(d.rotors) || d.rotors.length < 1 || d.rotors.length > 4) throw new Error("invalid helicopter rig");
    for (const rotor of d.rotors) {
      const n = rotor.axis;
      if (!bone(rotor.bone) || !vec(rotor.at) || !vec(n) || Math.abs(n[0] * n[0] + n[1] * n[1] + n[2] * n[2] - 1) > 1e-6 ||
        !Number.isFinite(rotor.radius) || rotor.radius <= 0 || rotor.radius > 16 || !Number.isFinite(rotor.ratio) || rotor.ratio === 0 || Math.abs(rotor.ratio) > 16) throw new Error("invalid helicopter rotor");
      if (rotor.blur && (!Number.isInteger(rotor.blur.blades) || rotor.blur.blades < 2 || rotor.blur.blades > 8 || !Number.isFinite(rotor.blur.chord) || rotor.blur.chord <= 0 || rotor.blur.chord > rotor.radius)) throw new Error("invalid helicopter rotor blur");
    }
  },
  parts: (def) => helicopterShapes(def),
  mounts: () => null,
  joints: () => undefined,
  jointPivot: () => undefined,
  hazard: "rotor",
  clearSlack: 0,
  supports: (world, x, y, z, yaw, def) => helicopterPlacement(world, x, y, z, yaw, def),
  // Its cabin's box, as its shapes have it, with the engine's and any other authored box beside it.
  movers(def) {
    const s = def.spec, low = s.clearance > 0 ? s.clearance : 0;
    const boxes = [0, (low + s.height) / 2, 0, s.halfWidth, (s.height - low) / 2, s.halfLength];
    for (const b of [...(s.engineBox ? [s.engineBox] : []), ...(s.bodyBoxes ?? [])]) boxes.push(b.at[0]!, b.at[1]!, b.at[2]!, b.half[0]!, b.half[1]!, b.half[2]!);
    return boxes;
  },
  meetsCapsule: (def, frame, x, y, z, radius, height) => helicopterMeetsCapsule(def, frame, x, y, z, radius, height),
  meetsVehicle: (def, frame, other, otherFrame) => helicopterMeetsVehicle(def, frame, other, otherFrame),
  meetsKind: (def, parts, kind, sx, sy, sz, syaw, stw, frame, slack) => helicopterMeetsKind(parts, kind, sx, sy, sz, syaw, stw, def, frame, slack),
};
