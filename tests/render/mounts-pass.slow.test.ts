// Every turret model's head is drawn with the muzzle and barrel the turrets' emitter gives (client/core/mounts-late.ts),
// at yaws and pitches round the circle and through its kick. One model of it is in mounts-pass.test.ts.

import { expect, test } from "bun:test";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { SOURCE_MOUNT, type ShotSource } from "../../client/core/emitters.ts";
import { HELD_MUZZLE } from "../../shared/content/kinds/weapons.ts";
import type { StructureDef } from "../../shared/content/kinds/structures.ts";
import { TURRET_MODELS } from "../../shared/content/turret-models.ts";
import { BareMounts, drawnGun, turretLine } from "../fixtures/mount-view.ts";
import { corePack } from "../fixtures/pack.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();

test("each of the nine turrets is drawn with the emitter's muzzle and barrel, kicked or not", () => {
  expect(TURRET_MODELS.length).toBe(9);
  for (const model of TURRET_MODELS) {
    const kind = reg.index.get(model.id)!, facet = (reg.defs[kind] as StructureDef).mount!;
    const head = corePack().meshIndex.get(facet.head)!, up = facet.muzzle[1] - facet.pivot[1];
    const ahead = Math.hypot(facet.muzzle[0] - facet.pivot[0], facet.muzzle[2] - facet.pivot[2]);
    const { scene, world, cam, refs } = turretLine(kind, 1);
    scene.assets.tier = tierOf("high");
    const mounts = new BareMounts(reg, world, null, scene, { shown: 0, own: { x: 512, z: 485 }, ownHandle: 0 }), late = mounts.late;
    const source: ShotSource = { kind: SOURCE_MOUNT, id: refs[0]!, own: false, ammo: 0, x: 0, y: 0, z: 0 };
    const out = [0, 0, 0], axis = [0, 0, 0];
    mounts.step(0);
    let now = 1000;
    for (let yaw = -Math.PI; yaw < Math.PI; yaw += Math.PI / 5) for (const pitch of [-1.4, -0.5, 0, 0.3, 0.9, 1.5]) {
      late.fired(source, Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch), now);
      for (const after of [0, 40, 200]) {
        if (after > 0) mounts.step(now + after);
        const drawn = drawnGun(scene.build(cam, null), head, up, ahead, cam);
        expect([model.id, drawn !== null]).toEqual([model.id, true]);
        expect(late.firedFrom(source, HELD_MUZZLE, out, axis)).toBe(true);
        for (let k = 0; k < 3; k++) {
          expect(out[k]!).toBeCloseTo(drawn!.tip[k]!, 3);
          expect(axis[k]!).toBeCloseTo(drawn!.axis[k]!, 5);
        }
      }
      now += 1000;
    }
  }
});
