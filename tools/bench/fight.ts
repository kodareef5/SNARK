import type { Camera } from "../../client/core/render/camera.ts";
import type { RemoteSample } from "../../client/core/session.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { Rng } from "../../shared/rng.ts";
import { ACT_NONE, ACT_SWING } from "../../shared/sim/weapon.ts";
import type { Registry } from "../../shared/content/registry.ts";

/** Forty bodies fighting in front of the camera at `yaw`: half survivors swinging, half their tames running at them, 4 to 34 m off. */
export function fillFight(reg: Registry, remote: RemoteSample, cam: Camera, ground: (x: number, z: number) => number, n: number): void {
  const kinds = [reg.index.get("core:survivor")!, reg.index.get("core:raptor")!, reg.index.get("core:parasaur")!];
  const rng = new Rng(41);
  const st = new AnimState();
  const half = Math.tan(cam.fovY / 2) * cam.aspect * 0.8;
  for (let i = 0; i < n; i++) {
    const ahead = 4 + rng.float() * 30;
    const aside = (rng.float() * 2 - 1) * half * ahead;
    // Ahead and to the right, as Camera looks.
    const [fx, fz] = [Math.sin(cam.yaw), Math.cos(cam.yaw)];
    const [x, z] = [cam.x + fx * ahead - fz * aside, cam.z + fz * ahead + fx * aside];
    remote.id[i] = i + 1;
    remote.kind[i] = i % 2 === 0 ? kinds[0]! : kinds[1 + ((i >> 1) % 2)]!;
    [remote.x[i], remote.y[i], remote.z[i], remote.yaw[i], remote.flags[i]] = [x, ground(x, z), z, rng.float() * Math.PI * 2, 1];
    st.setMotion(i % 2 === 0 ? 0 : 4 + rng.float() * 4, 0, 0, 0);
    st.setAction(i % 2 === 0 ? ACT_SWING : ACT_NONE, 0, 0);
    remote.anim[i] = st.pack();
  }
  remote.count = n;
}
