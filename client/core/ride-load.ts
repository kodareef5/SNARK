// The riders' code comes with the vehicles' (vehicle-late.ts fills RIDE_CODE from vehicle-ride.ts): the seats' motions
// and fits, a rider's grips and soles, a skater on its board, and the cards drawn on vehicles (tire contacts, rotor blur,
// patrol lights, thruster plumes). Until it comes a rider sits in the plain seated pose at its seat, a skater stands on
// its board, a board stands at rest, and no vehicle cards are drawn.

import type { MountMotionProfile, mountPose } from "../../shared/anim/mount.ts";
import type { occupantPose, poseSeated, seatBody, seatOrigin } from "../../shared/anim/occupant.ts";
import type { fitRiderControls } from "../../shared/anim/rider-controls.ts";
import type { RiderGrips } from "../../shared/anim/rider-grips.ts";
import type { RiderSoles, soleOffsets } from "../../shared/anim/rider-soles.ts";
import type { fitSeatControls } from "../../shared/anim/seat-controls.ts";
import type { seatFit } from "../../shared/anim/seat-fit.ts";
import type { SkateBlend } from "../../shared/anim/skate-rig.ts";
import type { skateDeckRotation } from "../../shared/anim/skate.ts";
import type { PatrolLights } from "./render/patrol-lights.ts";
import type { RotorBlur } from "./render/rotor-blur.ts";
import type { ThrusterPlumes } from "./render/thruster-plumes.ts";
import type { TireContacts } from "./render/tire-contact.ts";

/** The cards drawn on vehicles, made once per Characters. */
export interface RideCards {
  readonly tireContacts: TireContacts;
  readonly rotorBlur: RotorBlur;
  readonly patrolLights: PatrolLights;
  readonly thrusterPlumes: ThrusterPlumes;
}

/** What the late file gives the characters' pass. */
export interface RideCode {
  readonly mount: MountMotionProfile;
  readonly mountPose: typeof mountPose;
  readonly poseSeated: typeof poseSeated;
  readonly occupantPose: typeof occupantPose;
  readonly seatBody: typeof seatBody;
  readonly seatOrigin: typeof seatOrigin;
  readonly seatFit: typeof seatFit;
  readonly fitRiderControls: typeof fitRiderControls;
  readonly fitSeatControls: typeof fitSeatControls;
  readonly skateDeckRotation: typeof skateDeckRotation;
  readonly soleOffsets: typeof soleOffsets;
  soles(): RiderSoles;
  grips(): RiderGrips;
  skate(): SkateBlend;
  cards(): RideCards;
}

/** The riders' code, once it has come. */
export const RIDE_CODE: { code: RideCode | null } = { code: null };
