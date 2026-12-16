// Gripping a ladder changes the requested velocity, never position. The usual swept body motion checks every rung.
import { clamp, detCos, detSin } from "../math/scalar.ts";
import { Found, type StructureStore } from "../world/structures.ts";

const nearby = new Found(16);
const grip = { x: 0, y: 0, z: 0 };
export const CLIMB_SPEED = 2.5;
export const LADDER_SPACE = .045;

/** Facing the rungs, forward climbs and backward descends. Release to hang, turn or strafe to let go.
 * The grip is derived entirely from predicted inputs and the local geometry. No replicated attachment can go stale. */
export function onLadder(store: StructureStore, x: number, y: number, z: number, radius: number,
    sin: number, cos: number, forward: number, grounded: boolean) {
  const forms = store.forms;
  if (!forms || grounded && forward < .15) return;
  const n = store.query(x - 1, z - 1, x + 1, z + 1, nearby, y - .2, y + .35);
  for (let i = 0; i < n; i++) {
    const ref = nearby.refs[i]!, t = store.chunks[ref >>> 16]!, j = ref & 65535;
    const kind = t.kind[j]!, f = forms.def[kind];
    if (!f?.hangs?.includes("ladder")) continue;
    const yaw = t.yaw[j]! * Math.PI / 32768, nx = detSin(yaw), nz = detCos(yaw);
    if (nx * sin + nz * cos > -.78) continue;
    const dx = x - t.x[j]!, dz = z - t.z[j]!, across = dx * nz - dz * nx;
    const out = dx * nx + dz * nz, front = (f.off ?? 0) + f.thick / 2 + radius;
    if (Math.abs(across) > .34 || out < front - .045 || out > front + .2) continue;
    const top = t.y[j]! + store.halfY[kind]!;
    if (y < t.y[j]! - store.halfY[kind]! - .28 || y > top + (forward < -.15 ? .18 : .015)) continue;
    const align = clamp(-across * 8, -1, 1), normal = (front + LADDER_SPACE - out) * 8;
    grip.x = nx * normal + nz * align;
    grip.z = nz * normal - nx * align;
    grip.y = Math.abs(forward) < .15 ? 0 : forward * CLIMB_SPEED;
    return grip;
  }
}
