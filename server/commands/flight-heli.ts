// Cheats to watch the server fly a helicopter (server/flight-heli.ts): one put down ahead of the admin and sent round a
// slalom laid where they look, then landed where they look, or let go.

import { GATE_LAND } from "../../shared/flight/course.ts";
import { slalomCourse } from "../../shared/flight/heli.ts";
import { stanceEye } from "../../shared/sim/character.ts";
import { castWorld, HIT_NONE, lookDirection, rayHit } from "../../shared/world/ray.ts";
import type { Console, ConsoleCommand } from "../console.ts";
import type { Client } from "../game.ts";
import { heliFlight, type HeliFlown } from "../flight-heli.ts";
import type { Host } from "../host.ts";
import { parkAhead } from "./admin.ts";
import { isRotorVehicle } from "../../shared/sim/vehicle.ts";
import { helicopterAirspace } from "../../shared/world/helicopter.ts";
import { capsuleFree } from "../../shared/world/collide.ts";

const needsBody = "this needs a body; you have none right now";
const HELI = "core:helicopter";
/** Metres a slalom's last point and its points' sideways reach keep inside the map's edge. */
const EDGE = 60;

/** Metres from (x, z) along (fx, fz) to the map's edge, a box of `sx` by `sz`, less the slalom's sideways reach. */
function roomAhead(x: number, z: number, fx: number, fz: number, sx: number, sz: number): number {
  const along = (p: number, d: number, size: number): number => (d > 1e-6 ? (size - p) / d : d < -1e-6 ? -p / d : Infinity);
  // Points stand 15 m to either side: the edge across the way is that much nearer.
  const across = (p: number, d: number, size: number): number => (Math.abs(d) < 0.999 ? Math.min(p, size - p) - 15 : Infinity);
  return Math.max(0, Math.min(along(x, fx, sx), along(z, fz, sz), across(x, fx, sx) < 0 || across(z, fz, sz) < 0 ? 0 : Infinity));
}

/** Metres kept clear round a parked helicopter's rotor. */
const ROOM = 1.5;
/** The farthest a landing spot is looked for along the admin's view. */
const LOOK = 400;

const dir = [0, 0, 0];

/** The point the admin looks at, out to LOOK metres, and whether it is flat enough to land on; null where the view meets nothing. */
function lookedAt(host: Host, c: Client): { x: number; y: number; z: number; flat: boolean } | null {
  const ents = host.world.ents, e = c.ent;
  const eye = ents.y[e]! + stanceEye(host.world.reg.move[ents.kind[e]!]!, ents.stance[e]!);
  lookDirection(c.heldYaw, c.heldPitch, dir);
  if (castWorld(host.world, ents.x[e]!, eye, ents.z[e]!, dir[0]!, dir[1]!, dir[2]!, LOOK) === HIT_NONE) return null;
  const t = rayHit.t;
  return { x: ents.x[e]! + dir[0]! * t, y: eye + dir[1]! * t, z: ents.z[e]! + dir[2]! * t, flat: rayHit.ny > 0.94 };
}

/** The flown helicopter nearest the admin. */
function nearest(host: Host, c: Client): HeliFlown | undefined {
  const ents = host.world.ents;
  let best: HeliFlown | undefined, far = Infinity;
  for (const f of heliFlight(host).all()) {
    const d = Math.hypot(ents.x[f.e]! - ents.x[c.ent]!, ents.z[f.e]! - ents.z[c.ent]!);
    if (d < far) {
      far = d;
      best = f;
    }
  }
  return best;
}

/**
 * A helicopter put down ahead of the admin where its rotor turns clear of what is built: the first such place from just
 * ahead out to 40 metres more, straight on or to either side; else as any vehicle is parked ahead.
 */
function parkClear(host: Host, c: Client, kind: number, team: number): { e: number; said: string } {
  const w = host.world, def = w.reg.vehicle[kind]!, a = (c.heldYaw / 65536) * 2 * Math.PI, fx = Math.sin(a), fz = Math.cos(a);
  if (!isRotorVehicle(def)) return parkAhead(host, c, kind, team);
  const reach = Math.max(...def.rotors.map((r) => Math.hypot(r.at[0], r.at[2]) + r.radius)), near = 4 + reach;
  for (let ahead = near; ahead <= near + 40; ahead += 4) {
    for (const side of [0, -8, 8]) {
      const x = c.body.x + fx * ahead + fz * side, z = c.body.z + fz * ahead - fx * side;
      if (x < 0 || z < 0 || x > w.hf.sizeX || z > w.hf.sizeZ || !helicopterAirspace(w, x, w.hf.heightAt(x, z) + 0.1, z, a, def)) continue;
      // Room round the rotor to tilt as it lifts off: its reach and a margin, up past the rotor.
      if (!capsuleFree(w, x, w.hf.heightAt(x, z) + 0.3, z, reach + ROOM, 2 * (reach + ROOM))) continue;
      const e = host.spawnVehicle(w.reg.ids[kind]!, x, z, team, a);
      if (e >= 0) return { e, said: `${w.reg.ids[kind]} ${Math.round(ahead)} m ahead${side ? `, ${Math.abs(side)} m aside` : ""}` };
    }
  }
  return parkAhead(host, c, kind, team);
}

