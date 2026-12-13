import { BLINK_REACH, GUN_REACH, GUN_BLINK, GUN_DESTROY, GUN_INSPECT } from "../shared/admin-gun.ts";
import { WORLD_MAX_Y, WORLD_MIN_Y, YAW_UNITS } from "../shared/coords.ts";
import { fitBytes } from "../shared/net/codec.ts";
import { RESULT_BUSY, RESULT_DENIED, RESULT_FAR, RESULT_INVALID, RESULT_OBSTRUCTED, RESULT_OK } from "../shared/net/protocol.ts";
import { MODE_FLY, MODE_GHOST, stanceEye } from "../shared/sim/character.ts";
import { F_GROUNDED, F_PLAYER, F_PROP } from "../shared/sim/entities.ts";
import { MICRO } from "../shared/sim/lazy.ts";
import { V_HEALTH } from "../shared/sim/vitals.ts";
import { groundStands, groundUnder } from "../shared/world/collide.ts";
import { castWorld, HIT_NONE, HIT_TERRAIN, rayHit } from "../shared/world/ray.ts";
import { GONE_DESTROYED } from "../shared/world/structures.ts";
import type { TargetPoint } from "./containers.ts";
import type { Client } from "./game.ts";
import type { Host } from "./host.ts";
import { Seating } from "./seating.ts";
import { idText } from "./survivor-ids.ts";

const clearance = new WeakMap<Host, Seating>();

interface Reply {
  code: number;
  text: string;
  log?: string;
}

function position(x: number, y: number, z: number): string {
  return `X ${x.toFixed(1)}   Y ${y.toFixed(1)}   Z ${z.toFixed(1)}`;
}

/** The point at which a ray reaches one edge of the map, as a share of the ray's length. */
function edge(start: number, end: number, low: number, high: number): number {
  if (start === end) return 1;
  return end < low ? (low - start) / (end - start) : end > high ? (high - start) / (end - start) : 1;
}

function blink(host: Host, c: Client, at: TargetPoint): Reply {
  if (host.teleports.travelling(c.pid)) return { code: RESULT_BUSY, text: "Teleport in progress" };
  const { world } = host, { ents, hf, reg } = world, e = c.ent;
  const move = reg.move[ents.kind[e]!]!, r = move.radius, h = move.height;
  const ox = ents.x[e]!, oy = ents.y[e]!, oz = ents.z[e]!, eye = stanceEye(move, ents.stance[e]!);
  const flying = ents.mode[e] === MODE_FLY || ents.mode[e] === MODE_GHOST;
  let space = clearance.get(host);
  if (!space) {
    space = new Seating(world, host.records);
    clearance.set(host, space);
  }
  const end = Math.min(edge(ox, at.x, r, hf.sizeX - r), edge(oz, at.z, r, hf.sizeZ - r));
  // Back up along the look until the body clears the face it met.
  for (let back = 0; back <= 3 && back < at.distance * end; back += r + 0.05) {
    const u = end - back / at.distance;
    const x = Math.fround(ox + (at.x - ox) * u), z = Math.fround(oz + (at.z - oz) * u);
    const top = oy + eye + (at.y - oy - eye) * u + 0.02;
    const hit = castWorld(world, x, top, z, 0, -1, 0, BLINK_REACH + h, true);
    const ground = groundUnder(hf, x, z, r);
    const floor = hit === HIT_TERRAIN ? ground : hit === HIT_NONE ? -Infinity : top - rayHit.t;
    const air = top - 0.02 - eye;
    const landing = Math.max(floor, flying ? air : hf.waterTop(x, top, z));
    if (landing === floor && (hit === HIT_TERRAIN ? !groundStands(move.slopeCos) : rayHit.ny < move.slopeCos)) continue;
    const y = Math.fround(landing), travel = Math.hypot(x - ox, y - oy, z - oz);
    if (y < WORLD_MIN_Y || y + h > WORLD_MAX_Y || travel < 0.1 || travel > BLINK_REACH + 0.01) continue;
    if (!space.free({ x, y, z }, c.pid, [c.pid]) || world.unloaded?.meets(x, y, z, r, h)) continue;
    const yaw = ents.yaw[e]! * Math.PI * 2 / YAW_UNITS;
    ents.setPosition(e, x, y, z);
    ents.vx[e] = ents.vy[e] = ents.vz[e] = 0;
    ents.flags[e] = ents.flags[e]! & ~F_GROUNDED;
    world.history.discontinuity(e);
    host.teleports.plain(e, { x: ox, y: oy, z: oz, yaw }, { x, y, z, yaw });
    return { code: RESULT_OK, text: position(x, y, z), log: `admin-gun blink ${position(x, y, z)}` };
  }
  return { code: RESULT_OBSTRUCTED, text: "No clear landing" };
}

