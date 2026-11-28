// The [Turrets] rows and ARK's turret limit rows reach the mounts engine while the server runs, as the module pushes them.
import { expect, test } from "bun:test";
import { TARGET_SURVIVOR, TARGET_WILD } from "../../server/api/mounts.ts";
import { useDevice } from "../fixtures/device-kinds.ts";
import { turret, turretCamp } from "../fixtures/turrets.ts";

test("each turret row changes what the engine is told, live", () => {
  const { h } = turretCamp();
  const set = (name: string, value: string): void => expect([name, h.host.setSetting(name, value)]).toEqual([name, ""]);
  set("TurretDamageMultiplier", "2");
  set("TurretFireRateMultiplier", "1.5");
  set("TurretRangeMultiplier", "0.5");
  set("TurretAmmoPerShotMultiplier", "3");
  set("TurretTargetClasses", "survivors,wild");
  set("TurretsRequirePower", "True");
  set("TurretCastsPerTick", "4");
  set("TurretsPerTarget", "2");
  set("TurretInterceptsRockets", "False");
  set("TurretsHarmStructures", "True");
  set("bLimitTurretsInRange", "True");
  set("LimitTurretsNum", "7");
  set("LimitTurretsRange", "2500");
  set("bHardLimitTurretsInRange", "True");
  h.run(100);
  const t = h.host.mounts.tuning;
  expect([t.damage, t.rate, t.range, t.ammoPerShot, t.classes, t.requirePower, t.castsPerTick, t.perTarget, t.intercepts, t.harmsStructures, t.limit, t.limitRange, t.hardLimit])
    .toEqual([2, 1.5, 0.5, 3, TARGET_SURVIVOR | TARGET_WILD, true, 4, 2, false, true, 7, 25, true]);
  expect([h.host.combat.mountScale, h.host.combat.mountsHarmStructures]).toEqual([2, true]);
});

test("TurretWarningSeconds is what the panel offers, and TurretAmmoBoxRange how far a box reaches", () => {
  const { h, ada } = turretCamp({ tribe: "Reds", rules: { TurretWarningSeconds: "4", TurretAmmoBoxRange: 2 }, items: { piece_ammo_box: 1 } });
  const t = turret(h, ada, 0, 2.5, 0);
  // The one warning offered is 4 s, and a new turret takes it.
  expect(h.host.mounts.api().get(t.id)!.settings.warning).toBe(4);
  expect(useDevice(h, ada, t.ref, 3, 0)).toBe(0);
  h.run(100);
  expect(h.host.mounts.api().get(t.id)!.settings.warning).toBe(4);
});
