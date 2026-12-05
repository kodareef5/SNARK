// The riders' seats and poses, given to the characters' pass as the vehicles' code comes (vehicle-late.ts).

import { createMountMotion, mountPose } from "../../shared/anim/mount.ts";
import { occupantPose, poseSeated, seatBody, seatOrigin } from "../../shared/anim/occupant.ts";
import { fitRiderControls } from "../../shared/anim/rider-controls.ts";
import { RiderGrips } from "../../shared/anim/rider-grips.ts";
import { RiderSoles, soleOffsets } from "../../shared/anim/rider-soles.ts";
import { fitSeatControls } from "../../shared/anim/seat-controls.ts";
import { seatFit } from "../../shared/anim/seat-fit.ts";
import { SkateBlend } from "../../shared/anim/skate-rig.ts";
import { skateDeckRotation } from "../../shared/anim/skate.ts";
import { PatrolLights } from "./render/patrol-lights.ts";
import { RotorBlur } from "./render/rotor-blur.ts";
import { ThrusterPlumes } from "./render/thruster-plumes.ts";
import { TireContacts } from "./render/tire-contact.ts";
import { RIDE_CODE } from "./ride-load.ts";

RIDE_CODE.code = {
  mount: createMountMotion(),
  mountPose, poseSeated, occupantPose, seatBody, seatOrigin, seatFit, fitRiderControls, fitSeatControls, skateDeckRotation, soleOffsets,
  soles: () => new RiderSoles(),
  grips: () => new RiderGrips(),
  skate: () => new SkateBlend(),
  cards: () => ({ tireContacts: new TireContacts(), rotorBlur: new RotorBlur(), patrolLights: new PatrolLights(), thrusterPlumes: new ThrusterPlumes() }),
};
