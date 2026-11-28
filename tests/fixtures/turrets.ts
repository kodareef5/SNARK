// Turrets for the tests: a camp with the turrets module loaded, power not needed unless asked, and helpers to set one
// down, load it and read its mount.

import { MOUNT } from "../../server/mounts.ts";
import type { EntityRecord } from "../../server/records.ts";
import type { StructureDef } from "../../shared/content/defs.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { turretsModule, type TurretsHeard } from "../../modules/turrets.ts";
import { camp, id, type Camp, type CampOptions } from "../kit/kit.ts";
import { setDown } from "./device-kinds.ts";
import type { Harness } from "./net.ts";

/** A camp whose survivor carries four auto turrets, with the turrets module and no power needed. */
export function turretCamp(o: CampOptions = {}): Camp & { heard: TurretsHeard } {
  const mod = turretsModule();
  const c = camp({ god: true, ...o, items: { piece_turret_auto: 4, ...o.items }, rules: { TurretsRequirePower: false, ...o.rules }, host: { ...o.host, modules: [mod.def, ...(o.host?.modules ?? [])] } });
  return { ...c, heard: mod.heard };
}

export interface Turret {
  ref: number;
  /** Its device's id: its fixture record's pid. */
  id: number;
  rec: EntityRecord;
}

/** Sets a turret down (dx, dz) from `s` and loads `rounds` of its ammunition into its inventory. */
export function turret(h: Harness, s: ClientSession, dx: number, dz: number, rounds = 200, item = "piece_turret_auto"): Turret {
  const ref = setDown(h, s, `core:${item}`, dx, dz);
  const rec = h.host.fixtures.find(ref)!;
  if (rounds > 0) load(h, rec, rounds);
  h.run(100);
  return { ref, id: rec.pid, rec };
}

/**
 * Stands a turret of `kind` at (x, z) for `team` as an admin's hand would, for tests of many: the module arms it when the
 * server next runs. Loads `rounds` into its inventory.
 */
export function plant(h: Harness, kind: string, x: number, z: number, team: number, rounds = 200): Turret {
  const k = id(kind), reg = h.reg;
  const ref = h.world.structs.add(k, x, h.world.hf.heightAt(x, z) + reg.halfY[k]!, z, 0, team, (reg.defs[k] as StructureDef).hp);
  if (ref < 0) throw new Error(`no room for ${kind} at ${x}, ${z}`);
  const rec = h.host.fixtures.ensure(ref);
  h.host.devices.placed(0, ref);
  if (rounds > 0) load(h, rec, rounds);
  return { ref, id: rec.pid, rec };
}

/** Rounds a turret has fired since it held `from`: what left its magazine and inventory. */
export function fired(h: Harness, t: Turret, from = 200): number {
  const { magazine, stored } = held(h, t);
  return from - magazine - stored;
}

/** Puts `n` of the turret's ammunition in its inventory. */
export function load(h: Harness, rec: EntityRecord, n: number, item?: string): void {
  const kind = h.reg.ids[rec.kind] ?? "";
  const ammo = item ?? (kind.includes("tek") ? "core:element_shard" : "core:round_advanced_rifle");
  h.host.items.mint(rec, id(ammo), n);
}

/** What a turret holds: its magazine and its inventory's ammunition. */
export function held(h: Harness, t: Turret, item = "core:round_advanced_rifle"): { magazine: number; stored: number } {
  const v = h.host.mounts.api().get(t.id);
  return { magazine: v?.ammo ?? t.rec.part(MOUNT)?.magazine ?? 0, stored: h.host.items.inv(t.rec).total(id(item)) };
}