function body(host: Host, e: number, destroy: boolean): Reply {
  const { world, records, survival } = host, { ents, reg } = world;
  const pid = ents.pid[e]!, rec = records.byPid.get(pid), kind = ents.kind[e]!;
  const player = (ents.flags[e]! & F_PLAYER) !== 0 || kind === reg.index.get("core:survivor");
  const type = reg.ids[kind]!;
  const number = player && rec ? idText(rec) || pid : pid;
  const name = rec?.name.replace(/[\x00-\x1f\x7f]/g, " ").trim();
  const label = name && !player ? `${type} · ${name}` : name || type;
  const title = `${fitBytes(label, 40 - String(number).length)} #${number}`;
  if (destroy) {
    if (player || !rec?.vitals || reg.vehicle[kind] || (ents.flags[e]! & F_PROP)) {
      return { code: RESULT_DENIED, text: player ? "Survivors are protected" : "Aim at a creature or structure" };
    }
    survival.gods.delete(pid);
    survival.add(rec, V_HEALTH, -Math.ceil(rec.vitals.max[V_HEALTH]! / MICRO));
    return { code: RESULT_OK, text: `Destroyed\n${title}`, log: `admin-gun destroy ${type} #${pid}` };
  }
  const stats = [];
  if (ents.level[e]) stats.push(`Lv ${ents.level[e]}`);
  if (rec?.vitals) stats.push(`HP ${Math.ceil(survival.value(rec, V_HEALTH))}/${Math.ceil(rec.vitals.max[V_HEALTH]! / MICRO)}`);
  if (ents.team[e]) stats.push(`Team ${ents.team[e]}`);
  else if (!player && rec?.vitals && !reg.vehicle[kind]) stats.push("Wild");
  const xyz = position(ents.x[e]!, ents.y[e]!, ents.z[e]!);
  return { code: RESULT_OK, text: [title, stats.join(" · "), xyz].filter(Boolean).join("\n") };
}

function structure(host: Host, ref: number, destroy: boolean): Reply {
  const { world } = host, { structs, reg } = world;
  const t = structs.chunks[ref >>> 16]!, slot = ref & 0xffff, kind = t.kind[slot]!;
  const title = `${fitBytes(reg.ids[kind]!, 40 - String(ref).length)} #${ref}`;
  const xyz = position(t.x[slot]!, t.y[slot]!, t.z[slot]!);
  if (destroy) {
    const city = host.combat.city;
    if (city.kindOf(ref)) city.removeByAdmin(ref);
    else structs.remove(ref, GONE_DESTROYED, world.tick);
    return { code: RESULT_OK, text: `Destroyed\n${title}`, log: `admin-gun destroy ${reg.ids[kind]} #${ref} ${xyz}` };
  }
  const owner = t.owner[slot] ? `Team ${t.owner[slot]}` : "Unowned";
  const hp = `HP ${Math.ceil(t.hp[slot]!)}/${Math.ceil(reg.maxHp[kind]!)}`;
  return { code: RESULT_OK, text: `${title}\n${hp} · ${owner}\n${xyz}` };
}

/** Creative has verified the session and its body. A fresh look decides every action. */
export function useAdminGun(host: Host, c: Client, mode: number, yaw: number, pitch: number): Reply {
  const at = { x: 0, y: 0, z: 0, distance: 0, ref: -1 };
  const e = host.containers.target(c, mode === GUN_BLINK ? BLINK_REACH : GUN_REACH, yaw, pitch, at);
  if (mode === GUN_BLINK) return blink(host, c, at);
  if (mode !== GUN_INSPECT && mode !== GUN_DESTROY) return { code: RESULT_INVALID, text: "Unknown mode" };
  if (e >= 0) return body(host, e, mode === GUN_DESTROY);
  if (at.ref >= 0) return structure(host, at.ref, mode === GUN_DESTROY);
  if (mode === GUN_INSPECT && at.distance < GUN_REACH) return { code: RESULT_OK, text: position(at.x, at.y, at.z) };
  return { code: RESULT_FAR, text: `No target within ${GUN_REACH} m` };
}
