import { MAST_FORWARD, MAST_HEIGHT, COLLECT_REACH } from "../../../shared/grayzer.ts";
import { makeHandle } from "../../../shared/ids.ts";
import { CHASE_TILT } from "../viewpoint.ts";
import { MOUNT_VIEW, motionOf } from "./place.ts";

// The rider sits above the deck. Starting the camera under it treats the floor as a roof.
MOUNT_VIEW.deck = (d, f) => {
  const { bx, by, bz, lookYaw, lookPitch, cam, dt } = f;
  const body = d.own, own = f.session.own;
  const x = bx + Math.sin(body.yaw) * MAST_FORWARD, y = by + MAST_HEIGHT, z = bz + Math.cos(body.yaw) * MAST_FORWARD;
  const boom = 22;
  const orbit = d.orbit.place(d.chaseRig(lookYaw, lookPitch, boom), boom, dt);
  const motion = motionOf(d, own.vx, own.vy, own.vz, makeHandle(body.id, body.generation!), orbit?.back ?? boom);
  d.view.placeVehicle(cam, f.world, x, y, z, orbit?.yaw ?? lookYaw + .59, orbit ? orbit.pitch + CHASE_TILT : lookPitch,
    lookYaw, Math.hypot(own.vx, own.vy, own.vz), dt, false, motion);
  if (orbit) return;
  // Converge on the mast sight at ground level without snapping between targets.
  const reach = Math.min(COLLECT_REACH, MAST_HEIGHT / Math.max(.01, -Math.sin(lookPitch)));
  const dx = x - cam.x + Math.sin(lookYaw) * Math.cos(lookPitch) * reach;
  const dz = z - cam.z + Math.cos(lookYaw) * Math.cos(lookPitch) * reach;
  cam.yaw = Math.atan2(dx, dz);
  cam.pitch = Math.atan2(y - cam.y + Math.sin(lookPitch) * reach, Math.hypot(dx, dz));
};