export function addHeliCommands(con: Console): void {
  const commands: ConsoleCommand[] = [
    {
      name: "helislalom",
      usage: "[points] [metres]",
      examples: ["helislalom", "helislalom 8 70"],
      help: "Put a helicopter down ahead of you, cold, and have the server fly it round a slalom of points (6 by default, 2 to 12) laid ahead of where you look, the metres apart you say (60 by default), then hover at the last. heliland lands it, helistop lets it go.",
      admin: true,
      run(ctx, args) {
        const c = ctx.client, host = ctx.host;
        const me = c ? host.records.byPid.get(c.pid) : undefined;
        if (!c || c.ent < 0 || !me) return needsBody;
        const n = args[0] === undefined ? 6 : Number(args[0]), spacing = args[1] === undefined ? 60 : Number(args[1]);
        if (!Number.isInteger(n) || n < 2 || n > 12) return "points must be a whole number from 2 to 12";
        if (!Number.isFinite(spacing) || spacing < 30 || spacing > 150) return "metres must be from 30 to 150";
        const kind = host.world.reg.index.get(HELI);
        if (kind === undefined) return `no ${HELI} in this world's content`;
        // The slalom drawn closer where the map ends before it would: its last point and the points' sideways reach inside the edge.
        const hf = host.world.hf, yaw = (c.heldYaw / 65536) * 2 * Math.PI, fx = Math.sin(yaw), fz = Math.cos(yaw);
        const room = roomAhead(c.body.x, c.body.z, fx, fz, hf.sizeX, hf.sizeZ) - EDGE;
        const fits = Math.floor(Math.min(spacing, room / n));
        if (fits < 30) return `no room for ${n - 1} points ahead before the map ends; look another way or ask for fewer`;
        const parked = parkClear(host, c, kind, me.team);
        if (parked.e < 0) return parked.said;
        const f = heliFlight(host).fly(parked.e);
        if (!f) return "it could not be flown";
        const ents = host.world.ents;
        slalomCourse(f.course, (x, z) => hf.heightAt(Math.max(0, Math.min(hf.sizeX, x)), Math.max(0, Math.min(hf.sizeZ, z))), ents.x[parked.e]!, ents.z[parked.e]!, yaw, n, fits);
        return `${parked.said}, flown by the server round ${n - 1} points ${fits} m apart${fits < spacing ? ` (${spacing} would run off the map)` : ""} to a hover; heliland lands it where you look, helistop lets it go`;
      },
    },
    {
      name: "heliland",
      usage: "",
      help: "The flown helicopter nearest you lands where you look, out to 400 metres, if that is flat enough; else on the ground 40 metres ahead of you.",
      admin: true,
      run(ctx) {
        const c = ctx.client, host = ctx.host;
        if (!c || c.ent < 0) return needsBody;
        const f = nearest(host, c);
        if (!f) return "no helicopter is flown by the server; helislalom puts one down";
        const ents = host.world.ents, hf = host.world.hf;
        let at = lookedAt(host, c);
        let said = "where you look";
        if (!at || !at.flat) {
          const a = (c.heldYaw / 65536) * 2 * Math.PI, x = ents.x[c.ent]! + Math.sin(a) * 40, z = ents.z[c.ent]! + Math.cos(a) * 40;
          at = { x, y: hf.heightAt(x, z), z, flat: true };
          said = "40 m ahead of you, where you look being no place to land";
        }
        f.course.clear();
        f.course.add(GATE_LAND, at.x, at.y, at.z, 0, 1, 2, 2, 3);
        return `landing ${said}, at ${at.x.toFixed(0)}, ${at.y.toFixed(1)}, ${at.z.toFixed(0)}`;
      },
    },
    {
      name: "helistop",
      usage: "",
      help: "The flown helicopter nearest you is let go: with nobody at its controls it comes down and shuts down, as any empty aircraft does.",
      admin: true,
      run(ctx) {
        const c = ctx.client, host = ctx.host;
        if (!c || c.ent < 0) return needsBody;
        const f = nearest(host, c);
        if (!f) return "no helicopter is flown by the server";
        heliFlight(host).stop(f.e);
        return "let go";
      },
    },
  ];
  con.add(...commands);
}
