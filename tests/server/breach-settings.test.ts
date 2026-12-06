import { expect, test } from "bun:test";
import { rowOf } from "../../server/settings/catalog.ts";
import { loadConfig } from "../../server/settings/config.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { BREACH_ROWS } from "../../shared/sim/breach-params.ts";
import { Harness } from "../fixtures/net.ts";

test("breach rows tune tamed sharks on both ends of a live connection", () => {
  const h = new Harness({}, 7, 60, { dev: true, clips: NO_CLIPS, rigs: [], config: loadConfig({ gus: "[SnarkSettings]\nBreachAirTurn=240\n" }).rules });
  try {
    const rider = h.join("rider", { latencyMs: 60 });
    h.run(700);
    const kind = h.world.reg.index.get("core:great_white_shark")!;
    expect(h.world.reg.move[kind]!.breach).toBeUndefined();
    expect(h.world.reg.tamedMove[kind]!.breach!.raw.airTurn).toBe(240);
    for (const r of BREACH_ROWS) {
      const row = rowOf(r.name)!;
      expect([row.def, row.min, row.max, row.live, row.public]).toEqual([r.def, r.min, r.max, true, true]);
    }
    expect(h.host.setSetting("BreachAirTurn", "900")).toContain("from 30 to 360");
    expect(h.host.setSetting("BreachSurgeSpeed", "19")).toBe("");
    h.run(500);
    expect(rider.registry.tamedMove[kind]!.breach!.raw.surgeSpeed).toBe(19);
    expect(h.world.reg.tamedMove[kind]!.breach).toEqual(rider.registry.tamedMove[kind]!.breach);
    for (const name of ["BreachAirTurn", "BreachSurgeSpeed"]) {
      expect(h.host.setSetting(name, String(rowOf(name)!.def))).toBe("");
    }
    h.run(500);
    expect(rider.registry.tuning).not.toContain("breach");
  } finally { h.host.shutdown(); }
});

test("every breach row, set by its name in the ini, reaches the tamed shark's breach", () => {
  // Each row by its name, as an admin writes it.
  const names = [
    "BreachSurgeSpeed", "BreachSurgeAccel", "BreachSurgeGrip", "BreachSurgeStamina", "BreachLaunchSpeed", "BreachLaunchStamina",
    "BreachRegenWait", "BreachGravity", "BreachAirTurn", "BreachCleanAngle", "BreachCleanKeep", "BreachFlopKeep",
    "BreachCleanWait", "BreachFlopWait", "BreachHitSpeed", "BreachHitKeep", "BreachTumbleSeconds", "BreachHitSafe",
    "BreachHitDamage", "BreachHopSpeed", "BreachHopUp", "BreachHopStamina", "BreachHopSeconds", "BreachBeachStop",
    "BreachSurgeViewWiden", "BreachSurgeViewBack", "BreachViewBack", "BreachViewUp", "BreachViewShake",
  ];
  expect(names).toEqual(BREACH_ROWS.map((r) => r.name));
  const off = (r: (typeof BREACH_ROWS)[number]): number => (r.min !== r.def ? r.min : r.max);
  const gus = `[SnarkSettings]\n${BREACH_ROWS.map((r) => `${r.name}=${off(r)}`).join("\n")}\n`;
  const h = new Harness({}, 7, 60, { dev: true, clips: NO_CLIPS, rigs: [], config: loadConfig({ gus }).rules });
  try {
    const raw = h.world.reg.tamedMove[h.world.reg.index.get("core:great_white_shark")!]!.breach!.raw;
    expect(BREACH_ROWS.map((r) => [r.name, raw[r.key]])).toEqual(BREACH_ROWS.map((r) => [r.name, off(r)]));
  } finally { h.host.shutdown(); }
});
