// A range preview belongs to one player and stays visible after the controls close.
import { SESSION_ALIVE } from "../../shared/net/protocol.ts";
import { MOUNT_RANGES } from "../../shared/sim/mount.ts";
import type { ChunkTable } from "../../shared/world/structures.ts";
import { askMounts, mountsTold } from "./mounts-load.ts";
import { openMount } from "./mounts-told.ts";
import type { ClientSession } from "./session.ts";

interface Guide {
  ref: number;
  table: ChunkTable;
  team: number;
  kind: number;
  level: number;
  radius: number;
  told: Uint8Array | null;
}

const guides = new WeakMap<ClientSession, Guide>();
/** Stand this far beyond the boundary to inspect the globe from outside. */
const GUIDE_MARGIN = 24;

function ownedTable(s: ClientSession, ref: number): ChunkTable | undefined {
  const table = s.world?.structs.chunks[ref >>> 16], slot = ref & 65535;
  if (table && s.sessionState === SESSION_ALIVE && s.tribe.team && table.owner[slot] === s.tribe.team &&
      table.kind[slot] && !table.concealed?.has(slot)) return table;
}

/** A negative level marks the generator. Its power reaches along the ground at any height. */
function metres(s: ClientSession, level: number): number {
  return level < 0 ? s.generatorRange : Math.fround((MOUNT_RANGES[level] ?? 0) * s.turretRangeMultiplier);
}

export function rangeButton(s: ClientSession, ref: number, level = -1): string {
  if (!ownedTable(s, ref)) return "";
  const shown = guides.get(s)?.ref === ref;
  const distance = Math.round(metres(s, level) * 100) / 100;
  return (shown ? "Hide" : "Show") + " range · " + distance + (level < 0 ? " m horizontal" : " m");
}

export function toggleRange(s: ClientSession, ref: number): void {
  if (guides.get(s)?.ref === ref) {
    guides.delete(s);
    return;
  }
  const turret = openMount(s), slot = ref & 65535;
  const table = ownedTable(s, ref);
  if (!table) return;
  const kind = table.kind[slot]!, reg = s.registry;
  let level = -1;
  const def = reg.defs[kind];
  if (turret?.ref === ref && def?.type === "structure" && def.mount) level = turret.range;
  else if (!s.open || s.open.takeOnly || s.station?.ref !== ref || reg.ids[reg.stationBase[kind]!] !== "core:tek_generator") return;
  const g = { ref, table, team: s.tribe.team, kind, level, radius: metres(s, level), told: mountsTold(s).own };
  guides.set(s, g);
  // A generator may be the only device nearby. Its button can load the wire pass on its own.
  void askMounts().catch(() => { if (guides.get(s) === g) guides.delete(s); });
}

/** Clear the choice on leaving the area, losing ownership or losing sight of the row. */
export function rangeGuide(s: ClientSession): Guide | undefined {
  const g = guides.get(s);
  if (!g) return;
  const t = g.table, slot = g.ref & 65535;
  if (g.level >= 0 && g.told !== mountsTold(s).own) {
    g.told = mountsTold(s).own;
    const info = openMount(s);
    if (info?.ref === g.ref) g.level = info.range;
  }
  g.radius = metres(s, g.level);
  if (s.tribe.team === g.team && ownedTable(s, g.ref) === t &&
      (g.level < 0 ? s.registry.ids[s.registry.stationBase[t.kind[slot]!]!] === "core:tek_generator" : t.kind[slot] === g.kind) &&
      Math.hypot(s.own.x - t.x[slot]!, s.own.y - t.y[slot]!, s.own.z - t.z[slot]!) <= g.radius + GUIDE_MARGIN) return g;
  guides.delete(s);
}
