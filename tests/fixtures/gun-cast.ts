// A survivor holding a gun, and two others just ahead holding the same, drawn once; and what Characters says of the
// guns' muzzles (client/core/render/characters.ts firedFrom).

import { expect } from "bun:test";
import { Camera } from "../../client/core/render/camera.ts";
import type { Characters } from "../../client/core/render/characters.ts";
import { DRAW_NEAR, DRAW_SKINNED } from "../../client/core/render/packet.ts";
import { Scene, type OwnBody } from "../../client/core/render/scene.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { SOURCE_BODY } from "../../client/core/emitters.ts";
import { AnimState, PITCH_STEPS } from "../../shared/anim/pose.ts";
import { HELD_MUZZLE } from "../../shared/content/kinds/weapons.ts";
import { GEAR_COUNT, GEAR_HELD } from "../../shared/sim/entities.ts";
import { ACT_NONE } from "../../shared/sim/weapon.ts";
import { corePack } from "./pack.ts";
import { coreRegistry, flatWorld } from "./world.ts";

export const reg = coreRegistry();
export const item = (s: string) => reg.index.get("core:" + s)!;

/** The muzzle and barrel of the gun that fired a round of `ammo` from the eye at (x, 1.62, z): the viewer's (`own`), body `id`'s, or the nearest. */
export const bore = (ch: Characters, x: number, z: number, ammo: number, own: boolean, tip: number[], axis: number[], id = -1): boolean =>
  ch.firedFrom({ kind: SOURCE_BODY, id, own, ammo, x, y: 1.62, z }, HELD_MUZZLE, tip, axis);

/** The viewer, body 8, holding `gun` with its eye at (100, 1.62, 100), and bodies 9 and 0 just ahead holding the same. */
export function cast(firstPerson: boolean, yaw: number, pitch: number, gun: string, hold: number, act = ACT_NONE, elapsed = 2) {
  const w = flatWorld(4);
  const scene = new Scene({ dims: w.dims, hf: w.hf, structs: w.structs }, reg, corePack());
  const cam = new Camera();
  [cam.x, cam.y, cam.z, cam.yaw] = [100, 1.62, firstPerson ? 100 : 96, 0];
  const st = new AnimState();
  st.setMotion(0, 0, yaw, pitch);
  st.setAction(act, hold, 100 - elapsed);
  const gear = new Uint16Array(GEAR_COUNT);
  gear[GEAR_HELD] = item(gun);
  const own: OwnBody = { id: 8, kind: item("survivor"), x: 100, y: 0, z: 100, yaw, tick: 100, firstPerson,
    state: st, gear, look: null, colors: new Uint8Array(6) };
  scene.own = own;
  const rem = new RemoteSample();
  rem.count = 2;
  rem.tick = 100;
  for (let i = 0; i < rem.count; i++) {
    rem.id[i] = i === 0 ? 9 : 0;
    rem.kind[i] = own.kind;
    rem.flags[i] = 1;
    rem.x[i] = 100.4 + i * .2;
    rem.z[i] = 100.9;
    rem.yaw[i] = yaw;
    rem.anim[i] = st.pack();
    rem.gear[i * GEAR_COUNT + GEAR_HELD] = gear[GEAR_HELD]!;
  }
  const packet = scene.build(cam, rem);
  return { ch: scene.characters, packet, scene, cam, rem };
}

/** A raised `gun` is drawn in both views with its barrel along the sight line and its muzzle where its shot leaves. */
export function expectSighted(gun: string, ammo: string, hold: number): void {
  const d = reg.defs[item(gun)]!;
  const mesh = corePack().header.meshes.findIndex((m) => d.type === "item" && m.id === d.weapon?.mesh);
  for (const first of [false, true]) {
    for (const [yaw, pitch] of [[-1.1, -.65], [.3, 0], [1.7, .65]] as const) {
      const { ch, packet } = cast(first, yaw, pitch, gun, hold);
      const tip = [0, 0, 0], axis = [0, 0, 0], held = [0, 0, 0];
      expect([gun, bore(ch, 100, 100, item(ammo), true, tip, axis)]).toEqual([gun, true]);
      expect(ch.heldPoint(8, HELD_MUZZLE, held)).toBe(true);
      expect(tip).toEqual(held);
      const drawn = packet.drawMesh.subarray(0, packet.drawCount).some((m, i) =>
        m === mesh && (packet.drawFlags[i]! & (DRAW_SKINNED | DRAW_NEAR)) === (DRAW_SKINNED | (first ? DRAW_NEAR : 0)));
      expect([gun, drawn]).toEqual([gun, true]);
      const step = Math.PI / (2 * PITCH_STEPS), look = Math.round(pitch / step) * step;
      expect(Math.hypot(...axis)).toBeCloseTo(1, 6);
      expect(Math.atan2(axis[0]!, axis[2]!)).toBeCloseTo(yaw, 3);
      expect(Math.asin(axis[1]!)).toBeCloseTo(look, 3);
    }
  }
}
